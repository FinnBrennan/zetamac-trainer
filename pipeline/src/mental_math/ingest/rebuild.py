"""Rebuild every derived profile table for one user from the raw Postgres rows.

Use after a change to the stats or clean-session rules, or to repair sessions that were
ingested before is_clean existed. Safe to re-run: every write is an upsert or a recompute.

    python -m mental_math.ingest.rebuild <user_id>

Stop the listener first (it holds the DuckDB write lock).
"""
from __future__ import annotations

import asyncio
import logging
import os
import sys

import duckdb
import psycopg
from dotenv import load_dotenv
from psycopg.rows import dict_row

from ..recommend.upsert import upsert_weaknesses
from ..stats.grid import upsert_number_grid_stats
from ..stats.ops import upsert_op_stats
from ..stats.profile import upsert_profile_stats
from .listener import _ingest_session
from .store import derive_problem_fields, ensure_schema, update_session_is_clean

logger = logging.getLogger(__name__)


_REFRESH_SQL = """
    UPDATE problems SET
        latency_ms = ?, solved = ?, session_pct = ?, answer_digits = ?,
        n_keystrokes = ?, n_backspace = ?, n_blur = ?, had_paste = ?,
        think_ms = ?, type_ms = ?, mis_entry = ?, carry = ?
    WHERE id = ?
"""


def refresh_problem_fields(
    duck: duckdb.DuckDBPyConnection,
    pg_problems: list[dict],
    durations: dict[str, int],
) -> int:
    """Re-derive every DuckDB problem column from the raw Postgres rows.

    Rows ingested before a column existed have it NULL (for example n_blur, think_ms,
    mis_entry). This fills them using the same rules as ingest. Returns rows refreshed.
    """
    for p in pg_problems:
        f = derive_problem_fields(p, durations[str(p["session_id"])])
        duck.execute(_REFRESH_SQL, [
            f["latency_ms"], f["solved"], f["session_pct"], f["answer_digits"],
            f["n_keystrokes"], f["n_backspace"], f["n_blur"], f["had_paste"],
            f["think_ms"], f["type_ms"], f["mis_entry"], f["carry"], p["id"],
        ])
    return len(pg_problems)


def recompute_is_clean(duck: duckdb.DuckDBPyConnection, user_id: str) -> int:
    """Re-derive is_clean for every session the user has in DuckDB. Returns rows assessed."""
    rows = duck.execute(
        "SELECT id, duration_s FROM sessions WHERE user_id = ?", [user_id]
    ).fetchall()
    for sid, duration_s in rows:
        update_session_is_clean(duck, str(sid), duration_s)
    return len(rows)


async def rebuild_user(pg_dsn: str, duck: duckdb.DuckDBPyConnection, user_id: str) -> None:
    ensure_schema(duck)
    async with await psycopg.AsyncConnection.connect(pg_dsn) as conn:
        async with conn.cursor(row_factory=dict_row) as cur:
            await cur.execute("SELECT id, duration_s FROM public.sessions WHERE user_id = %s", (user_id,))
            srows = await cur.fetchall()
            durations = {str(r["id"]): r["duration_s"] for r in srows}
            pg_ids = list(durations)
            await cur.execute(
                """SELECT p.id, p.session_id, p.user_id, p.seq, p.op, p.a, p.b, p.answer,
                          p.shown_ms, p.solved_ms, p.latency_ms, p.keystrokes
                   FROM public.problems p JOIN public.sessions s ON s.id = p.session_id
                   WHERE s.user_id = %s""", (user_id,))
            pg_problems = await cur.fetchall()

        duck_ids = {str(r[0]) for r in duck.execute(
            "SELECT id FROM sessions WHERE user_id = ?", [user_id]).fetchall()}
        for sid in pg_ids:
            if sid not in duck_ids:
                await _ingest_session(conn, duck, sid, user_id)

        refreshed = refresh_problem_fields(duck, pg_problems, durations)
        logger.info("rebuild: refreshed derived fields for %d problems", refreshed)
        n = recompute_is_clean(duck, user_id)
        logger.info("rebuild: assessed is_clean for %d sessions", n)

        rows = duck.execute(
            "SELECT id, is_clean FROM sessions WHERE user_id = ?", [user_id]).fetchall()
        async with conn.cursor() as cur:
            await cur.executemany(
                "UPDATE public.sessions SET is_clean = %s WHERE id = %s",
                [(clean, str(sid)) for sid, clean in rows],
            )

        await upsert_weaknesses(duck, conn, user_id)
        await upsert_profile_stats(duck, conn, user_id)
        await upsert_number_grid_stats(duck, conn, user_id)
        await upsert_op_stats(duck, conn, user_id)
        await conn.commit()
    logger.info("rebuild complete for user %s", user_id)


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 1:
        print("usage: python -m mental_math.ingest.rebuild <user_id>", file=sys.stderr)
        return 2
    load_dotenv()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s — %(message)s")
    duck_path = os.getenv("DUCKDB_PATH", "data/mental_math.duckdb")
    duck = duckdb.connect(duck_path)
    try:
        asyncio.run(rebuild_user(os.environ["DATABASE_URL"], duck, argv[0]))
    finally:
        duck.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
