"""Optional local LLM provider (Ollama): assistant answers, analysis summaries and a vision "second opinion".

Everything runs on the user's machine; nothing leaves it. The assistant and summaries go through the same safety
pipeline as the Claude path (JSON schema, no medicine doses, no definitive diagnosis, rule-based minimum urgency,
knowledge-base fallback). The vision second opinion is advisory only, is off by default, and shows the result of
its evaluation on the HAM10000 test split next to it, because general-purpose vision models are usually much
weaker than the trained classifier on dermoscopy images.
"""
from __future__ import annotations

import base64
import json
import logging
import threading
import time
from pathlib import Path

import httpx
from pydantic import BaseModel, Field, ValidationError, field_validator

from config import settings
from services import settings_service

log = logging.getLogger("skinfair.ollama")
CLASSES = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]
CLASS_NAMES = {"akiec": "actinic keratosis / intraepithelial carcinoma", "bcc": "basal cell carcinoma",
               "bkl": "benign keratosis", "df": "dermatofibroma", "mel": "melanoma", "nv": "melanocytic nevus (mole)",
               "vasc": "vascular lesion"}
VISION_HINTS = ("llava", "vision", "-vl", "vl:", "moondream", "minicpm-v", "gemma3", "qwen2.5vl", "llama4", "bakllava")
EVAL_FILE = "ollama_vision_eval.json"


class OllamaError(Exception):
    pass


def config() -> dict:
    return settings_service.get("ollama")


def _url(base: str, path: str) -> str:
    return base.rstrip("/") + path


def enabled_for(purpose: str) -> bool:
    c = config()
    return bool(c.get("enabled") and c.get("model") and c.get(purpose))


# ------------------------------------------------------------------ discovery
def test_connection(base_url: str | None = None, timeout: float = 5.0) -> dict:
    """{"ok", "version", "models": [{"name", "size", "vision"}], "message"}"""
    base = (base_url or config()["base_url"]).strip()
    try:
        with httpx.Client(timeout=timeout) as c:
            version = c.get(_url(base, "/api/version")).json().get("version")
            tags = c.get(_url(base, "/api/tags")).json().get("models", [])
            models = []
            for m in tags:
                name = m.get("name") or m.get("model")
                vision = None
                try:  # newer Ollama reports capabilities
                    caps = c.post(_url(base, "/api/show"), json={"model": name}).json().get("capabilities")
                    vision = "vision" in caps if isinstance(caps, list) else None
                except Exception:  # noqa: BLE001
                    pass
                if vision is None:
                    vision = any(h in name.lower() for h in VISION_HINTS)
                models.append({"name": name, "size": m.get("size"), "vision": vision,
                               "family": (m.get("details") or {}).get("family")})
    except httpx.ConnectError:
        return {"ok": False, "models": [], "message": f"Ollama is not running at {base}. Start it with "
                "'sudo systemctl start ollama' (or 'ollama serve') and try again."}
    except httpx.TimeoutException:
        return {"ok": False, "models": [], "message": f"Ollama at {base} did not answer in time."}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "models": [], "message": f"Could not talk to Ollama at {base}: {type(e).__name__}."}
    msg = f"Connected to Ollama {version}. {len(models)} model(s) installed."
    if not models:
        msg += " Install one with: ollama pull llama3.2:3b"
    return {"ok": True, "version": version, "models": models, "message": msg}


# ------------------------------------------------------------------ chat with JSON output
def chat_json(model: str, system: str, messages: list[dict], schema: dict, images: list[str] | None = None,
              timeout: float = 120.0) -> dict:
    base = config()["base_url"]
    msgs = [{"role": "system", "content": system}, *messages]
    if images:
        msgs[-1] = {**msgs[-1], "images": images}
    try:
        r = httpx.post(_url(base, "/api/chat"), timeout=timeout, json={
            "model": model, "messages": msgs, "stream": False, "format": schema,
            "options": {"temperature": 0.2, "num_ctx": 4096}})
    except httpx.HTTPError as e:
        raise OllamaError(f"Ollama unreachable ({type(e).__name__})") from e
    if r.status_code != 200:
        raise OllamaError(f"Ollama error {r.status_code}: {r.text[:200]}")
    text = (r.json().get("message") or {}).get("content", "")
    try:
        return json.loads(text)
    except json.JSONDecodeError as e:
        raise OllamaError(f"not valid JSON ({e.msg})") from e


