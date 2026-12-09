"""MedSigLIP: downloaded with a token the super admin enters (never stored), then a zero-shot second opinion."""
import time

import httpx

from tests.test_auth import csrf
from tests.test_review_share_passkeys import _prediction
from tests.test_superadmin import super_browser


def _fake_hub(monkeypatch, tmp_path):
    """A pretend huggingface.co: a gated SigLIP model, an open CLIP model and an unsupported (BERT) one."""
    import json as _json

    from services import model_registry as reg
    files = {"config.json": None, "model.safetensors": b"w" * 2048, "preprocessor_config.json": b"{}", "tokenizer.json": b"{}"}
    types = {"google/medsiglip-448": "siglip", "someone/derm-clip": "clip", "someone/text-bert": "bert"}

    def handler(request):
        url = str(request.url)
        auth = request.headers.get("authorization", "")
        repo = next((r for r in types if f"/{r}/" in url or url.endswith(f"/{r}") or f"/models/{r}?" in url), None)
        if repo is None:
            return httpx.Response(404, json={"error": "not found"})
        if repo.startswith("google/") and auth != "Bearer hf_good_token_123":
            return httpx.Response(401, json={"error": "gated"})
        if "/api/models/" in url:
            return httpx.Response(200, json={"siblings": [{"rfilename": f, "size": 10} for f in [*files, "README.md", "pytorch_model.bin"]]})
        name = url.rsplit("/", 1)[-1]
        if name == "config.json":
            return httpx.Response(200, content=_json.dumps({"model_type": types[repo]}).encode())
        return httpx.Response(200, content=files.get(name) or b"")

    real = httpx.Client
    monkeypatch.setattr(reg.httpx, "Client", lambda **kw: real(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(reg, "folder", lambda key: tmp_path / key)
    monkeypatch.setattr(reg, "path", lambda key: (tmp_path / key) if (tmp_path / key / "config.json").exists() else None)
    return reg


def _wait(sa, key):
    for _ in range(100):
        m = next(x for x in sa.get("/api/admin/ai-models").json()["extra"] if x["key"] == key)
        if not m["downloading"]:
            return m
        time.sleep(0.05)
    raise AssertionError("download did not finish")


def test_ai_models_page_add_download_switch_and_second_opinion(client, sample_image, monkeypatch, tmp_path):
    from config import settings
    sa = super_browser()
    reg = _fake_hub(monkeypatch, tmp_path)
    p = _prediction(sa, sample_image)
    page = sa.get("/api/admin/ai-models").json()
    assert {c["id"] for c in page["core"]} >= {"main", "dino", "clip", "panderm", "spot_finder"}
    med = next(x for x in page["extra"] if x["key"] == "medsiglip")
    assert med["installed"] is False and med["link"] == "https://huggingface.co/google/medsiglip-448"
    assert sa.get(f"/api/history/{p['id']}/second-opinions").json() == []

    # MedSigLIP is gated: without the right token a clear message, with it the download works (offline mode no matter)
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    sa.post("/api/admin/ai-models/extra/medsiglip/download", json={"token": "hf_wrong"}, headers=csrf(sa))
    assert "accept the model's terms" in _wait(sa, "medsiglip")["error"]
    sa.post("/api/admin/ai-models/extra/medsiglip/download", json={"token": "hf_good_token_123"}, headers=csrf(sa))
    m = _wait(sa, "medsiglip")
    assert m["installed"] and m["error"] is None and m["downloaded_mb"] >= 0
    assert not (tmp_path / "medsiglip" / "pytorch_model.bin").exists()          # only what is needed
    assert "hf_good_token" not in str([f.read_text(errors="ignore") for f in settings.DATA_DIR.glob("*.json")])

    # add a model by its link; an unsupported kind of model is refused; bad links too
    assert sa.post("/api/admin/ai-models/extra", json={"link": "https://example.com/x"}, headers=csrf(sa)).status_code == 422
    r = sa.post("/api/admin/ai-models/extra", json={"link": "https://huggingface.co/someone/derm-clip/tree/main", "name": "Derm CLIP"}, headers=csrf(sa))
    assert r.status_code == 201 and r.json()["repo"] == "someone/derm-clip"
    assert _wait(sa, r.json()["key"])["installed"]
    bad = sa.post("/api/admin/ai-models/extra", json={"link": "someone/text-bert"}, headers=csrf(sa)).json()
    assert "SigLIP or CLIP" in _wait(sa, bad["key"])["error"]

    # second opinions from every active extra model; switching one off removes it
    monkeypatch.setattr(reg, "classify", lambda key, img: {"probs": {"akiec": .05, "bcc": .05, "bkl": .1, "df": .05, "mel": .6,
                                                                     "nv": .1, "vasc": .05}, "top": "mel"})
    ops = sa.get(f"/api/history/{p['id']}/second-opinions").json()
    assert {o["key"] for o in ops} == {"medsiglip", r.json()["key"]} and all(o["top"] == "mel" for o in ops)
    assert sa.put(f"/api/admin/ai-models/extra/{r.json()['key']}", json={"enabled": False}, headers=csrf(sa)).json()["enabled"] is False
    assert sa.put("/api/admin/ai-models/extra/medsiglip", json={"weight": 0.9}, headers=csrf(sa)).status_code == 422
    assert sa.put("/api/admin/ai-models/extra/medsiglip", json={"weight": 0.2}, headers=csrf(sa)).json()["weight"] == 0.2

    # core switches: the spot finder can be switched off
    assert sa.put("/api/admin/ai-models/switches", json={"spot_finder": False}, headers=csrf(sa)).status_code == 200
    assert sa.get(f"/api/history/{p['id']}/spots").json()["available"] is False
    sa.put("/api/admin/ai-models/switches", json={"spot_finder": True}, headers=csrf(sa))

    # remove: MedSigLIP stays listed (to download again), other models go
    assert sa.delete(f"/api/admin/ai-models/extra/{r.json()['key']}", headers=csrf(sa)).json()["removed"]
    assert sa.delete("/api/admin/ai-models/extra/medsiglip", headers=csrf(sa)).json()["removed"]
    keys = [x["key"] for x in sa.get("/api/admin/ai-models").json()["extra"]]
    assert "medsiglip" in keys and r.json()["key"] not in keys


def test_features_per_role_switch_new_features(client, sample_image):
    from tests.test_auth import verified_browser
    sa = super_browser()
    doc = verified_browser(client, "feature.doc@example.org")      # a clinician
    p = _prediction(doc, sample_image)
    got = sa.get("/api/admin/features").json()
    assert {"messages", "send_alerts", "spot_finder", "second_opinion", "pdf_report", "appointments", "poster"} <= set(got["features"])
    assert "patient" in got["allowed"]["messages"] and "patient" not in got["allowed"]["send_alerts"]
    off = [r for r in got["allowed"]["pdf_report"] if r != "clinician"]
    assert sa.put("/api/admin/features", json={"pdf_report": off}, headers=csrf(sa)).status_code == 200
    assert doc.get(f"/api/history/{p['id']}/report.pdf").status_code == 403
    assert sa.put("/api/admin/features", json={"pdf_report": off + ["clinician"]}, headers=csrf(sa)).status_code == 200
    from services import settings_service
    settings_service.clear_cache()
    assert doc.get(f"/api/history/{p['id']}/report.pdf").status_code == 200


def test_medsiglip_zero_shot_runs_on_a_siglip_model(tmp_path, monkeypatch):
    """The real loading and zero-shot code, on a tiny randomly initialised model of the same architecture."""
    from PIL import Image
    from tokenizers import Tokenizer, models, pre_tokenizers
    from transformers import (PreTrainedTokenizerFast, SiglipConfig, SiglipImageProcessor, SiglipModel,
                              SiglipProcessor)

    from services import model_registry as reg
    small = {"hidden_size": 32, "intermediate_size": 64, "num_attention_heads": 2, "num_hidden_layers": 1}
    cfg = SiglipConfig(text_config={**small, "vocab_size": 200, "max_position_embeddings": 64},
                       vision_config={**small, "image_size": 448, "patch_size": 32})
    SiglipModel(cfg).save_pretrained(tmp_path)
    words = "a dermatoscopic image of melanoma nevus benign mole basal cell carcinoma keratosis".split()
    tk = Tokenizer(models.WordLevel({"[PAD]": 0, "[UNK]": 1, **{w: i + 2 for i, w in enumerate(words)}}, unk_token="[UNK]"))
    tk.pre_tokenizer = pre_tokenizers.Whitespace()
    fast = PreTrainedTokenizerFast(tokenizer_object=tk, pad_token="[PAD]", unk_token="[UNK]", model_max_length=64)
    SiglipProcessor(image_processor=SiglipImageProcessor(size={"height": 448, "width": 448}), tokenizer=fast).save_pretrained(tmp_path)
    monkeypatch.setattr(reg, "path", lambda key: tmp_path)
    reg._loaded.pop("tiny", None)
    r = reg.classify("tiny", Image.new("RGB", (300, 220), (170, 110, 90)))
    assert set(r["probs"]) == set(reg.PROMPTS) and abs(sum(r["probs"].values()) - 1) < 1e-3
    assert r["top"] in reg.PROMPTS and (tmp_path / "skinfair_text_features.json").exists()
