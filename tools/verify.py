"""파이썬 데일리 발행 전 검증기.

사용법: python3 tools/verify.py issues/day-NN.json
통과하면 'OK day-NN'을 출력하고 0으로 끝난다. 문제가 있으면 목록을 출력하고 1로 끝난다.
형식은 src/SCHEMA.md에 있다. 코드는 tools/harness.py를 하위 프로세스(python3 -I)에서 불러 실행한다.
"""

import datetime as dt
import json
import pathlib
import re
import subprocess
import sys
import tempfile
import warnings

ALLOWED_LINK_PREFIX = "https://docs.python.org/3/"
SOLUTION_TIMEOUT = 2.0
ID_RE = re.compile(r"^[a-z][a-z0-9_-]{0,31}$")
URL_RE = re.compile(r"https?://[^\s<>\"'`)\]]+")
ERROR_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
# 브라우저 실행기(Pyodide 0.29.5)에서 import가 안 되는 표준 모듈. tests/e2e/runner.mjs로 확인함.
BROWSER_MISSING = ("sqlite3", "ssl", "lzma", "_pydecimal")
BROWSER_MISSING_RE = re.compile(r"^\s*(?:import|from)\s+(" + "|".join(BROWSER_MISSING) + r")\b", re.M)

# (최소, 최대). quiz=문항 수, required/optional=문제 수, review=AI 검수 수, minutes=timeplan 합, body=본문 글자 수
KIND_RULES = {
    "first":   {"quiz": (10, 10), "required": (8, 8), "optional": (0, 2), "review": (1, 1), "minutes": (150, 210), "body": (3000, 14000)},
    "weekday": {"quiz": (5, 5),   "required": (8, 8), "optional": (0, 2), "review": (1, 1), "minutes": (150, 210), "body": (3000, 14000)},
    "light":   {"quiz": (5, 5),   "required": (5, 6), "optional": (1, 3), "review": (1, 1), "minutes": (110, 210), "body": (2000, 10000)},
    "sunday":  {"quiz": (15, 15), "required": (4, 7), "optional": (0, 2), "review": (0, 1), "minutes": (150, 210), "body": (500, 8000)},
    "mock":    {"quiz": (0, 5),   "required": (5, 5), "optional": (0, 1), "review": (0, 0), "minutes": (150, 210), "body": (0, 5000)},
    "final":   {"quiz": (10, 10), "required": (2, 5), "optional": (0, 2), "review": (0, 1), "minutes": (90, 210), "body": (1000, 10000)},
}
DIAGNOSTIC_KINDS = {"first", "final"}   # 퀴즈가 진단 문항(from_day 0)인 호
STAR_SPREAD_KINDS = {"first", "weekday"}  # 필수 문제에 ★1·★2·★3이 모두 있어야 하는 호
TEXT_BLOCKS = ("md", "pitfall", "note")

ISSUE_KEYS = {"schema", "day", "date", "kind", "part", "title", "subtitle", "goals", "timeplan", "tip",
              "letters", "errata", "quiz", "sections", "exercises", "review", "wrapup"}
QUIZ_ITEM_KEYS = {"id", "from_day", "type", "prompt", "code", "choices", "answer", "explain"}
EXERCISE_KEYS = {"id", "stars", "title", "prompt", "starter", "tests", "hints", "solution", "explain", "optional", "tag"}
REVIEW_KEYS = {"id", "title", "prompt", "buggy", "tests", "solution", "explain", "bugs"}
BLOCK_KEYS = {"md": {"type", "text"}, "note": {"type", "text"}, "pitfall": {"type", "title", "text"},
              "code": {"type", "code", "expected", "stdin", "error"}}


def load_json(path):
    return json.loads(pathlib.Path(path).read_text(encoding="utf-8"))


