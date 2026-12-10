"""Loopback/test-only simulation of the regeneration RPC and effective view.

A shared lock models atomic RPC boundaries, not PostgreSQL implementation.
"""
from copy import deepcopy
from datetime import datetime, timezone
from threading import RLock
from types import SimpleNamespace

from postgrest.exceptions import APIError
from test_authorization import IsolationDatabase, SearchQuery


class RegenerationQuery(SearchQuery):
    def eq(self, key, value):
        # PostgREST compares textual bigint filter values using column types.
        # Model those comparisons for the exact dispatch-status read.
        if key in ("id","user_id","conversation_id","prompt_id","reply_to_message_id") and isinstance(value,str) and value.isdecimal():
            value=int(value)
        return super().eq(key,value)

    def lt(self, key, value):
        self.filters.append(lambda row: row[key] < value)
        return self

    def execute(self):
        with self.db.atomic:
            if self.name == "tarvx_effective_messages":
                self.db.records[self.name] = [
                    {**m, **next(({k: v.get(k) for k in (
                        "content", "ai_model_id", "ai_preferred_model_id", "ai_model_version",
                        "ai_model_attempts", "ai_model_usage", "version_created_at"
                    )} for v in self.db.claims if v["answer_id"] == m["id"] and v["selected"]), {})}
                    for m in self.db.records["messages"]
                ]
            if self.name == "messages" and self.inserts and self.inserts.get("role") == "user":
                if any(r["conversation_id"] == self.inserts["conversation_id"] and r["state"] in ("running", "unknown")
                       for r in self.db.claims):
                    raise APIError({"code": "P0001", "message": "tarvx_regeneration_in_progress"})
            if self.name == "conversations" and self.deleting:
                deleting = {row["id"] for row in self.db.records["conversations"] if all(f(row) for f in self.filters)}
                if any(r["conversation_id"] in deleting and r["state"] in ("running", "unknown") for r in self.db.claims):
                    raise APIError({"code": "P0001", "message": "tarvx_regeneration_in_progress"})
                self.db.claims[:] = [r for r in self.db.claims if r["conversation_id"] not in deleting]
            if self.name == "conversations" and self.inserts:
                self.inserts = {"is_pinned": False, "is_archived": False, **self.inserts}
            return super().execute()


class RegenerationDatabase(IsolationDatabase):
    def __init__(self):
        super().__init__()
        self.atomic = RLock()
        self.clock = 0
        self.claims = self.records["tarvx_regenerations"] = []
        self.records["tarvx_effective_messages"] = []
        self.lose_finish_response = 0
        self.fail_finish = False

    def table(self, name):
        return RegenerationQuery(self, name)

    def rpc(self, name, params):
        if name == "tarvx_regen_complete_linked":
            raise APIError({"code": "PGRST202", "message": "Missing synthetic linked completion"})
        if not name.startswith("tarvx_regen_"):
            return super().rpc(name, params)

        def execute():
            with self.atomic:
                data = self.operation(name.removeprefix("tarvx_regen_"), **params)
                if name == "tarvx_regen_finish" and self.lose_finish_response:
                    self.lose_finish_response -= 1
                    raise OSError("synthetic lost response")
                return SimpleNamespace(data=deepcopy(data))
        return SimpleNamespace(execute=execute)

    def operation(self, name, uid, cid=None, aid=None, rid=None, replace_id=None, outcome=None, payload=None):
        active = next((r for r in self.claims if r["user_id"] == uid and r["state"] in ("running", "unknown")), None)
        record = next((r for r in self.claims if r["request_id"] == rid and r["user_id"] == uid), None)
        if name == "finish":
            if not record:
                return {"state": "missing"}
            if self.fail_finish:
                raise OSError("synthetic unavailable database")
            if record.get("finished_at"):
                return {"state": record["state"]}
            if record["state"] == "superseded":
                outcome = "superseded"
            if outcome == "saved":
                variants = [r for r in self.claims if r["answer_id"] == record["answer_id"] and r["state"] == "saved"]
                for variant in variants:
                    variant["selected"] = False
                record.update(selected=True, version_number=len(variants)+2)
            record.update(payload, state=outcome)
            if outcome != "unknown":
                record["finished_at"] = datetime.now(timezone.utc).isoformat()
                record["version_created_at"] = record["finished_at"]
            return {"state": outcome}

        if not any(c["id"] == cid and c["user_id"] == uid for c in self.records["conversations"]):
            return {"state": "missing"}
        messages = sorted((m for m in self.records["messages"] if m["conversation_id"] == cid), key=lambda m: m["id"])
        valid = (len(messages) >= 2 and messages[-1]["role"] == "ai" and
                 messages[-2]["role"] == "user" and messages[-2]["status"] == "completed" and
                 not any(m["role"] == "user" and m["status"] == "pending" for m in messages))
        latest = messages[-1]["id"] if valid else None
        prompt = messages[-2]["id"] if valid else None
        if name == "status":
            if active and self.clock >= active["deadline"]:
                active["state"] = "unknown"
                if active["conversation_id"] == cid:
                    active["checked"] = True
            visible = None if not active else {
                "id": active["request_id"], "state": active["state"], "conversation_id": active["conversation_id"],
                "answer_id": active["answer_id"], "retry_after": "2026-11-09T00:00:00Z",
                "can_retry": active["state"] == "unknown" and active["checked"],
            }
            recent = next((r for r in reversed(self.claims) if r["answer_id"] == latest and r["user_id"] == uid), None)
            return {"state": "ready", "answer_id": latest, "prompt_id": prompt, "active": visible,
                    "recent": {"state": recent["state"]} if recent else None}
        if name == "claim" and record:
            return {"state": "duplicate"}
        if aid != latest:
            return {"state": "ineligible"}
        if name == "select":
            if active and active["conversation_id"] == cid:
                return {"state": "ineligible"}
            if rid and (not record or record["answer_id"] != aid or record["state"] != "saved"):
                return {"state": "missing"}
            for variant in self.claims:
                if variant["answer_id"] == aid:
                    variant["selected"] = variant is record
            return {"state": "selected"}
        if active:
            if not (replace_id == active["request_id"] and active["conversation_id"] == cid and
                    active["state"] == "unknown" and active["checked"] and self.clock >= active["deadline"]):
                return {"state": "busy"}
            active["state"] = "superseded"
        elif replace_id:
            return {"state": "changed"}
        self.claims.append(dict(request_id=rid, user_id=uid, conversation_id=cid, answer_id=aid,
                                state="running", deadline=self.clock+360, checked=False, selected=False,
                                started_at=datetime.now(timezone.utc).isoformat()))
        return {"state": "claimed", "prompt_id": prompt}
