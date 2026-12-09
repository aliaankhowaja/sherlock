"""`sherlock test` waits for the dev server to save its threads before stopping it (the "Thread ... not found" flake)."""
from sherlock.testrun import _wait_saved


def test_returns_once_every_thread_is_in_the_saved_store(tmp_path):
    folder = tmp_path / ".langgraph_api"
    folder.mkdir()
    (folder / ".langgraph_ops.pckl").write_bytes(b"\x80...thread-a...thread-b...")
    assert _wait_saved(tmp_path, ["thread-a", "thread-b"], seconds=0)


def test_gives_up_when_a_thread_is_never_saved(tmp_path):
    folder = tmp_path / ".langgraph_api"
    folder.mkdir()
    (folder / ".langgraph_ops.pckl").write_bytes(b"\x80...thread-a...")
    assert not _wait_saved(tmp_path, ["thread-a", "thread-b"], seconds=0.6)


def test_does_not_wait_for_an_app_that_keeps_no_store(tmp_path):
    assert _wait_saved(tmp_path, ["thread-a"], seconds=60)
