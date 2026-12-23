"""What a run of jobs is for: an aim, and its jobs as tries at it.

An aim is a record of the document key `aims`:
{id, title, done (when it is reached), state (진행|달성|중단), current (the job whose
result is used now), outcome (one line), by}. A job points at its aim with `aim`
and says what it changed from the try before with `change`. A job with no `aim`
takes the one of the job it was built from (worked out on the board, aims.js);
`aim: "none"` stops that.

    POST /api/aims {id | title, title?, done?, state?, current?, outcome?,
                    jobs?: [job], drop_jobs?: [job], changes?: {job: text}}
        Makes the aim, or changes the one with that id (or exactly that title), and
        ties jobs to it, in one save. A job is its id, jobrun id or 6-hex short id.
"""
import copy
import uuid

from fastapi import Body, Depends, FastAPI, HTTPException

from evidence_api import now
from lilak_portal_auth import signed_in

STATES = ("진행", "달성", "중단")
TEXT = ("title", "done", "outcome")


def find_job(jobs: list, ref) -> dict:
    ref = str(ref or "").strip().lstrip(":#")
    exact = [j for j in jobs if ref and ref in (str(j.get("id")), str(j.get("jobId")))]
    hits = exact or [j for j in jobs if len(ref) == 6 and str(j.get("jobId") or j.get("id")).endswith(ref)]
    if len(hits) != 1:
        raise ValueError(f"잡을 {'찾지 못했습니다' if not hits else '하나로 정할 수 없습니다'}: {ref}")
    return hits[0]


def put_aim(doc: dict, body: dict, who: str, at: str) -> dict:
    """The aim made or changed in `doc` (changed in place). ValueError: nothing should be saved."""
    aims, jobs = doc.setdefault("aims", []), doc.get("jobs") or []
    title = str(body.get("title") or "").strip()
    if "title" in body and not title:
        raise ValueError("목표의 제목을 비울 수 없습니다.")
    if body.get("id"):
        aim = next((a for a in aims if str(a.get("id")) == str(body["id"])), None)
        if aim is None:
            raise ValueError("그 목표가 없습니다.")
        if title and any(a is not aim and a.get("title") == title for a in aims):
            raise ValueError("같은 제목의 목표가 이미 있습니다.")
    else:
        if not title:
            raise ValueError("목표의 id 나 title 이 필요합니다.")
        aim = next((a for a in aims if a.get("title") == title), None)
        if aim is None:
            aim = {"id": str(uuid.uuid4()), "createdAt": at, "by": who, "state": "진행"}
            aims.insert(0, aim)
    for k in ("jobs", "drop_jobs"):
        if not isinstance(body.get(k) or [], list):
            raise ValueError(f"{k} 는 잡 id 목록입니다.")
    if not isinstance(body.get("changes") or {}, dict):
        raise ValueError("changes 는 {잡 id: 바꾼 점} 입니다.")
    if body.get("state", "진행") not in STATES:
        raise ValueError(f"state 는 {', '.join(STATES)} 가운데 하나입니다.")
    aim.update({k: str(body[k] or "").strip() for k in TEXT if k in body}, updatedAt=at)
    if "state" in body:
        aim["state"] = body["state"]
    if "current" in body:
        aim["current"] = find_job(jobs, body["current"])["id"] if body["current"] else ""
    for ref in body.get("jobs") or []:
        find_job(jobs, ref).update(aim=aim["id"], updatedAt=at)
    for ref in body.get("drop_jobs") or []:
        find_job(jobs, ref).update(aim="none", updatedAt=at)
    for ref, text in (body.get("changes") or {}).items():
        find_job(jobs, ref).update(change=str(text or "").strip(), updatedAt=at)
    return aim


def mount(app: FastAPI, store) -> None:
    @app.post("/api/aims")
    def aims(body: dict = Body(...), me: dict = Depends(signed_in)) -> dict:
        who = me.get("email") or me.get("username") or ""
        with store.lock:
            cur = store.read()
            new = copy.deepcopy(cur)
            try:
                aim = put_aim(new, body, who, now())
            except ValueError as e:
                raise HTTPException(400, str(e)) from None
            store.write(new, who, replaces=cur)
        return {"aim": aim}


if __name__ == "__main__":  # self-check: python aims_api.py (with lilak_portal_auth on the path)
    doc = {"jobs": [{"id": "jobrun-20261212-1-aaaaaa", "jobId": "20261212-1-aaaaaa", "goal": "g"},
                    {"id": "jobrun-20261212-2-bbbbbb", "jobId": "20261212-2-bbbbbb"}]}
    a = put_aim(doc, {"title": "띠 맞춤", "jobs": ["::aaaaaa"], "changes": {"bbbbbb": "2σ"}, "current": "bbbbbb"}, "me", "t1")
    assert doc["jobs"][0]["aim"] == a["id"] and doc["jobs"][0]["goal"] == "g" and doc["jobs"][1]["change"] == "2σ"
    assert a["state"] == "진행" and a["current"] == doc["jobs"][1]["id"]
    assert put_aim(doc, {"title": "띠 맞춤", "state": "달성"}, "me", "t2") is a and len(doc["aims"]) == 1, "the same title is the same aim"
    put_aim(doc, {"id": a["id"], "title": "u-v 띠 맞춤", "drop_jobs": ["aaaaaa"]}, "me", "t3")
    assert a["title"] == "u-v 띠 맞춤" and a["state"] == "달성" and doc["jobs"][0]["aim"] == "none"
    for bad in ({}, {"title": " "}, {"id": "x"}, {"title": "a", "state": "끝"}, {"title": "a", "jobs": ["cccccc"]}, {"title": "a", "jobs": [""]}):
        try:
            put_aim(copy.deepcopy(doc), bad, "me", "t")
        except ValueError:
            continue
        raise AssertionError(bad)
    print("aims ok")
