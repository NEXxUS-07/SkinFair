"""SkinFair assistant: answers questions about a result or about skin conditions.

Two modes, one response shape ({answer, urgency, topic, suggestions, source}):
* offline (default) - intent matching over a built-in, curated knowledge base. Always available.
* Claude - if ANTHROPIC_API_KEY is configured and ASSISTANT_USE_CLAUDE is not "0", answers come from
  Claude Opus 5.5, grounded in the same facts + the current prediction, returned as strict JSON
  (``output_config.format``), validated with Pydantic and app-level safety rules, retried once with the
  validation error, and replaced by the rule-based answer if it still fails or the API is unavailable.
"""
from __future__ import annotations

import json
import logging
import os
import re
from typing import Literal

from pydantic import BaseModel, Field, ValidationError, field_validator

from services.ml_service import CLASS_INFO

log = logging.getLogger("skinfair.assistant")
MODEL = "claude-opus-5-5"

DISCLAIMER = "This is general health information, not a diagnosis — please confirm with a doctor."

TREATMENT = {
    "mel": "Treated by surgical excision with safety margins; staging (sentinel node biopsy, imaging) decides further therapy such as immunotherapy.",
    "bcc": "Usually cured by excision, Mohs surgery, curettage, cryotherapy or topical creams (imiquimod) for superficial types.",
    "akiec": "Cryotherapy, topical 5-fluorouracil / imiquimod, photodynamic therapy; Bowen's disease may need excision.",
    "bkl": "Usually no treatment needed; can be removed by cryotherapy or curettage for cosmetic reasons or if irritated.",
    "df": "Harmless; no treatment needed unless painful or changing, when it can be excised.",
    "nv": "No treatment needed; monitor with the ABCDE rule and photograph it to compare over time.",
    "vasc": "Usually harmless; laser or electrocautery can remove it if it bleeds or for cosmetic reasons.",
}
ABCDE = ("ABCDE warning signs for moles: **A**symmetry, **B**order irregular, **C**olour varied, "
         "**D**iameter > 6 mm, **E**volving (changing size, shape, colour, itching or bleeding).")
PREVENTION = ("Use broad-spectrum SPF 30+ sunscreen, avoid sunburn and tanning beds, wear hats and long sleeves "
              "between 10am and 4pm, and check your skin monthly (ABCDE). People with many moles or a family "
              "history of melanoma should have yearly skin checks.")
XAI = ("**Grad-CAM** colours the regions the neural network relied on (red = high attention). A trustworthy "
       "result focuses on the lesion itself, not the surrounding skin or hair. **SHAP** estimates how much "
       "each pixel pushed the prediction towards (red) or away from (blue) each class, and the yellow boxes "
       "mark the 3 most influential regions.")
ACCURACY = ("The deployed model (EfficientNet-B0 + DINOv2 ensemble) reaches about 86% accuracy and 72% balanced "
            "accuracy on held-out HAM10000 test images (lesions never seen in training), and detects about 58% of "
            "melanomas. It is a research tool: it can miss melanomas, so any changing, bleeding or worrying spot "
            "should be seen by a dermatologist.")
FAIRNESS = ("HAM10000 is very imbalanced (67% moles). We trained a diffusion model to generate extra images of rare "
            "lesion types and rebalanced training, which raised melanoma recall from 33% to 61% and reduced the "
            "recall gap between classes by 27%.")


def _cls_from_text(t: str) -> str | None:
    words = {"mel": ["melanoma"], "bcc": ["basal cell", "bcc"], "akiec": ["actinic", "bowen", "akiec", "keratosis solar"],
             "bkl": ["seborrh", "benign keratosis", "bkl", "age spot", "lentigo"], "df": ["dermatofibroma", "df"],
             "nv": ["mole", "nevus", "nevi", "naevus"], "vasc": ["vascular", "angioma", "hemangioma", "haemangioma"]}
    for c, ws in words.items():
        if any(re.search(rf"\b{re.escape(w)}", t) for w in ws):
            return c
    return None


