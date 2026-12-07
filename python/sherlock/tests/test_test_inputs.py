"""The file-based test runner without a server: inputs parsing, CSV, accept, pairing by test id, the contract."""

import json
import urllib.error

import pytest
from test_contract import CONTRACT, validator

from sherlock.g3 import G3Error, parse_sse
from sherlock.inputs import InputsError, accept, load_cases, resolve_graphs
from sherlock.checks import CheckError, load_checks
from sherlock.testrun import RunnerError, _run_case, accept_session, load_settings, results_dir

LINES = [
    {"id": "a", "graph": "g1", "input": {"q": "one"}},
    {"id": "b", "input": {"q": "two"}, "expected": "ANSWER two"},
    {"id": "c", "graph": "g1", "input": {"q": "three"}, "expected": {"total": 3}},
]


def write(tmp_path, lines, name="inputs.jsonl"):
    path = tmp_path / name
    path.write_text("".join(x if isinstance(x, str) else json.dumps(x) + "\n" for x in lines), encoding="utf-8")
    return path


def errors_of(path):
    with pytest.raises(InputsError) as exc:
        load_cases(path)
    return exc.value.errors


def test_a_good_file_loads_in_order_and_keeps_expected_values(tmp_path):
    cases = load_cases(write(tmp_path, [LINES[0], "\n", *LINES[1:]]))
    assert [c.id for c in cases] == ["a", "b", "c"] and [c.line for c in cases] == [1, 3, 4]
    assert [c.has_expected for c in cases] == [False, True, True] and cases[2].expected == {"total": 3}


def test_every_problem_is_reported_with_its_line_number(tmp_path):
    path = write(tmp_path, ['{"id": "a", "input": {}}\n', "{not json\n", "[1]\n", {"input": {}}, {"id": "a", "input": {}},
                            {"id": "z", "input": "x"}, {"id": "y", "input": {}, "expect": 1},
                            {"id": "n", "input": {}, "expected": None}])
    errs = errors_of(path)
    assert [e.split(":")[1] for e in errs] == ["2", "3", "4", "5", "6", "7", "8"]
    assert "not valid JSON" in errs[0] and "JSON object" in errs[1] and "`id`" in errs[2]
    assert "duplicate id 'a' (first used on line 1)" in errs[3] and "`input`" in errs[4]
    assert "unknown key 'expect'" in errs[5] and "cannot be null" in errs[6]


def test_an_empty_or_missing_file_is_an_error(tmp_path):
    assert "no test cases" in errors_of(write(tmp_path, ["\n"]))[0]
    assert "no such file" in errors_of(tmp_path / "nope.jsonl")[0]


def test_csv_becomes_the_same_records(tmp_path):
    path = tmp_path / "inputs.csv"
    path.write_text("id,student_id,request,expected\nx,S1,hello,\ny,S2,,ANSWER\n", encoding="utf-8")
    a, b = load_cases(path)
    assert (a.id, a.input, a.has_expected) == ("x", {"student_id": "S1", "request": "hello"}, False)
    assert (b.id, b.input, b.expected) == ("y", {"student_id": "S2"}, "ANSWER")


def test_csv_problems_have_line_numbers(tmp_path):
    path = tmp_path / "inputs.csv"
    path.write_text("id,q\nx,1\n,2\ny,3,4\n", encoding="utf-8")
    assert [e.split(":")[1] for e in errors_of(path)] == ["3", "4"]
    path.write_text("name,q\nx,1\n", encoding="utf-8")
    assert "`id` column" in errors_of(path)[0]


def project(tmp_path, graphs):
    (tmp_path / "langgraph.json").write_text(json.dumps({"graphs": {g: f"./{g}.py:graph" for g in graphs}}))
    return tmp_path


def test_the_only_graph_is_the_default(tmp_path):
    cases = resolve_graphs(load_cases(write(tmp_path, [{"id": "a", "input": {}}])), project(tmp_path, ["g1"]))
    assert cases[0].graph == "g1"


def test_several_graphs_need_a_graph_name_and_it_must_exist(tmp_path):
    cases = load_cases(write(tmp_path, [{"id": "a", "input": {}}, {"id": "b", "graph": "nope", "input": {}}]))
    with pytest.raises(InputsError) as exc:
        resolve_graphs(cases, project(tmp_path, ["g1", "g2"]))
    assert "line 1 (a): `graph` is required" in exc.value.errors[0]
    assert "line 2 (b): graph 'nope' is not in langgraph.json" in exc.value.errors[1]


def test_the_graph_option_is_the_default_and_a_filter(tmp_path):
    cases = load_cases(write(tmp_path, [{"id": "a", "input": {}}, {"id": "b", "graph": "g2", "input": {}}]))
    assert [c.id for c in resolve_graphs(cases, project(tmp_path, ["g1", "g2"]), "g1")] == ["a"]


