"""파이썬 데일리 채점기.

브라우저(Pyodide), 발행 전 검증(verify.py), '로컬에서 풀기' 파일이 모두 이 파일 하나를 쓴다.
표준 라이브러리만 사용한다.
"""

import io
import json
import linecache
import sys
import traceback

OUTPUT_LIMIT = 20000
TRUNC_MARK = "\n…(출력이 길어서 잘렸어요)\n"
USER_FILE = "<user>"


class _LimitedOut(io.TextIOBase):
    """OUTPUT_LIMIT까지만 저장하고 나머지는 버리는 출력 통."""

    def __init__(self):
        super().__init__()
        self._parts = []
        self._size = 0
        self.truncated = False

    def writable(self):
        return True

    def write(self, s):
        if not isinstance(s, str):
            s = str(s)
        room = OUTPUT_LIMIT - self._size
        if room > 0:
            piece = s[:room]
            self._parts.append(piece)
            self._size += len(piece)
        if len(s) > max(room, 0):
            self.truncated = True
        return len(s)

    def text(self):
        out = "".join(self._parts)
        return out + TRUNC_MARK if self.truncated else out


class _Redirect:
    """stdout·stderr를 out으로, stdin을 주어진 문자열로 바꿨다가 되돌린다."""

    def __init__(self, out, stdin):
        self.out = out
        self.stdin = io.StringIO(stdin)

    def __enter__(self):
        self.saved = (sys.stdout, sys.stderr, sys.stdin)
        sys.stdout = sys.stderr = self.out
        sys.stdin = self.stdin
        return self

    def __exit__(self, *exc):
        sys.stdout, sys.stderr, sys.stdin = self.saved
        return False


def _error_info(exc):
    tb = traceback.extract_tb(exc.__traceback__)
    user_frames = [f for f in tb if f.filename == USER_FILE]
    line = None
    if isinstance(exc, SyntaxError) and exc.filename == USER_FILE:
        line = exc.lineno
    elif user_frames:
        line = user_frames[-1].lineno
    text = ""
    if user_frames:
        text = "Traceback (most recent call last):\n" + "".join(traceback.format_list(user_frames))
    text += "".join(traceback.format_exception_only(type(exc), exc))
    return {"type": type(exc).__name__, "message": str(exc), "line": line, "traceback": text}


def _short_error(exc):
    msg = str(exc)
    return f"{type(exc).__name__}: {msg}" if msg else type(exc).__name__


def _register_source(code):
    linecache.cache[USER_FILE] = (len(code), None, code.splitlines(True), USER_FILE)


def _exec_user(code, ns):
    _register_source(code)
    compiled = compile(code, USER_FILE, "exec")
    exec(compiled, ns)


def run_code(code, stdin=""):
    out = _LimitedOut()
    error = None
    ns = {"__name__": "__main__"}
    with _Redirect(out, stdin):
        try:
            _exec_user(code, ns)
        except BaseException as exc:  # SystemExit, KeyboardInterrupt도 사용자 코드 오류로 보고한다
            error = _error_info(exc)
    return {"stdout": out.text(), "error": error}


def _run_tests_into(ns, tests, out):
    results = []
    for i, test in enumerate(tests):
        passed, err = True, None
        try:
            exec(compile(test["code"], "<test>", "exec"), dict(ns))
        except BaseException as exc:
            passed, err = False, _short_error(exc)
        results.append({"index": i, "hidden": bool(test.get("hidden")), "passed": passed, "error": err})
    passed = sum(r["passed"] for r in results)
    return results, passed


def run_tests_ns(ns, tests):
    out = _LimitedOut()
    with _Redirect(out, ""):
        results, passed = _run_tests_into(ns, tests, out)
    return {"ok": passed == len(tests), "error": None, "stdout": out.text(),
            "results": results, "passed": passed, "total": len(tests)}


def run_tests(code, tests, stdin=""):
    out = _LimitedOut()
    ns = {"__name__": "__main__"}
    with _Redirect(out, stdin):
        try:
            _exec_user(code, ns)
        except BaseException as exc:
            return {"ok": False, "error": _error_info(exc), "stdout": out.text(),
                    "results": [], "passed": 0, "total": len(tests)}
        results, passed = _run_tests_into(ns, tests, out)
    return {"ok": passed == len(tests), "error": None, "stdout": out.text(),
            "results": results, "passed": passed, "total": len(tests)}


def run_json(request_json):
    req = json.loads(request_json)
    op = req.get("op")
    if op == "run_code":
        result = run_code(req.get("code", ""), req.get("stdin", ""))
    elif op == "run_tests":
        result = run_tests(req.get("code", ""), req.get("tests", []), req.get("stdin", ""))
    else:
        result = {"error": {"type": "ValueError", "message": f"unknown op: {op}", "line": None, "traceback": ""}}
    return json.dumps(result, ensure_ascii=False)


def local_main(ns, tests):
    """'로컬에서 풀기' 파일의 끝에서 호출된다. 전부 통과면 0, 아니면 1."""
    rep = run_tests_ns(ns, tests)
    if rep["stdout"]:
        print(rep["stdout"], end="" if rep["stdout"].endswith("\n") else "\n")
    print(f"[파이썬 데일리] 테스트 결과: {rep['passed']}/{rep['total']} 통과")
    for r in rep["results"]:
        mark = "통과" if r["passed"] else "실패"
        kind = "숨김" if r["hidden"] else "공개"
        detail = "" if r["passed"] else f" - {r['error']}"
        code = "" if r["hidden"] else f" | {tests[r['index']]['code'].splitlines()[0]}"
        print(f"  {r['index'] + 1}번 ({kind}) {mark}{code}{detail}")
    if rep["ok"]:
        print("모든 테스트 통과! 잘했어요.")
        return 0
    print("실패한 테스트가 있어요. 위 메시지를 보고 고쳐 보세요.")
    return 1
