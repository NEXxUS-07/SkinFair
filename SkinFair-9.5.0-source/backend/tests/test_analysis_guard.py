import io
import numpy as np
from PIL import Image, ImageDraw
import pytest
from services.analysis_checks import decode, assess
from services.photo_check import check


def test_remove_location_and_normalize_orientation():
    photo = Image.new('RGB', (320, 400))
    exif = Image.Exif()
    exif[274] = 6
    exif[270] = 'private description'
    data = io.BytesIO()
    photo.save(data, format='JPEG', exif=exif)
    clean = decode(data.getvalue())
    assert clean.size == (400,320)
    assert not clean.info and not clean.getexif()


def test_outline_and_centroid():
    photo = Image.new('RGB', (512,512), (225,180,150))
    ImageDraw.Draw(photo).ellipse((306,206,406,306), fill=(95,45,40))
    data = io.BytesIO()
    photo.save(data, format='PNG')
    result = check(data.getvalue())
    region = result['measures']['lesion']
    assert region['centre'] == pytest.approx([356/512,.5],abs=.01)
    assert len(region['outline']) >= 8
    assert 'off_centre' in {x['code'] for x in result['issues']}


def test_uncertainty_fail_closed():
    p = np.array([.52,.48,0,0,0,0,0])
    out = assess(None, p, [p,p[::-1]], 0)
    assert out['status'] == 'uncertain'
    assert {r['code'] for r in out['reasons']} == {'unavailable','close_scores','disagreement'}
    with pytest.raises(ValueError):
        assess(None, p * np.nan, [], 0)
