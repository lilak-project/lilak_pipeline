"""Copy jobrun job lists into jobboard, every INTERVAL seconds.

Two sources, each on only when its variable is set (the manifest's start.env):
JOBBOARD_PULL_SSH names SSH hosts, separated by spaces or commas (analysis servers:
STARK, stellarpiece; `jobrun/jobrun.py list` in each one's home), JOBBOARD_PULL_LOCAL a local jobrun command (this Mac's, e.g.
~/Research/jobrun_local/jobrun). The job DBs stay the original: fields from them
are overwritten here, and what people add in jobboard (note, tags, params)
is left alone. `inputs` comes from the job when the job names parents (a `job`
parameter); otherwise it is left to people too.

A recipe may carry a display-name template, `"label": "skim run {run}"` (jobrun keeps
it as it is and prints it with `recipes`): it becomes the job's `name`, what lists show
before the title. The title stays jobrun's recipe-and-parameters line.
"""
import copy
import json
from pathlib import Path
import os
import re
import subprocess
import threading
import time
from datetime import datetime, timezone

INTERVAL = 30
STATUS = {"queued": "대기", "running": "실행", "done": "성공", "failed": "실패"}
# ponytail: a parent is recognised by the shape of a jobrun id; read `jobrun recipes` for the `job` type if a param ever looks like one by chance.
JOB_ID = re.compile(r"^\d{8}-\d{6}-[0-9a-f]{6}$")


NAME_MAX = 120                             # a name longer than this is cut
_FIELD = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)\}")


def job_name(job, labels):
    """The recipe's label with each {key} replaced by the job's parameter, or None.
    Names only — no format spec ({run:>9999} would build a string as large as it asks); a
    label with any other brace, or a key the job has no value for (one sent before the recipe
    had it), names nothing and the title shows. It never stops the pull."""
    tpl = (labels or {}).get(job["recipe"])
    if not isinstance(tpl, str) or not tpl.strip():
        return None
    params = job.get("params") or {}
    if any(k not in params for k in _FIELD.findall(tpl)) or "{" in _FIELD.sub("", tpl) or "}" in _FIELD.sub("", tpl):
        return None
    name = _FIELD.sub(lambda m: "" if params[m.group(1)] is None else str(params[m.group(1)]), tpl).strip()
    return name[:NAME_MAX] or None


def to_record(job, server, labels=None):
    parents = [v for v in job["params"].values() if isinstance(v, str) and JOB_ID.match(v)]
    # The name: the recipe, then each parameter as k=v — not the parents (the flow draws those), not one left empty.
    params = " ".join(f"{k}={v}" for k, v in job["params"].items() if v not in parents and v not in (None, ""))
    title = f"{job['recipe']} {params}".strip()
    if job["error"]:
        title += f" — {job['error']}"
    rec = {
        "id": f"jobrun-{job['id']}", "jobId": job["id"], "title": title,
        "date": job["submitted_at"][:10], "time": job["submitted_at"][11:16],
        "status": STATUS[job["state"]], "recipe": job["recipe"], "server": server,
        "submitter": job["submitted_by"], "output": job["output_dir"],
        "paramValues": job["params"], "error": job["error"],
        "started": job.get("started_at"), "ended": job.get("ended_at"),
        "command": " ".join(job.get("argv") or []),
        "outputSize": job.get("out_bytes"),  # bytes in the output folder once the job ended
    }
    name = job_name(job, labels)
    if name:
        rec["name"] = name
    if parents:
        rec["inputs"] = [{"id": f"jobrun-{p}"} for p in parents]
    return rec


def apply_jobs(doc, jobs, server, labels=None, gone=(), take=None):
    """Lay the jobs over doc["jobs"]. True if anything changed. `gone`: the ids of
    jobs deleted from the board (the store's tombstones) — jobrun still lists them,
    but a job someone deleted here stays deleted (brought back from the trash, it
    is the store's again and no longer gone). `take(job)`: whether a job not yet on the
    board comes in at all (pull_scope); None takes every one."""
    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    have = {r.get("id"): r for r in doc["jobs"]}
    changed = False
    for job in jobs:
        rec = to_record(job, server, labels)
        # Every job wears a tag of its own, job/<the id's last six hex>, beside whatever people tag it with.
        # ponytail: six random hex per job, unique until some 10^3–10^4 jobs; widen to the full id if two ever meet.
        tag = f"job/{job['id'].rsplit('-', 1)[-1]}"
        old = have.get(rec["id"])
        if old is None and (rec["id"] in gone or (take is not None and not take(job))):
            continue
        if old is None:
            # The project it was submitted under (jobrun --project) puts it on that project's
            # board: projects are made wearing their own name. Only on arrival — taken off
            # the board later, it stays off.
            tags = [tag, *([job["project"]] if job.get("project") else [])]
            doc["jobs"].insert(0, {**rec, "tags": tags, "createdAt": now, "updatedAt": now})
            changed = True
            continue
        if any(old.get(k) != v for k, v in rec.items()):
            old.update(rec, updatedAt=now)
            changed = True
        if tag not in (old.get("tags") or []):
            old.update(tags=[*(old.get("tags") or []), tag], updatedAt=now)
            changed = True
    return changed


