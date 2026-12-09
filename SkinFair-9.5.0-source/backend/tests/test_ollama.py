"""Optional local LLM (Ollama): connection test, model detection, assistant answers through the safety
pipeline, summaries and the vision second opinion. A tiny fake Ollama server stands in for the real one."""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from tests.test_auth import csrf
from tests.test_superadmin import super_browser

STATE = {"reply": None, "vision": None, "calls": []}


class FakeOllama(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/version":
            return self._send({"version": "0.9.0"})
        if self.path == "/api/tags":
            return self._send({"models": [{"name": "llama3.2:3b", "size": 2_000_000_000, "details": {"family": "llama"}},
                                          {"name": "qwen2.5vl:7b", "size": 6_000_000_000}]})
        self._send({}, 404)

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        STATE["calls"].append(req)
        if self.path == "/api/show":
            return self._send({"capabilities": ["completion", "vision"] if "vl" in req["model"] else ["completion"]})
        if self.path == "/api/chat":
            if req["messages"][-1].get("images"):
                return self._send({"message": {"role": "assistant", "content": json.dumps(STATE["vision"])}})
            reply = STATE["reply"]
            content = reply.pop(0) if isinstance(reply, list) else reply
            return self._send({"message": {"role": "assistant", "content": content}})
        self._send({}, 404)


@pytest.fixture(scope="module")
def ollama():
    srv = HTTPServer(("127.0.0.1", 0), FakeOllama)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_port}"
    srv.shutdown()


def _configure(sa, url, **kw):
    body = {"enabled": True, "base_url": url, "model": "llama3.2:3b", "vision_model": "qwen2.5vl:7b",
            "use_for_assistant": True, "use_for_summaries": True, "vision_second_opinion": False, **kw}
    r = sa.put("/api/admin/ollama", json=body, headers=csrf(sa))
    assert r.status_code == 200, r.text


def test_connection_and_model_detection(client, ollama):
    sa = super_browser()
    r = sa.post("/api/admin/ollama/test", json={"base_url": ollama}, headers=csrf(sa)).json()
    assert r["ok"] and r["version"] == "0.9.0"
    vision = {m["name"]: m["vision"] for m in r["models"]}
    assert vision == {"llama3.2:3b": False, "qwen2.5vl:7b": True}
    down = sa.post("/api/admin/ollama/test", json={"base_url": "http://127.0.0.1:9"}, headers=csrf(sa)).json()
    assert down["ok"] is False and "not running" in down["message"]
    assert sa.post("/api/admin/ollama/test", json={"base_url": "file:///etc"}, headers=csrf(sa)).status_code == 422


def test_assistant_uses_ollama_with_the_same_safety_rules(client, auth, ollama):
    sa = super_browser()
    _configure(sa, ollama)
    good = {"answer": "The model suggests a common mole. This is not a diagnosis.", "urgency": "none", "topic": "result",
            "suggestions": ["What next?"]}
    STATE["reply"] = json.dumps(good)
    r = client.post("/api/assistant/chat", headers=auth, json={"message": "is it ok?"}).json()
    assert r["source"] == "ollama" and r["answer"].startswith("The model suggests")

    # a dose is rejected, the corrective retry is accepted
    bad = {**good, "answer": "Take 500 mg of ibuprofen twice a day."}
    STATE["reply"] = [json.dumps(bad), json.dumps(good)]
    r = client.post("/api/assistant/chat", headers=auth, json={"message": "pain?"}).json()
    assert r["source"] == "ollama" and "mg" not in r["answer"]

    # two bad replies -> knowledge-base fallback; the urgency floor still applies to a melanoma result
    STATE["reply"] = [json.dumps(bad), "not json"]
    ctx = {"predicted_class": "mel", "confidence": 0.8, "all_class_scores": {"mel": 0.8, "nv": 0.2}}
    r = client.post("/api/assistant/chat", headers=auth, json={"message": "what now?", "context": ctx}).json()
    assert r["source"] == "knowledge-base" and r["urgency"] == "soon"

    # Ollama unreachable -> knowledge base
    _configure(sa, "http://127.0.0.1:9")
    r = client.post("/api/assistant/chat", headers=auth, json={"message": "hello"}).json()
    assert r["source"] == "knowledge-base"
    _configure(sa, ollama, enabled=False)


def test_summary_and_vision_second_opinion(client, auth, ollama, sample_image):
    sa = super_browser()
    _configure(sa, ollama, vision_second_opinion=True)
    STATE["vision"] = {"label": "nv", "confidence": 0.6, "reason": "Symmetric brown network."}
    with open(sample_image, "rb") as f:
        r = client.post("/api/predict", headers=auth, files={"file": ("x.jpg", f, "image/jpeg")},
                        data={"explain": "false", "force_dermoscopic": "true"})
    assert r.status_code == 200, r.text
    p = r.json()
    so = p["second_opinion"]
    assert so["label"] == "nv" and so["model"] == "qwen2.5vl:7b" and so["agrees"] == (p["predicted_class"] == "nv")
    assert so["evaluated"] is False  # no evaluation on file for this model: the UI labels it as unevaluated

    STATE["reply"] = json.dumps({"summary": "The model suggests a lesion that needs review by a doctor soon. "
                                            "This is not a diagnosis.", "next_steps": ["See a dermatologist"]})
    s = client.post("/api/assistant/summary", headers=auth, json={"prediction_id": p["id"], "audience": "patient"}).json()
    assert s["source"] == "ollama" and s["next_steps"]
    _configure(sa, ollama, enabled=False)
    s = client.post("/api/assistant/summary", headers=auth, json={"prediction_id": p["id"]}).json()
    assert s["source"] == "template" and s["summary"].endswith("This is not a diagnosis.")
    # turned off again -> no second opinion and no call to the vision model
    with open(sample_image, "rb") as f:
        r = client.post("/api/predict", headers=auth, files={"file": ("x.jpg", f, "image/jpeg")},
                        data={"explain": "false", "force_dermoscopic": "true"})
    assert r.json()["second_opinion"] is None
