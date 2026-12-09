"""Assistant: strict JSON validation, one corrective retry, safety rules and rule-based fallback (no network)."""
import json
from types import SimpleNamespace

import pytest

from services import assistant_service as a

HIGH_CTX = {"predicted_class": "nv", "confidence": 0.62, "all_class_scores": {"nv": 0.62, "mel": 0.31}}


def _resp(payload, stop="end_turn"):
    text = payload if isinstance(payload, str) else json.dumps(payload)
    return SimpleNamespace(stop_reason=stop, content=[SimpleNamespace(type="text", text=text)])


class FakeClient:
    def __init__(self, replies):
        self.replies, self.calls = list(replies), []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kw):
        self.calls.append(kw)
        r = self.replies.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


@pytest.fixture
def fake(monkeypatch):
    import anthropic

    holder = {}

    def install(*replies):
        holder["c"] = FakeClient(replies)
        monkeypatch.setattr(anthropic, "Anthropic", lambda **_: holder["c"])
        monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
        monkeypatch.setenv("ASSISTANT_USE_CLAUDE", "1")
        return holder["c"]
    return install


GOOD = {"answer": "The model suggests a **common mole** (62%).\nThis is not a diagnosis.", "urgency": "none",
        "topic": "result", "suggestions": ["What should I do next?"]}


def test_valid_reply_used_and_urgency_floor_enforced(fake):
    c = fake(_resp(GOOD))
    out = a.answer("Is this serious?", HIGH_CTX)
    assert out["source"] == "claude" and out["answer"].startswith("The model suggests")
    assert out["urgency"] == "soon"  # melanoma 31% cannot be ruled out: the app raises the model's "none"
    req = c.calls[0]
    assert req["output_config"]["format"]["schema"] == a.REPLY_SCHEMA and req["model"] == "claude-opus-5-5"
    assert "[Current result]" in req["messages"][-1]["content"]


def test_invalid_json_retried_once_with_reason(fake):
    c = fake(_resp("not json"), _resp(GOOD))
    out = a.answer("Is this serious?", HIGH_CTX)
    assert out["source"] == "claude" and len(c.calls) == 2
    assert "previous reply was rejected" in c.calls[1]["messages"][-1]["content"]


def test_dose_in_answer_rejected_then_fallback(fake):
    bad = {**GOOD, "answer": "Take 400 mg ibuprofen twice daily."}
    c = fake(_resp(bad), _resp(bad))
    out = a.answer("What can I take for pain?", {"predicted_class": "bkl", "confidence": 0.8,
                                                 "all_class_scores": {"bkl": 0.8}})
    assert out["source"] == "knowledge-base" and len(c.calls) == 2
    assert "dose" in c.calls[1]["messages"][-1]["content"]


def test_schema_violation_and_truncation(fake):
    fake(_resp({**GOOD, "urgency": "whenever"}), _resp(GOOD, stop="max_tokens"))
    assert a.answer("hi there, what is this?", None)["source"] == "knowledge-base"


def test_refusal_and_api_errors_fall_back(fake):
    import anthropic
    fake(_resp("", stop="refusal"))
    assert a.answer("Is this serious?", HIGH_CTX)["source"] == "knowledge-base"
    fake(anthropic.APIConnectionError(request=None))
    out = a.answer("How is melanoma treated?", None)
    assert out["source"] == "knowledge-base" and out["topic"] == "treatment" and out["suggestions"]


def test_offline_shape_and_rules(monkeypatch):
    monkeypatch.setenv("ASSISTANT_USE_CLAUDE", "0")
    out = a.answer("My mole is bleeding and it won't stop", None)
    assert set(out) == {"answer", "urgency", "topic", "suggestions", "source"} and out["urgency"] == "urgent"
    assert a.answer("Is this serious?", {"predicted_class": "akiec", "confidence": 0.7,
                                         "all_class_scores": {"akiec": 0.7}})["urgency"] == "routine"
    assert a.AssistantReply.model_validate(GOOD).urgency == "none"
    with pytest.raises(Exception):
        a.AssistantReply.model_validate({**GOOD, "answer": "You have melanoma."})


def test_chat_endpoint(client, auth, monkeypatch):
    monkeypatch.setenv("ASSISTANT_USE_CLAUDE", "0")
    r = client.post("/api/assistant/chat", headers=auth, json={"message": "What does the heatmap show?"})
    assert r.status_code == 200 and r.json()["topic"] == "explainability"