def _safety_net(ctx: dict) -> str:
    scores, pred = ctx.get("all_class_scores") or {}, ctx.get("predicted_class")
    alts = [(c, p) for c, p in scores.items() if c != pred and CLASS_INFO.get(c, ("", ""))[1] == "high" and p >= 0.2]
    if not alts:
        return ""
    names = ", ".join(f"{CLASS_INFO[c][0]} ({p:.0%})" for c, p in sorted(alts, key=lambda x: -x[1]))
    return (f" ⚠️ However, {names} also received a significant probability, so it cannot be ruled out — "
            "please have it checked by a dermatologist.")


def _kb_entry(t: str, ctx: dict) -> dict | None:
    from services.conditions_kb import CONDITIONS, lookup

    for c in CONDITIONS:  # a condition named in the question wins over the on-screen result
        names = [c["name"].lower()] + [a.lower() for a in c["aka"]]
        if any(re.search(rf"\b{re.escape(n)}", t) for n in names if len(n) > 3):
            return c
    key = ctx.get("predicted_class") or ctx.get("condition")
    return lookup(key) if key else None


def _kb_answer(t: str, c: dict) -> str | None:
    def bullets(items, n=5):
        return "\n".join(f"• {x}" for x in items[:n])

    if any(k in t for k in ("medic", "medicine", "drug", "cream", "tablet", "ointment", "treat", "cure", "therapy", "remove")):
        parts = [f"**{c['name']} — treatment options**"]
        if c["treatments"]:
            parts.append(bullets([f"{x['name']}: {x['details']}" for x in c["treatments"]], 4))
        if c["medications"]:
            parts.append("**Commonly used medicines** (OTC = over the counter, Rx = prescription only):")
            parts.append(bullets([f"{m['name']} ({m['kind']}) — {m['use']}" + (f". {m['notes']}" if m["notes"] else "")
                                  for m in c["medications"]], 6))
        parts.append("Always check with a doctor or pharmacist before starting a medicine, especially in pregnancy, "
                     "for children or with other conditions. Full details are in the Condition Library.")
        return "\n".join(parts)
    if "symptom" in t or "look like" in t or "signs" in t:
        return f"**{c['name']} — typical signs**\n" + bullets(c["symptoms"]) if c["symptoms"] else None
    if "cause" in t or "why do" in t or "how did i get" in t:
        return f"**{c['name']} — causes**\n" + bullets(c["causes"]) + ("\n**Risk factors**\n" + bullets(c["risk_factors"], 4) if c["risk_factors"] else "")
    if "contagious" in t or "spread to" in t or "catch" in t:
        return f"{c['name']} is **{'contagious' if c['contagious'] else 'not contagious'}**." + (" Avoid sharing towels and close contact until treated." if c["contagious"] else "")
    if "home" in t or "self" in t or "care" in t:
        return f"**{c['name']} — self-care**\n" + bullets(c["self_care"]) if c["self_care"] else None
    if "diagnos" in t or "test" in t or "biopsy" in t:
        return f"**{c['name']} — how it is diagnosed**\n" + bullets(c["diagnosis"]) if c["diagnosis"] else None
    if "prevent" in t and c["prevention"]:
        return f"**Preventing {c['name'].lower()}**\n" + bullets(c["prevention"])
    if "when" in t and "doctor" in t and c["see_doctor"]:
        return f"**See a doctor for {c['name'].lower()} if:**\n" + bullets(c["see_doctor"])
    return None


