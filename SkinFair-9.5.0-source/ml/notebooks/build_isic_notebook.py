"""Builds train_isic_colab.ipynb (run: python ml/notebooks/build_isic_notebook.py).

The notebook trains a stronger 7-class classifier on ISIC 2019 (~25,000 dermoscopic images) on a Colab GPU and exports
it in the format SkinFair loads. HAM10000 validation/test images (and every other photo of the same lesions) are
removed from training, so the numbers it reports on those splits are honest. ml/integrate_isic_model.py then adds the
model to the app only if it improves the validation split.
"""
from pathlib import Path

import nbformat as nbf

md, code = nbf.v4.new_markdown_cell, nbf.v4.new_code_cell
cells = [
    md("""# SkinFair: train a more accurate classifier on ISIC 2019

**What this does:** trains EfficientNetV2-S at 384 px on the ISIC 2019 training set (25,331 dermoscopic images,
8 diagnoses mapped onto SkinFair's 7 classes) and exports it for the app.

**Honest evaluation:** ISIC 2019 contains the HAM10000 images. Every image in SkinFair's HAM10000 *validation* and
*test* splits, and every other photo of the same lesions, is removed from training. The best epoch is chosen on the
HAM10000 validation split; the test split is scored **once**, at the end.

**How to run** (about 2–3 hours on a free T4, less on an L4/A100):
1. *Runtime → Change runtime type → GPU* (T4 or better).
2. *Runtime → Run all*. Allow Google Drive access when asked (results are saved there so a disconnect loses nothing).
3. At the end `skinfair_isic_model.zip` downloads (and is in *My Drive/skinfair_isic*).
4. On your computer, in the project folder:
   ```
   python ml/integrate_isic_model.py ~/Downloads/skinfair_isic_model.zip
   ```
   It checks the model and adds it to the app **only if** it improves balanced accuracy on the validation split.

Data: ISIC 2019 Challenge training data (CC-BY-NC). Cite: Tschandl et al. 2018 (HAM10000); Codella et al. 2017;
Combalia et al. 2019 (BCN20000)."""),
    md("## 1. Settings"),
    code("""import os
SMOKE = os.environ.get('SMOKE') == '1'          # tiny CPU run used to test this notebook; leave False on Colab
ARCH = 'tf_efficientnetv2_s.in21k_ft_in1k'      # strong at 384 px and fits a T4; 'convnext_small.fb_in22k_ft_in1k' also works
IMG = 384                                        # training / inference size
EPOCHS = 15
BATCH = 32                                       # lower to 24 if you see 'CUDA out of memory'
LR = 3e-4
WORK = os.environ.get('WORK', '/content/isic')
ISIC_DIR = os.environ.get('ISIC_DIR', '')        # set to use images you already downloaded
HOLDOUT_URL = 'https://raw.githubusercontent.com/NEXxUS-07/Skinfair-ai/main/ml/notebooks/ham10000_holdout.csv'
SAVE_TO_DRIVE = not SMOKE
if SMOKE:
    ARCH, IMG, EPOCHS, BATCH = 'tf_efficientnetv2_b0', 96, 2, 16
CLASSES = ['akiec', 'bcc', 'bkl', 'df', 'mel', 'nv', 'vasc']   # SkinFair's order: do not change
CACHE = max(256, IMG + 32)                                        # same pre-resize as the app (ml/ml_config.py)
print(ARCH, IMG, EPOCHS, 'smoke' if SMOKE else '')"""),
    code("""import subprocess, sys
if not SMOKE:
    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'timm>=1.0', 'onnx', 'onnxruntime', 'scikit-learn', 'opencv-python-headless'], check=True)
import torch
print('GPU:', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'none (CPU)')
if not SMOKE and not torch.cuda.is_available():
    raise SystemExit('Switch on a GPU: Runtime -> Change runtime type -> T4 GPU')
OUT = WORK + '/out'
if SAVE_TO_DRIVE:
    try:
        from google.colab import drive
        drive.mount('/content/drive')
        OUT = '/content/drive/MyDrive/skinfair_isic'
    except Exception as e:
        print('Google Drive not available, saving locally:', e)
os.makedirs(OUT, exist_ok=True); os.makedirs(WORK, exist_ok=True)
print('results go to', OUT)"""),
    md("## 2. Download ISIC 2019 (≈9 GB, 5–10 minutes)"),
    code("""import pathlib, urllib.request, zipfile
BASE = 'https://isic-challenge-data.s3.amazonaws.com/2019/'
def fetch(name):
    dst = pathlib.Path(WORK) / name
    if not dst.exists():
        print('downloading', name)
        subprocess.run(['wget', '-q', '-c', '-O', str(dst), BASE + name], check=True)
    return dst
if not ISIC_DIR:
    z = fetch('ISIC_2019_Training_Input.zip')
    GT = fetch('ISIC_2019_Training_GroundTruth.csv')
    META = fetch('ISIC_2019_Training_Metadata.csv')
    ISIC_DIR = WORK + '/ISIC_2019_Training_Input'
    if not pathlib.Path(ISIC_DIR).exists():
        print('unzipping...')
        with zipfile.ZipFile(z) as f:
            f.extractall(WORK)
else:
    GT, META = pathlib.Path(ISIC_DIR) / 'ISIC_2019_Training_GroundTruth.csv', pathlib.Path(ISIC_DIR) / 'ISIC_2019_Training_Metadata.csv'
holdout_csv = pathlib.Path(WORK) / 'ham10000_holdout.csv'
if not holdout_csv.exists():
    src = os.environ.get('HOLDOUT_CSV')
    if src:
        holdout_csv.write_bytes(pathlib.Path(src).read_bytes())
    else:
        urllib.request.urlretrieve(HOLDOUT_URL, holdout_csv)
print('images:', len(list(pathlib.Path(ISIC_DIR).glob('*.jpg'))))"""),
    md("## 3. Labels, and removing the HAM10000 validation/test lesions from training"),
    code("""import numpy as np, pandas as pd
gt = pd.read_csv(GT)
meta = pd.read_csv(META)
# ISIC 2019 classes -> SkinFair: AK and SCC -> akiec (HAM10000's akiec = actinic keratosis + intraepithelial carcinoma)
MAP = {'MEL': 'mel', 'NV': 'nv', 'BCC': 'bcc', 'AK': 'akiec', 'SCC': 'akiec', 'BKL': 'bkl', 'DF': 'df', 'VASC': 'vasc'}
cols = [c for c in MAP if c in gt.columns]
gt['dx'] = gt[cols].idxmax(axis=1).map(MAP)
gt = gt[gt[cols].max(axis=1) > 0].merge(meta[['image', 'lesion_id']], on='image', how='left')
gt['label'] = gt['dx'].map({c: i for i, c in enumerate(CLASSES)})
gt['group'] = gt['lesion_id'].fillna(gt['image'])           # photos of the same lesion stay together

hold = pd.read_csv(holdout_csv)
bad_ids, bad_lesions = set(hold['image_id']), set(hold['lesion_id'])
is_hold = gt['image'].isin(bad_ids) | gt['lesion_id'].isin(bad_lesions)
train_pool = gt[~is_hold].reset_index(drop=True)
print(f'ISIC 2019 usable: {len(gt)}; removed (HAM10000 val/test lesions): {is_hold.sum()}; training pool: {len(train_pool)}')

# HAM10000 validation / test images (they are inside the ISIC 2019 download) with SkinFair's labels
def ham(split):
    h = hold[hold['split'] == split]
    h = h[h['image_id'].map(lambda i: (pathlib.Path(ISIC_DIR) / f'{i}.jpg').exists())]
    return pd.DataFrame({'image': h['image_id'], 'label': h['dx'].map({c: i for i, c in enumerate(CLASSES)})}).reset_index(drop=True)
ham_val, ham_test = ham('val'), ham('test')
print('HAM10000 val', len(ham_val), 'test', len(ham_test))
assert not set(ham_val['image']) & set(train_pool['image']) and not set(ham_test['image']) & set(train_pool['image'])
print(train_pool['dx'].value_counts())"""),
    code("""# a small internal validation split (by lesion) for monitoring; model selection uses HAM10000 val
from sklearn.model_selection import StratifiedGroupKFold
k = 12 if not SMOKE else 3
tr_idx, iv_idx = next(StratifiedGroupKFold(n_splits=k, shuffle=True, random_state=7).split(train_pool, train_pool['label'], train_pool['group']))
train_df, inval_df = train_pool.iloc[tr_idx].reset_index(drop=True), train_pool.iloc[iv_idx].reset_index(drop=True)
print('train', len(train_df), 'internal val', len(inval_df))"""),
    md("## 4. Pre-resize every image once (same way as the app), so training is fast"),
    code("""from PIL import Image
from concurrent.futures import ThreadPoolExecutor
RES = pathlib.Path(WORK) / f'r{CACHE}'
RES.mkdir(exist_ok=True)
def shrink(i):
    dst = RES / f'{i}.jpg'
    if not dst.exists():
        Image.open(pathlib.Path(ISIC_DIR) / f'{i}.jpg').convert('RGB').resize((CACHE, CACHE), Image.BICUBIC).save(dst, quality=95)
need = pd.concat([train_df['image'], inval_df['image'], ham_val['image'], ham_test['image']]).unique()
with ThreadPoolExecutor(os.cpu_count() * 2) as ex:
    list(ex.map(shrink, need))
print('ready:', len(need))"""),
    md("## 5. Train"),
    code("""import math, time, json, timm, torch.nn as nn
from torch.utils.data import Dataset, DataLoader
from torchvision.transforms import v2 as T
from sklearn.metrics import balanced_accuracy_score, accuracy_score, f1_score, roc_auc_score
dev = 'cuda' if torch.cuda.is_available() else 'cpu'
MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)
train_tf = T.Compose([T.ToImage(), T.RandomResizedCrop(IMG, scale=(0.5, 1.0), antialias=True), T.RandomHorizontalFlip(), T.RandomVerticalFlip(),
                      T.RandomApply([T.RandomRotation(180)], p=0.5), T.ColorJitter(0.2, 0.2, 0.2, 0.03),
                      T.ToDtype(torch.float32, scale=True), T.Normalize(MEAN, STD)])
import cv2
def eval_tf(img):
    # exactly the app's preprocessing (ml/dataset.py eval_transform): OpenCV bilinear resize, ImageNet normalisation
    a = cv2.resize(np.asarray(img), (IMG, IMG), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255.0
    a = (a - np.array(MEAN, np.float32)) / np.array(STD, np.float32)
    return torch.from_numpy(a.transpose(2, 0, 1).copy())
class DS(Dataset):
    def __init__(s, df, tf, original=False): s.df, s.tf, s.original = df, tf, original
    def __len__(s): return len(s.df)
    def __getitem__(s, i):
        r = s.df.iloc[i]
        if s.original:   # final scoring: the original file, resized exactly like the app does
            img = Image.open(pathlib.Path(ISIC_DIR) / f"{r['image']}.jpg").convert('RGB').resize((CACHE, CACHE), Image.BICUBIC)
        else:            # training: the pre-resized copy (fast)
            img = Image.open(RES / f"{r['image']}.jpg").convert('RGB')
        return s.tf(img), int(r['label'])
nw = min(8, os.cpu_count())
dl_train = DataLoader(DS(train_df, train_tf), BATCH, shuffle=True, num_workers=nw, drop_last=True, pin_memory=True, persistent_workers=nw > 0)
def loader(df, original=False): return DataLoader(DS(df, eval_tf, original), BATCH, num_workers=nw)

model = timm.create_model(ARCH, pretrained=True, num_classes=7, drop_rate=0.3, drop_path_rate=0.2).to(dev)
ema = timm.utils.ModelEmaV3(model, decay=0.999 if not SMOKE else 0.9)
counts = np.bincount(train_df['label'], minlength=7)
w = torch.tensor((counts.sum() / np.maximum(counts, 1)) ** 0.5, dtype=torch.float32)   # sqrt inverse frequency
crit = nn.CrossEntropyLoss(weight=(w / w.mean()).to(dev), label_smoothing=0.1)
opt = torch.optim.AdamW(model.parameters(), lr=LR, weight_decay=0.05)
steps = EPOCHS * len(dl_train); warm = len(dl_train)
sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1, (s + 1) / warm) * 0.5 * (1 + math.cos(math.pi * min(1, s / steps))))
scaler = torch.amp.GradScaler(enabled=dev == 'cuda')

@torch.no_grad()
def predict(m, df, original=False):
    \"\"\"Probabilities with the same 4-view test-time augmentation the app uses (identity, h-flip, v-flip, both).\"\"\"
    m.eval(); out = []
    for x, _ in loader(df, original):
        x = x.to(dev)
        with torch.autocast(dev, enabled=dev == 'cuda'):
            v = torch.cat([x, x.flip(3), x.flip(2), x.flip(2).flip(3)])
            p = m(v).float().softmax(1).view(4, len(x), 7).mean(0)
        out.append(p.cpu().numpy())
    return np.concatenate(out)
def scores(p, y):
    y = np.asarray(y); d = {'acc': accuracy_score(y, p.argmax(1)), 'bal_acc': balanced_accuracy_score(y, p.argmax(1)),
                            'macro_f1': f1_score(y, p.argmax(1), average='macro')}
    try: d['macro_auc'] = roc_auc_score(y, p, multi_class='ovr', labels=list(range(7)))
    except ValueError: pass
    d['recall'] = {c: float((p.argmax(1)[y == i] == i).mean()) if (y == i).any() else None for i, c in enumerate(CLASSES)}
    return {k: (round(float(v), 4) if isinstance(v, (float, np.floating)) else v) for k, v in d.items()}

best, log = -1, []
for ep in range(EPOCHS):
    model.train(); t0 = time.time(); tot = 0
    for x, y in dl_train:
        x, y = x.to(dev, non_blocking=True), y.to(dev, non_blocking=True)
        with torch.autocast(dev, enabled=dev == 'cuda'):
            loss = crit(model(x), y)
        opt.zero_grad(set_to_none=True); scaler.scale(loss).backward(); scaler.unscale_(opt)
        nn.utils.clip_grad_norm_(model.parameters(), 2.0); scaler.step(opt); scaler.update(); sched.step(); ema.update(model)
        tot += loss.item()
    v = scores(predict(ema.module, ham_val), ham_val['label'])
    log.append({'epoch': ep + 1, 'loss': tot / len(dl_train), 'ham_val': v, 'minutes': (time.time() - t0) / 60})
    print(f"epoch {ep+1}/{EPOCHS} loss {tot/len(dl_train):.3f}  HAM val bal-acc {v['bal_acc']:.4f} acc {v['acc']:.4f}  ({(time.time()-t0)/60:.1f} min)")
    if v['bal_acc'] > best:
        best = v['bal_acc']; torch.save(ema.module.state_dict(), f'{OUT}/best.pth'); print('   saved (best so far on HAM10000 val)')
json.dump(log, open(f'{OUT}/training_log.json', 'w'), indent=1)"""),
    md("## 6. Final scores: chosen on validation, test scored once"),
    code("""model.load_state_dict(torch.load(f'{OUT}/best.pth', map_location=dev)); model.eval()
p_val, p_test, p_in = predict(model, ham_val, True), predict(model, ham_test, True), predict(model, inval_df)
report = {'arch': ARCH, 'img_size': IMG, 'epochs': EPOCHS, 'train_images': len(train_df),
          'removed_ham10000_holdout_images': int(is_hold.sum()),
          'ham_val': scores(p_val, ham_val['label']), 'ham_test': scores(p_test, ham_test['label']),
          'isic_internal_val': scores(p_in, inval_df['label'])}
print(json.dumps({k: report[k] for k in ('ham_val', 'ham_test')}, indent=1))
print('For comparison, the app today: HAM10000 test accuracy 0.860, balanced accuracy 0.726 (ensemble, 224 px).')
np.save(f'{OUT}/ham_val_probs.npy', p_val); np.save(f'{OUT}/ham_test_probs.npy', p_test)
ham_val[['image']].to_csv(f'{OUT}/ham_val_ids.csv', index=False); ham_test[['image']].to_csv(f'{OUT}/ham_test_ids.csv', index=False)"""),
    md("## 7. Export for SkinFair (ONNX) and download"),
    code("""import onnxruntime as ort
m = model.float().cpu().eval()
dummy = torch.randn(2, 3, IMG, IMG)
torch.onnx.export(m, dummy, f'{OUT}/isic_model.onnx', input_names=['input'], output_names=['logits'],
                  dynamic_axes={'input': {0: 'batch'}, 'logits': {0: 'batch'}}, opset_version=17, dynamo=False)
s = ort.InferenceSession(f'{OUT}/isic_model.onnx', providers=['CPUExecutionProvider'])
diff = float(np.abs(s.run(None, {'input': dummy.numpy()})[0] - m(dummy).detach().numpy()).max())
print('ONNX vs PyTorch max difference:', diff); assert diff < 1e-3
report.update({'file': 'isic_model.onnx', 'classes': CLASSES, 'mean': MEAN, 'std': STD, 'cache_size': CACHE,
               'onnx_check_max_diff': diff, 'input': 'RGB, resized to cache_size (bicubic) then img_size, ImageNet-normalised'})
json.dump(report, open(f'{OUT}/isic_model.json', 'w'), indent=1)
import shutil
pkg = pathlib.Path(WORK) / 'skinfair_isic_model'
pkg.mkdir(exist_ok=True)
for f in ('isic_model.onnx', 'isic_model.json', 'ham_val_probs.npy', 'ham_test_probs.npy', 'ham_val_ids.csv', 'ham_test_ids.csv', 'training_log.json'):
    shutil.copy(f'{OUT}/{f}', pkg / f)
zp = shutil.make_archive(str(pathlib.Path(OUT) / 'skinfair_isic_model'), 'zip', pkg)
print('package:', zp)
if not SMOKE:
    try:
        from google.colab import files
        files.download(zp)
    except Exception as e:
        print('Download it from Google Drive (My Drive/skinfair_isic):', e)"""),
    md("""## Next step (on your computer)

```
python ml/integrate_isic_model.py ~/Downloads/skinfair_isic_model.zip
```

The script checks the file, measures the app's current ensemble and the new model on the HAM10000 **validation**
split, picks the mixing weight there, and adds the model to the app only if balanced accuracy improves. It then
reports the test split once. Restart SkinFair afterwards."""),
]
nb = nbf.v4.new_notebook(cells=cells, metadata={
    "accelerator": "GPU", "colab": {"gpuType": "T4", "provenance": []},
    "kernelspec": {"display_name": "Python 3", "name": "python3"}, "language_info": {"name": "python"}})
out = Path(__file__).with_name("train_isic_colab.ipynb")
nbf.write(nb, out)
print("wrote", out)