def sources():
    """(server name, argv that prints the job list) for each source that is on."""
    out = []
    for host in re.split(r"[\s,]+", os.environ.get("JOBBOARD_PULL_SSH", "").strip()):
        if host:
            out.append((host, ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host,
                               "python3 jobrun/jobrun.py list"]))
    if os.environ.get("JOBBOARD_PULL_LOCAL"):
        out.append(("local", [os.path.expanduser(os.environ["JOBBOARD_PULL_LOCAL"]), "list"]))
    return out


RECIPES_EVERY = 300                       # s between asking a source for its recipes (labels change rarely)
RECIPES_TIMEOUT = 15                      # s: a host that answers the list but not this costs a pull no more
_LABELS: dict = {}                        # argv -> (asked at, {recipe: label})


def recipe_labels(argv, now=None):
    """{recipe: label template} from the same jobrun's `recipes`, asked once every RECIPES_EVERY.
    A failed ask keeps the last labels and is not tried again until the next turn, so a slow or
    absent host never adds to each 30 s pull."""
    now = time.monotonic() if now is None else now
    key = tuple(argv)
    at, labels = _LABELS.get(key, (None, {}))
    if at is not None and now - at < RECIPES_EVERY:
        return labels
    try:
        done = subprocess.run([*argv[:-1], argv[-1].replace("list", "recipes")], capture_output=True, text=True,
                              timeout=RECIPES_TIMEOUT, check=True)
        labels = {k: r.get("label") for k, r in json.loads(done.stdout).items() if isinstance(r, dict) and r.get("label")}
    except Exception as exc:                # the last labels stay; the jobs still come
        print(f"[pull_stark] recipes: {exc!r}", flush=True)
    _LABELS[key] = (now, labels)
    return labels


# ── which jobs this jobboard takes ───────────────────────────────────────────
# One jobboard per share set (2026-12-02): a jobboard project takes only jobs submitted under a
# project of its set (jobrun --project, a project_manager tag path such as SpiRIT/lowgain). The
# set's project_manager project says which; settings.pullProjects, when a manager has set it, says
# instead. No set and no setting: it takes nothing new. Jobs already on the board stay and are kept
# up to date.
def share_place(root=None, svc=None, proj=None) -> str:
    """The project_manager project in this jobboard's share set, or "" when it is in none."""
    root = Path(root or os.environ.get("PORTAL_DATA_ROOT", ""))
    svc = svc or os.environ.get("PORTAL_SERVICE", "jobboard")
    proj = proj if proj is not None else os.environ.get("PORTAL_PROJECT", "")
    try:
        for st in json.loads((root / "_portal" / "share_sets.json").read_text()).get("sets") or []:
            m = st.get("members") or {}
            if m.get(svc) == proj and m.get("project_manager"):
                return m["project_manager"]
    except (OSError, ValueError):
        pass
    return ""


def place_tags(place, root=None) -> list:
    """Every tag the projects of project_manager/<place> wear (read from its store, one file a record)."""
    if not place:
        return []
    d = Path(root or os.environ.get("PORTAL_DATA_ROOT", "")) / "project_manager" / "projects" / place / "data" / "projects"
    tags = []
    for f in sorted(d.glob("*.json")) if d.is_dir() else []:
        if f.name.startswith("_"):
            continue
        try:
            rec = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        tags += [t for t in (rec.get("tags") or []) if isinstance(t, str) and t]
    return sorted(set(tags), key=str.lower)


def pull_scope(settings, root=None, svc=None, proj=None) -> dict:
    """{source: 'settings' | 'set' | 'none', place, tags}: the projects whose jobs come in."""
    own = (settings or {}).get("pullProjects")
    if isinstance(own, list):
        return {"source": "settings", "place": "", "tags": [str(t) for t in own if str(t).strip()]}
    place = share_place(root, svc, proj)
    return {"source": "set" if place else "none", "place": place, "tags": place_tags(place, root)}


def in_scope(project, tags) -> bool:
    """A job's project inside one of the tags: the tag itself or below it (SpiRIT/lowgain is in SpiRIT)."""
    p = str(project or "").strip().lower()
    return bool(p) and any(p == t.lower() or p.startswith(t.lower() + "/") for t in tags)


def deleted(store) -> set:
    """The jobs deleted from this board: the store's tombstones (rackstore Document, _local.json "gone")."""
    try:
        return set((json.loads((store.dir / "_local.json").read_text()).get("gone") or {}).get("jobs") or {})
    except (OSError, ValueError, AttributeError):
        return set()


