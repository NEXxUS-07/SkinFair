"""Prompt 5B — singleton that loads the classifier + XAI + diffusion models once.

    svc = MLService.instance()
    svc.predict(img) -> {predicted_class, confidence, all_class_scores, processing_time_ms}
    svc.explain(img) -> {gradcam_url, shap_url, top_regions}
    svc.generate("df", 8) -> [urls]
"""
from __future__ import annotations

import logging
import sys
import threading
import time
import uuid
from pathlib import Path

from PIL import Image

from config import settings

if str(settings.ML_DIR) not in sys.path:
    sys.path.insert(0, str(settings.ML_DIR))

log = logging.getLogger("skinfair.ml")

CLASS_INFO = {
    "akiec": ("Actinic keratoses / Bowen's disease", "medium",
              "Pre-cancerous scaly patch caused by sun damage; can progress to squamous cell carcinoma."),
    "bcc": ("Basal cell carcinoma", "high",
            "Most common skin cancer; grows slowly and rarely spreads but needs treatment."),
    "bkl": ("Benign keratosis-like lesion", "low",
            "Non-cancerous growth (seborrhoeic keratosis, solar lentigo, lichen-planus like keratosis)."),
    "df": ("Dermatofibroma", "low", "Benign firm nodule of fibrous tissue, usually on the legs."),
    "mel": ("Melanoma", "high", "High-risk malignant skin lesion — early specialist review is strongly advised."),
    "nv": ("Melanocytic nevus", "low", "Common benign mole made of pigment-producing cells."),
    "vasc": ("Vascular lesion", "low", "Blood-vessel lesion such as cherry angioma, angiokeratoma or haemorrhage."),
}


def prob_range(p, opinions, i: int, min_width: float = 0.05) -> list[float]:
    """How sure the AI is, as a range instead of one number: the combined probability of condition i plus and minus
    the spread of the individual models' own probabilities for it (their standard deviation), at least 5 points
    wide, within 0-100 %, rounded to whole per cent. One model only: the combined value +/- 2.5 points."""
    import numpy as np
    c = float(p[i])
    vals = [float(o[i]) for o in opinions if o is not None]
    spread = float(np.std(vals)) if len(vals) > 1 else 0.0
    half = max(spread, min_width / 2)
    lo, hi = max(0.0, c - half), min(1.0, c + half)
    if hi - lo < min_width - 1e-9:  # cut at 0 % or 100 %: keep the width, shift the window inwards
        lo, hi = (0.0, min_width) if c - half < 0.0 else (1.0 - min_width, 1.0)
    return [round(lo, 2), round(hi, 2)]


def decision_order(p, classes, melanoma_threshold: float | None = None):
    """Classes from most to least likely, except that melanoma goes first when its probability reaches the
    melanoma threshold (ml/tune_melanoma.py): a missed melanoma costs far more than an extra referral."""
    import numpy as np

    order = [int(i) for i in np.argsort(-np.asarray(p))]
    if melanoma_threshold is not None and "mel" in classes:
        m = list(classes).index("mel")
        if float(p[m]) >= melanoma_threshold and order[0] != m:
            order.remove(m)
            order.insert(0, m)
    return order


RISK = {"mel": "high", "bcc": "high", "akiec": "medium", "bkl": "low", "df": "low", "nv": "low", "vasc": "low"}


def second_opinion(a, b, classes, melanoma_threshold=None, names=("AI 1", "AI 2")) -> dict:
    """10.0: the two different AIs' own answers, each decided with the same rule as the combined answer (melanoma
    first when it reaches the threshold), and whether they agree. Disagreeing on the risk level is what matters:
    two benign types count as agreeing on the risk ("partly"); different risk levels mean "see a doctor"."""
    import numpy as np

    if b is None:
        return {}
    out = []
    for name, q in zip(names, (a, b)):
        q = np.asarray(q, dtype=np.float64)
        o = decision_order(q, classes, melanoma_threshold)
        out.append({"model": name, "predicted_class": classes[o[0]], "confidence": round(float(q[o[0]]), 4),
                    "risk": RISK.get(classes[o[0]], "low"),
                    "top_3": [{"class": classes[i], "probability": round(float(q[i]), 4)} for i in o[:3]]})
    same = out[0]["predicted_class"] == out[1]["predicted_class"]
    same_risk = out[0]["risk"] == out[1]["risk"]
    agree = "yes" if same else ("partly" if same_risk else "no")
    return {"opinions": out, "models_agree": agree}