def expected_date(day, config):
    """N일차의 날짜: start_date부터 skip_dates를 건너뛰며 센 N번째 날."""
    if day < 1:
        raise ValueError(f"day must be >= 1: {day}")
    skips = {dt.date.fromisoformat(s) for s in config.get("skip_dates", [])}
    d = dt.date.fromisoformat(config["start_date"])
    count = 0
    while True:
        if d not in skips:
            count += 1
            if count == day:
                return d
        d += dt.timedelta(days=1)


def normalize_output(s):
    """줄 끝 공백과 마지막 빈 줄을 무시한 출력."""
    lines = [line.rstrip() for line in s.splitlines()]
    while lines and not lines[-1]:
        lines.pop()
    return "\n".join(lines)


def same_output(a, b):
    return normalize_output(a) == normalize_output(b)


# ---------------------------------------------------------------- 형식 검사

def _is_int(x):
    return isinstance(x, int) and not isinstance(x, bool)


def _is_text(x):
    return isinstance(x, str) and x.strip() != ""


def _span(rng):
    lo, hi = rng
    return str(lo) if lo == hi else f"{lo}-{hi}"


def _within(n, rng):
    return rng[0] <= n <= rng[1]


def _dicts(x):
    return [d for d in x if isinstance(d, dict)] if isinstance(x, list) else []


def _unknown_keys(obj, allowed, where, p):
    for key in obj:
        if key not in allowed:
            p.append(f"{where}: unknown key {key!r}")


def _texts(x, where, p, count=None, minimum=0):
    ok = isinstance(x, list) and all(_is_text(s) for s in x)
    if ok and count is not None:
        ok = len(x) == count
    if ok and len(x) < minimum:
        ok = False
    if not ok:
        size = f"{count}" if count is not None else f"at least {minimum}"
        p.append(f"{where}: must be a list of {size} non-empty strings")


def _compiles(code, where, what, p, strict=True):
    try:
        with warnings.catch_warnings():
            if strict:
                warnings.simplefilter("error", SyntaxWarning)
            compile(code, f"<{what}>", "exec", dont_inherit=True)
    except (SyntaxError, SyntaxWarning, ValueError) as exc:
        p.append(f"{where}: {what} does not compile: {type(exc).__name__}: {exc}")


def _check_tests(tests, where, p):
    if not isinstance(tests, list) or not tests:
        p.append(f"{where}: tests must be a non-empty list")
        return
    for i, t in enumerate(tests, 1):
        if not isinstance(t, dict) or not _is_text(t.get("code")) or not isinstance(t.get("hidden"), bool):
            p.append(f"{where}: test {i} must be {{code: str, hidden: bool}}")
            continue
        _unknown_keys(t, {"code", "hidden"}, f"{where} test {i}", p)
        _compiles(t["code"], where, f"test {i}", p)
    public = sum(1 for t in _dicts(tests) if t.get("hidden") is False)
    hidden = sum(1 for t in _dicts(tests) if t.get("hidden") is True)
    if public < 1:
        p.append(f"{where}: needs at least 1 public test, found {public}")
    if hidden < 3:
        p.append(f"{where}: needs at least 3 hidden tests, found {hidden}")