def pull_once(store, server, argv):
    done = subprocess.run(argv, capture_output=True, text=True, timeout=60, check=True)
    jobs = json.loads(done.stdout)
    labels = recipe_labels(argv)
    with store.lock:
        cur = store.read()
        new = copy.deepcopy(cur)
        scope = pull_scope(cur.get("settings"))
        if apply_jobs(new, jobs, server, labels, deleted(store), take=lambda job: in_scope(job.get("project"), scope["tags"])):
            store.write(new, "jobrun", replaces=cur)


def start(store):
    srcs = sources()
    if not srcs:
        return

    def loop():
        # ponytail: fetches the whole list each time; add a since= when jobs reach the thousands.
        while True:
            for server, argv in srcs:
                try:
                    pull_once(store, server, argv)
                except Exception as exc:  # a source being away must not stop the loop
                    why = (getattr(exc, "stderr", "") or "").strip()[-300:]   # ssh says why it gave up
                    print(f"[pull_stark] {server}: {exc!r}{f' — {why}' if why else ''}", flush=True)
            time.sleep(INTERVAL)

    threading.Thread(target=loop, daemon=True, name="pull_stark").start()


if __name__ == "__main__":  # self-check: python3 pull_stark.py
    job = {"id": "j1", "recipe": "fail", "params": {"code": 9}, "error": None, "state": "running",
           "submitted_at": "2026-11-09T07:16:19.468+09:00", "submitted_by": "me", "output_dir": "/o"}
    doc = {"jobs": []}
    assert apply_jobs(doc, [job], "h")
    r = doc["jobs"][0]
    assert (r["status"], r["date"], r["time"], r["title"]) == ("실행", "2026-11-09", "07:16", "fail code=9")
    assert r["tags"] == ["job/j1"]
    assert not apply_jobs(doc, [job], "h"), "unchanged job must not write"
    r["note"] = "mine"
    assert apply_jobs(doc, [{**job, "state": "failed", "error": "exit code 9"}], "h")
    assert len(doc["jobs"]) == 1 and r["status"] == "실패" and r["note"] == "mine"
    assert r["title"] == "fail code=9 — exit code 9"
    assert "inputs" not in r, "a job with no parent leaves inputs to people"
    r["tags"] = ["STARK"]
    assert apply_jobs(doc, [{**job, "state": "failed", "error": "exit code 9"}], "h")
    assert r["tags"] == ["STARK", "job/j1"], "its own tag comes back, people's tags stay"
    assert not apply_jobs(doc, [{**job, "state": "failed", "error": "exit code 9"}], "h")
    kid = {**job, "id": "j2", "recipe": "plot", "params": {"scan": "20261110-220405-219c0f"}, "state": "done"}
    assert to_record(kid, "h")["inputs"] == [{"id": "jobrun-20261110-220405-219c0f"}]
    assert to_record(kid, "h")["title"] == "plot", "a parent id is the edge, not the title"
    assert to_record({**kid, "params": {"scan": "20261110-220405-219c0f", "more": "", "n": 3}}, "h")["title"] == "plot n=3", "an empty one is left out"
    assert to_record({**kid, "out_bytes": 1234}, "h")["outputSize"] == 1234
    fresh = {"jobs": []}
    apply_jobs(fresh, [{**job, "id": "20261111-000000-abc123", "project": "AToM-X"}], "h")
    assert fresh["jobs"][0]["tags"] == ["job/abc123", "AToM-X"], "it arrives on its project's board"
    fresh["jobs"][0]["tags"] = ["job/abc123"]
    apply_jobs(fresh, [{**job, "id": "20261111-000000-abc123", "project": "AToM-X", "state": "done"}], "h")
    assert fresh["jobs"][0]["tags"] == ["job/abc123"], "taken off its board, it stays off"
    # A job deleted from the board does not come back from jobrun's list; one still on it is updated.
    kept = {"jobs": []}
    assert not apply_jobs(kept, [{**job, "id": "x-gone"}], "h", gone={"jobrun-x-gone"}), "deleted here, it stays deleted"
    assert apply_jobs(kept, [{**job, "id": "x-new"}], "h", gone={"jobrun-x-gone"}) and len(kept["jobs"]) == 1
    # Only jobs of this jobboard's set come in; one already on the board is kept up to date whatever it is.
    import tempfile
    tmp = Path(tempfile.mkdtemp())
    (tmp / "_portal").mkdir()
    (tmp / "_portal" / "share_sets.json").write_text(json.dumps({"sets": [{"members": {"jobboard": "jb", "project_manager": "research"}}]}))
    pdir = tmp / "project_manager" / "projects" / "research" / "data" / "projects"
    pdir.mkdir(parents=True)
    (pdir / "a.json").write_text(json.dumps({"name": "SpiRIT", "tags": ["SpiRIT"]}))
    (pdir / "_order.json").write_text("[]")
    sc = pull_scope({}, tmp, "jobboard", "jb")
    assert (sc["source"], sc["place"], sc["tags"]) == ("set", "research", ["SpiRIT"])
    assert pull_scope({}, tmp, "jobboard", "other")["source"] == "none" and not pull_scope({}, tmp, "jobboard", "other")["tags"]
    assert pull_scope({"pullProjects": ["AToM-X"]}, tmp, "jobboard", "jb") == {"source": "settings", "place": "", "tags": ["AToM-X"]}
    assert in_scope("SpiRIT/lowgain", ["SpiRIT"]) and in_scope("spirit", ["SpiRIT"])
    assert not in_scope("SpiRITx", ["SpiRIT"]) and not in_scope("", ["SpiRIT"]) and not in_scope("AToM-X", [])
    take = lambda j: in_scope(j.get("project"), sc["tags"])
    board = {"jobs": []}
    apply_jobs(board, [{**job, "id": "s1", "project": "SpiRIT/lowgain"}, {**job, "id": "t1", "project": "test"}, {**job, "id": "n1"}], "h", take=take)
    assert [r["id"] for r in board["jobs"]] == ["jobrun-s1"], "only the set's jobs come in"
    board["jobs"].append({**to_record({**job, "id": "old"}, "h"), "tags": []})
    assert apply_jobs(board, [{**job, "id": "old", "state": "done"}], "h", take=take), "one already here is still updated"
    # The recipe's label names the job; the title stays jobrun's line; goal/why/report are left alone.
    run = {**job, "id": "20261129-100000-aaaaaa", "recipe": "spirit-hokusai-dedx", "params": {"run": 1196, "first": 0, "last": 66}}
    lab = {"spirit-hokusai-dedx": "skim run {run}"}
    assert to_record(run, "h", lab)["name"] == "skim run 1196"
    assert to_record(run, "h", lab)["title"] == "spirit-hokusai-dedx run=1196 first=0 last=66"
    assert "name" not in to_record(run, "h"), "no label, no name"
    assert "name" not in to_record(run, "h", {"spirit-hokusai-dedx": "LG {sel}"}), "a key the job lacks: no half-filled name"
    assert "name" not in to_record(run, "h", {"spirit-hokusai-dedx": "skim {run"}), "a broken template names nothing"
    assert "name" not in to_record(run, "h", {"spirit-hokusai-dedx": "{run:>9999999999}"}), "no format spec: names only"
    assert len(to_record({**run, "params": {"run": "x" * 500}}, "h", lab)["name"]) == NAME_MAX, "a long name is cut"
    kept = {"jobs": []}
    apply_jobs(kept, [run], "h")
    kept["jobs"][0].update(goal="g", why="w", report="r")
    assert apply_jobs(kept, [run], "h", lab)
    assert (kept["jobs"][0]["name"], kept["jobs"][0]["goal"], kept["jobs"][0]["why"], kept["jobs"][0]["report"]) == ("skim run 1196", "g", "w", "r")
    assert not apply_jobs(kept, [run], "h", lab)
    # Recipes are asked once a turn; a failure keeps the last labels and waits for the next turn too.
    asked = []
    real_run = subprocess.run
    def fake(cmd, **kw):
        asked.append(cmd[-1])
        if fail:
            raise subprocess.TimeoutExpired(cmd, kw.get("timeout"))
        return subprocess.CompletedProcess(cmd, 0, json.dumps({"r": {"label": "R {n}"}}), "")
    subprocess.run, fail = fake, False
    try:
        argv = ["jobrun", "list"]
        assert recipe_labels(argv, now=0) == {"r": "R {n}"} and asked == ["recipes"]
        assert recipe_labels(argv, now=RECIPES_EVERY - 1) == {"r": "R {n}"} and len(asked) == 1, "not asked again within a turn"
        fail = True
        assert recipe_labels(argv, now=RECIPES_EVERY) == {"r": "R {n}"} and len(asked) == 2, "a failed ask keeps the last labels"
        assert recipe_labels(argv, now=RECIPES_EVERY + 10) == {"r": "R {n}"} and len(asked) == 2, "and is not retried every pull"
    finally:
        subprocess.run = real_run
    # Several SSH hosts, each its own source.
    os.environ.update(JOBBOARD_PULL_SSH="stark-zt, stellarpiece-zt", JOBBOARD_PULL_LOCAL="")
    assert [s for s, _ in sources()] == ["stark-zt", "stellarpiece-zt"]
    assert sources()[1][1][-2:] == ["stellarpiece-zt", "python3 jobrun/jobrun.py list"]
    print("ok")