class MLServiceError(Exception):
    """Base error of the ML service."""


class ModelNotReadyError(MLServiceError):
    pass


class InvalidImageError(MLServiceError):
    pass


class MLService:
    _instance: MLService | None = None
    _lock = threading.Lock()

    def __init__(self) -> None:
        self.device = "cpu"
        self.explainer = None
        self.diffusion = None
        self.diffusion_info: dict = {}
        self.screener = None
        self.ensemble: list = []        # extra (model, weight) members averaged with the main model
        self.main_weight = 1.0
        self.melanoma_threshold: float | None = None   # models/ensemble.json "melanoma_threshold" (ml/tune_melanoma.py)
        self.temperature = 1.0          # confidence calibration (fitted on the validation split)
        self.ensemble_info: dict = {}
        self.error: str | None = None
        self.onnx: dict | None = None    # ONNX Runtime models (faster); PyTorch is the fallback
        self.uncertainty = None          # "not sure" detector (ml/uncertainty.py)
        self.clip_head = None             # (W, b, weight) when models/ensemble.json has "clip_head"
        self.panderm = None               # PanDerm encoder + head when adopted and its weights are installed
        self.panderm_cfg: dict | None = None
        self._loaded = threading.Event()  # set when load() has finished (models may load in the background)
        self._loading = False
        self._infer_lock = threading.Lock()  # Grad-CAM hooks are not re-entrant

    @classmethod
    def instance(cls) -> MLService:
        with cls._lock:
            if cls._instance is None:
                cls._instance = cls()
            return cls._instance

    # ----------------------------------------------------------- lifecycle
    def load(self) -> None:
        self._loading = True
        try:
            self._load()
            log.info("ready: %s", self.status())
        finally:
            self._loaded.set()
        if settings.ENV != "test":
            threading.Thread(target=self._warm_first_request, name="model-warmup", daemon=True).start()
            # 9.10: a failed first load (memory or disk busy right after start-up) is retried by itself, twice
            if not self.is_ready() and getattr(self, "_auto_retries", 0) < 2:
                self._auto_retries = getattr(self, "_auto_retries", 0) + 1
                log.warning("models did not load (%s): trying again in 15 s (%d/2)", self.error, self._auto_retries)
                threading.Timer(15, self.reload_in_background).start()

    def load_in_background(self) -> threading.Thread:
        """Start loading the models without blocking start-up: the app answers at once and the first analysis
        waits for the models (a few seconds) instead of the whole server."""
        self._loading = True
        t = threading.Thread(target=self.load, name="model-loader", daemon=True)
        t.start()
        return t

    def loading(self) -> bool:
        return self._loading and not self._loaded.is_set()

    def wait_ready(self, timeout: float = 180) -> bool:
        if self._loading and not self._loaded.is_set():
            self._loaded.wait(timeout)
        if not self.is_ready() and self._loaded.is_set() and settings.ENV != "test" \
                and time.time() - getattr(self, "_last_reload", 0) > 60:
            # the models failed to load (e.g. memory was short at start-up): try again instead of staying broken
            # until the app is restarted
            log.warning("models not ready (%s): loading them again", self.error)
            self.reload_in_background()
            self._loaded.wait(timeout)
        return self.is_ready()

    # ---- self-repair: an analysis that fails for an unexpected reason must not leave the engine broken
    _failures = 0

    def note_ok(self) -> None:
        self._failures = 0

    def note_failure(self, where: str) -> None:
        """Called with the exception being handled. After two failures in a row the models are loaded again in the
        background; meanwhile requests wait for them (no restart of the app needed)."""
        log.exception("analysis failed in %s", where)
        self._failures += 1
        if self._failures >= 2 and not self.loading() and time.time() - getattr(self, "_last_reload", 0) > 60:
            log.warning("%d analyses failed in a row: loading the models again", self._failures)
            self.reload_in_background()

    def reload_in_background(self) -> None:
        self._last_reload = time.time()
        self._failures = 0
        self.error = None
        self._loaded.clear()
        self.load_in_background()

    def _load(self) -> None:
        import torch

        torch.set_num_threads(settings.TORCH_THREADS)
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        t = time.time()
        try:
            from explainer import Explainer

            self.explainer = Explainer(settings.MODELS_DIR / settings.CLASSIFIER_CKPT, self.device,
                                       shap_samples=settings.SHAP_SAMPLES)
            log.info("classifier loaded on %s in %.1fs", self.device, time.time() - t)
            self._load_ensemble()
            self._load_panderm()
            self._load_onnx()
        except Exception as e:  # noqa: BLE001
            self.error = f"classifier: {e}"
            log.exception("could not load classifier")
        try:
            from diffusion_model import load_checkpoint

            ck = settings.MODELS_DIR / settings.DIFFUSION_CKPT
            self.diffusion = load_checkpoint(ck, self.device)
            raw = torch.load(ck, map_location="cpu", weights_only=False)
            self.diffusion_info = {"epoch": raw.get("epoch"), "img_size": raw.get("img_size")}
            log.info("diffusion model loaded (%s)", self.diffusion_info)
        except Exception as e:  # noqa: BLE001
            log.exception("could not load diffusion model")
            self.error = (self.error + "; " if self.error else "") + f"diffusion: {e}"

        try:
            from skin_screening import CKPT as SCREEN_CKPT, SkinScreener

            ck = settings.MODELS_DIR / "screening" / SCREEN_CKPT.name
            if ck.exists():
                self.screener = SkinScreener(ck, self.device)
                if self.onnx and self.onnx.get("clip"):
                    self.screener.enc.ort = self.onnx["clip"]
                log.info("skin screening (image-type gate + 24 skin conditions) loaded")
        except Exception:  # noqa: BLE001
            log.exception("could not load skin screener (uploads will not be screened)")
        try:
            from uncertainty import Uncertainty

            self.uncertainty = Uncertainty.load(settings.MODELS_DIR)
            log.info("uncertainty detector %s", "loaded" if self.uncertainty else "not calibrated (skipped)")
        except Exception:  # noqa: BLE001
            log.exception("could not load the uncertainty detector")
        self._warmup()

    def set_onnx(self, enabled: bool) -> str:
        """Admin console switch: use ONNX Runtime (faster) or PyTorch for inference. Returns the active runtime."""
        if not enabled and self.onnx:
            self._onnx_parked, self.onnx = self.onnx, None
        elif enabled and not self.onnx:
            self.onnx = getattr(self, "_onnx_parked", None)
            if self.onnx is None:
                self._load_onnx(force=True)
        return self.status()["runtime"]

    def _load_onnx(self, force: bool = False) -> None:
        if self.device != "cpu":
            return  # on a GPU the PyTorch models are faster
        if not force:
            try:
                from services.settings_service import get
                if not get("onnx").get("enabled", True):
                    log.info("ONNX Runtime turned off in the admin console; using PyTorch")
                    return
            except Exception:  # noqa: BLE001
                pass
        try:
            import onnx_runtime

            self.onnx = onnx_runtime.load(settings.MODELS_DIR, settings.TORCH_THREADS)
            if self.onnx:
                log.info("ONNX Runtime inference: %s", self.onnx["config"].get("variant"))
        except Exception:  # noqa: BLE001
            self.onnx = None
            log.exception("ONNX models could not be loaded; using PyTorch")

    def _warmup(self) -> None:
        """Run the single-view and TTA paths once so CPU kernels are built at startup, not on the first request."""
        if self.explainer is None:
            return
        t = time.time()
        try:
            dummy = Image.new("RGB", (256, 256), (180, 120, 100))
            with self._infer_lock:
                self._probs(dummy, tta=False)
                self._probs(dummy, tta=True)
            if self.screener is not None:   # skin-photo path too: new skin head, DINOv2 and the pointer windows
                import numpy as _np
                import torch as _torch
                sc = self.screener
                out = sc.route(dummy, locate=False)
                if getattr(sc, "v2", None) is not None and out.get("_embedding") is not None:
                    sc._v2_probs(dummy, _torch.as_tensor(_np.asarray(out["_embedding"]))[None])
                if sc.skin_mlp is not None:
                    sc.locate(dummy, 0)
        except Exception:  # noqa: BLE001
            log.exception("skin-photo warm-up failed")
        log.info("warm-up done in %.1fs", time.time() - t)

    def _warm_first_request(self) -> None:
        """After loading: run one full analysis path (ensemble, uncertainty, Grad-CAM) on a dummy image, so the
        user's first analysis is as fast as the next ones. Runs in the background; nothing is kept."""
        if not self.is_ready() or self.explainer is None:
            return
        t = time.time()
        try:
            dummy = Image.new("RGB", (256, 256), (180, 120, 100))
            self.predict(dummy)
            self.explain(dummy, "nv", stem="_warmup")
            for f in (settings.STATIC_DIR / "explanations").glob("_warmup_*"):
                f.unlink(missing_ok=True)
            log.info("first-request warm-up done in %.1fs", time.time() - t)
        except Exception:  # noqa: BLE001
            log.debug("first-request warm-up skipped", exc_info=True)

    def _load_ensemble(self) -> None:
        """models/ensemble.json: {"main_weight": w, "members": [{"ckpt": "...", "weight": w}], "temperature": T}"""
        import json

        cfg_path = settings.MODELS_DIR / "ensemble.json"
        if not cfg_path.exists():
            return
        from classifier import load_classifier

        cfg = json.loads(cfg_path.read_text())
        self.main_weight = float(cfg.get("main_weight", 1.0))
        self.temperature = float(cfg.get("temperature", 1.0))
        mt = cfg.get("melanoma_threshold")
        self.melanoma_threshold = float(mt) if mt is not None else None
        for m in cfg.get("members", []):
            if m.get("type") == "dino":  # frozen DINOv2 ViT-S/14 + MLP head (ml/train_dino_head.py)
                from train_dino_head import load_dino
                model = load_dino(settings.MODELS_DIR / m["ckpt"], self.device)
            else:
                model, _ = load_classifier(settings.MODELS_DIR / m["ckpt"], self.device)
            self.ensemble.append((model, float(m["weight"])))
        ch = cfg.get("clip_head")   # logistic head on the CLIP embedding (ml/train_clip_head.py), only if adopted
        if ch and (settings.MODELS_DIR / ch["file"]).exists():
            import numpy as np
            z = np.load(settings.MODELS_DIR / ch["file"])
            self.clip_head = (z["W"], z["b"], float(ch["weight"]))
        self.ensemble_info = {**cfg, "n_models": 1 + len(self.ensemble) + (1 if self.clip_head else 0)}
        log.info("ensemble: %d models, temperature %.2f", 1 + len(self.ensemble), self.temperature)

    def _probs(self, img: Image.Image, tta: bool = True):
        """Ensemble-averaged, temperature-calibrated class probabilities (numpy, len 7)."""
        return self._probs_detail(img, tta)[0]

    def _probs_detail(self, img: Image.Image, tta: bool = True):
        """(ensemble probabilities, main-model probabilities, first member's probabilities or None)."""
        import numpy as np

        from classifier import preprocess

        if self.onnx:
            x = preprocess(img, self.explainer.size).numpy()
            main = self.onnx["main"].probs(x, tta)
            member = self.onnx["member"].probs(x, tta) if self.onnx.get("member") and self.ensemble and _switch("dino") else None
            w_m = self.ensemble[0][1] if member is not None else 0.0
            p = (main * self.main_weight + (member * w_m if member is not None else 0)) / (self.main_weight + w_m)
            outs, replaced = [], False
            for model, size, w_x, crop in self.onnx.get("extra") or []:   # e.g. the 9.10 ConvNeXt + DINOv2 models
                replaced = replaced or w_x >= 0.99
                if crop:
                    w, h = img.size
                    k = min(w, h)
                    xs = preprocess(img.crop(((w - k) // 2, (h - k) // 2, (w - k) // 2 + k, (h - k) // 2 + k)), size).numpy()
                else:
                    xs = x if size == self.explainer.size else preprocess(img, size).numpy()
                q = model.probs(xs, tta)
                outs.append(q)
                p = p * (1 - w_x) + q * w_x
            if replaced and len(outs) >= 2:
                # 9.11: the extras replaced the old pair, so "do the models agree" and the range use the new pair
                main, member = outs[0], outs[1]
            if self.temperature != 1.0:
                z = np.log(np.clip(p, 1e-8, 1)) / self.temperature
                p = np.exp(z - z.max()) / np.exp(z - z.max()).sum()
            return p, main, member
        import torch

        from classifier import predict_tta

        x = preprocess(img, self.explainer.size).to(self.device)
        @torch.no_grad()
        def single(m, v):
            return m(v).float().softmax(-1)

        run = predict_tta if tta else single
        main = run(self.explainer.model, x)[0]
        p = main * self.main_weight
        member = None
        members = self.ensemble if _switch("dino") else []
        for model, w in members:
            pm = run(model, x)[0]
            member = pm if member is None else member
            p = p + pm * w
        p = p / (self.main_weight + sum(w for _, w in members))
        if self.temperature != 1.0:
            p = torch.softmax(torch.log(p.clamp_min(1e-8)) / self.temperature, -1)
        return p.cpu().numpy(), main.cpu().numpy(), (member.cpu().numpy() if member is not None else None)

    def screen(self, img: Image.Image, locate: bool = True, deep: bool = False) -> dict | None:
        """Image-type gate (dermoscopic / skin photo / not skin) + skin-condition prediction and, for skin photos,
        where on the photo the condition is (pointer, area, spots). The live camera skips the pointer (speed)."""
        self.wait_ready()
        if self.screener is None:
            return None
        t = time.perf_counter()
        with self._infer_lock:
            out = self.screener.route(img, locate=locate, deep=deep)
        loc = out.get("location")
        if loc is not None and loc.get("condition") == "Acne and Rosacea":
            # spot finder (RF-DETR, trained on clinical photos) boxes each pimple: added to the pointer's spots
            try:
                from services import lesion_detector, model_registry
                if lesion_detector.available() and model_registry.switch_on("spot_finder"):
                    loc["boxes"] = [d for d in lesion_detector.detect(img, min_score=0.3, max_boxes=12) if d["label"] == "acne"]
                    if loc["boxes"]:   # point at the clearest pimple
                        b = loc["boxes"][0]["box"]
                        loc["point"] = [round((b[0] + b[2]) / 2, 4), round((b[1] + b[3]) / 2, 4)]
            except Exception:  # noqa: BLE001
                log.exception("spot finder failed")
        out["processing_time_ms"] = int((time.perf_counter() - t) * 1000)
        log.info("screen -> %s (%d ms)", out["image_type"], out["processing_time_ms"])
        return out

    def extra_available(self, name: str) -> bool:
        return self.screener is not None and self.screener.extra_available(name)

    def extra_check(self, img: Image.Image, name: str) -> dict:
        """9.8 hair & scalp (name="scalp") or wound type and severity (name="wound") on the screener's features."""
        if not self.wait_ready() or self.screener is None:
            raise ModelNotReadyError(self.error or "model not loaded")
        if not self.screener.extra_available(name):
            raise ModelNotReadyError(f"{name} model not installed")
        t = time.perf_counter()
        with self._infer_lock:
            out = self.screener.extra(img, name)
            gate = self.screener.route(img, locate=False)
        out["image_type"] = gate.get("image_type")
        out["processing_time_ms"] = int((time.perf_counter() - t) * 1000)
        return out

    def is_ready(self) -> bool:
        return self.explainer is not None

    # ----------------------------------------------------------- PanDerm (optional ensemble member)
    def panderm_paths(self) -> list:
        """Where the adopted PanDerm weights may be: bundled with the app, or downloaded into the data folder."""
        from panderm import CKPT_NAME
        name = ((self.panderm_cfg or {}).get("ckpt") or f"panderm/{CKPT_NAME}").split("/")[-1]
        return [settings.MODELS_DIR / "panderm" / name, settings.DATA_DIR / "models" / "panderm" / name]

    def panderm_ckpt(self):
        return next((p for p in self.panderm_paths() if p.is_file() and p.stat().st_size > 300_000_000), None)

    def _load_panderm(self) -> None:
        """PanDerm (CC BY-NC-ND 4.0) joins the ensemble only if ml/train_panderm_head.py adopted it (models/ensemble.json
        "panderm") and its unmodified weights are installed (they are downloaded from the authors, not bundled)."""
        import json

        import numpy as np
        self.panderm = None
        cfg_path = settings.MODELS_DIR / "ensemble.json"
        cfg = json.loads(cfg_path.read_text()).get("panderm") if cfg_path.exists() else None
        self.panderm_cfg = cfg
        if not cfg or not (settings.MODELS_DIR / cfg["file"]).exists():
            return
        ck = self.panderm_ckpt()
        if ck is None:
            log.info("PanDerm adopted but its weights are not installed (Admin console > AI models)")
            return
        try:
            from panderm import PanDerm
            z = np.load(settings.MODELS_DIR / cfg["file"])
            enc = PanDerm(ck, self.device)
            self.panderm = {"enc": enc, "W": z["W"], "b": z["b"], "mean": z["mean"], "scale": z["scale"],
                            "sl": slice(int(z["start"]), int(z["stop"])), "weight": float(cfg["weight"])}
            log.info("PanDerm loaded (ensemble weight %.2f)", self.panderm["weight"])
        except Exception:  # noqa: BLE001
            log.exception("could not load PanDerm; analysing without it")

    def _panderm_probs(self, img: Image.Image):
        import numpy as np
        pd = self.panderm
        f = pd["enc"].features([img])[0][pd["sl"]]
        z = ((f - pd["mean"]) / pd["scale"]) @ pd["W"].T + pd["b"]
        q = np.exp(z - z.max())
        return q / q.sum()

    def reload_panderm(self) -> bool:
        with self._infer_lock:
            self._load_panderm()
        return self.panderm is not None

    def status(self) -> dict:
        return {"classifier": self.explainer is not None, "diffusion": self.diffusion is not None,
                "screening": self.screener is not None, "ensemble": self.ensemble_info or None,
                "device": self.device, "error": self.error, "diffusion_info": self.diffusion_info,
                "runtime": f"onnx ({self.onnx['config'].get('variant')})" if self.onnx else "pytorch",
                "uncertainty": self.uncertainty is not None, "panderm": self.panderm is not None,
                "medsiglip": _medsiglip_on()}

    # ----------------------------------------------------------- inference
    @staticmethod
    def open_image(data: bytes) -> Image.Image:
        import io

        try:
            img = Image.open(io.BytesIO(data))
            img.load()
            return img.convert("RGB")
        except Exception as e:  # noqa: BLE001
            raise InvalidImageError("file is not a valid image") from e

    def _assess(self, img: Image.Image, p, main, member, embedding=None) -> dict | None:
        if self.uncertainty is None:
            return None
        try:
            if embedding is None and self.screener is not None and self.uncertainty.means is not None:
                with self._infer_lock:
                    embedding = self.screener.embed(img).numpy()[0]
            return self.uncertainty.assess(img, p, main, member, embedding)
        except Exception:  # noqa: BLE001 - never block a prediction on the uncertainty check
            log.exception("uncertainty check failed")
            return None

    def _pair_names(self) -> tuple[str, str]:
        """Names of the two models compared in the second opinion (the 9.10+ pair, or the older pair)."""
        extra = (self.onnx or {}).get("extra") or [] if self.onnx else []
        if len(extra) >= 2 and any(x[2] >= 0.99 for x in extra):
            return ("ConvNeXt (image network)", "DINOv2 (vision transformer)")
        return ("EfficientNet (image network)", "DINOv2 (vision transformer)")

    def predict(self, img: Image.Image, embedding=None) -> dict:
        if not self.wait_ready():
            raise ModelNotReadyError(self.error or "model not loaded")
        import numpy as np

        import ml_config

        t = time.perf_counter()
        with self._infer_lock:
            p, main, member = self._probs_detail(img, tta=True)
            # each model's own opinion, for the probability range shown to the user ("60-75 % likely")
            opinions = [np.asarray(main, dtype=np.float64)] + ([np.asarray(member, dtype=np.float64)] if member is not None else [])
            if self.clip_head and self.clip_head[2] > 0 and self.screener is not None and _switch("clip"):
                W, b, w = self.clip_head
                e = embedding if embedding is not None else self.screener.embed(img).numpy()[0]
                z = np.asarray(e, dtype=np.float32) @ W.T + b
                q = np.exp(z - z.max()); q /= q.sum()
                p = p * (1 - w) + q * w
                opinions.append(q.astype(np.float64))
            if self.panderm and _switch("panderm"):
                try:
                    w = self.panderm["weight"]
                    pp = self._panderm_probs(img)
                    opinions.append(np.asarray(pp, dtype=np.float64))
                    p = p * (1 - w) + pp * w
                except Exception:  # noqa: BLE001 - never fail an analysis because of an optional member
                    log.exception("PanDerm inference failed")
            # extra image-and-text models (AI models page, e.g. MedSigLIP): join only with the share an administrator chose
            try:
                from services import model_registry
                mix = {k: w for k, w in model_registry.shares().items() if w > 0}
                if mix:
                    extra = np.zeros_like(p)
                    for key, wm in mix.items():
                        z = model_registry.classify(key, img)["probs"]
                        extra += np.asarray([z[c] for c in ml_config.CLASSES], dtype=np.float32) * wm
                    p = p * (1 - sum(mix.values())) + extra
            except Exception:  # noqa: BLE001
                log.exception("extra model inference failed")
        C = ml_config.CLASSES
        order = decision_order(p, C, self.melanoma_threshold)
        res = {"predicted_class": C[order[0]], "confidence": float(p[order[0]]),
               "confidence_range": prob_range(p, opinions, int(order[0])),
               "all_class_scores": {c: float(p[i]) for i, c in enumerate(C)},
               "top_3_classes": [{"class": C[i], "probability": float(p[i]), "range": prob_range(p, opinions, int(i))}
                                 for i in order[:3]]}
        res["uncertainty"] = self._assess(img, p, main, member, embedding)
        try:   # 10.0 instant second opinion: what each of the two different AIs says on its own
            res["uncertainty"] = {**(res["uncertainty"] or {}), **second_opinion(main, member, C, self.melanoma_threshold,
                                                                              self._pair_names())}
        except Exception:  # noqa: BLE001 - extra; never fail an analysis for it
            log.exception("second opinion failed")
        res["processing_time_ms"] = int((time.perf_counter() - t) * 1000)
        log.info("predict %s %.3f in %d ms", res["predicted_class"], res["confidence"], res["processing_time_ms"])
        return res

    def explain(self, img: Image.Image, predicted_class: str, stem: str | None = None, shap: bool = False) -> dict:
        """Grad-CAM always (fast, ~0.3 s); SHAP only when asked (slow, a few seconds on CPU)."""
        if not self.wait_ready():
            raise ModelNotReadyError(self.error or "model not loaded")
        import ml_config

        stem = stem or uuid.uuid4().hex
        out = settings.STATIC_DIR / "explanations"
        t = time.perf_counter()
        res = {}
        with self._infer_lock:
            self.explainer.gradcam(img, ml_config.CLASS_TO_IDX[predicted_class], out / f"{stem}_gradcam.png")
            res["gradcam_url"] = f"/static/explanations/{stem}_gradcam.png"
            if shap:
                _, regions = self.explainer.shap_map(img, out / f"{stem}_shap.png")
                res.update(shap_url=f"/static/explanations/{stem}_shap.png", top_regions=regions)
        log.info("explain %s (shap=%s) in %d ms", stem, shap, (time.perf_counter() - t) * 1000)
        return res

    def outline(self, img: Image.Image, kind: str = "lesion", mm_per_px: float | None = None,
                predicted_class: str | None = None) -> dict:
        """Lesion / wound outline with the automatic ABCD numbers (ml/lesion_outline.py). For a lesion with a known
        class it also says how much of the heat map falls inside the outline ("heat_trust")."""
        import lesion_outline as lo

        if not lo.available(settings.MODELS_DIR, kind):
            raise ModelNotReadyError(f"{kind} outline model not installed")
        t = time.perf_counter()
        res = lo.analyse(img, settings.MODELS_DIR, kind, mm_per_px, threads=max(1, settings.TORCH_THREADS // 2))
        mask = res.pop("_mask", None)
        if kind == "lesion" and mask is not None and predicted_class and self.wait_ready(5) and self.explainer:
            import ml_config
            try:
                with self._infer_lock:
                    cam = self.explainer.cam_array(img, ml_config.CLASS_TO_IDX[predicted_class])
                if cam is not None:
                    import numpy as np
                    small = np.asarray(Image.fromarray(mask * 255).resize(cam.shape[::-1], Image.NEAREST)) > 127
                    res["heat_trust"] = lo.heat_trust(cam, small)
            except Exception:   # the outline is still useful without the trust number
                log.exception("heat trust failed")
        res["processing_time_ms"] = int((time.perf_counter() - t) * 1000)
        return res

    def live(self, img: Image.Image) -> dict:
        """Fast path for the live camera: screen + single-view classification, nothing saved."""
        import numpy as np

        import ml_config

        if not self.wait_ready():
            raise ModelNotReadyError(self.error or "model not loaded")
        t = time.perf_counter()
        screen = self.screen(img, locate=False) or {"image_type": "dermoscopic", "image_type_scores": None}
        out = {"image_type": screen["image_type"], "image_type_scores": screen.get("image_type_scores")}
        if screen["image_type"] == "dermoscopic":
            with self._infer_lock:
                p, main, member = self._probs_detail(img, tta=False)
            C = ml_config.CLASSES
            order = decision_order(p, C, self.melanoma_threshold)
            u = self._assess(img, p, main, member, screen.get("_embedding"))
            out.update(predicted_class=C[order[0]], confidence=float(p[order[0]]),
                       all_class_scores={c: float(p[i]) for i, c in enumerate(C)},
                       uncertainty={"status": u["status"], "reasons": u["reasons"]} if u else None)
        elif screen["image_type"] == "skin_photo":
            out["skin_conditions"] = screen.get("skin_conditions")
        out["processing_time_ms"] = int((time.perf_counter() - t) * 1000)
        return out

    def generate(self, class_label: str, num_images: int, steps: int = 50, guidance: float = 2.0,
                 seed: int | None = None) -> list[str]:
        self.wait_ready()
        if self.diffusion is None:
            raise ModelNotReadyError("diffusion model not loaded")
        import torch

        import ml_config
        from diffusion_model import to_pil

        g = torch.Generator().manual_seed(seed) if seed is not None else None
        labels = torch.full((num_images,), ml_config.CLASS_TO_IDX[class_label])
        with self._infer_lock:
            imgs = to_pil(self.diffusion.sample(labels, steps=steps, guidance=guidance, generator=g))
        urls = []
        for im in imgs:
            name = f"{class_label}_{uuid.uuid4().hex[:12]}.png"
            im.resize((256, 256), Image.LANCZOS).save(settings.STATIC_DIR / "generated" / name)
            urls.append(f"/static/generated/{name}")
        return urls


def class_info(c: str) -> tuple[str, str, str]:
    return CLASS_INFO[c]


def url_for(path: str | None) -> str | None:
    if not path:
        return None
    p = Path(path)
    try:
        return "/static/" + p.relative_to(settings.STATIC_DIR).as_posix()
    except ValueError:
        return path if path.startswith("/static/") else None


def _switch(name: str) -> bool:
    """AI models page: an optional ensemble member can be switched off (on by default)."""
    if name == "panderm":
        # 10.0: PanDerm's licence (CC BY-NC-ND) allows non-commercial use only, so it leaves the ensemble while
        # real (non-test) payments are switched on
        try:
            from services import payment_service
            if payment_service.commercial():
                return False
        except Exception:  # noqa: BLE001
            pass
    try:
        from services import model_registry
        return model_registry.switch_on(name)
    except Exception:  # noqa: BLE001
        return True


def _medsiglip_on() -> bool:
    try:
        from services import medsiglip
        return medsiglip.available()
    except Exception:  # noqa: BLE001
        return False
