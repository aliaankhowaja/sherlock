"""envfile: a .env fills only what the shell did not export."""

from sherlock import envfile


# --- envfile -------------------------------------------------------------------------------------------------------

def test_envfile_parse_and_load(tmp_path, monkeypatch):
    (tmp_path / ".env").write_text('# comment\nexport A="1"\nB=2 # not a comment\n  C = spaced  \n', encoding="utf-8")
    monkeypatch.delenv("A", raising=False)
    monkeypatch.delenv("B", raising=False)
    monkeypatch.setenv("C", "shell-wins")
    assert envfile.parse((tmp_path / ".env").read_text()) == {"A": "1", "B": "2", "C": "spaced"}
    envfile.load(tmp_path)
    import os
    assert os.environ["A"] == "1" and os.environ["B"] == "2" and os.environ["C"] == "shell-wins"
