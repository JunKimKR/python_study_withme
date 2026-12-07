import datetime as dt
import importlib.util
import json
import pathlib
import shutil
import subprocess
import sys

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "tools" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(scope="module")
def t():
    return load("today")


def entry(day, published_at):
    return {"day": day, "date": "2026-12-07", "title": f"{day}일차", "kind": "weekday", "part": 1,
            "minutes": 180, "required": 8, "published_at": published_at}


@pytest.fixture
def site(tmp_path):
    """저장소의 config·curriculum을 복사한 임시 사이트. manifest에는 1일차(12/5 발행)만 있다."""
    (tmp_path / "src").mkdir()
    (tmp_path / "issues").mkdir()
    for name in ("config.json", "curriculum.json"):
        shutil.copy(ROOT / "src" / name, tmp_path / "src" / name)
    set_manifest(tmp_path, [entry(1, "2026-12-05T15:46:48+09:00")])
    return tmp_path


def set_manifest(site, entries):
    (site / "issues" / "manifest.json").write_text(json.dumps({"issues": entries}), encoding="utf-8")


def set_skips(site, skips):
    path = site / "src" / "config.json"
    cfg = json.loads(path.read_text(encoding="utf-8"))
    cfg["skip_dates"] = skips
    path.write_text(json.dumps(cfg), encoding="utf-8")


def test_before_start(t, site):
    assert t.status_for(dt.date(2026, 12, 5), site) == {"status": "before", "date": "2026-12-05", "start_date": "2026-12-07"}


def test_next_is_last_published_plus_one(t, site):
    s = t.status_for(dt.date(2026, 12, 8), site)
    assert (s["status"], s["day"], s["kind"], s["part"], s["file"], s["last_day"]) == (
        "next", 2, "weekday", 1, "issues/day-02.json", 1)
    assert s["title"] == "문자열"


def test_a_missed_day_does_not_leave_a_gap(t, site):
    set_manifest(site, [entry(1, "2026-12-05T15:46:48+09:00"), entry(2, "2026-12-08T04:55:00+09:00"),
                        entry(3, "2026-12-09T04:58:00+09:00")])
    # 12/10, 12/11 발행이 실패해도 12/12에는 4일차를 쓴다.
    assert t.status_for(dt.date(2026, 12, 12), site)["day"] == 4


def test_issue_date_is_the_planned_date_not_today(t, site):
    # 호의 date 필드(verify가 확인)는 오늘이 아니라 계획된 날짜다. 화면에는 보이지 않는다.
    assert t.status_for(dt.date(2026, 12, 8), site)["issue_date"] == "2026-12-08"
    set_manifest(site, [entry(1, "2026-12-05T15:46:48+09:00"), entry(2, "2026-12-08T04:55:00+09:00"),
                        entry(3, "2026-12-09T04:58:00+09:00")])
    assert t.status_for(dt.date(2026, 12, 12), site)["issue_date"] == "2026-12-10"


def test_one_issue_per_day(t, site):
    set_manifest(site, [entry(1, "2026-12-05T15:46:48+09:00"), entry(2, "2026-12-08T04:55:00+09:00")])
    s = t.status_for(dt.date(2026, 12, 8), site)
    assert (s["status"], s["last_day"], s["day"]) == ("published_today", 2, 3)


def test_published_today_uses_korean_date(t, site):
    # UTC 12/7 20:30 = 한국 12/8 05:30
    set_manifest(site, [entry(1, "2026-12-05T15:46:48+09:00"), entry(2, "2026-12-07T20:30:00+00:00")])
    assert t.status_for(dt.date(2026, 12, 8), site)["status"] == "published_today"
    assert t.status_for(dt.date(2026, 12, 7), site)["status"] == "next"


def test_done_after_the_last_issue(t, site):
    set_manifest(site, [entry(d, "2027-01-25T04:50:00+09:00") for d in range(1, 51)])
    assert t.status_for(dt.date(2027, 1, 26), site) == {"status": "done", "date": "2027-01-26", "total_days": 50}


def test_skip_date_is_rest(t, site):
    set_skips(site, ["2026-12-10"])
    assert t.status_for(dt.date(2026, 12, 10), site) == {"status": "rest", "date": "2026-12-10"}
    assert t.status_for(dt.date(2026, 12, 11), site)["day"] == 2


def test_empty_manifest_starts_at_day_1(t, site):
    set_manifest(site, [])
    s = t.status_for(dt.date(2026, 12, 8), site)
    assert (s["status"], s["day"], s["last_day"]) == ("next", 1, 0)


def test_cli_prints_json(site):
    out = subprocess.run([sys.executable, str(ROOT / "tools" / "today.py"), "--date", "2026-12-08", "--root", str(site)],
                         capture_output=True, text=True, check=True).stdout
    assert json.loads(out)["day"] == 2


def test_cli_defaults_to_korean_today_and_repo_root():
    out = subprocess.run([sys.executable, str(ROOT / "tools" / "today.py")], capture_output=True, text=True, check=True).stdout
    assert json.loads(out)["status"] in {"before", "rest", "next", "published_today", "done"}
