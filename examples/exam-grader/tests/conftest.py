import os
import threading

import pytest

from exam_grader.stub_llm import serve


@pytest.fixture(scope="session", autouse=True)
def stub_model():
    """The deterministic stand-in model, on a free port, for the whole test session."""
    server = serve(0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    os.environ["LLM_BASE_URL"] = f"http://127.0.0.1:{server.server_address[1]}/v1"
    yield
    server.shutdown()