def offline_answer(message: str, ctx: dict | None) -> str:
    t = message.lower()
    ctx = ctx or {}
    entry = _kb_entry(t, ctx)
    if entry:
        kb = _kb_answer(t, entry)
        if kb:
            return kb
    pred = ctx.get("predicted_class")
    cls = _cls_from_text(t) or pred
    name, risk, desc = CLASS_INFO.get(cls, (None, None, None))
    conf = ctx.get("confidence")
    cond = ctx.get("condition")

    if re.search(r"\b(hi|hello|hey|namaste)\b", t) and len(t) < 20:
        return ("Hi! I can explain your result, what a condition is, how serious it is, what to do next, "
                "how the AI decided (Grad-CAM/SHAP) and how accurate it is. What would you like to know?")
    if any(k in t for k in ("grad", "shap", "heatmap", "explain", "why did", "how did the ai", "highlight")):
        return XAI
    if any(k in t for k in ("accura", "reliable", "trust", "how good", "wrong", "mistake")):
        return ACCURACY
    if any(k in t for k in ("fair", "bias", "synthetic", "diffusion")):
        return FAIRNESS
    if any(k in t for k in ("abcde", "warning sign", "check my mole", "self-exam", "self exam")):
        return ABCDE
    if any(k in t for k in ("prevent", "sunscreen", "protect", "avoid")):
        return PREVENTION
    if any(k in t for k in ("doctor", "dermatologist", "hospital", "clinic", "near me", "appointment")):
        return ("Open **Find Care Nearby** (left menu) — it uses your live location to list dermatologists, skin "
                "clinics and hospitals with phone numbers and directions. For high-risk results, ask for an "
                "appointment within 2 weeks.")
    if cond and not pred:
        if any(k in t for k in ("serious", "danger", "worry", "cancer", "urgent", "what should", "next", "do now")):
            return (f"The photo most resembles **{cond}**. Check the urgency badge on the result: if it says "
                    "'see a doctor promptly', book a visit soon; otherwise monitor it and use self-care. "
                    "Seek urgent care for fever, rapidly spreading redness, blisters on large areas or facial swelling. "
                    + DISCLAIMER)
        return f"The photo most resembles **{cond}** (general skin-condition screen). " + DISCLAIMER
    if not name:
        return ("I can answer questions about melanoma, moles, basal cell carcinoma, actinic keratosis, seborrhoeic "
                "keratosis, dermatofibroma and vascular lesions, plus how the AI works. Try: *Is this serious?*, "
                "*What should I do next?*, *How is it treated?* or *What does the heatmap show?*")
    if any(k in t for k in ("treat", "cure", "remove", "medicine", "therapy")):
        return f"**{name}** — {TREATMENT[cls]} {DISCLAIMER}"
    if any(k in t for k in ("serious", "danger", "cancer", "malignant", "benign", "worry", "risk", "deadly")):
        level = {"high": "**high risk** — it can be a skin cancer and should be checked by a dermatologist soon (within ~2 weeks)",
                 "medium": "**medium risk** — pre-cancerous; a doctor should review and treat it",
                 "low": "**low risk** — usually benign; monitor it for changes"}[risk]
        extra = f" The model's confidence was {conf * 100:.0f}%." if conf is not None and cls == pred else ""
        low = " Because confidence is below 50%, treat this as uncertain." if conf is not None and conf < 0.5 and cls == pred else ""
        net = _safety_net(ctx) if cls == pred else ""
        return f"{name} is {level}.{extra}{low}{net} {DISCLAIMER}"
    if any(k in t for k in ("next", "what should", "what do i do", "advice", "follow", "now what")):
        steps = {"high": "1) Book a dermatologist appointment within 2 weeks. 2) Bring this report. 3) Don't scratch or try to remove it.",
                 "medium": "1) Book a GP/dermatology review. 2) Use sun protection. 3) Re-check in 4–6 weeks.",
                 "low": "1) Photograph it and re-check in 3 months (use 'Set reminder'). 2) Watch for ABCDE changes. 3) See a doctor if it changes, bleeds or itches."}[risk]
        net = _safety_net(ctx) if cls == pred else ""
        if net and risk == "low":
            steps = "1) Book a dermatologist appointment soon. 2) Bring this report. 3) Photograph the lesion to track changes."
        return f"For **{name}**: {steps}{net} {DISCLAIMER}"
    return f"**{name}** — {desc} Risk level: {risk}. {DISCLAIMER}"


