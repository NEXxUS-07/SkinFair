"""9.10: fine-tune the whole lesion classifier on a Kaggle GPU (the CPU-only builds only train the last layer).

Data (attached to the Kaggle notebook, nothing is uploaded from the app):
* cdeotte/jpeg-isic2019-512x512: all ISIC 2019 training photos, centre-cropped to a square, 512 px.
* <user>/skinfair-splits: SkinFair's own train / val / test lists (image_id, lesion_id, dx). The 1,503 test photos
  are the same HAM10000 test photos every SkinFair model is scored on, and no photo of a test lesion is in train or
  val (split by lesion_id), so the score is not inflated by near-copies.

Settings come from environment variables so one script serves every run:
  MODEL (timm name), IMG (px), EPOCHS, BS, LR, SMOKE=1 (tiny run to check the loop), TAG (output name).
Writes to /kaggle/working: <TAG>.onnx (input "image" 1x3xIMGxIMG, ImageNet normalised, centre-cropped square
photo; output softmax over akiec bcc bkl df mel nv vasc), <TAG>_val.npy / <TAG>_test.npy (8-view TTA
probabilities, for ensembling) and <TAG>.json (scores).
"""

import glob
import json
import math
import os
import time

import cv2
import numpy as np
import pandas as pd
import timm
import torch
import torch.nn as nn
from sklearn.metrics import balanced_accuracy_score
from torch.utils.data import DataLoader, Dataset

CLASSES = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]
MEAN, STD = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)
MODEL = os.environ.get("MODEL", "tf_efficientnet_b3.ns_jft_in1k")
IMG = int(os.environ.get("IMG", 384))
EPOCHS = int(os.environ.get("EPOCHS", 15))
BS = int(os.environ.get("BS", 32))
LR = float(os.environ.get("LR", 3e-4))
SMOKE = os.environ.get("SMOKE") == "1"
TAG = os.environ.get("TAG", MODEL.split(".")[0])
# distillation (the faster phone model): a trained teacher <TEACHER>.pt from an attached dataset; the student also
# learns the teacher's soft answers (KD_T temperature, KD_W weight). Train photos load at the teacher's size.
TEACHER = os.environ.get("TEACHER", "")
TEACHER_MODEL = os.environ.get("TEACHER_MODEL", "tf_efficientnet_b3.ns_jft_in1k")
TEACHER_IMG = int(os.environ.get("TEACHER_IMG", 384))
KD_T, KD_W = float(os.environ.get("KD_T", 2.0)), float(os.environ.get("KD_W", 0.7))
LOAD = max(IMG, TEACHER_IMG) if TEACHER else IMG
OUT = os.environ.get("OUT_DIR", "/kaggle/working")
IN = os.environ.get("IN_DIR", "/kaggle/input")
DEV = "cuda" if torch.cuda.is_available() else "cpu"


def find(name: str) -> str:
    hits = glob.glob(f"{IN}/**/{name}", recursive=True)
    if not hits:
        raise FileNotFoundError(name)
    return hits[0]


SPLITS = os.path.dirname(find("test.csv"))
IMAGES = os.path.dirname(find("ISIC_0000000.jpg"))


def frame(split: str) -> pd.DataFrame:
    d = pd.read_csv(f"{SPLITS}/{split}.csv")
    d["y"] = d.dx.map({c: i for i, c in enumerate(CLASSES)})
    d = d[d.y.notna()].reset_index(drop=True)
    if SMOKE:
        d = d.groupby("y").head(40).reset_index(drop=True)
    return d


class Photos(Dataset):
    def __init__(self, d: pd.DataFrame, train: bool):
        self.ids, self.y, self.train = d.image_id.tolist(), d.y.astype(int).tolist(), train
        self.size = LOAD if train else IMG

    def __len__(self):
        return len(self.ids)

    def __getitem__(self, i):
        im = cv2.cvtColor(cv2.imread(f"{IMAGES}/{self.ids[i]}.jpg"), cv2.COLOR_BGR2RGB)
        if self.train:
            im = augment(im, self.size)
        else:
            im = cv2.resize(im, (IMG, IMG), interpolation=cv2.INTER_AREA)
        x = (im.astype(np.float32) / 255 - MEAN) / STD
        return torch.from_numpy(x.transpose(2, 0, 1)), self.y[i]


