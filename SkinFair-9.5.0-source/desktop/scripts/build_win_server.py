"""Builds the Windows analysis server for the .exe installer, on Linux (PyInstaller cannot build for Windows here):
the official embeddable Python for Windows (python.org), the Windows wheels of every library unpacked into it, and
the app's code, models and built web pages as plain files. Electron starts it as
    server\\python\\python.exe server\\app\\backend\\desktop_server.py

    python desktop/scripts/build_win_server.py --wheels /path/to/win-wheels
Writes desktop/backend-win/ (used by electron-builder.win.js as the "server" resource).
Wheels: pip download --no-deps --only-binary=:all: --platform win_amd64 --python-version 3.12 ... (see README).
"""
from __future__ import annotations

import argparse
import json
import shutil
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "desktop" / "backend-win"
PY_VERSION = "3.12.8"
PY_URL = f"https://www.python.org/ftp/python/{PY_VERSION}/python-{PY_VERSION}-embed-amd64.zip"
# same runtime model files as backend/skinfair-server.spec (training files stay out of the app)
RUNTIME_MODELS = ["best_model.pth", "ensemble.json", "diffusion_checkpoint.pth", "shap_background.pt",
                  "dino/dino_classifier.pth", "balanced/training_history.json", "screening", "clip-vision",
                  "onnx/effnet.onnx", "onnx/dino_int8.onnx", "onnx/onnx_config.json",
                  "uncertainty.json", "uncertainty_ood.npz", "clip_head.npz", "panderm_head.npz",
                  "detector/best.onnx", "detector/classes.json", "detector/config.json", "extra_heads"]
SKIP = shutil.ignore_patterns("__pycache__", "*.pyc", "tests", "skinfair.db", "static", "dist", "build", "*.spec",
                              "desktop-data", ".pytest_cache")


def copy(src: Path, dst: Path) -> None:
    if src.is_dir():
        shutil.copytree(src, dst, ignore=SKIP, dirs_exist_ok=True)
    elif src.exists():
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wheels", type=Path, required=True)
    ap.add_argument("--vc", type=Path, help="msvc-runtime wheel (PyPI): the Visual C++ runtime DLLs that PyTorch and "
                    "ONNX Runtime need, placed next to python.exe so the app runs without the VC++ Redistributable")
    ap.add_argument("--cache", type=Path, default=Path.home() / ".cache" / "skinfair-win")
    a = ap.parse_args()
    if OUT.exists():
        shutil.rmtree(OUT)
    py = OUT / "python"
    site = py / "Lib" / "site-packages"
    site.mkdir(parents=True)
    a.cache.mkdir(parents=True, exist_ok=True)
    embed = a.cache / Path(PY_URL).name
    if not embed.exists():
        urllib.request.urlretrieve(PY_URL, embed)
    with zipfile.ZipFile(embed) as z:
        z.extractall(py)
    # the embeddable Python only looks where its ._pth file says: its own library, the wheels, the app's code
    pth = next(py.glob("python3*._pth"))
    pth.write_text(f"{pth.stem}.zip\n.\nLib\\site-packages\n..\\app\\backend\n..\\app\\ml\nimport site\n")
    if a.vc:
        with zipfile.ZipFile(a.vc) as z:
            for n in z.namelist():
                if "/Scripts/" in n and n.lower().endswith(".dll"):
                    (py / Path(n).name).write_bytes(z.read(n))
    wheels = sorted(a.wheels.glob("*.whl"))
    for w in wheels:
        with zipfile.ZipFile(w) as z:
            z.extractall(site)
    # files only needed to build programs against these libraries, never to run them (keeps the installer < 2 GB)
    shutil.rmtree(site / "torch" / "include", ignore_errors=True)
    for f in [*site.rglob("*.lib"), *site.rglob("*.pdb")]:
        f.unlink()
    # the app: code, migrations, pictures, models, results, built web pages
    app = OUT / "app"
    copy(ROOT / "backend", app / "backend")
    copy(ROOT / "ml", app / "ml")
    copy(ROOT / "results", app / "results")
    copy(ROOT / "frontend" / "dist", app / "frontend" / "dist")
    copy(ROOT / "sample_images", app / "sample_images")
    m = ROOT / "models"
    files = list(RUNTIME_MODELS)
    ens = json.loads((m / "ensemble.json").read_text()) if (m / "ensemble.json").exists() else {}
    if ens.get("panderm"):
        files += [ens["panderm"]["file"], ens["panderm"]["ckpt"]]
    for f in files:
        copy(m / f, app / "models" / f)
    size = sum(p.stat().st_size for p in OUT.rglob("*") if p.is_file())
    print(f"backend-win: Python {PY_VERSION}, {len(wheels)} libraries, {size / 1e9:.2f} GB")


if __name__ == "__main__":
    main()
