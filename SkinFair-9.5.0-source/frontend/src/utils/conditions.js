// General skin-condition classes (DermNet 23 + healthy skin) shown for clinical / phone photos.
// urgency: 'high' = see a doctor promptly, 'medium' = book a review, 'low' = routine / self-care.
export const CONDITIONS = {
  'Acne and Rosacea': { urgency: 'low', text: 'Inflamed hair follicles (acne) or facial redness and flushing (rosacea). Usually managed with topical or oral treatment.' },
  'Actinic Keratosis, BCC and other Malignant Lesions': { urgency: 'high', text: 'Sun-damage lesions and skin cancers such as basal cell carcinoma. A dermatologist should examine it.' },
  'Atopic Dermatitis': { urgency: 'low', text: 'Chronic itchy, dry, inflamed skin (atopic eczema), often in skin folds.' },
  'Bullous Disease': { urgency: 'high', text: 'Blistering conditions (e.g. pemphigoid, pemphigus). Needs medical assessment.' },
  'Cellulitis, Impetigo and other Bacterial Infections': { urgency: 'high', text: 'Bacterial skin infection. Spreading redness, warmth, pain or fever needs prompt treatment.' },
  Eczema: { urgency: 'low', text: 'Red, itchy, scaly or weeping patches of inflamed skin.' },
  'Exanthems and Drug Eruptions': { urgency: 'medium', text: 'Widespread rash from a viral illness or a reaction to a medicine. Review recent medications with a doctor.' },
  'Hair Loss (Alopecia) and other Hair Diseases': { urgency: 'low', text: 'Patchy or diffuse hair loss and scalp conditions.' },
  'Herpes, HPV and other STDs': { urgency: 'medium', text: 'Viral or sexually transmitted infections affecting the skin or mucosa. Testing and treatment are recommended.' },
  'Light Diseases and Disorders of Pigmentation': { urgency: 'low', text: 'Sun-related rashes or changes in skin colour such as vitiligo or melasma.' },
  'Lupus and other Connective Tissue Diseases': { urgency: 'medium', text: 'Autoimmune conditions that can cause rashes (e.g. butterfly rash). Needs medical evaluation.' },
  'Melanoma, Nevi and Moles': { urgency: 'medium', text: 'Moles and pigmented lesions, including melanoma. Changing, irregular or bleeding moles should be checked. Dermoscopy gives a more specific analysis.' },
  'Nail Fungus and other Nail Disease': { urgency: 'low', text: 'Thickened, discoloured or deformed nails, often fungal.' },
  'Poison Ivy and other Contact Dermatitis': { urgency: 'low', text: 'Rash after skin contact with an irritant or allergen.' },
  'Psoriasis, Lichen Planus and related': { urgency: 'low', text: 'Chronic inflammatory conditions with thick scaly plaques or purple papules.' },
  'Scabies, Lyme Disease and other Infestations/Bites': { urgency: 'medium', text: 'Mites, ticks or insect bites. Scabies and Lyme disease need treatment.' },
  'Seborrheic Keratoses and other Benign Tumors': { urgency: 'low', text: 'Common harmless growths such as seborrhoeic keratoses, lipomas and skin tags.' },
  'Systemic Disease': { urgency: 'medium', text: 'Skin signs of an underlying internal disease. A doctor should investigate the cause.' },
  'Tinea, Ringworm, Candidiasis (Fungal)': { urgency: 'low', text: 'Fungal infection with ring-shaped, scaly or moist red patches. Usually treated with antifungals.' },
  'Urticaria (Hives)': { urgency: 'low', text: 'Itchy raised welts that come and go. Seek urgent help if there is lip or tongue swelling or trouble breathing.' },
  'Vascular Tumors': { urgency: 'low', text: 'Blood-vessel growths such as haemangiomas and cherry angiomas.' },
  Vasculitis: { urgency: 'high', text: 'Inflammation of blood vessels causing purple spots. Needs medical assessment.' },
  'Warts, Molluscum and other Viral Infections': { urgency: 'low', text: 'Common viral skin growths. Often harmless and self-limiting.' },
  'Healthy skin': { urgency: 'low', text: 'No visible skin condition was detected in this photo.' },
}

