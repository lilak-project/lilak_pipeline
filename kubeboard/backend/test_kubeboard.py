"""kubeboard against a made-up cluster on this machine: what is read, what is kept, who sees what.

    python -W ignore test_kubeboard.py
"""
import json
import os
import sqlite3
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
TMP = Path(tempfile.mkdtemp()).resolve()
CONF, OUT = TMP / "conf", TMP / "out"
CONF.mkdir(), OUT.mkdir(), (TMP / "dist").mkdir()

NOW = time.time()
REPLY, ASKED = {}, []


class Fake(BaseHTTPRequestHandler):
    def do_GET(self):
        ASKED.append((self.path, self.headers.get("Authorization")))
        got = REPLY.get(max((k for k in REPLY if self.path.startswith(k)), key=len, default=None))
        self.send_response(200 if got is not None else 500)
        self.end_headers()
        self.wfile.write((got if isinstance(got, str) else json.dumps(got)).encode())

    def log_message(self, *_):
        pass


web = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
threading.Thread(target=web.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{web.server_port}"
(CONF / "api").write_text(BASE)
(CONF / "token").write_text("made-up\n")
for k in ("PORTAL_PORT", "PORTAL_SERVICE_KEY"):         # no portal: reach() is not asked
    os.environ.pop(k, None)
os.environ.update(KUBEBOARD_CONF=str(CONF), KUBEBOARD_KUBELET=BASE, KUBEBOARD_DATA_DIR=str(TMP / "data"),
                  KUBEBOARD_DIST_DIR=str(TMP / "dist"), KUBEBOARD_OUTPUT_ROOTS=str(OUT), PORTAL_DATA_ROOT=str(TMP / "portal"))

from fastapi.testclient import TestClient                                        # noqa: E402
import cluster                                                                   # noqa: E402
import main                                                                      # noqa: E402
from cluster import Board, disk, finish, hide, iso, progress, quantity, size_of  # noqa: E402
from lilak_portal_auth import identity                                           # noqa: E402


def job(uid, name, status=None, notes=None, labels=None, **spec):
    return {"metadata": {"uid": uid, "name": name, "namespace": "t", "creationTimestamp": iso(NOW - 100),
                         "annotations": notes or {}, "labels": labels or {}},
            "spec": {"template": {"spec": {"containers": [{
                "image": "ubuntu:20.04", "command": ["run", "--token", "s3cret"], "env": [{"name": "PW", "value": "hush"}],
                "resources": {"requests": {"cpu": "500m", "memory": "1Gi"}, "limits": {"memory": "2Gi"}}}]}}, **spec}, "status": status or {}}


def pod(of, phase, node="n1", container=None, conditions=None, priority=0):
    return {"metadata": {"name": of + "-p", "namespace": "t", "labels": {"batch.kubernetes.io/job-name": of}},
            "spec": {"nodeName": node, "priority": priority, "containers": [{"resources": {"requests": {"cpu": "500m", "memory": "1Gi"}}}]},
            "status": {"phase": phase, "conditions": conditions or [], "containerStatuses": [{"state": container}] if container else []}}


started = {"running": {"startedAt": iso(NOW - 60)}}
ended = [{"type": "Complete", "status": "True"}]
REPLY.update({
    "/apis/batch/v1/jobs": {"items": [
        job("u-run", "run", notes={"lilak/user": "kim", "lilak/program": "LILAK", "lilak/file": "/d/a.mac", "lilak/output": str(OUT / "a.root")},
            labels={"lilak/from": "lilak-flow"}),
        job("u-term", "term", notes={"lilak/user": "kim"}, labels={"lilak/from": "terminal"}),
        job("u-wait", "wait"), job("u-held", "held", suspend=True),
        job("u-done", "done", {"conditions": ended, "completionTime": iso(NOW - 10), "succeeded": 1}),
        job("u-bad", "bad", {"conditions": [{"type": "Failed", "status": "True", "message": "too many", "lastTransitionTime": iso(NOW - 5)}]})]},
    "/api/v1/pods": {"items": [
        pod("run", "Running", container=started, priority=1000), pod("term", "Running", container=started),
        pod("wait", "Pending", node=None, conditions=[{"type": "PodScheduled", "status": "False", "message": "0/1 nodes are available: 1 Insufficient cpu."}], priority=-1000),
        pod("done", "Succeeded", container={"terminated": {"startedAt": iso(NOW - 40), "exitCode": 0}}),
        pod("bad", "Failed", container={"terminated": {"startedAt": iso(NOW - 40), "exitCode": 137, "reason": "OOMKilled"}})]},
    "/api/v1/nodes": {"items": [{"metadata": {"name": "n1"}, "spec": {}, "status": {
        "allocatable": {"cpu": "4", "memory": "8Gi"}, "conditions": [{"type": "Ready", "status": "True"}],
        "addresses": [{"type": "InternalIP", "address": "10.0.0.1"}]}}]},
    "/stats/summary": {"node": {"cpu": {"usageNanoCores": 2e9}, "memory": {"workingSetBytes": 5}}, "pods": [
        {"podRef": {"name": "run-p", "namespace": "t"}, "cpu": {"usageNanoCores": 9e8}, "memory": {"workingSetBytes": 1000}}]},
    "/metrics/cadvisor": "\n".join(f'container_blkio_device_usage_total{{id="{i}",major="{m}",namespace="t",operation="{o}",pod="run-p"}} {v} 1'
                                   for i, m, o, v in (("/x.slice", 8, "Read", 70), ("/x.slice", 8, "Write", 7), ("/x.slice", 253, "Read", 70),
                                                      ("/x.slice/c.scope", 8, "Read", 70), ("/x.slice", 8, "Sync", 9))),
    "/api/v1/namespaces/t/pods/run-p/log": "CoMPASS entries: 200\n\x1b[1mnext raw entry 50\x1b[0m\n",
    "/api/v1/namespaces/t/pods/": "the end\n",
})
(OUT / "a.root").write_bytes(b"x" * 300)

# ── the small readings
assert [quantity(x) for x in ("500m", "4Gi", "2", None, "junk", "15800m")] == [0.5, 2**32, 2, 0, 0, 15.8]
assert progress("info> 0 input entries", "Execute Event 9") is None and progress("info> 20 input entries", "Execute Event 9") == 0.45
assert progress("", "Execute Event 4 (5/10)") == 0.5
for line, gone in (("x --token abc", "abc"), ("curl -u me:pw1 h", "pw1"), ("Authorization: Bearer abc.d", "abc.d"), ("git https://a:pw2@h/x", "pw2"), ("DB_PASSWORD=pw3 y", "pw3")):
    assert gone not in hide(line), line
run = {"state": "running", "started": iso(NOW - 60), "want": 1, "progress": 0.5, "expected": 300}
assert finish(run, 90, NOW) == (iso(int(NOW - 60) + (NOW - int(NOW - 60)) / 0.5), "progress")
assert finish({**run, "progress": None}, 90, NOW)[1] == "expected"
assert finish({**run, "progress": None, "expected": 30}, 90, NOW)[1] == "past" and finish({**run, "progress": None, "expected": 30}, 40, NOW) == (None, None)
old = OUT / "old.root"
old.write_bytes(b"y" * 999)
os.utime(old, (NOW - 9999, NOW - 9999))
os.symlink("/etc", OUT / "etc")
assert size_of(str(OUT), NOW - 60, [str(OUT)]) == 300      # another run's file is not counted
assert size_of("/etc/hosts", 0, [str(OUT)]) is None and size_of(str(OUT / "etc/hosts"), 0, [str(OUT)]) is None
assert size_of(f"{OUT}/../../etc/hosts", 0, [str(OUT)]) is None and size_of("a.root", 0, [str(OUT)]) is None

# ── one look
b = main.BOARD
b.look(NOW)
j = {i[2:]: r for i, r in b.jobs.items()}
assert {k: r["state"] for k, r in j.items()} == {"run": "running", "term": "running", "wait": "waiting", "held": "suspended", "done": "done", "bad": "failed"}

# a program's own error code is not the same as one that was killed, could not start, or ran out of time
def failed(over="FailedIndexes", stop="", **t):
    p = pod("x", "Failed", container={"terminated": t} if t else None)
    p["status"].update({"reason": stop} if stop else {})
    return cluster.state_of(job("x", "x", {"conditions": [{"type": "Failed", "status": "True", "reason": over}]}), [p])[0]


assert failed(exitCode=1, reason="Error") == "error"
assert {failed(exitCode=137, reason="OOMKilled"), failed(exitCode=137, reason="Error"), failed(exitCode=127, reason="Error"),
        failed(exitCode=128, reason="StartError"), failed("DeadlineExceeded", exitCode=1, reason="Error"),
        failed(stop="Evicted", exitCode=1, reason="Error"), failed()} == {"failed"}
r = j["run"]
assert (r["cpu"], r["mem"], r["disk"], r["outBytes"], r["progress"], r["etaBy"]) == (0.9, 1000, [70, 7], 300, 0.25, "progress"), r
assert (r["priority"], j["wait"]["priority"], j["term"]["priority"]) == ("high", "low", "normal")
assert "Insufficient cpu" in j["wait"]["why"] and j["bad"]["why"] == "OOMKilled (exit 137) · too many"
assert j["done"]["log"] == "the end\n" and "s3cret" not in json.dumps(b.jobs) and "hush" not in json.dumps(b.jobs)
assert (b.nodes[0]["cpuFree"], b.nodes[0]["jobs"], b.nodes[0]["cpuUsed"]) == (3.0, 2, 2.0)
assert all(a == "Bearer made-up" for _, a in ASKED)

# one that could not start: the runtime says why, and its start (1970) is no start
dead = cluster.record(job("x", "x", {"conditions": [{"type": "Failed", "status": "True", "message": "backoff"}]}, labels={"lilak/flow-run": "r1"}),
                      [pod("x", "Failed", container={"terminated": {"startedAt": "1970-01-01T00:00:00Z", "exitCode": 128, "reason": "StartError", "message": "mkdir /d: permission denied"}})])
assert dead["started"] is None and "permission denied" in dead["why"] and dead["job"] == "r1"
last = cluster.record(job("x", "x", {"conditions": [{"type": "Failed", "status": "True"}]}),
                      [pod("x", "Failed", container={"terminated": {"exitCode": 1, "reason": "Error", "message": "the program's own words"}})])
assert "own words" not in last["why"]

# ── a cluster that does not answer changes nothing; a kubelet that does not costs only the numbers
keep, REPLY["/api/v1/pods"] = REPLY["/api/v1/pods"], None
try:
    b.look()
    raise SystemExit("a failed reading was taken")
except OSError:
    assert b.jobs["u-run"]["state"] == "running"
REPLY["/api/v1/pods"] = keep
stats = REPLY.pop("/stats/summary")
b.look(NOW)
assert b.jobs["u-run"]["state"] == "running" and b.jobs["u-run"]["cpu"] is None and b.jobs["u-run"]["memPeak"] == 1000 and b.nodes[0]["error"]
REPLY["/stats/summary"] = stats

# ── gone from the cluster: the unended one was deleted, the ended one is kept, also over a restart, for KEEP_DAYS
REPLY["/apis/batch/v1/jobs"] = {"items": REPLY["/apis/batch/v1/jobs"]["items"][1:4]}
b = main.BOARD = Board(TMP / "data", CONF, [str(OUT)])
b.look(NOW)
assert (b.jobs["u-run"]["state"], b.jobs["u-done"]["state"], b.jobs["u-done"]["log"]) == ("deleted", "done", "the end\n")
b.look(NOW + 86400 * (cluster.KEEP_DAYS - 1))
assert "u-done" in b.jobs
b.look(NOW + 86400 * (cluster.KEEP_DAYS + 1))
assert "u-done" not in b.jobs and "u-wait" in b.jobs and "u-done" not in Board(TMP / "data", CONF, []).jobs

# ── a history an older build left: its records lack the newer fields, and a running job looks through them all
r = next(x for x in b.jobs.values() if x["id"] == "u-wait")
old = {**r, "id": "u-old", "state": "done", "file": "/f", "program": "P", "started": iso(NOW - 100), "ended": iso(NOW - 80)}
del old["mode"]
(TMP / "old").mkdir()
with sqlite3.connect(TMP / "old" / "history.db") as con:
    con.execute("CREATE TABLE jobs (id TEXT PRIMARY KEY, ended TEXT, rec TEXT NOT NULL)")
    con.execute("INSERT INTO jobs VALUES (?,?,?)", ("u-old", old["ended"], json.dumps(old)))
aged = Board(TMP / "old", CONF, [])
assert aged._past({"file": "/f", "program": "P", "mode": ""}) == 20 and aged._past({"file": "/f", "program": "P", "mode": "run"}) is None
aged.look(NOW)
assert "u-old" in aged.jobs and not aged.error

# ── the same file's past runs
b.jobs = {str(i): {"state": "done", "file": "/f", "program": "P", "mode": "", "started": iso(NOW), "ended": iso(NOW + s)} for i, s in enumerate((10, 20, 90))}
assert b._past({"file": "/f", "program": "P", "mode": ""}) == 20 and b._past({"file": "/f", "program": "P", "mode": "init"}) is None
assert b._past({"file": "/g", "program": "P", "mode": ""}) is None and b._past({"file": "", "program": "P", "mode": ""}) is None

# ── who sees what
REPLY["/api/v1/namespaces/t/pods/term-p/log"] = "live"
b.jobs = {}
b.look(NOW)
b.jobs["u-run"] = {**b.jobs["u-term"], "id": "u-run", "from": "lilak-flow", "user": "kim", "state": "done", "log": "kept"}
me = {}
main.app.dependency_overrides[identity] = lambda: me
web2 = TestClient(main.app)                             # no `with`: the reading thread stays off


def codes(**who):
    me.clear(), me.update(who)
    return [web2.get(p).status_code for p in ("/api/jobs", "/api/jobs/u-run", "/api/jobs/u-term")]


person = {"authenticated": True, "role": "user"}
assert codes() == [401, 401, 401]
assert codes(**person, username="kim") == [200, 200, 403]                       # a terminal's word for who it is proves nothing
assert codes(**person, username="lee") == [200, 403, 403] and codes(**person, username="") == [200, 403, 403]
for sender, sees in (("runboard", 200), ("nptool-runner", 200), ("terminal", 403), ("", 403), ("Runboard", 403)):
    b.jobs["u-run"]["from"] = sender
    assert codes(**person, username="kim")[1] == sees and codes(**person, username="lee")[1] == 403, sender
b.jobs["u-run"]["from"] = "lilak-flow"
assert codes(authenticated=True, role="manager", username="boss") == [200, 200, 200]
assert codes(authenticated=True, role="manager", username="boss", via="x") == [200, 403, 403]
codes(**person, username="lee")
seen = web2.get("/api/jobs").json()
assert not any(k in x for x in seen["jobs"] for k in main.PRIVATE) and not any(x["mine"] for x in seen["jobs"]) and "ip" not in seen["nodes"][0]
codes(authenticated=True, role="manager", username="boss")
assert web2.get("/api/jobs/u-run").json()["log"] == "kept" and web2.get("/api/jobs/u-term").json()["log"] == "live"
assert web2.get("/api/jobs/none").status_code == 404 and web2.get("/api/health").status_code == 200
print("kubeboard: ok")
