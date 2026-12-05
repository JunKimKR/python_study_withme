import importlib.util
import json
import pathlib

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]


def load_harness():
    spec = importlib.util.spec_from_file_location("harness", ROOT / "tools" / "harness.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(scope="module")
def h():
    return load_harness()


TESTS_F = [
    {"code": "assert f(2) == 4", "hidden": False},
    {"code": "assert f(3) == 7", "hidden": True},
]


def test_run_code_captures_stdout(h):
    assert h.run_code("print('hi')") == {"stdout": "hi\n", "error": None}


def test_syntax_error_reports_type_and_line(h):
    err = h.run_code("x = (\n")["error"]
    assert err["type"] == "SyntaxError"
    assert err["line"] == 1


def test_runtime_error_reports_user_line(h):
    err = h.run_code("a = 1\nb = a / 0\n")["error"]
    assert err["type"] == "ZeroDivisionError"
    assert err["line"] == 2
    assert "<user>" in err["traceback"]


def test_input_without_stdin_raises_eof_instead_of_hanging(h):
    assert h.run_code("input()")["error"]["type"] == "EOFError"


def test_stdin_is_supplied(h):
    assert h.run_code("print(input())", stdin="abc\n")["stdout"] == "abc\n"


def test_huge_output_is_truncated(h):
    out = h.run_code("print('x'*30000)")["stdout"]
    assert out.endswith(h.TRUNC_MARK)
    assert len(out) <= h.OUTPUT_LIMIT + len(h.TRUNC_MARK)


def test_endless_printing_does_not_grow_memory(h):
    out = h.run_code("for i in range(200000):\n    print('abcdefghij')\n")["stdout"]
    assert len(out) <= h.OUTPUT_LIMIT + len(h.TRUNC_MARK)


def test_run_tests_counts_pass_and_fail(h):
    rep = h.run_tests("def f(x): return x*2", TESTS_F)
    assert rep["passed"] == 1
    assert rep["total"] == 2
    assert rep["ok"] is False
    assert rep["results"][0] == {"index": 0, "hidden": False, "passed": True, "error": None}
    assert rep["results"][1]["hidden"] is True
    assert rep["results"][1]["error"].startswith("AssertionError")


def test_all_pass_is_ok(h):
    rep = h.run_tests("def f(x): return x*2 + (1 if x == 3 else 0)", TESTS_F)
    assert rep["ok"] is True and rep["passed"] == 2 and rep["error"] is None


def test_tests_run_in_isolated_namespaces(h):
    tests = [{"code": "x = 5", "hidden": False}, {"code": "assert 'x' not in dir()", "hidden": False}]
    rep = h.run_tests("", tests)
    assert [r["passed"] for r in rep["results"]] == [True, True]


def test_name_error_message_format(h):
    rep = h.run_tests("", [{"code": "f(1)", "hidden": False}])
    assert rep["results"][0]["error"] == "NameError: name 'f' is not defined"


def test_broken_user_code_reports_error_and_no_results(h):
    rep = h.run_tests("def f(:", TESTS_F)
    assert rep["ok"] is False
    assert rep["error"]["type"] == "SyntaxError"
    assert rep["results"] == []
    assert rep["passed"] == 0
    assert rep["total"] == 2


def test_run_json_roundtrip_matches_run_tests(h):
    req = {"op": "run_tests", "code": "def f(x): return x*2", "tests": TESTS_F}
    assert json.loads(h.run_json(json.dumps(req))) == h.run_tests(req["code"], req["tests"])


def test_run_json_run_code(h):
    assert json.loads(h.run_json(json.dumps({"op": "run_code", "code": "print(1+1)"}))) == {"stdout": "2\n", "error": None}


def test_local_main_all_pass(h, capsys):
    ns = {}
    exec("def f(x): return x*2 + (1 if x == 3 else 0)", ns)
    assert h.local_main(ns, TESTS_F) == 0
    assert "모든 테스트 통과" in capsys.readouterr().out


def test_local_main_failure(h, capsys):
    ns = {}
    exec("def f(x): return x*2", ns)
    assert h.local_main(ns, TESTS_F) == 1
    assert "실패" in capsys.readouterr().out