def _context_text(ctx: dict | None) -> str:
    if not ctx:
        return "No analysis result is attached."
    if ctx.get("predicted_class"):
        c = ctx["predicted_class"]
        scores = ", ".join(f"{k} {v:.0%}" for k, v in sorted((ctx.get("all_class_scores") or {}).items(), key=lambda kv: -kv[1])[:3])
        return (f"Dermoscopic analysis: predicted {CLASS_INFO[c][0]} ({c}), confidence {ctx.get('confidence', 0):.0%}, "
                f"risk {CLASS_INFO[c][1]}. Top classes: {scores}.{_safety_net(ctx)}")
    if ctx.get("condition"):
        return f"Clinical-photo screen: most likely '{ctx['condition']}'."
    return "No analysis result is attached."


# ------------------------------------------------------------------ structured reply
Urgency = Literal["none", "routine", "soon", "urgent"]
Topic = Literal["result", "condition", "treatment", "explainability", "accuracy", "fairness", "prevention",
                "find_care", "app_help", "other"]
URGENCY_ORDER = ["none", "routine", "soon", "urgent"]
# a dose (e.g. "500 mg", "2 tablets twice a day") is never allowed in an answer
_DOSE = re.compile(r"\b\d+(\.\d+)?\s?(mg|mcg|µg|ml|g|iu|units?)\b|\b\d+\s?(tablets?|capsules?|times (a|per) day)\b", re.I)
_DIAGNOSIS = re.compile(r"\byou (definitely |certainly )?(have|has) (a |an )?(melanoma|cancer|carcinoma)\b", re.I)


class AssistantReply(BaseModel):
    """What the model must return (and what the offline answer is shaped into)."""
    answer: str = Field(min_length=1, max_length=1400)
    urgency: Urgency
    topic: Topic
    suggestions: list[str] = Field(default_factory=list, max_length=3)

    @field_validator("answer")
    @classmethod
    def safe(cls, v: str) -> str:
        if _DOSE.search(v):
            raise ValueError("answer contains a medicine dose; doses are not allowed")
        if _DIAGNOSIS.search(v):
            raise ValueError("answer states a definitive diagnosis; use 'the model suggests' wording")
        return v.strip()

    @field_validator("suggestions")
    @classmethod
    def short(cls, v: list[str]) -> list[str]:
        return [x.strip()[:80] for x in v if x.strip()][:3]


REPLY_SCHEMA = {
    "type": "object",
    "properties": {
        "answer": {"type": "string", "description": "Markdown answer, at most 120 words."},
        "urgency": {"type": "string", "enum": URGENCY_ORDER},
        "topic": {"type": "string", "enum": list(Topic.__args__)},
        "suggestions": {"type": "array", "items": {"type": "string"},
                        "description": "Up to 3 short follow-up questions the user might ask next."},
    },
    "required": ["answer", "urgency", "topic", "suggestions"],
    "additionalProperties": False,
}