def _check_quiz(quiz, day, kind, rules, p):
    if not isinstance(quiz, dict):
        p.append("quiz: missing or not an object")
        return []
    _unknown_keys(quiz, {"title", "items"}, "quiz", p)
    if not _is_text(quiz.get("title")):
        p.append("quiz: title must be a non-empty string")
    items = quiz.get("items")
    if not isinstance(items, list):
        p.append("quiz: items must be a list")
        return []
    if not _within(len(items), rules["quiz"]):
        p.append(f"quiz: kind {kind} needs {_span(rules['quiz'])} items, found {len(items)}")
    for n, item in enumerate(items, 1):
        if not isinstance(item, dict):
            p.append(f"quiz: item {n} must be an object")
            continue
        where = f"quiz {item.get('id', f'#{n}')}"
        _unknown_keys(item, QUIZ_ITEM_KEYS, where, p)
        fd = item.get("from_day")
        if kind in DIAGNOSTIC_KINDS:
            if fd != 0 or not _is_int(fd):
                p.append(f"{where}: from_day must be 0 (diagnostic) for kind {kind}, got {fd!r}")
        elif not (_is_int(fd) and 1 <= fd < day):
            p.append(f"{where}: from_day must be between 1 and {day - 1}, got {fd!r}")
        qtype = item.get("type")
        if qtype not in ("choice", "output"):
            p.append(f"{where}: type must be 'choice' or 'output', got {qtype!r}")
        for key in ("prompt", "explain"):
            if not _is_text(item.get(key)):
                p.append(f"{where}: {key} must be a non-empty string")
        code = item.get("code")
        if qtype == "output" and not _is_text(code):
            p.append(f"{where}: output questions need code")
        elif code is not None and not isinstance(code, str):
            p.append(f"{where}: code must be a string")
        choices = item.get("choices")
        if not (isinstance(choices, list) and 2 <= len(choices) <= 6 and all(_is_text(c) for c in choices)):
            p.append(f"{where}: choices must be a list of 2-6 non-empty strings")
            continue
        if len({normalize_output(c) for c in choices}) != len(choices):
            p.append(f"{where}: choices must be different from each other")
        answer = item.get("answer")
        if not (_is_int(answer) and 0 <= answer < len(choices)):
            p.append(f"{where}: answer must be a choice index 0..{len(choices) - 1}, got {answer!r}")
    return [item.get("id") for item in _dicts(items)]


def _check_sections(sections, kind, rules, p):
    if not isinstance(sections, list):
        p.append("sections: must be a list")
        return []
    body = 0
    for n, sec in enumerate(sections, 1):
        if not isinstance(sec, dict):
            p.append(f"sections: section {n} must be an object")
            continue
        where = f"section {sec.get('id', f'#{n}')}"
        _unknown_keys(sec, {"id", "title", "blocks"}, where, p)
        if not _is_text(sec.get("title")):
            p.append(f"{where}: title must be a non-empty string")
        blocks = sec.get("blocks")
        if not isinstance(blocks, list) or not blocks:
            p.append(f"{where}: blocks must be a non-empty list")
            continue
        for bn, b in enumerate(blocks, 1):
            btype = b.get("type") if isinstance(b, dict) else None
            if btype not in BLOCK_KEYS:
                p.append(f"{where}: block {bn} has unknown type {btype!r}")
                continue
            _unknown_keys(b, BLOCK_KEYS[btype], f"{where} block {bn}", p)
            if btype in TEXT_BLOCKS:
                if not _is_text(b.get("text")):
                    p.append(f"{where}: block {bn} ({btype}) needs text")
                else:
                    body += len(b["text"])
                if btype == "pitfall" and not _is_text(b.get("title")):
                    p.append(f"{where}: block {bn} (pitfall) needs title")
            else:
                if not _is_text(b.get("code")):
                    p.append(f"{where}: block {bn} (code) needs code")
                if "expected" not in b or not (b["expected"] is None or isinstance(b["expected"], str)):
                    p.append(f"{where}: block {bn} (code) needs expected (string or null)")
                if "stdin" in b and not isinstance(b["stdin"], str):
                    p.append(f"{where}: block {bn} (code) stdin must be a string")
                if "error" in b and not (isinstance(b["error"], str) and ERROR_NAME_RE.match(b["error"])):
                    p.append(f"{where}: block {bn} (code) error must be an exception name like 'TypeError'")
    if not _within(body, rules["body"]):
        p.append(f"body: {body} chars, kind {kind} needs {_span(rules['body'])}")
    return [sec.get("id") for sec in _dicts(sections)]


