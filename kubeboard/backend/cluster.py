"""What the Kubernetes cluster runs, read every INTERVAL seconds and kept KEEP_DAYS after a job ends.

Reads only (GET), with the token in the folder KUBEBOARD_CONF (k8s/connect.sh makes it):
    api          the API server's address, one line
    token        the ServiceAccount's token (k8s/read-only.yaml says what it may read)
    ca.crt       the API server's CA
    kubelets.pem the kubelets' own CAs, one after another
Jobs, pods and nodes come from the API server; CPU, memory and disk from each node's kubelet, asked
directly: nodes/stats and nodes/metrics are enough there. (nodes/proxy would do it through the API
server, but it also lets its holder run commands in containers.)

Finished jobs are deleted from the cluster (ttl, or lilak-k8s's Ctrl-C), so what was seen is kept in
history.db: one row per job, its record as JSON.
"""
import http.client
import json
import os
import re
import sqlite3
import ssl
import statistics
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlsplit

from lilak_portal_auth import reach

INTERVAL = 10
KEEP_DAYS = 90
LOG_LINES = 200                     # a log's end, as shown and as kept
LOG_BYTES = 64 * 1024
OPEN = ("waiting", "starting", "running", "suspended")          # not finished
UNITS = {"Ki": 2**10, "Mi": 2**20, "Gi": 2**30, "Ti": 2**40, "k": 1e3, "M": 1e6, "G": 1e9, "T": 1e12}
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
# What a command line may carry that nobody should read. A little too much hidden is fine.
SECRETS = [re.compile(x) for x in (
    r"(?i)(authorization[\"']?\s*[:=]\s*)\S+(?:\s+\S+)?",
    r"(?i)(\bbearer\s+)\S+",
    r"(://[^/\s:@]*:)[^@\s]+(?=@)",
    r"((?<!\S)(?:-u|--user)[\s=]*[^\s:=]+:)\S+",
    r"((?<!\S)-p\s*)\S+",
    r"(?i)((?:pass|pwd|token|secret|credential|(?:api|access|private|auth)[-_]?key)[a-z_-]*(?:[\"']?\s*[=:]\s*[\"']?|\s+))\S+")]


def hide(text):
    for x in SECRETS:
        text = x.sub(r"\1***", text)
    return text


def quantity(v):
    """A Kubernetes amount ("500m", "4Gi", "2") as a number."""
    m = re.fullmatch(r"([0-9.]+)(m|n|u|[KMGT]i|[kMGT])?", str(v or "0"))
    if not m:
        return 0.0
    return float(m[1]) * {"m": 1e-3, "u": 1e-6, "n": 1e-9, None: 1}.get(m[2], UNITS.get(m[2], 1))


def when(iso):
    """An ISO time as seconds, or None."""
    try:
        return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()
    except (AttributeError, ValueError):
        return None