def test_accept_rewrites_only_the_named_lines_and_keeps_the_rest_untouched(tmp_path):
    odd = '{"id":"b","input":{"q":"two"},"expected":"old"}   \n'  # not how json.dumps writes it
    path = write(tmp_path, [LINES[0], "\n", odd, LINES[2]])
    before = path.read_text().splitlines(keepends=True)
    accept(path, {"a": "NEW", "c": {"total": 4}})
    after = path.read_text().splitlines(keepends=True)
    assert after[1:3] == before[1:3]  # the blank line and the line not named are byte-identical
    assert json.loads(after[0]) == {**LINES[0], "expected": "NEW"} and list(json.loads(after[0])) == ["id", "graph", "input", "expected"]
    assert json.loads(after[3])["expected"] == {"total": 4}
    assert [c.expected for c in load_cases(path)] == ["NEW", "old", {"total": 4}]
    assert not list(tmp_path.glob("inputs.jsonl.*"))  # no temp file left behind


def test_accept_adds_an_expected_column_to_a_csv(tmp_path):
    path = tmp_path / "inputs.csv"
    path.write_text("id,q\nx,1\ny,2\n", encoding="utf-8")
    accept(path, {"y": {"n": 1}})
    assert path.read_text() == 'id,q,expected\nx,1,\ny,2,"{""n"": 1}"\n'


def saved_session(tmp_path, results):
    d = results_dir(tmp_path)
    d.mkdir(parents=True)
    (d / "S1.json").write_text(json.dumps({"session": "S1", "results": results}))


def test_accept_session_takes_recorded_outputs_and_says_what_it_skipped(tmp_path):
    inputs = write(tmp_path, LINES)
    saved_session(tmp_path, [
        {"id": "a", "thread_id": "T1", "outcome": "fail", "output": "today's answer"},
        {"id": "b", "thread_id": "T2", "outcome": "error", "output": None},
        {"id": "gone", "thread_id": "T3", "outcome": "pass", "output": "x"},
    ])
    done = accept_session(tmp_path, "S1", inputs, None)
    assert done["accepted"] == [{"id": "a", "thread_id": "T1", "expected": "today's answer"}]
    assert done["skipped"] == [{"id": "b", "reason": "the run has no output"},
                               {"id": "gone", "reason": "not in the inputs file"}]
    assert load_cases(inputs)[0].expected == "today's answer"
    only = accept_session(tmp_path, "S1", inputs, ["c"])
    assert only["accepted"] == [] and only["skipped"] == [{"id": "c", "reason": "not in this session"}]
    with pytest.raises(RunnerError):
        accept_session(tmp_path, "nope", inputs, None)


# --- the contract ------------------------------------------------------------------------------

def test_the_samples_and_the_runner_output_match_the_schemas():
    for line in (CONTRACT / "samples" / "test-inputs.jsonl").read_text().splitlines():
        validator("test-inputs").validate(json.loads(line))
    assert len(load_cases(CONTRACT / "samples" / "test-inputs.jsonl")) == 2
    event = {"event": "test", "index": 1, "total": 2, "id": "a", "thread_id": None, "outcome": "error"}
    validator("test-progress-event").validate(event)


# --- live per-agent progress ---------------------------------------------------------------------

SSE = (b'event: metadata\r\ndata: {"run_id":"r"}\r\n\r\n'
       b'event: updates\r\ndata: {"parse":{"a":1}}\r\n\r\n'
       b'event: updates\r\ndata: {"calc":{"t":1},"__interrupt__":[]}\r\n\r\n'
       b'event: end\r\ndata: \r\n\r\n')


def test_parse_sse_reads_events_in_order_and_joins_data_lines():
    assert list(parse_sse(SSE.splitlines(keepends=True))) == [
        ("metadata", '{"run_id":"r"}'), ("updates", '{"parse":{"a":1}}'),
        ("updates", '{"calc":{"t":1},"__interrupt__":[]}'), ("end", "")]
    assert list(parse_sse([b"data: a\n", b"data: b\n"])) == [("message", "a\nb")]  # no blank line at the end


class FakeServer:
    """A Client whose stream is a script: a list of (event, data), or an exception to raise at the end."""

    def __init__(self, script=(), stream_error=None):
        self.script, self.stream_error, self.calls = script, stream_error, []

    def request(self, method, path, body=None):
        self.calls.append(path)
        if path == "/threads":
            return {"thread_id": f"T{self.calls.count('/threads')}"}
        return {"status": "idle", "values": {}} if method == "GET" else {"final_output": "ok"}

    def stream(self, path, body):
        self.calls.append(path)
        assert body["stream_mode"] == ["updates"]
        yield from self.script
        if self.stream_error:
            raise self.stream_error


CASE = type("C", (), {"id": "t", "graph": "g", "input": {}, "context": None})()


