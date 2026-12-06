import pytest
from cases import CASES
from harness import advise, log_run, score


@pytest.mark.parametrize("case, student, request_text", CASES, ids=[c[0] for c in CASES])
def test_plan_passes_the_check(case, student, request_text):
    output, thread = advise(student, request_text)
    report = score(output)
    log_run(case, thread, report.passed)
    failed = [r.reason for r in report.results if not r.pass_]
    assert report.passed, f"thread {thread}: {failed}\n{output}"