export const URGENCY = {
  high: { label: 'See a doctor promptly', tone: 'red' },
  medium: { label: 'Book a medical review', tone: 'amber' },
  low: { label: 'Routine care / monitor', tone: 'green' },
}

export const IMAGE_TYPES = { dermoscopic: 'Dermoscopic image', skin_photo: 'Clinical skin photo', not_skin: 'Not a skin image' }

// Free-text disease name -> diffusion-model class (the DDPM was trained on the 7 HAM10000 lesion types)
export const GEN_SYNONYMS = {
  mel: ['melanoma', 'malignant melanoma', 'skin cancer melanoma', 'lentigo maligna', 'acral melanoma', 'nodular melanoma'],
  nv: ['mole', 'moles', 'nevus', 'nevi', 'naevus', 'melanocytic nevus', 'birthmark mole', 'beauty spot', 'dysplastic nevus'],
  bcc: ['basal cell carcinoma', 'bcc', 'rodent ulcer', 'basal cell cancer', 'basalioma'],
  akiec: ['actinic keratosis', 'solar keratosis', "bowen's disease", 'bowen disease', 'intraepidermal carcinoma', 'squamous cell carcinoma in situ', 'akiec'],
  bkl: ['seborrheic keratosis', 'seborrhoeic keratosis', 'benign keratosis', 'solar lentigo', 'age spot', 'liver spot', 'lichen planus-like keratosis', 'senile wart'],
  df: ['dermatofibroma', 'fibrous histiocytoma', 'skin nodule', 'df'],
  vasc: ['vascular lesion', 'cherry angioma', 'angioma', 'hemangioma', 'haemangioma', 'angiokeratoma', 'pyogenic granuloma', 'spider angioma'],
}

// Free-text -> general skin condition (for diseases the generator cannot draw)
export const CONDITION_KEYWORDS = {
  'Acne and Rosacea': ['acne', 'pimple', 'rosacea', 'blackhead', 'whitehead', 'zit'],
  Eczema: ['eczema', 'dermatitis'],
  'Atopic Dermatitis': ['atopic'],
  'Psoriasis, Lichen Planus and related': ['psoriasis', 'lichen planus', 'pityriasis'],
  'Tinea, Ringworm, Candidiasis (Fungal)': ['ringworm', 'tinea', 'fungal', 'candida', 'candidiasis', 'jock itch', "athlete's foot", 'athletes foot'],
  'Warts, Molluscum and other Viral Infections': ['wart', 'molluscum', 'verruca'],
  'Urticaria (Hives)': ['hives', 'urticaria'],
  'Herpes, HPV and other STDs': ['herpes', 'cold sore', 'hpv', 'shingles', 'genital'],
  'Cellulitis, Impetigo and other Bacterial Infections': ['cellulitis', 'impetigo', 'boil', 'abscess', 'folliculitis'],
  'Scabies, Lyme Disease and other Infestations/Bites': ['scabies', 'lyme', 'bite', 'lice'],
  'Hair Loss (Alopecia) and other Hair Diseases': ['alopecia', 'hair loss', 'baldness', 'dandruff'],
  'Nail Fungus and other Nail Disease': ['nail'],
  'Light Diseases and Disorders of Pigmentation': ['vitiligo', 'melasma', 'sunburn', 'pigmentation', 'freckle'],
  'Lupus and other Connective Tissue Diseases': ['lupus', 'scleroderma', 'dermatomyositis'],
  'Poison Ivy and other Contact Dermatitis': ['poison ivy', 'contact dermatitis', 'allergy rash', 'allergic rash'],
  'Bullous Disease': ['blister', 'pemphigus', 'pemphigoid', 'bullous'],
  Vasculitis: ['vasculitis', 'purpura'],
  'Exanthems and Drug Eruptions': ['drug rash', 'drug eruption', 'measles', 'chickenpox', 'viral rash', 'exanthem'],
}