def iso(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ── asking ────────────────────────────────────────────────────────────────
class _Named(http.client.HTTPSConnection):
    """HTTPS to an address whose certificate names something else (a kubelet's: the node's name)."""
    def __init__(self, *a, name, **kw):
        super().__init__(*a, **kw)
        self._name = name

    def connect(self):
        http.client.HTTPConnection.connect(self)
        self.sock = self._context.wrap_socket(self.sock, server_hostname=self._name)


class Cluster:
    def __init__(self, conf):
        self.conf = Path(conf).expanduser()

    def _read(self, name):
        return (self.conf / name).read_text().strip()

    def get(self, base, path, ca, name=None, timeout=8, limit=None):
        u = urlsplit(base)
        if u.scheme == "https":
            ctx = ssl.create_default_context(cafile=str(self.conf / ca))
            con = _Named(u.hostname, u.port or 443, timeout=timeout, context=ctx, name=name or u.hostname)
        else:
            if u.hostname not in ("127.0.0.1", "localhost"):
                raise OSError("plain http only to this machine: the token goes with it")
            con = http.client.HTTPConnection(u.hostname, u.port or 80, timeout=timeout)
        try:
            con.request("GET", path, headers={"Authorization": "Bearer " + self._read("token")})
            r = con.getresponse()
            body = r.read(limit) if limit else r.read()
            if r.status != 200:
                raise OSError(f"{r.status} {path.split('?')[0]}")
            return body.decode(errors="replace")
        finally:
            con.close()

    def api(self, path, **kw):
        return self.get(self._read("api"), path, "ca.crt", **kw)

    def kubelet(self, node, path):
        base = os.environ.get("KUBEBOARD_KUBELET") or f"https://{node['ip']}:10250"     # the variable: tests
        return self.get(base, path, "kubelets.pem", name=node["name"], timeout=5)

    def log(self, ns, pod, head=False):
        """A pod's log: its last lines, or with `head` its first bytes (where the totals are printed)."""
        ask = f"limitBytes={LOG_BYTES}" if head else f"tailLines={LOG_LINES}"
        text = self.api(f"/api/v1/namespaces/{quote(ns)}/pods/{quote(pod)}/log?{ask}")
        return ANSI.sub("", text[:LOG_BYTES] if head else text[-LOG_BYTES:])


# ── reading what came ─────────────────────────────────────────────────────
def asks(spec, kind, key):
    """What a pod's containers ask for (requests) or may use at most (limits), summed; 0 when unsaid."""
    return sum(quantity(((c.get("resources") or {}).get(kind) or {}).get(key)) for c in spec.get("containers") or [])


def priority(spec):
    v = spec.get("priority") or 0
    return "high" if v > 0 else "low" if v < 0 else "normal"


def state_of(job, pods):
    """(state, why): why it waits, or how it failed. `error`: the program itself ended with an error code."""
    done = {c["type"]: c for c in job.get("status", {}).get("conditions") or [] if c.get("status") == "True"}
    if "Complete" in done:
        return "done", ""
    if "Failed" in done:
        why = [done["Failed"].get("message") or done["Failed"].get("reason") or ""]
        ends = []
        for p in pods:
            for c in p.get("status", {}).get("containerStatuses") or []:
                t = (c.get("state") or {}).get("terminated") or {}
                if t.get("exitCode"):
                    ends.append(t.get("reason") == "Error" and t["exitCode"] < 126)
                    # What stopped it from starting is the runtime's own word; a program's last words are its log's.
                    said = hide(t.get("message") or "") if t.get("reason") in ("StartError", "ContainerCannotRun") else ""
                    why.insert(0, f"{t.get('reason') or 'Error'} (exit {t['exitCode']})" + (f": {said}" if said else ""))
        # It ran and gave an error code of its own: what it made may be good, its log says. Not one that could not
        # start (126, 127), was killed (over 128, out of memory) or stopped by the cluster (its time was up, evicted).
        own = ends and all(ends) and done["Failed"].get("reason") != "DeadlineExceeded" and not any(p.get("status", {}).get("reason") for p in pods)
        return "error" if own else "failed", " · ".join(dict.fromkeys(w for w in why if w))
    if job["spec"].get("suspend"):
        return "suspended", ""
    phases = [p.get("status", {}).get("phase") for p in pods]
    if "Running" in phases:
        return "running", ""
    for p in pods:
        s = p.get("status", {})
        for c in s.get("conditions") or []:
            if c.get("type") == "PodScheduled" and c.get("status") == "False":
                return "waiting", c.get("message") or c.get("reason") or ""
        for c in s.get("containerStatuses") or []:
            w = (c.get("state") or {}).get("waiting") or {}
            if w.get("reason"):
                return "starting", w["reason"] + (f": {w['message']}" if w.get("message") else "")
    return ("starting" if any(p.get("spec", {}).get("nodeName") for p in pods) else "waiting"), ""


def number(v):
    try:
        n = float(v)
        return n if 0 < n < 1e8 else None
    except (TypeError, ValueError):
        return None


def record(job, pods):
    """A job as the board keeps it. `command`, `log` and `pods` are for its owner and managers (main.py)."""
    m, spec = job["metadata"], job["spec"]["template"]["spec"]
    note, label = m.get("annotations") or {}, m.get("labels") or {}
    state, why = state_of(job, pods)
    began = [t for p in pods for c in p.get("status", {}).get("containerStatuses") or []
             for s in (c.get("state") or {}).values() if (t := when(s.get("startedAt")))]
    ended = job.get("status", {}).get("completionTime") or next(
        (c.get("lastTransitionTime") for c in job.get("status", {}).get("conditions") or []
         if c["type"] == "Failed" and c.get("status") == "True"), None)
    box = (spec.get("containers") or [{}])[0]
    return {
        "id": m["uid"], "name": m["name"], "ns": m["namespace"], "created": m["creationTimestamp"],
        "started": iso(min(began)) if began else None, "ended": ended, "state": state, "why": why,
        "priority": priority({**spec, **(pods[0]["spec"] if pods else {})}),
        "from": label.get("lilak/from") or "", "user": note.get("lilak/user") or "",
        "program": note.get("lilak/program") or "", "image": box.get("image") or "",
        "file": note.get("lilak/file") or "", "input": note.get("lilak/input") or "",
        "output": note.get("lilak/output") or "", "mode": note.get("lilak/mode") or "",
        "job": note.get("lilak/job") or label.get("lilak/flow-run") or "",
        "expected": number(note.get("lilak/expected-seconds")),
        "servers": sorted({p["spec"]["nodeName"] for p in pods if p["spec"].get("nodeName")}),
        "want": job["spec"].get("completions") or 1, "got": job.get("status", {}).get("succeeded") or 0,
        "cpuAsked": asks(spec, "requests", "cpu"), "memAsked": asks(spec, "requests", "memory"),
        "memMax": asks(spec, "limits", "memory"),
        "command": hide(" ".join(map(str, [*(box.get("command") or []), *(box.get("args") or [])]))),
        "pods": [p["metadata"]["name"] for p in pods],
    }


def node_of(n, pods):
    """A server and the room left on it: what it has, less what the pods on it ask for (how Kubernetes places a pod)."""
    here = [p["spec"] for p in pods if p["spec"].get("nodeName") == n["metadata"]["name"]
            and p.get("status", {}).get("phase") in ("Running", "Pending")]
    has = n["status"].get("allocatable") or {}
    cpu, mem = quantity(has.get("cpu")), quantity(has.get("memory"))
    ok = any(c["type"] == "Ready" and c["status"] == "True" for c in n["status"].get("conditions") or [])
    return {
        "id": n["metadata"]["name"], "name": n["metadata"]["name"], "ready": ok and not n["spec"].get("unschedulable"),
        "ip": next((a["address"] for a in n["status"].get("addresses") or [] if a["type"] == "InternalIP"), ""),
        "cpu": cpu, "mem": mem, "cpuFree": max(0, cpu - sum(asks(s, "requests", "cpu") for s in here)),
        "memFree": max(0, mem - sum(asks(s, "requests", "memory") for s in here)),
        "jobs": sum(1 for p in pods if p["spec"].get("nodeName") == n["metadata"]["name"]
                    and p.get("status", {}).get("phase") == "Running" and job_name(p)),
    }


def job_name(pod):
    return (pod["metadata"].get("labels") or {}).get("batch.kubernetes.io/job-name")


BLKIO = re.compile(r'^container_blkio_device_usage_total\{([^}]*)\} (\S+)', re.M)


def disk(text):
    """cAdvisor's text -> {(ns, pod): [read, written]}: bytes that reached a disk. Read from the memory
    cache does not count, nor what goes to another server's disk (NFS)."""
    out = {}
    for labels, value in BLKIO.findall(text):
        lb = dict(re.findall(r'(\w+)="([^"]*)"', labels))
        # the pod's own line, not its containers' again; not a device made of others (dm, md) or a loop
        if not lb.get("pod") or not lb.get("id", "").endswith(".slice") or lb.get("major") in ("7", "9", "253"):
            continue
        at = out.setdefault((lb["namespace"], lb["pod"]), [0, 0])
        at[0 if lb.get("operation") == "Read" else 1] += float(value) if lb.get("operation") in ("Read", "Write") else 0
    return out


STEP = re.compile(r"(?:Execute Event \d+ \(|New merged event!.*? event )(\d+)/(\d+)")


def progress(head, tail):
    """How far a LILAK log says it got, 0..1, or None when it does not say how many there are."""
    m = STEP.findall(tail)
    if m and int(m[-1][1]):
        return min(1.0, int(m[-1][0]) / int(m[-1][1]))
    for total, now in ((r"CoMPASS entries: (\d+)", r"next raw entry (\d+)"),
                       (r"info> (\d+) input entries", r"Execute Event (\d+)")):
        n, at = re.search(total, head), re.findall(now, tail)
        if n and int(n[1]) and at:
            return min(1.0, int(at[-1]) / int(n[1]))
    return None


def finish(rec, past, now):
    """(when it should end, how that is known), or (None, None). Only for one that runs."""
    start = when(rec.get("started"))
    if rec["state"] != "running" or not start:
        return None, None
    ran, p = now - start, rec.get("progress")
    if p and 0.02 <= p < 1 and rec["want"] == 1:
        return iso(start + ran / p), "progress"
    for took, by in ((rec.get("expected"), "expected"), (past, "past")):
        if took and took > ran:             # past its time: it says nothing more
            return iso(start + took), by
    return None, None


def size_of(paths, since, roots):
    """Bytes in the job's output written since it began: a file, or a folder's files (others' runs may be
    there too). None when nothing can be said: no path given, not under `roots`, or not there."""
    total, seen, left = 0, False, 20000     # ponytail: 20000 files at most; ask for a folder per run if one ever has more
    for line in (paths or "").splitlines():
        try:
            real = Path(os.path.realpath(line.strip()))
            if not line.strip().startswith("/") or not any(real.is_relative_to(r) for r in roots):
                continue
            files = [real] if real.is_file() else (Path(d) / f for d, _, fs in os.walk(real) for f in fs)
            for f in files:
                left -= 1
                if left < 0:
                    break
                st = f.lstat()
                if st.st_mtime >= since - 1:
                    total, seen = total + st.st_size, True
        except OSError:
            continue
    return total if seen else None


# ── the board ─────────────────────────────────────────────────────────────
class Board:
    def __init__(self, data, conf, roots):
        self.db, self.cluster, self.roots = Path(data) / "history.db", Cluster(conf), roots
        self.lock = threading.Lock()
        self.jobs, self.nodes, self.read_at, self.error = {}, [], None, ""
        self.heads, self.version = {}, 0
        self.db.parent.mkdir(parents=True, exist_ok=True)
        with self._open() as con:
            con.execute("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, ended TEXT, rec TEXT NOT NULL)")
            self.jobs = {i: json.loads(r) for i, r in con.execute("SELECT id, rec FROM jobs")}

    def _open(self):
        return sqlite3.connect(self.db, timeout=10)

    def look(self, now=None):
        """One reading of everything. A cluster that does not answer changes nothing but `error`."""
        now = now or time.time()
        if not reach(self.cluster.conf, "the cluster's read-only token"):
            raise OSError(f"not approved by the portal: {self.cluster.conf}")
        raw = json.loads(self.cluster.api("/apis/batch/v1/jobs"))["items"]
        pods = json.loads(self.cluster.api("/api/v1/pods"))["items"]
        nodes = [node_of(n, pods) for n in json.loads(self.cluster.api("/api/v1/nodes"))["items"]]
        of = {}
        for p in pods:
            of.setdefault((p["metadata"]["namespace"], job_name(p)), []).append(p)
        fresh = [record(j, of.get((j["metadata"]["namespace"], j["metadata"]["name"]), [])) for j in raw]
        with ThreadPoolExecutor(8) as pool:
            used = {}
            for got in pool.map(lambda n: self._usage(n, any(n["name"] in r["servers"] for r in fresh if r["state"] == "running")), nodes):
                used.update(got)
            out = list(pool.map(lambda r: self._fill(r, self.jobs.get(r["id"]) or {}, used, now), fresh))
        with self.lock:
            jobs = {**self.jobs, **{r["id"]: r for r in out}}
            here = {r["id"] for r in out}
            for i, r in list(jobs.items()):
                if i not in here and r["state"] in OPEN:            # gone before it ended: someone deleted it
                    jobs[i] = {**r, "state": "deleted", "why": "", "ended": iso(now), "eta": None, "etaBy": None, "cpu": None, "mem": None}
                elif i not in here and (when(r["ended"]) or now) < now - KEEP_DAYS * 86400:
                    del jobs[i]
            changed = [r for i, r in jobs.items() if r != self.jobs.get(i)]
            gone = [i for i in self.jobs if i not in jobs]
            with self._open() as con:
                con.executemany("INSERT OR REPLACE INTO jobs VALUES (?,?,?)",
                                [(r["id"], r["ended"], json.dumps(r, ensure_ascii=False)) for r in changed])
                con.executemany("DELETE FROM jobs WHERE id=?", [(i,) for i in gone])
            self.jobs, self.nodes, self.read_at, self.error = jobs, nodes, now, ""
            self.version += 1
        self.heads = {k: v for k, v in self.heads.items() if k in here and jobs[k]["state"] == "running"}

    def _usage(self, node, disks):
        """{(ns, pod): {cpu, mem, disk}} on one node; what it uses itself goes on `node`. A kubelet that
        does not answer leaves its pods' numbers empty and says why on its line."""
        out = {}
        try:
            s = json.loads(self.cluster.kubelet(node, "/stats/summary"))
            node["cpuUsed"] = (s["node"]["cpu"].get("usageNanoCores") or 0) / 1e9
            node["memUsed"] = s["node"]["memory"].get("workingSetBytes")
            for p in s.get("pods") or []:
                out[p["podRef"]["namespace"], p["podRef"]["name"]] = {
                    "cpu": ((p.get("cpu") or {}).get("usageNanoCores") or 0) / 1e9,
                    "mem": (p.get("memory") or {}).get("workingSetBytes") or 0}
            if disks:
                for k, v in disk(self.cluster.kubelet(node, "/metrics/cadvisor")).items():
                    out.setdefault(k, {})["disk"] = v
        except (OSError, ValueError, KeyError, http.client.HTTPException) as e:
            node["error"] = str(e)[:200]
        return out

    def _fill(self, r, was, used, now):
        """The parts of a record that are not in the job itself: use, progress, output, the log kept at its end."""
        for k in ("cpu", "mem", "memPeak", "disk", "progress", "outBytes", "log"):
            r[k] = was.get(k)
        r["started"], r["servers"] = r["started"] or was.get("started"), r["servers"] or was.get("servers") or []
        r["pods"] = r["pods"] or was.get("pods") or []
        r["eta"] = r["etaBy"] = None
        ended_before = was.get("state") not in (None, *OPEN)
        if r["state"] == "running":
            mine = [used[k] for p in r["pods"] if (k := (r["ns"], p)) in used]
            r["cpu"] = sum(u.get("cpu", 0) for u in mine) if mine else None
            r["mem"] = sum(u.get("mem", 0) for u in mine) if mine else None
            r["memPeak"] = max(r["memPeak"] or 0, r["mem"] or 0) or None
            if any("disk" in u for u in mine):
                r["disk"] = [sum(u["disk"][i] for u in mine if "disk" in u) for i in (0, 1)]
            if len(r["pods"]) == 1:
                try:
                    if r["id"] not in self.heads or len(self.heads[r["id"]]) < LOG_BYTES // 2:
                        self.heads[r["id"]] = self.cluster.log(r["ns"], r["pods"][0], head=True)
                    r["progress"] = progress(self.heads[r["id"]], self.cluster.log(r["ns"], r["pods"][0]))
                except (OSError, http.client.HTTPException):
                    pass
            r["eta"], r["etaBy"] = finish(r, self._past(r), now)
        else:
            r["cpu"] = r["mem"] = None
            if r["state"] not in OPEN and not ended_before and r["pods"]:
                try:
                    r["log"] = self.cluster.log(r["ns"], r["pods"][-1])
                except (OSError, http.client.HTTPException):
                    pass
        if r["output"] and r["started"] and (r["state"] == "running" or not ended_before):
            roots = [x for x in self.roots if reach(x, "sizes of the jobs' output files")]
            r["outBytes"] = size_of(r["output"], when(r["started"]), roots)
        return r

    def _past(self, r):
        """How long the same program took on the same file, run the same way (init or run): the median of its last 20 good runs, in seconds."""
        if not r["file"]:
            return None
        took = sorted((o["ended"], when(o["ended"]) - when(o["started"])) for o in self.jobs.values()
                      if o["state"] == "done" and o["file"] == r["file"] and o["program"] == r["program"] and o.get("mode", "") == r["mode"]   # one kept before 12-28 has no mode
                      and when(o["ended"]) and when(o["started"]))
        return statistics.median(t for _, t in took[-20:]) if took else None

    def run(self):
        while True:
            t = time.monotonic()
            try:
                self.look()
            except Exception as e:                      # noqa: BLE001 — the page says it, the next look tries again
                self.error = f"{type(e).__name__}: {e}"[:300]
            time.sleep(max(1, INTERVAL - (time.monotonic() - t)))
