"""Unscreened uploads must never silently enter the dermoscopy classifier."""
import pytest


@pytest.mark.parametrize('route,fields', [
    ('/api/predict', {}),
    ('/api/predict', {'force_dermoscopic': 'true'}),
    ('/api/predict/live', {}),
])
def test_missing_screener_blocks_analysis(client, auth, sample_image, monkeypatch, route, fields):
    from services.ml_service import MLService
    service = MLService.instance()
    service.wait_ready()
    monkeypatch.setattr(service, 'screener', None)
    with sample_image.open('rb') as image:
        response = client.post(route, headers=auth, data=fields,
                               files={'file': ('photo.jpg', image, 'image/jpeg')})
    assert response.status_code == 503
    assert 'Image screening unavailable' in response.text
