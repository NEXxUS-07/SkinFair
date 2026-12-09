"""MedSigLIP-448 (Google): the first extra model on the AI models page. Kept for code that refers to it by name;
everything is done by services.model_registry (download with the admin's token, zero-shot second opinion)."""
from __future__ import annotations

from services import model_registry as reg

KEY = "medsiglip"
REPO = reg.MEDSIGLIP["repo"]
CREDIT = reg.MEDSIGLIP["credit"] + " (huggingface.co/google/medsiglip-448)"
PROMPTS = reg.PROMPTS


def available() -> bool:
    return reg.installed(KEY)


def weight() -> float:
    m = next((x for x in reg.config()["extra"] if x["key"] == KEY), {})
    return float(m.get("weight", 0.0)) if m.get("enabled", True) else 0.0


def classify(img) -> dict:
    return reg.classify(KEY, img)