def _check_exercise(ex, n, p):
    where = f"exercise {ex.get('id', f'#{n}')}"
    _unknown_keys(ex, EXERCISE_KEYS, where, p)
    stars = ex.get("stars")
    if not (_is_int(stars) and 1 <= stars <= 4):
        p.append(f"{where}: stars must be 1-4, got {stars!r}")
    for key in ("title", "prompt", "solution", "explain"):
        if not _is_text(ex.get(key)):
            p.append(f"{where}: {key} must be a non-empty string")
    starter = ex.get("starter")
    if not isinstance(starter, str):
        p.append(f"{where}: starter must be a string")
    else:
        _compiles(starter, where, "starter", p)
    _check_tests(ex.get("tests"), where, p)
    _texts(ex.get("hints"), f"{where}: hints", p, count=2)
    if not isinstance(ex.get("optional"), bool):
        p.append(f"{where}: optional must be true or false")
    if "tag" in ex and ex["tag"] not in ("project", "retry"):
        p.append(f"{where}: tag must be 'project' or 'retry', got {ex['tag']!r}")


def _check_exercises(exercises, kind, rules, p):
    if not isinstance(exercises, list):
        p.append("exercises: must be a list")
        return []
    for n, ex in enumerate(exercises, 1):
        if not isinstance(ex, dict):
            p.append(f"exercises: exercise {n} must be an object")
            continue
        _check_exercise(ex, n, p)
    exs = _dicts(exercises)
    required = [e for e in exs if e.get("optional") is False]
    optional = [e for e in exs if e.get("optional") is True]
    if not _within(len(required), rules["required"]):
        p.append(f"exercises: kind {kind} needs {_span(rules['required'])} required exercises, found {len(required)}")
    if not _within(len(optional), rules["optional"]):
        p.append(f"exercises: kind {kind} allows {_span(rules['optional'])} optional exercises, found {len(optional)}")
    if kind in STAR_SPREAD_KINDS:
        got = sorted(e.get("stars") for e in required if _is_int(e.get("stars")))
        if not set(got) <= {1, 2, 3} or not {1, 2, 3} <= set(got):
            p.append(f"exercises: required stars for kind {kind} must be 1-3 with at least one each of 1, 2, 3, got {got}")
    if kind == "sunday":
        projects = [e for e in exs if e.get("tag") == "project"]
        if len(projects) != 1 or projects[0].get("optional") is not False:
            p.append(f"exercises: kind sunday needs exactly 1 required exercise with tag 'project', found {len(projects)}")
    return [e.get("id") for e in exs]


def _check_review(review, kind, rules, p):
    count = 0 if review is None else 1
    if not _within(count, rules["review"]):
        p.append(f"review: kind {kind} needs {_span(rules['review'])} review, found {count}")
    if review is None:
        return []
    if not isinstance(review, dict):
        p.append("review: must be an object or null")
        return []
    rid = review.get("id")
    where = f"review {rid}"
    _unknown_keys(review, REVIEW_KEYS, where, p)
    if rid != "r1":
        p.append(f"review: id must be 'r1', got {rid!r}")
    for key in ("title", "prompt", "buggy", "solution", "explain"):
        if not _is_text(review.get(key)):
            p.append(f"{where}: {key} must be a non-empty string")
    if _is_text(review.get("buggy")):
        _compiles(review["buggy"], where, "buggy", p, strict=False)
    _check_tests(review.get("tests"), where, p)
    bugs = review.get("bugs")
    if not (_is_int(bugs) and 1 <= bugs <= 3):
        p.append(f"{where}: bugs must be 1-3, got {bugs!r}")
    return [rid]


def _code_fields(issue):
    """실행되는 코드 문자열들(퀴즈 코드, 예제, 문제·검수의 시작 코드·답·테스트)을 (위치, 코드)로 돌려준다."""
    quiz = issue.get("quiz")
    for item in _dicts(quiz.get("items") if isinstance(quiz, dict) else None):
        if isinstance(item.get("code"), str):
            yield f"quiz {item.get('id')}", item["code"]
    for sec in _dicts(issue.get("sections")):
        for block in _dicts(sec.get("blocks")):
            if block.get("type") == "code" and isinstance(block.get("code"), str):
                yield f"section {sec.get('id')}", block["code"]
    review = issue.get("review")
    items = [("exercise", e) for e in _dicts(issue.get("exercises"))]
    if isinstance(review, dict):
        items.append(("review", review))
    for label, obj in items:
        where = f"{label} {obj.get('id')}"
        for key in ("starter", "solution", "buggy"):
            if isinstance(obj.get(key), str):
                yield where, obj[key]
        for t in _dicts(obj.get("tests")):
            if isinstance(t.get("code"), str):
                yield where, t["code"]