export function matchDisease(text) {
  const t = text.trim().toLowerCase()
  if (!t) return null
  for (const [cls, words] of Object.entries(GEN_SYNONYMS)) {
    if (words.some((w) => t === w || t.includes(w) || (w.length > 4 && w.includes(t)))) return { type: 'generate', cls }
  }
  for (const [cond, words] of Object.entries(CONDITION_KEYWORDS)) {
    if (words.some((w) => t.includes(w) || (w.length > 4 && t.length > 3 && w.includes(t)))) return { type: 'condition', name: cond }
  }
  return { type: 'unknown' }
}

export const ALL_DISEASE_SUGGESTIONS = [...new Set([...Object.values(GEN_SYNONYMS).flat(), ...Object.values(CONDITION_KEYWORDS).flat()])]
  .filter((w) => w.length > 3).sort()

// Plain names for the 24 groups (the group names stay the keys). Same as backend/services/skin_names.py.
export const LABELS = {
  'Acne and Rosacea': 'Acne or rosacea',
  'Actinic Keratosis, BCC and other Malignant Lesions': 'Possible skin cancer (actinic keratosis, BCC)',
  'Atopic Dermatitis': 'Atopic dermatitis (eczema)',
  'Bullous Disease': 'Blistering skin disease',
  'Cellulitis, Impetigo and other Bacterial Infections': 'Bacterial skin infection (impetigo, cellulitis)',
  Eczema: 'Eczema',
  'Exanthems and Drug Eruptions': 'Viral rash or drug rash',
  'Hair Loss (Alopecia) and other Hair Diseases': 'Hair loss (alopecia) or scalp condition',
  'Herpes, HPV and other STDs': 'Herpes or HPV (viral infection)',
  'Light Diseases and Disorders of Pigmentation': 'Pigment change (vitiligo, melasma, sun damage)',
  'Lupus and other Connective Tissue Diseases': 'Lupus or other autoimmune skin disease',
  'Melanoma, Nevi and Moles': 'Mole (check for melanoma)',
  'Nail Fungus and other Nail Disease': 'Nail fungus or nail disease',
  'Poison Ivy and other Contact Dermatitis': 'Contact dermatitis (allergic or irritant rash)',
  'Psoriasis, Lichen Planus and related': 'Psoriasis or lichen planus',
  'Scabies, Lyme Disease and other Infestations/Bites': 'Bites, scabies or infestation',
  'Seborrheic Keratoses and other Benign Tumors': 'Harmless skin growth (seborrhoeic keratosis)',
  'Systemic Disease': 'Skin sign of an internal disease',
  'Tinea, Ringworm, Candidiasis (Fungal)': 'Fungal infection (ringworm, candida)',
  'Urticaria (Hives)': 'Hives (urticaria)',
  'Vascular Tumors': 'Blood-vessel growth (haemangioma)',
  Vasculitis: 'Vasculitis (inflamed blood vessels)',
  'Warts, Molluscum and other Viral Infections': 'Warts or molluscum (viral)',
  'Healthy skin': 'Healthy skin',
}
export const skinLabel = (name) => LABELS[name] || name

/** 'sure' | 'likely' | 'unsure' for the conditions list (most likely first). Same rule as the server. */
export function certaintyOf(conds) {
  if (!conds?.length) return 'unsure'
  const p0 = conds[0].probability
  const p1 = conds[1]?.probability || 0
  if (p0 < 0.3 || p0 - p1 < 0.08) return 'unsure'
  return p0 >= 0.55 && p0 - p1 >= 0.25 ? 'sure' : 'likely'
}

// A separate malignancy alert takes priority over the general condition group.
export function clinicalGuidance(result) {
  const top = result.skin_conditions?.[0]
  const flagged = !!result.malignancy_risk?.flag
  const unsure = certaintyOf(result.skin_conditions) === 'unsure'
  const level = CONDITIONS[top?.name]?.urgency
  const urgency = flagged || level === 'high' ? URGENCY.high :
    unsure || level === 'medium' ? URGENCY.medium : URGENCY[level]
  return { flagged, unsure, urgency }
}