def augment(im: np.ndarray, IMG: int = IMG) -> np.ndarray:
    """Random crop (40-100 % of the photo), flips, 90-degree turns, small rotation, colour and blur changes."""
    r = np.random
    h, w = im.shape[:2]
    s = math.sqrt(r.uniform(0.4, 1.0))
    ch, cw = int(h * s), int(w * s * r.uniform(0.85, 1.15))
    cw = min(cw, w)
    y0, x0 = r.randint(0, h - ch + 1), r.randint(0, w - cw + 1)
    im = cv2.resize(im[y0:y0 + ch, x0:x0 + cw], (IMG, IMG), interpolation=cv2.INTER_AREA)
    if r.rand() < 0.5:
        im = im[:, ::-1]
    if r.rand() < 0.5:
        im = im[::-1]
    im = np.ascontiguousarray(np.rot90(im, r.randint(4)))
    m = cv2.getRotationMatrix2D((IMG / 2, IMG / 2), r.uniform(-30, 30), r.uniform(0.9, 1.1))
    im = cv2.warpAffine(im, m, (IMG, IMG), borderMode=cv2.BORDER_REFLECT_101)
    f = im.astype(np.float32)
    f = (f - f.mean()) * r.uniform(0.8, 1.2) + f.mean() * r.uniform(0.85, 1.15)        # contrast, brightness
    hsv = cv2.cvtColor(np.clip(f, 0, 255).astype(np.uint8), cv2.COLOR_RGB2HSV).astype(np.int16)
    hsv[..., 0] = (hsv[..., 0] + r.randint(-8, 9)) % 180                                 # hue
    hsv[..., 1] = np.clip(hsv[..., 1] * r.uniform(0.8, 1.2), 0, 255)                    # saturation
    im = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2RGB)
    if r.rand() < 0.2:
        im = cv2.GaussianBlur(im, (5, 5), 0)
    if r.rand() < 0.3:                                                                   # cut out a patch
        k = IMG // 6
        yy, xx = r.randint(0, IMG - k), r.randint(0, IMG - k)
        im = im.copy()
        im[yy:yy + k, xx:xx + k] = 0
    return im


def tta(model, loader) -> np.ndarray:
    """Mean softmax over 8 views: the photo, flipped, and turned 90/180/270 degrees."""
    model.eval()
    out = []
    with torch.no_grad(), torch.autocast("cuda", enabled=DEV == "cuda"):
        for x, _ in loader:
            x = x.to(DEV, non_blocking=True)
            p = 0
            for f in (False, True):
                xf = x.flip(3) if f else x
                for k in range(4):
                    p = p + model(torch.rot90(xf, k, (2, 3))).float().softmax(1)
            out.append((p / 8).cpu().numpy())
    return np.concatenate(out)


def plain(model, loader) -> np.ndarray:
    model.eval()
    out = []
    with torch.no_grad(), torch.autocast("cuda", enabled=DEV == "cuda"):
        for x, _ in loader:
            out.append(model(x.to(DEV, non_blocking=True)).float().softmax(1).cpu().numpy())
    return np.concatenate(out)


def scores(p: np.ndarray, y: np.ndarray) -> dict:
    pred = p.argmax(1)
    mel = CLASSES.index("mel")
    return {"accuracy": round(float((pred == y).mean()), 4),
            "balanced_accuracy": round(float(balanced_accuracy_score(y, pred)), 4),
            "melanoma_recall": round(float((pred[y == mel] == mel).mean()), 4), "n": int(len(y))}


