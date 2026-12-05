import datetime as dt
import importlib.util
import pathlib

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]


def load_verify():
    spec = importlib.util.spec_from_file_location("verify", ROOT / "tools" / "verify.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture(scope="module")
def v():
    return load_verify()


@pytest.fixture(scope="module")
def cfg(v):
    return v.load_json(ROOT / "src" / "config.json")


@pytest.fixture(scope="module")
def days(v):
    return v.load_json(ROOT / "src" / "curriculum.json")["days"]


def expected_kind(n):
    if n == 1:
        return "first"
    if n in (7, 14, 21, 28, 35, 42):
        return "sunday"
    if n == 49:
        return "mock"
    if n == 50:
        return "final"
    if n in (19, 26):
        return "light"
    return "weekday"


def test_config_values(cfg):
    assert cfg["start_date"] == "2026-12-07"
    assert cfg["timezone"] == "Asia/Seoul"
    assert cfg["total_days"] == 50
    assert cfg["skip_dates"] == []
    assert cfg["pyodide_base"] == "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/"
    assert cfg["repo"] == "JunKimKR/python_study_withme"


def test_fifty_days_in_order(days):
    assert [d["day"] for d in days] == list(range(1, 51))


def test_kinds(days):
    assert [d["kind"] for d in days] == [expected_kind(n) for n in range(1, 51)]


def test_sundays_are_review_without_skips(v, cfg, days):
    for d in days:
        is_sunday = v.expected_date(d["day"], cfg).weekday() == 6
        assert is_sunday == (d["kind"] in {"sunday", "mock"}), d["day"]


def test_expected_date_bounds(v, cfg):
    assert v.expected_date(1, cfg) == dt.date(2026, 12, 7)
    assert v.expected_date(50, cfg) == dt.date(2027, 1, 25)


def test_expected_date_with_skip(v, cfg):
    skipped = dict(cfg, skip_dates=["2026-12-09"])
    assert v.expected_date(2, skipped) == dt.date(2026, 12, 8)
    assert v.expected_date(3, skipped) == dt.date(2026, 12, 10)


def test_titles_match_design(days):
    by_day = {d["day"]: d["title"] for d in days}
    assert by_day[1] == "다시 시작: 환경 세팅과 진단"
    assert by_day[22] == "복잡도"
    assert by_day[45] == "DP ②"
    assert by_day[50] == "졸업호"


def test_parts(days):
    for d in days:
        n = d["day"]
        want = 1 if n <= 14 else 2 if n <= 21 else 3 if n <= 46 else 4
        assert d["part"] == want, n


def test_topics_nonempty(days):
    for d in days:
        assert len(d["topics"]) >= 3, d["day"]
        assert all(isinstance(t, str) and t.strip() for t in d["topics"])