def assistant_answer(message: str, ctx: dict | None, history: list[dict]):
    """Same contract as assistant_service.claude_answer: an AssistantReply or None (use the knowledge base)."""
    from services.assistant_service import REPLY_SCHEMA, SYSTEM, AssistantReply, _context_text, _kb_grounding
    msgs = [{"role": h["role"], "content": h["content"]} for h in history[-6:]
            if h.get("role") in ("user", "assistant") and h.get("content")]
    user = f"[Current result] {_context_text(ctx)}{_kb_grounding(message, ctx)}\n\n{message}"
    problem = None
    for attempt in range(2):
        content = user if problem is None else (f"{user}\n\n(Your previous reply was rejected: {problem}. Reply again "
                                                "with a valid JSON object that follows every rule.)")
        try:
            data = chat_json(config()["model"], SYSTEM, [*msgs, {"role": "user", "content": content}], REPLY_SCHEMA)
            return AssistantReply.model_validate(data)
        except OllamaError as e:
            if "unreachable" in str(e):
                log.warning("%s; using the knowledge-base answer", e)
                return None
            problem = str(e)
        except ValidationError as e:
            problem = "; ".join(f"{'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors())
        log.warning("ollama reply rejected (attempt %d): %s", attempt + 1, problem)
    return None


# ------------------------------------------------------------------ summaries
class Summary(BaseModel):
    summary: str = Field(min_length=20, max_length=1600)
    next_steps: list[str] = Field(default_factory=list, max_length=4)

    @field_validator("summary")
    @classmethod
    def safe(cls, v: str) -> str:
        from services.assistant_service import _DIAGNOSIS, _DOSE
        if _DOSE.search(v):
            raise ValueError("contains a medicine dose")
        if _DIAGNOSIS.search(v):
            raise ValueError("states a definitive diagnosis")
        return v.strip()

    @field_validator("next_steps")
    @classmethod
    def short(cls, v: list[str]) -> list[str]:
        return [x.strip()[:140] for x in v if x.strip()][:4]


SUMMARY_SCHEMA = {"type": "object", "properties": {
    "summary": {"type": "string", "description": "At most 110 words."},
    "next_steps": {"type": "array", "items": {"type": "string"}, "description": "Up to 4 short next steps."}},
    "required": ["summary", "next_steps"], "additionalProperties": False}

SUMMARY_SYSTEM = """You write short summaries of one skin-lesion analysis made by the SkinFair model.
Audience "clinician": a concise note (findings, model confidence, other classes that cannot be ruled out,
image quality / uncertainty flags, suggested follow-up). Audience "patient": plain, calm language for a lay reader.
Rules: use only the facts given; say "the model suggests", never that the person has a disease; never give
medicine doses; if a high-risk class (melanoma, basal cell carcinoma) is the result or cannot be ruled out,
recommend seeing a dermatologist within about 2 weeks; end the summary with "This is not a diagnosis."
Return only JSON: {"summary": string (max 110 words), "next_steps": [up to 4 short strings]}."""


def summary_facts(p) -> str:
    from services.ml_service import CLASS_INFO
    scores = sorted((p.all_class_scores or {}).items(), key=lambda kv: -kv[1])
    top = ", ".join(f"{CLASS_INFO[c][0]} {v:.0%}" for c, v in scores[:3])
    unc = p.uncertainty or {}
    return (f"Top result: {CLASS_INFO[p.predicted_class][0]} ({p.confidence:.0%}), risk level "
            f"{CLASS_INFO[p.predicted_class][1]}. Top 3: {top}. "
            f"Patient: age {p.patient_age or 'unknown'}, sex {p.patient_sex or 'unknown'}, site {p.lesion_site or 'unspecified'}. "
            f"Uncertainty flags: {', '.join(r.get('message', '') if isinstance(r, dict) else str(r) for r in unc.get('reasons', [])) or 'none'}. Notes: {p.notes or 'none'}.")


def template_summary(p, audience: str) -> dict:
    """Deterministic fallback when no language model is available."""
    from services.ml_service import CLASS_INFO
    name, risk = CLASS_INFO[p.predicted_class][0], CLASS_INFO[p.predicted_class][1]
    high_other = [CLASS_INFO[c][0] for c, v in (p.all_class_scores or {}).items()
                  if c != p.predicted_class and CLASS_INFO[c][1] == "high" and v >= 0.10]
    if audience == "patient":
        s = (f"The model suggests this spot looks most like a **{name.lower()}** ({p.confidence:.0%} confidence), "
             f"which is considered **{risk} risk**.")
    else:
        s = (f"Model output: {name} {p.confidence:.0%} ({risk} risk). Site: {p.lesion_site or 'unspecified'}; "
             f"age {p.patient_age or '?'}; sex {p.patient_sex or '?'}.")
    if high_other:
        s += f" {', '.join(high_other)} cannot be ruled out."
    steps = (["See a dermatologist within about 2 weeks."] if risk == "high" or high_other else
             ["Book a routine appointment."] if risk == "medium" else ["Check it monthly with the ABCDE rule."])
    steps.append("Photograph the spot to track changes.")
    return {"summary": s + " This is not a diagnosis.", "next_steps": steps, "source": "template"}


def summarize(p, audience: str = "clinician") -> dict:
    if enabled_for("use_for_summaries"):
        facts = summary_facts(p)
        problem = None
        for _ in range(2):
            content = f"Audience: {audience}\nFacts: {facts}" + (f"\n(Previous reply rejected: {problem}.)" if problem else "")
            try:
                out = Summary.model_validate(chat_json(config()["model"], SUMMARY_SYSTEM,
                                                       [{"role": "user", "content": content}], SUMMARY_SCHEMA))
                return {**out.model_dump(), "source": "ollama"}
            except OllamaError as e:
                if "unreachable" in str(e):
                    break
                problem = str(e)
            except ValidationError as e:
                problem = "; ".join(x["msg"] for x in e.errors())
    return template_summary(p, audience)


# ------------------------------------------------------------------ vision second opinion
VISION_SCHEMA = {"type": "object", "properties": {
    "label": {"type": "string", "enum": CLASSES},
    "confidence": {"type": "number", "minimum": 0, "maximum": 1},
    "reason": {"type": "string"}}, "required": ["label", "confidence", "reason"], "additionalProperties": False}
VISION_SYSTEM = ("You are assisting a dermatology research tool. Look at the dermoscopy image and choose the single most "
                 "likely category: " + "; ".join(f"{k} = {v}" for k, v in CLASS_NAMES.items()) +
                 ". Reply only with JSON: label (one of the codes), confidence (0-1) and a one-sentence reason "
                 "describing visible features. This is for research; it is not a diagnosis.")


def vision_opinion(image_bytes: bytes, model: str | None = None, timeout: float = 120.0) -> dict:
    model = model or config().get("vision_model")
    if not model:
        raise OllamaError("No vision model selected")
    data = chat_json(model, VISION_SYSTEM, [{"role": "user", "content": "Classify this lesion."}], VISION_SCHEMA,
                     images=[base64.b64encode(image_bytes).decode()], timeout=timeout)
    label = str(data.get("label", "")).lower()
    if label not in CLASSES:
        raise OllamaError(f"unexpected label {label!r}")
    return {"label": label, "confidence": max(0.0, min(1.0, float(data.get("confidence") or 0))),
            "reason": str(data.get("reason", ""))[:300], "model": model}


def evaluation() -> dict | None:
    f = Path(settings.RESULTS_DIR) / EVAL_FILE
    try:
        return json.loads(f.read_text())
    except Exception:  # noqa: BLE001
        return None


def second_opinion_for(image_bytes, model_pred: str) -> dict | None:
    """Advisory result attached to an analysis when the admin turned it on. Never changes the model's answer."""
    c = config()
    if not (c.get("enabled") and c.get("vision_second_opinion") and c.get("vision_model")):
        return None
    try:
        if hasattr(image_bytes, "read_bytes"):
            image_bytes = image_bytes.read_bytes()
        op = vision_opinion(image_bytes, timeout=60)
    except Exception as e:  # noqa: BLE001
        log.info("vision second opinion skipped: %s", e)
        return None
    ev = evaluation()
    same = ev and ev.get("model") == op["model"]
    return {**op, "agrees": op["label"] == model_pred,
            "evaluated": bool(same), "eval_balanced_accuracy": ev.get("vision", {}).get("balanced_accuracy") if same else None,
            "classifier_balanced_accuracy": ev.get("classifier", {}).get("balanced_accuracy") if same else None}


# ------------------------------------------------------------------ evaluation (admin console, runs in background)
EVAL_STATE: dict = {"running": False, "done": 0, "total": 0, "error": None}


def _balanced(y_true: list[str], y_pred: list[str]) -> tuple[float, float]:
    acc = sum(a == b for a, b in zip(y_true, y_pred)) / max(1, len(y_true))
    recalls = []
    for c in CLASSES:
        idx = [i for i, t in enumerate(y_true) if t == c]
        if idx:
            recalls.append(sum(y_pred[i] == c for i in idx) / len(idx))
    return acc, sum(recalls) / max(1, len(recalls))


def run_evaluation(per_class: int = 10, model: str | None = None) -> dict:
    """Stratified sample of the held-out HAM10000 test split; vision model vs the trained classifier on the same images."""
    import csv
    import random

    from services.ml_service import MLService
    from config import ROOT_DIR
    model = model or config().get("vision_model")
    test_csv = ROOT_DIR / "data" / "splits" / "test.csv"
    if not test_csv.exists():
        raise OllamaError("The HAM10000 test split (data/splits/test.csv) is not available on this machine.")
    rows = list(csv.DictReader(test_csv.open()))
    rng = random.Random(42)
    sample = []
    for c in CLASSES:
        group = [r for r in rows if r["dx"] == c and Path(r["image_path"]).exists()]
        sample += rng.sample(group, min(per_class, len(group)))
    if not sample:
        raise OllamaError("No test images found.")
    EVAL_STATE.update(running=True, done=0, total=len(sample), error=None)
    y, yv, ym, failures = [], [], [], 0
    ml = MLService.instance()
    t0 = time.time()
    for r in sample:
        data = Path(r["image_path"]).read_bytes()
        try:
            v = vision_opinion(data, model)["label"]
        except Exception:  # noqa: BLE001 - an unusable answer counts as wrong
            v, failures = "invalid", failures + 1
        try:
            m = ml.predict(ml.open_image(data))["predicted_class"]
        except Exception:  # noqa: BLE001
            m = None
        y.append(r["dx"]); yv.append(v); ym.append(m or "invalid")
        EVAL_STATE["done"] += 1
    va, vb = _balanced(y, yv)
    ma, mb = _balanced(y, ym)
    out = {"model": model, "n": len(y), "per_class": per_class, "seconds": round(time.time() - t0),
           "evaluated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "invalid_answers": failures,
           "vision": {"accuracy": round(va, 4), "balanced_accuracy": round(vb, 4)},
           "classifier": {"accuracy": round(ma, 4), "balanced_accuracy": round(mb, 4)},
           "verdict": "better" if vb > mb else "worse",
           "note": "Stratified sample of the held-out HAM10000 test split; both models saw the same images."}
    (Path(settings.RESULTS_DIR) / EVAL_FILE).write_text(json.dumps(out, indent=2))
    if out["verdict"] == "worse" and config().get("vision_second_opinion"):
        # an evaluated-worse model is switched off; an admin can turn it on again knowingly
        c = config()
        c["vision_second_opinion"] = False
        from database import SessionLocal
        with SessionLocal() as db:
            settings_service.set_value(db, "ollama", c, "evaluation")
        out["turned_off"] = True
    return out


def start_evaluation(per_class: int, model: str | None) -> bool:
    if EVAL_STATE["running"]:
        return False

    def work():
        try:
            EVAL_STATE["result"] = run_evaluation(per_class, model)
        except Exception as e:  # noqa: BLE001
            log.exception("vision evaluation failed")
            EVAL_STATE["error"] = str(e)
        finally:
            EVAL_STATE["running"] = False

    EVAL_STATE.update(running=True, done=0, total=0, error=None)
    threading.Thread(target=work, daemon=True, name="ollama-eval").start()
    return True
