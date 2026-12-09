# PyInstaller spec for the backend bundled in the desktop app (one-folder build).
#   cd backend && pyinstaller --noconfirm skinfair-server.spec   ->   backend/dist/skinfair-server/
# Requires: frontend/dist built, models/ (incl. models/clip-vision from scripts/export_clip.py).
from pathlib import Path

from PyInstaller.utils.hooks import collect_all, collect_data_files, collect_submodules, copy_metadata

ROOT = Path(SPECPATH).parent
BACKEND = ROOT / "backend"
ML = ROOT / "ml"

M = ROOT / "models"
# runtime model files only (training checkpoints and intermediate runs stay out of the app)
RUNTIME_MODELS = ["best_model.pth", "ensemble.json", "diffusion_checkpoint.pth", "shap_background.pt",
                  "dino/dino_classifier.pth", "balanced/training_history.json", "screening", "clip-vision",
                  "onnx/effnet.onnx", "onnx/dino_int8.onnx", "onnx/onnx_config.json",
                  "uncertainty.json", "uncertainty_ood.npz", "clip_head.npz", "panderm_head.npz",
                  "detector/best_fp16w.onnx" if (M / "detector" / "best_fp16w.onnx").exists() else "detector/best.onnx", "detector/classes.json", "detector/config.json", "extra_heads"]
# PanDerm (if adopted): its classifier head and the authors' original weights, unchanged (CC BY-NC-ND 4.0: shared
# unmodified, with credit, for non-commercial use), so the app needs no separate download
import json as _json
_pd = _json.loads((M / "ensemble.json").read_text()).get("panderm") if (M / "ensemble.json").exists() else None
if _pd:
    RUNTIME_MODELS += [_pd["file"], _pd["ckpt"]]
datas = [(str(M / f), (Path("models") / f).parent.as_posix() if (M / f).is_file() else f"models/{f}")
         for f in RUNTIME_MODELS if (M / f).exists()]
datas += [
    (str(ROOT / "results"), "results"),
    (str(ROOT / "frontend" / "dist"), "frontend/dist"),
    (str(BACKEND / "alembic"), "alembic"),
    (str(BACKEND / "gallery"), "gallery"),
    (str(BACKEND / "similar"), "similar"),
    (str(BACKEND / "alembic.ini"), "."),
    (str(ML), "ml"),                       # ml modules are imported from ML_DIR at runtime
    (str(ROOT / "sample_images"), "sample_images"),   # showcase data (Admin panel)
]
binaries, hiddenimports = [], []
for pkg in ("onnxruntime", "segno", "torchvision", "timm", "transformers", "safetensors", "pytorch_grad_cam", "shap", "diffusers", "albumentations",
            "uvicorn", "sklearn", "jwt", "email_validator", "slowapi", "alembic", "cv2", "sentencepiece", "huggingface_hub"):
    d, b, h = collect_all(pkg)
    datas += d
    binaries += b
    hiddenimports += h
# transformers may import kernels even on CPU. The package reads its dependency table from disk.
datas += collect_data_files("kernels")
# packages that check their own (or their dependencies') installed metadata at import time
for pkg in ("requests", "tqdm", "regex", "packaging", "filelock", "numpy", "tokenizers", "huggingface-hub", "safetensors",
            "pyyaml", "torch", "torchvision", "transformers", "diffusers", "timm", "pillow", "fastapi", "starlette",
            "pydantic", "uvicorn", "sqlalchemy", "alembic", "scikit-learn", "scipy", "shap", "grad-cam", "anthropic",
            "httpx", "email-validator", "importlib-metadata", "onnxruntime", "segno", "sentencepiece"):
    try:
        datas += copy_metadata(pkg)
    except Exception:  # noqa: BLE001 - optional packages
        pass
hiddenimports += collect_submodules("routers") + collect_submodules("services") + collect_submodules("models")
hiddenimports += ["main", "config", "database", "security", "sanitize", "limiter", "schemas.prediction",
                  "bcrypt", "sqlalchemy.dialects.sqlite", "sqlalchemy.dialects.postgresql", "psycopg2"]
# ml modules (also shipped as data so imports by path work)
hiddenimports += [p.stem for p in ML.glob("*.py")]

a = Analysis(
    [str(BACKEND / "desktop_server.py")],
    pathex=[str(BACKEND), str(ML)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=["tkinter", "matplotlib.tests", "torch.utils.tensorboard", "IPython", "jupyter", "pytest", "celery",
              "redis", "notebook", "triton", "pyarrow", "datasets"],
    noarchive=False,
)
# cleanup: PyTorch's own C++ test programs and test libraries (about 160 MB) are never used by the app
# (checked by starting the built server and loading every model)
_JUNK = ("torch/test/", "torch/include/", "torch/share/cmake/", "torch/lib/libtorchbind_test",
         "torch/lib/libaoti_custom_ops", "torch/lib/libbackend_with_compiler", "torch/lib/libjitbackend_test")
# torch/bin: only torch_shm_manager is needed (PyTorch will not start without it); the rest are test programs
_bin_test = lambda d: d.startswith("torch/bin/") and not d.endswith("torch_shm_manager")
_keep = lambda toc: [e for e in toc if not (e[0].replace("\\", "/").startswith(_JUNK) or _bin_test(e[0].replace("\\", "/")))]
a.binaries, a.datas = _keep(a.binaries), _keep(a.datas)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="skinfair-server", console=True,
          icon=str(ROOT / "desktop" / "build" / "icon.ico"))
coll = COLLECT(exe, a.binaries, a.datas, name="skinfair-server", strip=False, upx=False)