def check_structure(issue, curriculum, config):
    """형식·분량·달력 규칙을 검사해서 문제 목록을 돌려준다(코드는 실행하지 않는다)."""
    if not isinstance(issue, dict):
        return ["issue: must be a JSON object"]
    p = []
    _unknown_keys(issue, ISSUE_KEYS, "issue", p)
    if issue.get("schema") != 1:
        p.append(f"schema: must be 1, got {issue.get('schema')!r}")
    day = issue.get("day")
    total = config.get("total_days", 50)
    if not (_is_int(day) and 1 <= day <= total):
        return p + [f"day: must be an integer 1-{total}, got {day!r}"]
    entry = next((d for d in curriculum.get("days", []) if d.get("day") == day), None)
    if entry is None:
        return p + [f"day: {day} is not in the curriculum"]
    kind = entry["kind"]
    rules = KIND_RULES[kind]
    if issue.get("kind") != kind:
        p.append(f"kind: day {day} is {kind!r} in the curriculum, got {issue.get('kind')!r}")
    if issue.get("part") != entry["part"]:
        p.append(f"part: day {day} is part {entry['part']} in the curriculum, got {issue.get('part')!r}")
    if issue.get("title") != entry["title"]:
        p.append(f"title: must be {entry['title']!r} (curriculum), got {issue.get('title')!r}")
    want = expected_date(day, config).isoformat()
    if issue.get("date") != want:
        p.append(f"date: day {day} is {want}, got {issue.get('date')!r}")
    for key in ("subtitle", "tip"):
        if not _is_text(issue.get(key)):
            p.append(f"{key}: must be a non-empty string")
    _texts(issue.get("goals"), "goals", p, count=3)

    plan = issue.get("timeplan")
    if not (isinstance(plan, list) and plan and all(
            isinstance(t, dict) and _is_text(t.get("label")) and _is_int(t.get("minutes")) and t["minutes"] > 0
            and set(t) <= {"label", "minutes"} for t in plan)):
        p.append("timeplan: must be a non-empty list of {label: str, minutes: positive int}")
    else:
        minutes = sum(t["minutes"] for t in plan)
        if not _within(minutes, rules["minutes"]):
            p.append(f"timeplan: total {minutes} min, kind {kind} needs {_span(rules['minutes'])}")

    if "letters" in issue:
        letters = issue["letters"]
        if not (isinstance(letters, list) and all(
                isinstance(x, dict) and set(x) == {"q", "a"} and _is_text(x["q"]) and _is_text(x["a"]) for x in letters)):
            p.append("letters: must be a list of {q: str, a: str}")
    if "errata" in issue:
        _texts(issue["errata"], "errata", p)

    ids = []
    ids += _check_quiz(issue.get("quiz"), day, kind, rules, p)
    ids += _check_sections(issue.get("sections"), kind, rules, p)
    ids += _check_exercises(issue.get("exercises"), kind, rules, p)
    ids += _check_review(issue.get("review"), kind, rules, p)

    wrap = issue.get("wrapup")
    if not isinstance(wrap, dict):
        p.append("wrapup: missing or not an object")
    else:
        _unknown_keys(wrap, {"summary", "checklist"}, "wrapup", p)
        _texts(wrap.get("summary"), "wrapup: summary", p, count=3)
        _texts(wrap.get("checklist"), "wrapup: checklist", p, minimum=1)

    for where, code in _code_fields(issue):
        for mod in BROWSER_MISSING_RE.findall(code):
            p.append(f"{where}: module {mod!r} cannot be imported in the browser runner (Pyodide)")

    seen = set()
    for i in ids:
        if not (isinstance(i, str) and ID_RE.match(i)):
            p.append(f"ids: {i!r} must match {ID_RE.pattern}")
        elif i in seen:
            p.append(f"ids: duplicate id {i!r}")
        seen.add(i)
    return p