SYSTEM = f"""You are the assistant inside SkinFair, a skin-health app that analyses skin-lesion photos.
Users are clinicians, students and members of the public. Each user message starts with a [Current result] block
describing the analysis on screen (it may be empty) and sometimes a [Library entry] from the app's curated
condition library; then comes the question.

How to answer
- Answer the question that was asked, in plain, calm language, in at most 120 words. Use **bold** sparingly and
  short bullet lists only when listing steps or options.
- Ground every medical statement in the [Current result], the [Library entry] or these app facts:
  {ACCURACY} {FAIRNESS} {XAI} {ABCDE} {PREVENTION}
  If the question needs information you do not have, say so briefly instead of guessing.
- Talk about the analysis as "the model suggests ..." with its confidence. Never state that the user has a disease.
- Medicines: you may name treatment options and medicine names from the [Library entry], marking prescription-only
  ones (Rx). Never give doses, frequencies or durations; tell the user to confirm with a doctor or pharmacist.
- If the [Current result] says another high-risk class "cannot be ruled out", mention that and recommend a
  dermatologist, even when the top prediction is benign.
- To find a doctor, point to the app's **Find Care Nearby** page. For questions unrelated to skin health or this
  app, reply in one sentence that you can only help with skin health and the app.
- When the answer is about a specific lesion, end with one short line saying this is not a diagnosis.

Urgency (the most serious that applies)
- "urgent": bleeding that will not stop, rapidly spreading redness with fever, severe pain or swelling of the face/lips.
- "soon": a high-risk result (melanoma or basal cell carcinoma), a high-risk class that cannot be ruled out, or a
  lesion that is changing; recommend a dermatologist within about 2 weeks.
- "routine": medium-risk results (actinic keratosis) or symptoms worth a normal appointment.
- "none": general questions, low-risk results with no worrying features.

Output
Return only the JSON object required by the schema: answer (markdown string), urgency, topic, and up to 3
suggestions (short follow-up questions in the user's voice).

Examples
Question: "Is this serious?" with a result of melanocytic nevus 91%, low risk, no other high-risk class.
{{"answer": "The model suggests a **common mole (melanocytic nevus)** with 91% confidence, which is **low risk**. Keep an eye on it with the ABCDE rule and photograph it every few months; see a doctor if it changes, bleeds or itches.\nThis is not a diagnosis.", "urgency": "none", "topic": "result", "suggestions": ["What are the ABCDE warning signs?", "How do I track changes?"]}}

Question: "What cream can I use?" with a result of actinic keratosis 74% and a library entry listing 5-fluorouracil (Rx) and imiquimod (Rx).
{{"answer": "Actinic keratosis is usually treated by a doctor. Common options are **cryotherapy** or prescription creams such as **5-fluorouracil (Rx)** and **imiquimod (Rx)**; your doctor chooses the product and how long to use it. Daily SPF 30+ sunscreen helps prevent new patches.\nThis is not a diagnosis.", "urgency": "routine", "topic": "treatment", "suggestions": ["Can it turn into cancer?", "Find a dermatologist near me"]}}
"""


def claude_available() -> bool:
    if os.getenv("ASSISTANT_USE_CLAUDE", "1") == "0":
        return False
    return bool(os.getenv("ANTHROPIC_API_KEY") or os.getenv("ANTHROPIC_AUTH_TOKEN"))


def _kb_grounding(message: str, ctx: dict | None) -> str:
    c = _kb_entry(message.lower(), ctx or {})
    if not c:
        return ""
    meds = "; ".join(f"{m['name']} ({m['kind']}): {m['use']}" for m in c["medications"])
    return (f"\n[Library entry: {c['name']}] Overview: {c['overview']} Treatments: "
            + "; ".join(f"{x['name']} - {x['details']}" for x in c["treatments"])
            + f". Medicines: {meds}. See a doctor if: {'; '.join(c['see_doctor'])}.")


# ------------------------------------------------------------------ rule-based fields
def rule_urgency(message: str, ctx: dict | None) -> Urgency:
    """Minimum urgency the app enforces regardless of what the model says."""
    t, ctx = message.lower(), ctx or {}
    if re.search(r"bleed\w*.{0,25}(won.?t|will not|doesn.?t|does not|can.?t) stop|spreading (fast|quickly|rapidly)|"
                 r"swollen (face|lips|tongue)|(can.?t|cannot) breathe|high fever", t):
        return "urgent"
    pred = ctx.get("predicted_class")
    if pred and (CLASS_INFO.get(pred, ("", "low"))[1] == "high" or _safety_net(ctx)):
        return "soon"
    if pred and CLASS_INFO.get(pred, ("", "low"))[1] == "medium":
        return "routine"
    return "none"


def _rule_topic(message: str) -> str:
    t = message.lower()
    for topic, keys in (("explainability", ("grad", "shap", "heatmap", "explain", "highlight")),
                        ("accuracy", ("accura", "reliable", "trust", "wrong")), ("fairness", ("fair", "bias", "synthetic")),
                        ("treatment", ("treat", "cure", "medic", "cream", "drug", "remove")),
                        ("prevention", ("prevent", "sunscreen", "protect")),
                        ("find_care", ("doctor", "dermatologist", "hospital", "clinic", "near me"))):
        if any(k in t for k in keys):
            return topic
    return "result"


