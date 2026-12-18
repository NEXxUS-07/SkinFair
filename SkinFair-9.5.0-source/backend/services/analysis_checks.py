"""Checks supplement the calibrated detector. They do not establish clinical confidence."""
from io import BytesIO
import numpy as np
from PIL import Image, ImageOps


def decode(data):
    with Image.open(BytesIO(data), formats=('JPEG', 'PNG')) as source:
        w, h = source.size
        if w*h > 24_000_000 or max(w, h) > 12_000 or max(w, h) > 16*min(w, h) or getattr(source, 'is_animated', False):
            raise ValueError('Unsupported photo dimensions or animation')
        # Normalize rotation before discarding location, EXIF, embedded previews and text.
        image = ImageOps.exif_transpose(source).convert('RGB')
        image.info.clear()
        return image


def flag_uncertainty(result, code, message):
    result['status'] = 'uncertain'
    reasons = result.setdefault('reasons', [])
    if not any(r['code'] == code for r in reasons):
        reasons.append({'code': code, 'message': message})


def assess(result, scores, opinions, index):
    p = np.asarray(scores)
    if (p.shape != (7,) or not np.isfinite(p).all() or (p < 0).any()
            or not np.isclose(p.sum(), 1, atol=.001)):
        raise ValueError('Invalid probability vector')
    if not result or result.get('status') not in ('confident', 'uncertain'):
        result = {}
        flag_uncertainty(result, 'unavailable', 'Reliability checks unavailable. Request clinical review.')
    if p[index] < .5:
        flag_uncertainty(result, 'low_confidence', 'The selected class has a low model score.')
    if np.diff(np.sort(p)[-2:])[0] < .10:
        flag_uncertainty(result, 'close_scores', 'Two classes have similar scores.')
    if any(int(np.argmax(o)) != index for o in opinions if o is not None):
        flag_uncertainty(result, 'disagreement', 'Model predictions or the melanoma decision rule disagree.')
    return result