def test_run_case_reports_each_finished_agent_and_skips_dunder_keys():
    seen = []
    server = FakeServer([(e, d) for e, d in parse_sse(SSE.splitlines(keepends=True))])
    tid, _ = _run_case(server, CASE, lambda t, n: seen.append((t, n)))
    assert tid == "T1" and seen == [("T1", "parse"), ("T1", "calc")]
    assert not any(c.endswith("/runs/wait") for c in server.calls)


def test_run_case_falls_back_to_wait_when_the_stream_cannot_open():
    seen = []
    server = FakeServer(stream_error=urllib.error.HTTPError("http://x", 404, "no", {}, None))
    tid, _ = _run_case(server, CASE, lambda t, n: seen.append(n))
    assert tid == "T1" and seen == [] and server.calls.count("/threads") == 1
    assert server.calls[-2:] == ["/threads/T1/runs/wait", "/threads/T1"]


def test_run_case_starts_a_fresh_thread_when_the_stream_breaks_midway():
    server = FakeServer([("metadata", "{}")], stream_error=ConnectionResetError())
    tid, _ = _run_case(server, CASE)
    assert tid == "T2" and server.calls[-2:] == ["/threads/T2/runs/wait", "/threads/T2"]


def test_run_case_raises_when_the_graph_raises():
    server = FakeServer([("error", '{"error":"ValueError","message":"boom"}')])
    with pytest.raises(G3Error, match="boom"):
        _run_case(server, CASE)
    assert not any(c.endswith("/runs/wait") for c in server.calls)


# --- run settings: `context_file:` in sherlock.yaml, `context` on a test line ---------------------------------

def checks_with(tmp_path, context_file, body="assert:\n  - {type: contains, value: x}\n"):
    (tmp_path / "sherlock.yaml").write_text(f"context_file: {context_file}\n{body}" if context_file else body)
    return load_checks(tmp_path / "sherlock.yaml")


def test_a_test_line_may_carry_its_own_settings_and_they_must_be_an_object(tmp_path):
    path = write(tmp_path, [{"id": "a", "input": {}, "context": {"fees_api_version": "v2.3"}},
                            {"id": "b", "input": {}, "context": "v2.3"}])
    assert "`context` must be an object" in errors_of(path)[0]
    assert load_cases(write(tmp_path, LINES[:1] + [{"id": "z", "input": {}, "context": {"k": 1}}]))[1].context == {"k": 1}


def test_settings_come_from_a_yaml_or_json_file_relative_to_the_project(tmp_path):
    (tmp_path / "my settings").mkdir()  # a space in the path
    (tmp_path / "my settings" / "config.yaml").write_text("fees_api_version: v2.3\nretries: 2\n")
    assert load_settings(tmp_path, checks_with(tmp_path, '"my settings/config.yaml"')) == {"fees_api_version": "v2.3", "retries": 2}
    (tmp_path / "config.json").write_text('{"retries": 5}')
    assert load_settings(tmp_path, checks_with(tmp_path, "config.json")) == {"retries": 5}
    assert load_settings(tmp_path, checks_with(tmp_path, None)) == {} and load_settings(tmp_path, None) == {}


def test_a_missing_or_wrong_settings_file_is_a_plain_error(tmp_path):
    with pytest.raises(RunnerError, match="cannot read the settings file"):
        load_settings(tmp_path, checks_with(tmp_path, "nope.yaml"))
    (tmp_path / "list.yaml").write_text("- a\n- b\n")
    with pytest.raises(RunnerError, match="must be a mapping"):
        load_settings(tmp_path, checks_with(tmp_path, "list.yaml"))
    with pytest.raises(CheckError, match="`context_file` must be a file name"):
        checks_with(tmp_path, "[1]")


class Spy(FakeServer):
    def stream(self, path, body):
        self.bodies = [*getattr(self, "bodies", []), body]
        yield from ()


def test_every_run_carries_the_settings_with_the_tests_own_merged_over_them():
    case = type("C", (), {"id": "t", "graph": "g", "input": {}, "context": {"retries": 9}})()
    spy = Spy()
    _run_case(spy, case, settings={"fees_api_version": "v2.3", "retries": 2})
    assert spy.bodies[0]["context"] == {"fees_api_version": "v2.3", "retries": 9}
    spy = Spy()
    _run_case(spy, CASE)
    assert "context" not in spy.bodies[0]  # no settings, no context: runs are as they were


def test_two_overlapping_runs_never_get_the_same_port(tmp_path, monkeypatch):
    import sherlock.testrun as testrun
    monkeypatch.setattr(testrun, "CLAIMS", tmp_path / "claims")
    ports = {testrun._free_port() for _ in range(30)}  # none released: every one must be new
    assert len(ports) == 30
    one = ports.pop()
    testrun._release_port(f"http://127.0.0.1:{one}")
    assert not (tmp_path / "claims" / str(one)).exists()
