import hashlib
import json
import uuid
import pytest
from services.research_ensemble import ARCH, CLASSES, RUN, manifest


def test_disabled_and_restricted(client, auth):
    from tests.test_auth import verified_browser
    from config import settings
    path = f'/api/research/ensemble/{uuid.uuid4()}'
    assert not settings.RESEARCH_ENSEMBLE_SHA256
    assert client.get(path, headers=auth).status_code == 404
    other = verified_browser(client, 'ensemble-check@example.org')
    assert other.get(path).status_code == 403


def test_report_integrity_and_label_order(tmp_path):
    weights = tmp_path/'dino.pth'
    weights.write_bytes(b'placeholder for integrity checks')
    data = dict(run=RUN, classes=CLASSES, weights={'dino':1}, threshold=.2,
                backbones=ARCH, checkpoint_sha256={'dino':hashlib.sha256(weights.read_bytes()).hexdigest()})
    def write():
        file = tmp_path/'ensemble-report.json'
        file.write_text(json.dumps(data))
        return hashlib.sha256(file.read_bytes()).hexdigest()
    trusted = write()
    assert manifest(tmp_path, trusted)['threshold'] == .2
    with pytest.raises(ValueError):
        manifest(tmp_path, '0'*64)
    for key, value in (('classes', CLASSES[::-1]), ('threshold', -1), ('weights', {'../path':1}),
                       ('run',RUN+'-smoke'), ('weights',{'dino':.8})):
        old = data[key]
        data[key] = value
        with pytest.raises(ValueError):
            manifest(tmp_path, write())
        data[key] = old
    weights.write_bytes(b'changed')
    with pytest.raises(ValueError):
        manifest(tmp_path, write())


def test_comparison_is_read_only(client, auth, sample_image, monkeypatch):
    from config import settings
    from routers import research
    from types import SimpleNamespace
    with open(sample_image, 'rb') as f:
        response = client.post('/api/predict', headers=auth, files={'file':('sample.jpg', f, 'image/jpeg')},
                               data={'force_dermoscopic':'true','explain':'false'})
    assert response.status_code == 200
    pid = response.json()['id']
    path = '/api/research/ensemble/' + pid
    monkeypatch.setattr(settings, 'RESEARCH_ENSEMBLE_SHA256', 'a'*64)
    svc = research.MLService.instance()
    monkeypatch.setattr(research, '_engine', SimpleNamespace(predict=lambda image: {'research_only':True}))
    for kind, expected in [('other',422), ('dermoscopic',200)]:
        monkeypatch.setattr(svc, 'screen', lambda *a, **kw: {'image_type':kind})
        result = client.get(path, headers=auth)
        assert result.status_code == expected, result.text
    assert result.json()['research_only']
    saved = client.get('/api/history/'+pid, headers=auth).json()
    assert saved['predicted_class'] == result.json()['existing_class']


def test_log_redaction():
    from security import _safe_path
    assert _safe_path('/static/uploads/a.jpg?ticket=secret') == '/static/uploads/a.jpg'
    assert 'secret' not in _safe_path('/api/public/share/secret/opinion')
