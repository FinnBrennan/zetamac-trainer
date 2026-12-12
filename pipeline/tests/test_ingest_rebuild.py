"""Tests for the is_clean recompute used by the rebuild path."""
from __future__ import annotations

import duckdb

from mental_math.ingest.rebuild import recompute_is_clean
from mental_math.ingest.store import ensure_schema, write_problems, write_session

USER = "aaaaaaaa-9999-0000-0000-000000000001"
CLEAN = "bbbbbbbb-9999-0000-0000-000000000001"
QUIT = "bbbbbbbb-9999-0000-0000-000000000002"


def _session(sid, is_clean=None):
    return {
        "id": sid, "user_id": USER, "mode": "ranked", "ruleset": "default_v1",
        "score": 10, "duration_s": 120, "started_at": None, "seed": 1,
        "app_version": "0.1.0", "settings": {}, "is_clean": is_clean,
    }


def _problem(pid, sid, solved_ms, latency_ms, blur=False):
    keystrokes = [{"keystroke_seq": 0, "event_type": "keydown", "normalized_key": "digit",
                   "is_backspace": False, "client_timestamp_ms": 1, "delta_from_prev_ms": 0,
                   "delta_from_question_start_ms": 500}]
    if blur:
        keystrokes.append({"keystroke_seq": 1, "event_type": "blur", "normalized_key": None,
                           "is_backspace": False, "client_timestamp_ms": 2,
                           "delta_from_prev_ms": 1, "delta_from_question_start_ms": 501})
    return {
        "id": pid, "session_id": sid, "user_id": USER, "seq": 0, "op": "add",
        "a": 5, "b": 5, "answer": 10, "shown_ms": 1000, "solved_ms": solved_ms,
        "latency_ms": latency_ms, "keystrokes": keystrokes,
    }


def test_recompute_assesses_null_sessions_using_the_clean_rule():
    duck = duckdb.connect(":memory:")
    ensure_schema(duck)
    # Clean: stayed active to the end, no stall over 30s, no blur
    write_session(duck, _session(CLEAN))
    write_problems(duck, [_problem(1, CLEAN, solved_ms=99000, latency_ms=2000)], 120)
    # Quit: last solve well before 95s
    write_session(duck, _session(QUIT))
    write_problems(duck, [_problem(2, QUIT, solved_ms=40000, latency_ms=2000)], 120)

    assert recompute_is_clean(duck, USER) == 2
    flags = dict(duck.execute("SELECT id, is_clean FROM sessions").fetchall())
    assert flags[CLEAN] is True
    assert flags[QUIT] is False


def test_recompute_is_idempotent():
    duck = duckdb.connect(":memory:")
    ensure_schema(duck)
    write_session(duck, _session(CLEAN))
    write_problems(duck, [_problem(1, CLEAN, solved_ms=99000, latency_ms=2000)], 120)
    recompute_is_clean(duck, USER)
    recompute_is_clean(duck, USER)
    assert duck.execute("SELECT is_clean FROM sessions WHERE id = ?", [CLEAN]).fetchone()[0] is True


def test_refresh_fills_legacy_null_columns_from_raw_keystrokes():
    from mental_math.ingest.rebuild import refresh_problem_fields
    duck = duckdb.connect(":memory:")
    ensure_schema(duck)
    write_session(duck, _session(CLEAN))
    p = _problem(5, CLEAN, solved_ms=99000, latency_ms=2000, blur=True)
    write_problems(duck, [p], 120)
    # simulate a legacy row written before these columns existed
    duck.execute("UPDATE problems SET n_blur = NULL, think_ms = NULL, mis_entry = NULL WHERE id = 5")
    refresh_problem_fields(duck, [p], {CLEAN: 120})
    row = duck.execute("SELECT n_blur, think_ms, mis_entry FROM problems WHERE id = 5").fetchone()
    assert row == (1, 500, False)