def main():
    t0 = time.time()
    tr, va, te = frame("train"), frame("val"), frame("test")
    print(f"{TAG}: {MODEL} {IMG}px, {EPOCHS} epochs, train {len(tr)} val {len(va)} test {len(te)}, {DEV} x"
          f"{torch.cuda.device_count()}", flush=True)
    workers = os.cpu_count() or 2
    dl_tr = DataLoader(Photos(tr, True), BS, shuffle=True, num_workers=workers, pin_memory=True, drop_last=True,
                       persistent_workers=True)
    dl_va = DataLoader(Photos(va, False), BS * 2, num_workers=workers, pin_memory=True)
    dl_te = DataLoader(Photos(te, False), BS * 2, num_workers=workers, pin_memory=True)

    if DEV != "cuda" and os.environ.get("ALLOW_CPU") != "1":
        raise SystemExit("No GPU in this session: turn on the GPU accelerator (needs a phone-verified Kaggle account)")
    # pretrained weights come from the attached cursir07/skinfair-weights dataset (no internet needed);
    # with internet on and no file, timm downloads them
    wfile = glob.glob(f"{IN}/**/{MODEL.replace('.', '__')}.pth", recursive=True)
    model = timm.create_model(MODEL, pretrained=not wfile, num_classes=len(CLASSES), drop_rate=0.3, drop_path_rate=0.2)
    if wfile:
        sd = {k: v for k, v in torch.load(wfile[0], map_location="cpu").items()
              if not k.startswith(model.default_cfg.get("classifier", "classifier"))}
        missing, _ = model.load_state_dict(sd, strict=False)
        print("weights", os.path.basename(wfile[0]), "new layers:", missing, flush=True)
    model.to(DEV)
    teacher = None
    if TEACHER:
        tf = glob.glob(f"{IN}/**/{TEACHER}.pt", recursive=True)
        if not tf:
            raise SystemExit(f"Teacher {TEACHER}.pt not found in the attached datasets")
        teacher = timm.create_model(TEACHER_MODEL, pretrained=False, num_classes=len(CLASSES))
        teacher.load_state_dict(torch.load(tf[0], map_location="cpu"))
        teacher.to(DEV).eval()
        print("teacher", tf[0], TEACHER_MODEL, TEACHER_IMG, flush=True)
    import torch.nn.functional as F

    def kd(o, xt, mixed):
        """Soft targets from the teacher on the same (mixed) photos at its own size."""
        if teacher is None:
            return 0.0
        with torch.no_grad(), torch.autocast("cuda", enabled=DEV == "cuda"):
            t = teacher(xt if xt.shape[-1] == TEACHER_IMG else F.interpolate(xt, size=TEACHER_IMG, mode="area")).float()
        return F.kl_div(F.log_softmax(o.float() / KD_T, 1), F.softmax(t / KD_T, 1), reduction="batchmean") * KD_T ** 2

    def small(x):
        return x if x.shape[-1] == IMG else F.interpolate(x, size=IMG, mode="area")
    ema = timm.utils.ModelEmaV2(model, decay=0.999)
    net = nn.DataParallel(model) if torch.cuda.device_count() > 1 else model
    opt = torch.optim.AdamW(model.parameters(), lr=LR, weight_decay=0.02)
    steps = EPOCHS * len(dl_tr)
    warm = len(dl_tr)
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: (s + 1) / warm if s < warm else 0.5 * (1 + math.cos(math.pi * (s - warm) / max(1, steps - warm))))
    crit = nn.CrossEntropyLoss(label_smoothing=0.1)
    scaler = torch.cuda.amp.GradScaler(enabled=DEV == "cuda")
    yv, yt = va.y.astype(int).to_numpy(), te.y.astype(int).to_numpy()
    best, best_state, history = -1.0, None, []
    for ep in range(EPOCHS):
        net.train()
        e0, tot, n = time.time(), 0.0, 0
        for x, y in dl_tr:
            x, y = x.to(DEV, non_blocking=True), y.to(DEV, non_blocking=True)
            if np.random.rand() < 0.5:                       # mixup on half the batches
                lam = np.random.beta(0.4, 0.4)
                idx = torch.randperm(x.size(0), device=DEV)
                x = lam * x + (1 - lam) * x[idx]
                with torch.autocast("cuda", enabled=DEV == "cuda"):
                    o = net(small(x))
                    loss = lam * crit(o, y) + (1 - lam) * crit(o, y[idx])
            else:
                with torch.autocast("cuda", enabled=DEV == "cuda"):
                    o = net(small(x))
                    loss = crit(o, y)
            if teacher is not None:
                loss = (1 - KD_W) * loss + KD_W * kd(o, x, True)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            scaler.step(opt)
            scaler.update()
            sched.step()
            ema.update(model)
            tot, n = tot + loss.item() * len(y), n + len(y)
        s = scores(plain(ema.module, dl_va), yv)
        history.append({"epoch": ep + 1, "loss": round(tot / n, 4), **s, "minutes": round((time.time() - e0) / 60, 1)})
        print(json.dumps(history[-1]), flush=True)
        if s["accuracy"] + 0.5 * s["balanced_accuracy"] > best:
            best = s["accuracy"] + 0.5 * s["balanced_accuracy"]
            best_state = {k: v.detach().cpu().clone() for k, v in ema.module.state_dict().items()}
    model.load_state_dict(best_state)
    pv, pt = tta(model, dl_va), tta(model, dl_te)
    np.save(f"{OUT}/{TAG}_val.npy", pv)
    np.save(f"{OUT}/{TAG}_test.npy", pt)
    res = {"model": MODEL, "img": IMG, "epochs": EPOCHS, "smoke": SMOKE, "val_tta": scores(pv, yv),
           "test_tta": scores(pt, yt), "history": history, "hours": round((time.time() - t0) / 3600, 2),
           "classes": CLASSES, "preprocess": "centre-crop to square, resize to IMG, ImageNet mean/std"}
    print("RESULT", json.dumps({k: res[k] for k in ("val_tta", "test_tta", "hours")}), flush=True)

    class Soft(nn.Module):
        def __init__(self, m):
            super().__init__()
            self.m = m

        def forward(self, x):
            return self.m(x).softmax(1)
    m = Soft(model.float().cpu().eval())
    if hasattr(timm.layers, "set_layer_config"):
        timm.layers.set_layer_config(exportable=True)
    torch.onnx.export(m, torch.zeros(1, 3, IMG, IMG), f"{OUT}/{TAG}.onnx", input_names=["image"], output_names=["probs"],
                      dynamic_axes={"image": {0: "n"}, "probs": {0: "n"}}, opset_version=17, dynamo=False)
    torch.save(best_state, f"{OUT}/{TAG}.pt")
    json.dump(res, open(f"{OUT}/{TAG}.json", "w"), indent=1)
    print("done", flush=True)


if __name__ == "__main__":
    main()
