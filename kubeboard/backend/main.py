"""kubeboard backend — the jobs given to a Kubernetes cluster: waiting, running, and those that ended.

It only looks (cluster.py). Anyone signed in and let into the service sees the list; a job's command
line and log are shown to whoever started it and to managers.
"""
import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException

from cluster import Board, KEEP_DAYS
from lilak_portal_auth import is_manager, say, signed_in
from rackstore.store import mount_spa

DATA = Path(os.environ.get("KUBEBOARD_DATA_DIR", "./data"))
DIST = Path(os.environ.get("KUBEBOARD_DIST_DIR", "./dist"))
CONF = os.environ.get("KUBEBOARD_CONF", "~/.kubeboard")
# Where the jobs' output may be looked at (sizes only), os.pathsep between them.
ROOTS = [os.path.realpath(x) for x in os.environ.get("KUBEBOARD_OUTPUT_ROOTS", "/data").split(os.pathsep) if x]
# `lilak/user` is written by whoever sends the job. These senders are portal services, which write the
# signed-in account; from anywhere else (a terminal) the name proves nothing.
PORTAL_SENDERS = {"lilak-flow", "nptool-runner", "runboard"}
PRIVATE = ("command", "log", "pods")

BOARD = Board(DATA, CONF, ROOTS)


@asynccontextmanager
async def life(_):
    threading.Thread(target=BOARD.run, daemon=True).start()
    yield


app = FastAPI(title="kubeboard", lifespan=life)


def may_open(rec: dict, me: dict) -> bool:
    if me.get("via"):                       # another service asking in someone's name
        return False
    return is_manager(me) or (rec["from"] in PORTAL_SENDERS and bool(rec["user"]) and rec["user"] == me.get("username"))


@app.get("/api/health")
def health():
    return {"ok": True, "service": "kubeboard"}


@app.get("/api/jobs")
def jobs(me: dict = Depends(signed_in)):
    with BOARD.lock:
        return {"version": BOARD.version, "readAt": BOARD.read_at, "error": BOARD.error, "keepDays": KEEP_DAYS,
                "jobs": [{**{k: v for k, v in r.items() if k not in PRIVATE}, "mine": may_open(r, me)} for r in BOARD.jobs.values()],
                "nodes": [{k: v for k, v in n.items() if k != "ip"} for n in BOARD.nodes]}


@app.get("/api/jobs/{job_id}")
def job(job_id: str, me: dict = Depends(signed_in)):
    """The command line and the end of the log."""
    rec = BOARD.jobs.get(job_id)
    if rec is None:
        raise HTTPException(404, say("그런 잡이 없습니다.", "No such job.", me.get("lang")))
    if not may_open(rec, me):
        raise HTTPException(403, say("로그와 명령줄은 던진 사람과 매니저만 볼 수 있습니다.",
                                     "Only whoever started it and managers see its log and command line.", me.get("lang")))
    log = rec.get("log")
    if rec["state"] == "running" and rec["pods"]:
        try:
            log = BOARD.cluster.log(rec["ns"], rec["pods"][-1])
        except Exception as e:              # noqa: BLE001 — said in its place
            log = f"[{type(e).__name__}] {e}"
    return {"command": rec["command"], "log": log or "", "pods": rec["pods"]}


# Must stay last: the catch-all would shadow /api/*.
mount_spa(app, DIST, name="kubeboard")
