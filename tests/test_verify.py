import importlib.util
import json
import pathlib
import shutil
import subprocess
import sys

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "fixtures" / "issue_min.json"
HARNESS = ROOT / "tools" / "harness.py"


def load_verify():
    spec = importlib.util.spec_from_file_location("verify", ROOT / "tools" / "verify.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(scope="module")
def v():
    return load_verify()


@pytest.fixture
def issue():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def cur(v):
    return v.load_json(ROOT / "src" / "curriculum.json")


@pytest.fixture(scope="module")
def cfg(v):
    return v.load_json(ROOT / "src" / "config.json")


@pytest.fixture
def site(tmp_path):
    """저장소와 같은 모양의 임시 사이트: src/, tools/harness.py, issues/."""
    (tmp_path / "src").mkdir()
    (tmp_path / "tools").mkdir()
    (tmp_path / "issues").mkdir()
    for name in ("config.json", "curriculum.json"):
        shutil.copy(ROOT / "src" / name, tmp_path / "src" / name)
    shutil.copy(HARNESS, tmp_path / "tools" / "harness.py")
    return tmp_path


def write_issue(site, issue, name=None):
    path = site / "issues" / (name or f"day-{issue['day']:02d}.json")
    path.write_text(json.dumps(issue, ensure_ascii=False), encoding="utf-8")
    return path


def has(problems, *words):
    return any(all(w in p for w in words) for p in problems)


def exercise(issue, eid):
    return next(e for e in issue["exercises"] if e["id"] == eid)


# --- 브리프에 적힌 테스트 ---

def test_fixture_is_valid(v, site, issue):
    assert v.verify_file(write_issue(site, issue)) == []


def test_wrong_quiz_count(v, issue, cur, cfg):
    issue["quiz"]["items"].pop()
    assert has(v.check_structure(issue, cur, cfg), "quiz")


def test_solution_failing(v, issue):
    exercise(issue, "e4")["solution"] = "def reverse(s):\n    return s\n"
    probs = v.check_code(issue, HARNESS)
    assert has(probs, "e4", "solution"), probs


def test_starter_passing(v, issue):
    e1 = exercise(issue, "e1")
    e1["starter"] = e1["solution"]
    probs = v.check_code(issue, HARNESS)
    assert has(probs, "e1", "starter"), probs


def test_too_few_hidden(v, issue, cur, cfg):
    e3 = exercise(issue, "e3")
    e3["tests"] = [t for t in e3["tests"] if not t["hidden"]] + [t for t in e3["tests"] if t["hidden"]][:2]
    assert has(v.check_structure(issue, cur, cfg), "e3", "hidden")


def test_output_quiz_mismatch(v, issue):
    issue["quiz"]["items"][0]["answer"] = 0  # q1: len("abc")는 3인데 "2"를 정답으로
    probs = v.check_code(issue, HARNESS)
    assert has(probs, "q1"), probs


def test_example_expected_mismatch(v, issue):
    issue["sections"][0]["blocks"][1]["expected"] = "p y"
    probs = v.check_code(issue, HARNESS)
    assert has(probs, "s1"), probs


def test_review_buggy_passing(v, issue):
    issue["review"]["buggy"] = issue["review"]["solution"]
    probs = v.check_code(issue, HARNESS)
    assert has(probs, "r1"), probs


def test_external_link(v, issue):
    issue["sections"][0]["blocks"][0]["text"] += " [문서](https://docs.python.org/3/library/stdtypes.html)"
    assert v.check_links(issue) == []
    issue["sections"][0]["blocks"][0]["text"] += " [딴 곳](https://example.com)"
    assert has(v.check_links(issue), "link", "https://example.com")


def test_example_timeout(v, issue):
    issue["sections"][0]["blocks"].append({"type": "code", "code": "while True: pass", "expected": None})
    probs = v.check_code(issue, HARNESS, timeout=1.0)
    assert has(probs, "s1", "timeout"), probs


def test_cli_exit_codes(site, issue):
    good = write_issue(site, issue)
    run = lambda p: subprocess.run([sys.executable, str(ROOT / "tools" / "verify.py"), str(p)],
                                   capture_output=True, text=True, timeout=120)
    ok = run(good)
    assert ok.returncode == 0, ok.stdout + ok.stderr
    assert ok.stdout.strip() == "OK day-02"
    issue["quiz"]["items"].pop()
    bad = run(write_issue(site, issue))
    assert bad.returncode == 1
    assert "quiz" in bad.stdout


# --- 구현하면서 더한 규칙 ---

def test_file_name_must_match_day(v, site, issue):
    assert has(v.verify_file(write_issue(site, issue, name="day-03.json")), "file name")


def test_date_title_kind_must_match_calendar(v, issue, cur, cfg):
    issue["date"] = "2026-12-09"
    issue["title"] = "문자열 2"
    issue["kind"] = "light"
    probs = v.check_structure(issue, cur, cfg)
    assert has(probs, "date") and has(probs, "title") and has(probs, "kind"), probs


def test_from_day_range(v, issue, cur, cfg):
    issue["quiz"]["items"][2]["from_day"] = 2  # 2일차 호가 2일차를 회상할 수는 없다
    assert has(v.check_structure(issue, cur, cfg), "q3", "from_day")


def test_weekday_needs_each_star(v, issue, cur, cfg):
    for e in issue["exercises"]:
        if e["stars"] == 3:
            e["stars"] = 2
    assert has(v.check_structure(issue, cur, cfg), "stars")


def test_body_length(v, issue, cur, cfg):
    issue["sections"][1]["blocks"][0]["text"] = "짧아요."
    assert has(v.check_structure(issue, cur, cfg), "body")


def test_timeplan_total(v, issue, cur, cfg):
    issue["timeplan"].append({"label": "덤", "minutes": 60})
    assert has(v.check_structure(issue, cur, cfg), "timeplan")


def test_duplicate_ids(v, issue, cur, cfg):
    exercise(issue, "e2")["id"] = "e1"
    assert has(v.check_structure(issue, cur, cfg), "duplicate", "e1")


def test_review_required_for_weekday(v, issue, cur, cfg):
    issue["review"] = None
    assert has(v.check_structure(issue, cur, cfg), "review")


def test_missing_field_is_reported_not_crash(v, issue, cur, cfg):
    del issue["wrapup"]
    del exercise(issue, "e5")["hints"]
    probs = v.check_structure(issue, cur, cfg)
    assert has(probs, "wrapup") and has(probs, "e5", "hints"), probs


def test_quiz_answer_must_be_choice_index(v, issue, cur, cfg):
    issue["quiz"]["items"][2]["answer"] = 3  # q3에는 보기가 3개뿐
    assert has(v.check_structure(issue, cur, cfg), "q3", "answer")


def test_output_quiz_must_have_one_matching_choice(v, issue):
    issue["quiz"]["items"][0]["choices"] = ["3", "3 ", "4"]  # 줄 끝 공백을 무시하면 둘 다 맞다
    probs = v.check_code(issue, HARNESS)
    assert has(probs, "q1"), probs


def test_starter_must_compile(v, issue, cur, cfg):
    exercise(issue, "e2")["starter"] = "def last_char(s):\n    # 여기에 코드를 쓰세요\n"
    assert has(v.check_structure(issue, cur, cfg), "e2", "starter")


def test_example_error_field(v, issue):
    blocks = issue["sections"][2]["blocks"]
    blocks[1]["error"] = "ValueError"  # 실제로는 TypeError
    probs = v.check_code(issue, HARNESS)
    assert has(probs, "s3"), probs


def test_example_unexpected_error(v, issue):
    issue["sections"][0]["blocks"].append({"type": "code", "code": "print(undefined_name)", "expected": None})
    probs = v.check_code(issue, HARNESS)
    assert has(probs, "s1", "NameError"), probs


def test_output_compare_ignores_trailing_space_and_blank_lines(v):
    assert v.same_output("a  \nb\n\n\n", "a\nb")
    assert not v.same_output(" a", "a")


def test_examples_run_outside_repo(v, issue, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    issue["sections"][0]["blocks"].append(
        {"type": "code", "code": "open('pd_probe.txt', 'w').write('x')\nprint('ok')", "expected": "ok"})
    assert v.check_code(issue, HARNESS) == []
    assert not (tmp_path / "pd_probe.txt").exists()
    assert not (ROOT / "pd_probe.txt").exists()


def test_unknown_block_type(v, issue, cur, cfg):
    issue["sections"][0]["blocks"].append({"type": "html", "text": "<b>x</b>"})
    assert has(v.check_structure(issue, cur, cfg), "s1", "block")


def test_tag_values(v, issue, cur, cfg):
    exercise(issue, "e1")["tag"] = "bonus"
    assert has(v.check_structure(issue, cur, cfg), "e1", "tag")



def test_unknown_key_is_reported(v, issue, cur, cfg):
    issue["leters"] = [{"q": "질문", "a": "답"}]
    exercise(issue, "e6")["hint"] = "오타"
    probs = v.check_structure(issue, cur, cfg)
    assert has(probs, "leters") and has(probs, "e6", "hint"), probs


# --- manifest 일관성 (Task 4) ---

def manifest_entry(issue, **over):
    entry = {"day": issue["day"], "date": issue["date"], "title": issue["title"], "kind": issue["kind"],
             "part": issue["part"], "minutes": sum(t["minutes"] for t in issue["timeplan"]),
             "required": sum(1 for e in issue["exercises"] if not e["optional"]),
             "published_at": "2026-12-08T04:50:00+09:00"}
    entry.update(over)
    return entry


def write_manifest(site, entries):
    (site / "issues" / "manifest.json").write_text(json.dumps({"issues": entries}, ensure_ascii=False), encoding="utf-8")


def test_manifest_entry_ok(v, site, issue):
    write_manifest(site, [manifest_entry(issue)])
    assert v.verify_file(write_issue(site, issue)) == []


def test_manifest_missing_entry(v, site, issue):
    write_manifest(site, [])
    assert has(v.verify_file(write_issue(site, issue)), "manifest", "day 2")


def test_manifest_entry_mismatch(v, site, issue):
    write_manifest(site, [manifest_entry(issue, title="문자열!", minutes=170, required=9, published_at="어제")])
    probs = v.check_manifest(v.load_json(site / "issues" / "manifest.json"), issue)
    assert has(probs, "manifest", "title") and has(probs, "manifest", "minutes") and has(probs, "published_at"), probs
    assert has(probs, "manifest", "required"), probs


def test_manifest_order_and_duplicates(v, issue):
    one = manifest_entry(issue, day=1, date="2026-12-07")
    probs = v.check_manifest({"issues": [manifest_entry(issue), one, manifest_entry(issue)]}, issue)
    assert has(probs, "manifest", "order") and has(probs, "manifest", "duplicate"), probs


# --- 브라우저(Pyodide)에서 못 쓰는 모듈 (Task 6) ---

def test_browser_unavailable_module(v, issue, cur, cfg):
    exercise(issue, "e4")["solution"] = "import sqlite3\n" + exercise(issue, "e4")["solution"]
    issue["sections"][0]["blocks"].append({"type": "code", "code": "from ssl import create_default_context", "expected": None})
    probs = v.check_structure(issue, cur, cfg)
    assert has(probs, "e4", "sqlite3") and has(probs, "s1", "ssl"), probs


def test_browser_module_mentioned_in_text_is_fine(v, issue, cur, cfg):
    issue["sections"][0]["blocks"][0]["text"] += "\n\n```\nimport sqlite3  # 로컬에서 해 봐요\n```"
    assert v.check_structure(issue, cur, cfg) == []
