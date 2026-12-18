from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app import luna
from app.services import reducto_reader


def test_cloud_reducto_requires_platform_and_separate_key(monkeypatch):
    monkeypatch.delenv("REDUCTO_API_KEY", raising=False)
    state = SimpleNamespace(member_name="demo", cloud_usage=SimpleNamespace(source="platform"))
    request = SimpleNamespace(state=state)
    assert luna.reader_config(request, "terra") is None
    with pytest.raises(HTTPException) as err:
        luna.reader_config(request, "reducto")
    assert err.value.status_code == 503
    monkeypatch.setenv("REDUCTO_API_KEY", "offline-test-only")
    assert luna.reader_config(request, "reducto") is reducto_reader.CLOUD_CONFIG
    state.cloud_usage.source = "subscription"
    with pytest.raises(HTTPException) as err:
        luna.reader_config(request, "reducto")
    assert err.value.status_code == 403


@pytest.mark.parametrize("part", ["corrections", "coaching"])
def test_grader_is_bound_to_consent_and_limited_to_text_models(part):
    opts = luna.Options(level="primary56", genre="other", title="", instructions="")
    body = dict(options=opts, columns={}, template_id="composition_400", part=part)
    drafts = [luna.TextDraft(**body, grader=model) for model in ("luna", "terra", "sol")]
    assert len({d.model_dump_json() for d in drafts}) == 3
    with pytest.raises(ValidationError):
        luna.TextDraft(**body, grader="reducto")
    assert luna.resolve_model(part) == luna.READERS["luna"]
    for draft in drafts:
        assert luna.resolve_model(part, grader=draft.grader) == luna.READERS[draft.grader]


def test_legacy_review_and_cloud_menu():
    from app.cloud_page import workbench

    assert luna.resolve_model("text_review") == luna.openai_response.GRADER
    assert luna.resolve_model("image_read", "reader") == "reader"
    option = '<input value="reducto">'
    assert option not in workbench(option)
    assert option in workbench(option, reducto=True)