def _suggestions(topic: str, ctx: dict | None) -> list[str]:
    has_result = bool((ctx or {}).get("predicted_class") or (ctx or {}).get("condition"))
    base = {"result": ["What should I do next?", "How is it treated?", "What does the heatmap show?"],
            "treatment": ["When should I see a doctor?", "Is it contagious?", "How can I prevent it?"],
            "explainability": ["How accurate is the model?", "Is this serious?"],
            "accuracy": ["How was bias reduced?", "What should I do next?"],
            "find_care": ["What should I bring to the appointment?", "Is this serious?"]}
    return base.get(topic, ["Is this serious?", "What should I do next?"] if has_result else
                    ["What are the ABCDE warning signs?", "How accurate is the model?"])


def _max_urgency(a: str, b: str) -> str:
    return max(a, b, key=URGENCY_ORDER.index)


# ------------------------------------------------------------------ Claude path
class ReplyInvalid(Exception):
    pass


def _parse_reply(resp) -> AssistantReply:
    if resp.stop_reason == "refusal":
        raise ReplyInvalid("refusal")
    if resp.stop_reason == "max_tokens":
        raise ReplyInvalid("the reply was cut off; keep the answer under 120 words")
    text = next((b.text for b in resp.content if b.type == "text"), "")
    try:
        return AssistantReply.model_validate(json.loads(text))
    except json.JSONDecodeError as e:
        raise ReplyInvalid(f"not valid JSON ({e.msg})") from None
    except ValidationError as e:
        raise ReplyInvalid("; ".join(f"{'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors())) from None


def claude_answer(message: str, ctx: dict | None, history: list[dict]) -> AssistantReply | None:
    """Ask Claude for a structured reply; one corrective retry; None means "use the rule-based answer"."""
    try:
        import anthropic
    except ImportError:
        return None
    msgs = [{"role": h["role"], "content": h["content"]} for h in history[-8:]
            if h.get("role") in ("user", "assistant") and h.get("content")]
    if msgs and msgs[0]["role"] != "user":
        msgs = msgs[1:]
    user = f"[Current result] {_context_text(ctx)}{_kb_grounding(message, ctx)}\n\n{message}"
    client = anthropic.Anthropic(timeout=45, max_retries=1)
    problem = None
    for attempt in range(2):
        content = user if problem is None else (
            f"{user}\n\n(Your previous reply was rejected: {problem}. Reply again with a valid JSON object that "
            "follows every rule.)")
        try:
            resp = client.beta.messages.create(
                model=MODEL, max_tokens=2000, system=SYSTEM, messages=[*msgs, {"role": "user", "content": content}],
                output_config={"effort": "low", "format": {"type": "json_schema", "schema": REPLY_SCHEMA}},
                betas=["server-side-fallback-2026-07-01"], fallbacks="default",
            )
        except anthropic.APIConnectionError:
            log.warning("Claude unreachable; using the knowledge-base answer")
            return None
        except anthropic.RateLimitError:
            log.warning("Claude rate limited; using the knowledge-base answer")
            return None
        except anthropic.APIStatusError as e:
            log.warning("Claude API error %s; using the knowledge-base answer", e.status_code)
            return None
        try:
            return _parse_reply(resp)
        except ReplyInvalid as e:
            problem = str(e)
            log.warning("assistant reply rejected (attempt %d): %s", attempt + 1, problem)
            if problem == "refusal":
                return None
    return None


def answer(message: str, ctx: dict | None = None, history: list[dict] | None = None) -> dict:
    floor = rule_urgency(message, ctx)
    from services import ollama_service
    if ollama_service.enabled_for("use_for_assistant"):  # local model chosen in the admin console
        r = ollama_service.assistant_answer(message, ctx, history or [])
        if r:
            return {**r.model_dump(), "urgency": _max_urgency(r.urgency, floor), "source": "ollama"}
    if claude_available():
        r = claude_answer(message, ctx, history or [])
        if r:
            return {**r.model_dump(), "urgency": _max_urgency(r.urgency, floor), "source": "claude"}
    topic = _rule_topic(message)
    return {"answer": offline_answer(message, ctx), "urgency": floor, "topic": topic,
            "suggestions": _suggestions(topic, ctx), "source": "knowledge-base"}
