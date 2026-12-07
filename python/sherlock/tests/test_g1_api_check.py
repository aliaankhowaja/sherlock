"""sherlock-rec g1-api-check: the smoke test reads the provider from the environment and prints one JSON block."""

import json

from api_stub import ChatStub

from sherlock.cli import main


def test_g1_api_check_scores_the_sample_card_through_a_stub(monkeypatch, capsys, tmp_path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("SHERLOCK_G1_PROVIDER", "openai_compat")  # the flags only override what the environment sets
    monkeypatch.setenv("SHERLOCK_G1_MODEL", "stub")
    with ChatStub(replies=['{"needs_restore": "yes", "confidence": 80}']) as stub:
        monkeypatch.setenv("SHERLOCK_G1_BASE_URL", stub.url)
        monkeypatch.setenv("SHERLOCK_G1_API_KEY", "k-123")
        code = main(["g1-api-check", "--passes", "2"])
    cap = capsys.readouterr()
    out = json.loads(cap.out or "null") or cap.err
    assert code == 0, cap.err
    assert out["scores"] == [0.8, 0.8] and out["agree"] is True


def test_g1_api_check_without_a_provider_is_a_clean_error(monkeypatch, capsys, tmp_path):
    monkeypatch.chdir(tmp_path)
    for k in ("SHERLOCK_G1_PROVIDER", "SHERLOCK_G1_MODEL"):
        monkeypatch.delenv(k, raising=False)
    assert main(["g1-api-check"]) != 0
    assert "sherlock-rec:" in capsys.readouterr().err