# ---------------------------------------------------------------- 링크 검사

def _walk_strings(obj, path):
    if isinstance(obj, str):
        yield path, obj
    elif isinstance(obj, dict):
        for k, val in obj.items():
            yield from _walk_strings(val, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, val in enumerate(obj):
            yield from _walk_strings(val, f"{path}[{i}]")


def check_links(issue):
    """모든 문자열에서 URL을 찾아, docs.python.org/3/가 아닌 것을 보고한다(코드 안 문자열 포함)."""
    p = []
    for path, s in _walk_strings(issue, "issue"):
        for url in URL_RE.findall(s):
            if not url.startswith(ALLOWED_LINK_PREFIX):
                p.append(f"link: {url} in {path} is not allowed (only {ALLOWED_LINK_PREFIX}...)")
    return p


# ---------------------------------------------------------------- 코드 실행 검사

_CHILD = r"""
import importlib.util, sys
spec = importlib.util.spec_from_file_location("pd_harness", sys.argv[1])
harness = importlib.util.module_from_spec(spec)
spec.loader.exec_module(harness)
request = sys.stdin.buffer.read().decode("utf-8")
sys.stdout.buffer.write(harness.run_json(request).encode("utf-8"))
"""

TIMEOUT = "timeout"


def _run(harness_path, request, timeout):
    """빈 임시 폴더에서 harness.run_json을 실행한다. 시간 초과면 TIMEOUT, 하위 프로세스가 죽으면 {'crash': ...}."""
    with tempfile.TemporaryDirectory(prefix="pd-verify-") as cwd:
        try:
            cp = subprocess.run([sys.executable, "-I", "-c", _CHILD, str(harness_path)],
                                input=json.dumps(request).encode("utf-8"),
                                capture_output=True, timeout=timeout, cwd=cwd)
        except subprocess.TimeoutExpired:
            return TIMEOUT
    try:
        return json.loads(cp.stdout.decode("utf-8"))
    except ValueError:
        tail = cp.stderr.decode("utf-8", "replace").strip().splitlines()[-1:] or [f"exit code {cp.returncode}"]
        return {"crash": tail[0]}


def _error_text(err):
    line = f" (line {err['line']})" if err.get("line") else ""
    return f"{err['type']}: {err['message']}{line}"


def _test_summary(res):
    if res.get("error"):
        return f"code raised {_error_text(res['error'])}"
    first = next((r for r in res.get("results", []) if not r["passed"]), None)
    detail = f"; first failure: test {first['index'] + 1}: {first['error']}" if first else ""
    return f"{res.get('passed')}/{res.get('total')} passed{detail}"


def _valid_tests(tests):
    if not isinstance(tests, list):
        return None
    ok = [t for t in tests if isinstance(t, dict) and isinstance(t.get("code"), str)]
    return ok or None


def _check_tests_run(harness_path, where, code, tests, timeout, label, want_pass, p, timeout_is_failure=False):
    res = _run(harness_path, {"op": "run_tests", "code": code, "tests": tests}, timeout)
    if res == TIMEOUT:
        if not timeout_is_failure:
            p.append(f"{where}: {label} timeout after {timeout}s")
        return
    if "crash" in res:
        p.append(f"{where}: {label} crashed the runner: {res['crash']}")
        return
    if want_pass and not res.get("ok"):
        p.append(f"{where}: {label} fails tests ({_test_summary(res)})")
    if not want_pass and res.get("ok"):
        p.append(f"{where}: {label} passes all tests (it must fail at least one)")


def check_code(issue, harness_path, timeout=10.0):
    """출력 예측 퀴즈, 본문 예제, 연습문제, AI 검수 코드를 실제로 실행해서 문제 목록을 돌려준다."""
    p = []
    harness_path = pathlib.Path(harness_path).resolve()
    sol_timeout = min(timeout, SOLUTION_TIMEOUT)
    if not isinstance(issue, dict):
        return p

    quiz = issue.get("quiz")
    for item in _dicts(quiz.get("items") if isinstance(quiz, dict) else None):
        if item.get("type") != "output" or not isinstance(item.get("code"), str):
            continue
        where = f"quiz {item.get('id')}"
        res = _run(harness_path, {"op": "run_code", "code": item["code"]}, timeout)
        if res == TIMEOUT:
            p.append(f"{where}: timeout after {timeout}s")
            continue
        if "crash" in res:
            p.append(f"{where}: code crashed the runner: {res['crash']}")
            continue
        if res["error"]:
            p.append(f"{where}: code raised {_error_text(res['error'])} (ask about errors with type 'choice')")
            continue
        choices, answer = item.get("choices"), item.get("answer")
        if not isinstance(choices, list):
            continue
        out = normalize_output(res["stdout"])
        matches = [i for i, c in enumerate(choices) if isinstance(c, str) and normalize_output(c) == out]
        if not matches:
            p.append(f"{where}: no choice matches the real output {out!r}")
        elif len(matches) > 1:
            p.append(f"{where}: choices {matches} all match the real output {out!r}")
        elif matches[0] != answer:
            p.append(f"{where}: answer is {answer!r} but the real output {out!r} is choice {matches[0]}")

    for sec in _dicts(issue.get("sections")):
        n = 0
        for block in _dicts(sec.get("blocks")):
            if block.get("type") != "code" or not isinstance(block.get("code"), str):
                continue
            n += 1
            where = f"section {sec.get('id')} example {n}"
            stdin = block.get("stdin") if isinstance(block.get("stdin"), str) else ""
            res = _run(harness_path, {"op": "run_code", "code": block["code"], "stdin": stdin}, timeout)
            if res == TIMEOUT:
                p.append(f"{where}: timeout after {timeout}s")
                continue
            if "crash" in res:
                p.append(f"{where}: code crashed the runner: {res['crash']}")
                continue
            err, want_err = res["error"], block.get("error")
            if want_err:
                if not err:
                    p.append(f"{where}: expected {want_err} but the code ran without error")
                elif err["type"] != want_err:
                    p.append(f"{where}: expected {want_err} but got {_error_text(err)}")
            elif err:
                p.append(f"{where}: raised {_error_text(err)}; add \"error\" if this is on purpose")
            expected = block.get("expected")
            if isinstance(expected, str) and not same_output(expected, res["stdout"]):
                p.append(f"{where}: output mismatch: expected {normalize_output(expected)!r}, "
                         f"got {normalize_output(res['stdout'])!r}")

    for ex in _dicts(issue.get("exercises")):
        tests = _valid_tests(ex.get("tests"))
        if not tests:
            continue
        where = f"exercise {ex.get('id')}"
        if isinstance(ex.get("solution"), str):
            _check_tests_run(harness_path, where, ex["solution"], tests, sol_timeout, "solution", True, p)
        if isinstance(ex.get("starter"), str):
            _check_tests_run(harness_path, where, ex["starter"], tests, sol_timeout, "starter", False, p)

    review = issue.get("review")
    if isinstance(review, dict):
        tests = _valid_tests(review.get("tests"))
        where = f"review {review.get('id')}"
        if tests and isinstance(review.get("buggy"), str):
            _check_tests_run(harness_path, where, review["buggy"], tests, sol_timeout, "buggy code", False, p,
                             timeout_is_failure=True)
        if tests and isinstance(review.get("solution"), str):
            _check_tests_run(harness_path, where, review["solution"], tests, sol_timeout, "solution", True, p)
    return p


# ---------------------------------------------------------------- manifest

MANIFEST_KEYS = {"day", "date", "title", "kind", "part", "minutes", "required", "published_at"}


def check_manifest(manifest, issue):
    """issues/manifest.json이 일차 순서·중복 없음이고, 이 호의 항목이 호 내용과 같은지 확인한다."""
    entries = manifest.get("issues") if isinstance(manifest, dict) else None
    if not isinstance(entries, list) or not all(isinstance(e, dict) for e in entries):
        return ['manifest: must be {"issues": [ {...}, ... ]}']
    p = []
    days = [e.get("day") for e in entries]
    if not all(_is_int(d) for d in days):
        p.append(f"manifest: every entry needs an integer day, got {days}")
        days = [d for d in days if _is_int(d)]
    if len(set(days)) != len(days):
        p.append(f"manifest: duplicate day in {days}")
    if days != sorted(days):
        p.append(f"manifest: entries must be in day order, got {days}")
    if not isinstance(issue, dict):
        return p
    day = issue.get("day")
    mine = [e for e in entries if e.get("day") == day]
    if not mine:
        return p + [f"manifest: no entry for day {day}"]
    entry = mine[0]
    where = f"manifest day {day}"
    _unknown_keys(entry, MANIFEST_KEYS, where, p)
    plan = issue.get("timeplan") if isinstance(issue.get("timeplan"), list) else []
    want = {"date": issue.get("date"), "title": issue.get("title"), "kind": issue.get("kind"),
            "part": issue.get("part"),
            "minutes": sum(t.get("minutes", 0) for t in plan if isinstance(t, dict) and _is_int(t.get("minutes"))),
            "required": len([e for e in _dicts(issue.get("exercises")) if e.get("optional") is False])}
    for key, value in want.items():
        if entry.get(key) != value:
            p.append(f"{where}: {key} must be {value!r} (same as the issue), got {entry.get(key)!r}")
    stamp = entry.get("published_at")
    try:
        ok = isinstance(stamp, str) and dt.datetime.fromisoformat(stamp).tzinfo is not None
    except ValueError:
        ok = False
    if not ok:
        p.append(f"{where}: published_at must be an ISO time with offset like 2026-12-07T04:50:00+09:00, got {stamp!r}")
    return p


# ---------------------------------------------------------------- 파일·CLI

def verify_file(issue_path, site_root=None):
    issue_path = pathlib.Path(issue_path)
    root = pathlib.Path(site_root) if site_root else issue_path.resolve().parent.parent
    try:
        issue = load_json(issue_path)
    except (OSError, ValueError) as exc:
        return [f"file: cannot read {issue_path}: {exc}"]
    config = load_json(root / "src" / "config.json")
    curriculum = load_json(root / "src" / "curriculum.json")
    p = []
    day = issue.get("day") if isinstance(issue, dict) else None
    if not (_is_int(day) and issue_path.name == f"day-{day:02d}.json"):
        p.append(f"file name: {issue_path.name} does not match day {day!r} (expected day-NN.json)")
    p += check_structure(issue, curriculum, config)
    p += check_links(issue)
    manifest_path = root / "issues" / "manifest.json"
    if manifest_path.exists():
        try:
            p += check_manifest(load_json(manifest_path), issue)
        except ValueError as exc:
            p.append(f"manifest: cannot read issues/manifest.json: {exc}")
    p += check_code(issue, root / "tools" / "harness.py")
    return p


def main(argv):
    if len(argv) != 1:
        print("usage: python3 tools/verify.py issues/day-NN.json", file=sys.stderr)
        return 2
    path = pathlib.Path(argv[0])
    problems = verify_file(path)
    if problems:
        for problem in problems:
            print(f"- {problem}")
        print(f"FAIL {path.stem}: {len(problems)} problem(s)")
        return 1
    print(f"OK {path.stem}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
