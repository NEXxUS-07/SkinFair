"""Plain names for the 24 skin-condition groups (the model's group names stay the keys everywhere), and how sure an
everyday skin-photo answer is. Kept the same as frontend/src/utils/conditions.js (LABELS, certaintyOf)."""
from __future__ import annotations

LABELS = {
    "Acne and Rosacea": "Acne or rosacea",
    "Actinic Keratosis, BCC and other Malignant Lesions": "Possible skin cancer (actinic keratosis, BCC)",
    "Atopic Dermatitis": "Atopic dermatitis (eczema)",
    "Bullous Disease": "Blistering skin disease",
    "Cellulitis, Impetigo and other Bacterial Infections": "Bacterial skin infection (impetigo, cellulitis)",
    "Eczema": "Eczema",
    "Exanthems and Drug Eruptions": "Viral rash or drug rash",
    "Hair Loss (Alopecia) and other Hair Diseases": "Hair loss (alopecia) or scalp condition",
    "Herpes, HPV and other STDs": "Herpes or HPV (viral infection)",
    "Light Diseases and Disorders of Pigmentation": "Pigment change (vitiligo, melasma, sun damage)",
    "Lupus and other Connective Tissue Diseases": "Lupus or other autoimmune skin disease",
    "Melanoma, Nevi and Moles": "Mole (check for melanoma)",
    "Nail Fungus and other Nail Disease": "Nail fungus or nail disease",
    "Poison Ivy and other Contact Dermatitis": "Contact dermatitis (allergic or irritant rash)",
    "Psoriasis, Lichen Planus and related": "Psoriasis or lichen planus",
    "Scabies, Lyme Disease and other Infestations/Bites": "Bites, scabies or infestation",
    "Seborrheic Keratoses and other Benign Tumors": "Harmless skin growth (seborrhoeic keratosis)",
    "Systemic Disease": "Skin sign of an internal disease",
    "Tinea, Ringworm, Candidiasis (Fungal)": "Fungal infection (ringworm, candida)",
    "Urticaria (Hives)": "Hives (urticaria)",
    "Vascular Tumors": "Blood-vessel growth (haemangioma)",
    "Vasculitis": "Vasculitis (inflamed blood vessels)",
    "Warts, Molluscum and other Viral Infections": "Warts or molluscum (viral)",
    "Healthy skin": "Healthy skin",
}

UNSURE_BELOW = 0.30      # top answer under 30 %: not sure
CLOSE_MARGIN = 0.08      # or the first two within 8 points of each other


def label(name: str) -> str:
    return LABELS.get(name, name)


def certainty(conds: list) -> str:
    """'sure' | 'likely' | 'unsure' for a list of {name, probability} (most likely first)."""
    if not conds:
        return "unsure"
    p0 = float(conds[0]["probability"])
    p1 = float(conds[1]["probability"]) if len(conds) > 1 else 0.0
    if p0 < UNSURE_BELOW or p0 - p1 < CLOSE_MARGIN:
        return "unsure"
    return "sure" if p0 >= 0.55 and p0 - p1 >= 0.25 else "likely"
