"""Add the model trained by ml/notebooks/train_isic_colab.ipynb to SkinFair, only if it helps.

    python ml/integrate_isic_model.py ~/Downloads/skinfair_isic_model.zip [--limit N] [--dry-run]

1. Checks the package (classes, ONNX file) and that the app's own preprocessing reproduces the notebook's
   probabilities on a sample of images.
2. Scores the app's current ensemble and the new model on the HAM10000 validation split, and picks the mixing weight
   (0 … 1) with the best balanced accuracy there.
3. Adds the model (models/onnx/isic_model.onnx + an "extra" entry in onnx_config.json) only if validation balanced
   accuracy improves by at least 0.5 points. The test split is scored once, for the report.
Results: results/isic_integration.json. Restart the app afterwards. Undo: remove the "extra" entry.
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "ml"), str(ROOT / "backend")]

import ml_config as config  # noqa: E402
from onnx_runtime import OrtModel  # noqa: E402

MIN_GAIN = 0.005


def bal_acc(p: np.ndarray, y: np.ndarray) -> float:
    pred = p.argmax(1)
    return float(np.mean([(pred[y == c] == c).mean() for c in np.unique(y)]))


def acc(p, y) -> float:
    return float((p.argmax(1) == y).mean())


def unpack(src: Path) -> Path:
    if src.is_dir():
        return src
    d = Path(tempfile.mkdtemp(prefix="isic_"))
    with zipfile.ZipFile(src) as z:
        for n in z.namelist():   # refuse paths that would leave the folder
            if n.startswith("/") or ".." in Path(n).parts:
                raise SystemExit(f"unsafe path in the package: {n}")
        z.extractall(d)
    return d


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("package", type=Path)
    ap.add_argument("--limit", type=int, default=0, help="use only the first N images of each split (quick check)")
    ap.add_argument("--dry-run", action="store_true", help="measure only, change nothing")
    a = ap.parse_args()

    pkg = unpack(a.package.expanduser())
    info = json.loads((pkg / "isic_model.json").read_text())
    if info.get("classes") != config.CLASSES:
        raise SystemExit(f"class order {info.get('classes')} does not match the app {config.CLASSES}")
    size = int(info["img_size"])
    model = OrtModel(pkg / info["file"], threads=4)

    from PIL import Image

    from classifier import preprocess
    import pandas as pd

    labels = {}
    for sp in ("val", "test"):
        df = pd.read_csv(config.SPLIT_DIR / f"{sp}.csv")
        labels[sp] = dict(zip(df["image_id"], df["label"]))

    def load_split(sp):
        ids = pd.read_csv(pkg / f"ham_{sp}_ids.csv")["image"].tolist()
        probs = np.load(pkg / f"ham_{sp}_probs.npy")
        keep = [i for i, x in enumerate(ids) if x in labels[sp] and (config.IMAGE_DIR / f"{x}.jpg").exists()]
        if a.limit:
            keep = keep[: a.limit]
        return [ids[i] for i in keep], probs[keep], np.array([labels[sp][ids[i]] for i in keep])

    data = {sp: load_split(sp) for sp in ("val", "test")}
    print(f"images: val {len(data['val'][0])}, test {len(data['test'][0])}")

    # 1. the app's preprocessing must reproduce the notebook's numbers
    ids, given, _ = data["val"]
    local = np.stack([model.probs(preprocess(Image.open(config.IMAGE_DIR / f"{i}.jpg"), size).numpy(), tta=True) for i in ids[:16]])
    diff = float(np.abs(local - given[:16]).max())
    print(f"check: app preprocessing vs notebook probabilities, max difference {diff:.4f}")
    if diff > 0.05:
        print("  difference is large: recomputing the new model's probabilities with the app's preprocessing")
        for sp in data:
            ids, _, y = data[sp]
            data[sp] = (ids, np.stack([model.probs(preprocess(Image.open(config.IMAGE_DIR / f"{i}.jpg"), size).numpy(), tta=True)
                                       for i in ids]), y)

    # 2. the app's current ensemble on the same images (without any extra model)
    import os
    os.environ.setdefault("TORCH_THREADS", "4")
    from services.ml_service import MLService
    ms = MLService.instance()
    ms.load()
    if ms.onnx:
        ms.onnx["extra"] = []
    cur = {}
    for sp in data:
        ids = data[sp][0]
        print(f"scoring the current app ensemble on {sp} ({len(ids)} images)…")
        cur[sp] = np.stack([ms._probs(Image.open(config.IMAGE_DIR / f"{i}.jpg").convert("RGB")) for i in ids])

    yv, yt = data["val"][2], data["test"][2]
    grid = [round(w, 2) for w in np.arange(0, 1.0001, 0.05)]
    val_scores = {w: bal_acc(cur["val"] * (1 - w) + data["val"][1] * w, yv) for w in grid}
    best_w = max(grid, key=lambda w: (round(val_scores[w], 4), -w))
    base = val_scores[0.0]
    print("\nvalidation balanced accuracy by weight of the new model:")
    print("  " + "  ".join(f"{w:.2f}:{s:.3f}" for w, s in val_scores.items()))
    gain = val_scores[best_w] - base
    mix_t = cur["test"] * (1 - best_w) + data["test"][1] * best_w
    report = {
        "package": info.get("arch"), "img_size": size, "chosen_weight": best_w, "min_gain": MIN_GAIN,
        "val": {"current_bal_acc": round(base, 4), "new_model_alone_bal_acc": round(val_scores[1.0], 4),
                "mixed_bal_acc": round(val_scores[best_w], 4)},
        "test (reported once)": {
            "current": {"acc": round(acc(cur["test"], yt), 4), "bal_acc": round(bal_acc(cur["test"], yt), 4)},
            "new_model_alone": {"acc": round(acc(data["test"][1], yt), 4), "bal_acc": round(bal_acc(data["test"][1], yt), 4)},
            "mixed": {"acc": round(acc(mix_t, yt), 4), "bal_acc": round(bal_acc(mix_t, yt), 4)}},
        "notebook_report": {k: info.get(k) for k in ("ham_val", "ham_test", "train_images", "removed_ham10000_holdout_images")},
        "limit": a.limit or None,
    }
    use = best_w > 0 and gain >= MIN_GAIN and not a.limit
    report["decision"] = ("added to the app" if use and not a.dry_run else
                          "would be added (dry run)" if use else
                          f"NOT added: validation gain {gain * 100:+.1f} points (needs ≥ {MIN_GAIN * 100:.1f})" if not a.limit else
                          "quick check only (--limit): nothing changed")
    print(json.dumps(report, indent=1))
    (config.RESULTS_DIR / "isic_integration.json").write_text(json.dumps(report, indent=1))

    if use and not a.dry_run:
        onnx_dir = config.MODELS_DIR / "onnx"
        shutil.copy(pkg / info["file"], onnx_dir / "isic_model.onnx")
        cfg_p = onnx_dir / "onnx_config.json"
        cfg = json.loads(cfg_p.read_text())
        cfg["extra"] = [e for e in cfg.get("extra", []) if e.get("file") != "isic_model.onnx"] + [
            {"file": "isic_model.onnx", "img_size": size, "weight": best_w, "arch": info.get("arch"),
             "val_bal_acc": report["val"]["mixed_bal_acc"], "test": report["test (reported once)"]["mixed"]}]
        cfg_p.write_text(json.dumps(cfg, indent=2))
        print("\nAdded. Restart SkinFair. Then re-fit the 'not sure' detector: python ml/calibrate_uncertainty.py")


if __name__ == "__main__":
    main()
