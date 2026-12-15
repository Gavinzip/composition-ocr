from app.essay_review import Focus, Improvement, anchor_advice
from app.services.essay_annotations import ProposedMark, UncertainRange, anchor_marks
import json

from fastapi import FastAPI
from fastapi.testclient import TestClient

import app.essay_review as review


def test_repeated_quote_is_not_guessed():
    item = Improvement(paragraph=1, quote="開心", replacement="欣喜", reason="更精準")
    result = anchor_advice([item], ["開心又開心"], [])
    assert result[0]["needs_review"] and result[0]["start"] is None


def test_supplementary_character_uses_unicode_offsets():
    item = Improvement(paragraph=1, quote="𠮷野", replacement="美麗的原野", reason="描寫")
    result = anchor_advice([item], ["走過𠮷野回家"], [])
    assert (result[0]["start"], result[0]["end"]) == (2, 4)


def test_uncertain_range_is_not_certainty():
    item = Focus(paragraph=1, quote="遇見恐龍", kind="issue", category="off_topic", basis="真實出遊", reason="突兀", suggestion="核對")
    result = anchor_advice([item], ["我遇見恐龍"], [UncertainRange(paragraph=1, start=2, end=3)])
    assert result[0]["needs_review"] is True


def test_overlapping_advice_requires_review():
    items = [
        Improvement(paragraph=1, quote="看見恐龍", replacement="發現恐龍", reason="用詞"),
        Improvement(paragraph=1, quote="恐龍出現", replacement="恐龍跑來", reason="用詞"),
    ]
    result = anchor_advice(items, ["我看見恐龍出現"], [])
    assert [item["needs_review"] for item in result] == [True, True]


def test_insert_delete_and_conflicting_marks():
    marks = [
        ProposedMark(paragraph=1, quote="開心笑", kind="edit", replacement="開心地笑", reason="補字"),
        ProposedMark(paragraph=1, quote="開心笑", kind="edit", replacement="高興笑", reason="衝突"),
        ProposedMark(paragraph=1, quote="回家了了", kind="edit", replacement="回家了", reason="刪重字"),
    ]
    result, discarded = anchor_marks(marks, ["開心笑後回家了了"], [])
    assert [m["kind"] for m in result] == ["insert", "delete"]
    assert discarded == 1


def test_route_uses_level_genre_and_title_without_external_calls(monkeypatch):
    captured = []
    reply = {
        "marks": [], "suggestions": [], "idioms": [],
        "focus": [{"paragraph": 1, "quote": "遇見恐龍", "kind": "issue", "category": "off_topic",
                   "basis": "真實出遊", "reason": "情節突兀", "suggestion": "核對題意"}],
        "improvements": [{"paragraph": 1, "quote": "遇見恐龍", "replacement": "看見恐龍",
                          "reason": "詞語較明確"}],
    }

    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            return {}

    def fake_send(model, headers, content, **kwargs):
        captured.append((json.loads(content), kwargs["instructions"]))
        return Response()

    monkeypatch.setattr(review, "provider_config", lambda: ("openai", "fake", "", {}))
    monkeypatch.setattr(review.openai_response, "send", fake_send)
    monkeypatch.setattr(review.openai_response, "output_text", lambda body: json.dumps(reply, ensure_ascii=False))
    monkeypatch.setattr(review, "verify_marks", lambda marks, *args, **kwargs: marks)
    app = FastAPI()
    app.include_router(review.router)
    client = TestClient(app)
    payload = {"level": "high", "genre": "descriptive", "text": "我在公園遇見恐龍", "title": ""}
    result = client.post("/api/essay-review", json=payload)
    assert result.status_code == 200
    assert result.json()["focus"] == []
    assert result.json()["improvements"][0]["quote"] == "遇見恐龍"
    assert "高中" in captured[0][1] and "描寫文" in captured[0][1]
    payload.update(level="elementary", genre="narrative", title="真實出遊")
    result = client.post("/api/essay-review", json=payload)
    assert result.status_code == 200
    assert result.json()["focus"][0]["basis"] == "真實出遊"
    assert "國小" in captured[1][1] and "記敘文" in captured[1][1]
    assert len(captured) == 2


def test_reference_examples_differ_by_level_and_genre():
    examples = review.REFERENCE_EXAMPLES
    assert len({examples[level]['narrative'][1] for level in ('elementary', 'middle', 'high')}) == 3
    assert len({examples['middle'][genre][1] for genre in examples['middle']}) == 4
    assert examples['elementary']['narrative'][0] == examples['high']['narrative'][0]
