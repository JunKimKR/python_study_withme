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


@pytest.fixture(scope="module")
def v():
    return load("verify")


@pytest.fixture
def site(tmp_path):
    """저장소의 config·curriculum을 복사한 임시 사이트. issues/에는 day-01.json만 있다."""
    (tmp_path / "src").mkdir()
    (tmp_path / "issues").mkdir()
    for name in ("config.json", "curriculum.json"):
        shutil.copy(ROOT / "src" / name, tmp_path / "src" / name)
    (tmp_path / "issues" / "day-01.json").write_text("{}", encoding="utf-8")
    return tmp_path


def set_skips(site, skips):
    path = site / "src" / "config.json"
    cfg = json.loads(path.read_text(encoding="utf-8"))
    cfg["skip_dates"] = skips
    path.write_text(json.dumps(cfg), encoding="utf-8")


def test_before_start(t, site):
    assert t.status_for(dt.date(2026, 12, 5), site) == {"status": "before", "date": "2026-12-05", "start_date": "2026-12-07"}


def test_first_day_is_published_day_1(t, site):
    s = t.status_for(dt.date(2026, 12, 7), site)
    assert (s["status"], s["day"], s["kind"], s["published"]) == ("day", 1, "first", True)
    assert s["file"] == "issues/day-01.json"
    assert s["title"] == "다시 시작: 환경 세팅과 진단"


def test_second_day_is_not_published(t, site):
    s = t.status_for(dt.date(2026, 12, 8), site)
    assert (s["status"], s["day"], s["date"], s["kind"], s["published"], s["file"]) == (
        "day", 2, "2026-12-08", "weekday", False, "issues/day-02.json")


def test_last_day_and_after(t, site):
    s = t.status_for(dt.date(2027, 1, 25), site)
    assert (s["day"], s["kind"]) == (50, "final")
    assert t.status_for(dt.date(2027, 1, 26), site) == {"status": "done", "date": "2027-01-26", "total_days": 50}


def test_skip_date_is_rest_and_shifts_later_days(t, site):
    set_skips(site, ["2026-12-10"])
    assert t.status_for(dt.date(2026, 12, 10), site) == {"status": "rest", "date": "2026-12-10"}
    assert t.status_for(dt.date(2026, 12, 11), site)["day"] == 4
    assert t.status_for(dt.date(2026, 12, 9), site)["day"] == 3


def test_agrees_with_verify_expected_date(t, v, site):
    set_skips(site, ["2026-12-25", "2026-12-26"])
    cfg = json.loads((site / "src" / "config.json").read_text(encoding="utf-8"))
    for n in range(1, 51):
        assert t.status_for(v.expected_date(n, cfg), site)["day"] == n


def test_cli_prints_json(site):
    out = subprocess.run([sys.executable, str(ROOT / "tools" / "today.py"), "--date", "2026-12-08", "--root", str(site)],
                         capture_output=True, text=True, check=True).stdout
    assert json.loads(out)["day"] == 2


def test_cli_defaults_to_korean_today_and_repo_root():
    out = subprocess.run([sys.executable, str(ROOT / "tools" / "today.py")], capture_output=True, text=True, check=True).stdout
    assert json.loads(out)["status"] in {"before", "day", "rest", "done"}
