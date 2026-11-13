"""Offline exchange contract fixture; locking here models RPC boundaries only."""
from datetime import datetime, timezone
from types import SimpleNamespace

from postgrest.exceptions import APIError
from regeneration_fixture import RegenerationDatabase, RegenerationQuery


class ExchangeQuery(RegenerationQuery):
    def execute(self):
        with self.db.atomic:
            if self.name == "messages" and self.inserts and not any(
                row["id"] == self.inserts["conversation_id"] for row in self.db.records["conversations"]
            ):
                raise APIError({"code": "23503", "message": "synthetic conversation foreign key"})
            if self.name == "tarvx_effective_messages":
                # Skip the older fixture's original-only view projector.
                self.db.records[self.name] = self.db.effective()
                return super(RegenerationQuery, self).execute()
            if self.name == "messages" and self.inserts and self.inserts.get("role") == "user":
                self.inserts = {**self.inserts, "managed_prompt": True}
                cid = self.inserts["conversation_id"]
                messages = self.db.records["messages"]
                if self.db.pending(cid) or self.db.active(cid=cid):
                    raise APIError({"code": "P0001", "message": "tarvx_regeneration_in_progress"})
                linked = {row.get("reply_to_message_id") for row in messages if row["conversation_id"] == cid}
                for row in messages:
                    if row["id"] in linked:
                        row["exchange_frozen"] = True
            return super().execute()


class ExchangeDatabase(RegenerationDatabase):
    def __init__(self):
        super().__init__()
        self.fences = set()
        self.fail_delete = False
        self.empty_delete_migrated = False
        self.fail_parent_delete = False

    def table(self, name):
        return ExchangeQuery(self, name)

    def active(self, *, uid=None, cid=None):
        return next((r for r in self.claims if r["state"] in ("running", "unknown")
                     and (uid is None or r["user_id"] == uid)
                     and (cid is None or r["conversation_id"] == cid)), None)

    def pending(self, cid):
        return any(row["conversation_id"] == cid and row["role"] == "user" and row["status"] == "pending"
                   for row in self.records["messages"])

    def rpc(self, name, params):
        if name not in ("complete_ai_prompt_with_model", "complete_ai_prompt_with_model_v2", "tarvx_regen_complete_linked"):
            return super().rpc(name, params)

        def execute():
            with self.atomic:
                pid, cid = params["p_message_id"], params["p_conversation_id"]
                prompt = next((row for row in self.records["messages"] if row["id"] == pid
                               and row["conversation_id"] == cid and row["role"] == "user"
                               and row["status"] == "pending"), None)
                if not prompt or ("p_user_id" in params and not self.owns(params["p_user_id"], cid)):
                    return SimpleNamespace(data=False)
                prompt.update(status="completed", verified_prompt=True)
                self.table("messages").insert({
                    "conversation_id": cid, "reply_to_message_id": pid, "role": "ai", "status": None,
                    "content": params["p_reply"],
                    **{f"ai_{key[2:]}": value for key, value in params.items() if key.startswith("p_model")},
                    "ai_preferred_model_id": params["p_preferred_model_id"],
                }).execute()
                return SimpleNamespace(data=True)
        return SimpleNamespace(execute=execute)

    def owns(self, uid, cid):
        return any(row["id"] == cid and row["user_id"] == uid for row in self.records["conversations"])

    def selected_edit(self, aid):
        return next((row for row in self.claims if row["answer_id"] == aid and row.get("exchange_selected")), None)

    def effective(self):
        rows = {row["id"]: dict(row) for row in self.records["messages"]}
        for row in rows.values():
            if row["role"] != "ai":
                continue
            edit = self.selected_edit(row["id"])
            revision = edit["request_id"] if edit else None
            version = next((r for r in self.claims if r["answer_id"] == row["id"] and r["selected"]
                            and r.get("revision_id") == revision), edit)
            if edit:
                rows[row["reply_to_message_id"]].update(content=edit["edit_prompt"],
                                                         version_created_at=edit["finished_at"])
            if version:
                row.update({key: value for key, value in version.items() if key.startswith("ai_") or key == "content"},
                           version_created_at=version["finished_at"])
        return list(rows.values())

    def operation(self, name, uid, cid=None, aid=None, rid=None, replace_id=None,
                  outcome=None, payload=None, edited=None, expected_revision=None,
                  check_revision=False, pick_revision=False, pid=None):
        if name == "finish":
            row = next((r for r in self.claims if r["user_id"] == uid and r["request_id"] == rid), None)
            if not row:
                return {"state": "missing"}
            if self.fail_finish:
                raise OSError("synthetic unavailable database")
            if row.get("finished_at"):
                return {"state": row["state"]}
            if row["state"] == "superseded":
                outcome = "superseded"
            if row.get("cancel_result") == "discarded" and outcome != "unknown":
                outcome = "superseded"
            if outcome == "saved":
                versions = [r for r in self.claims if r["answer_id"] == row["answer_id"] and r["state"] == "saved"]
                for existing in versions:
                    existing["cancel_restorable"] = False
                    if row["edit_prompt"] is not None:
                        existing["exchange_selected"] = False
                    elif existing["revision_id"] == row["revision_id"]:
                        existing["selected"] = False
                row.update(selected=row["edit_prompt"] is None, exchange_selected=row["edit_prompt"] is not None,
                           version_number=len(versions)+2, cancel_restorable=row["edit_prompt"] is not None)
            row.update(payload, state=outcome)
            if outcome != "unknown":
                row["finished_at"] = datetime.now(timezone.utc).isoformat()
            return {"state": outcome}
        if not self.owns(uid, cid):
            return {"state": "missing"}
        messages = sorted((m for m in self.records["messages"] if m["conversation_id"] == cid),
                          key=lambda m: m["id"])
        by_id = {row["id"]: row for row in messages}
        latest = messages[-1] if messages and messages[-1]["role"] == "ai" else {}
        verified = latest.get("reply_to_message_id")
        prior = by_id.get(verified) if verified else messages[-2] if latest and len(messages) >= 2 else None
        eligible = (prior and prior["role"] == "user" and prior["status"] == "completed" and
                    not prior.get("exchange_frozen") and not self.pending(cid) and
                    not any(m["role"] == "user" and m["id"] > prior["id"] for m in messages))
        latest_id = latest.get("id") if eligible else None
        active = self.active(uid=uid)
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
            recent = next((r for r in reversed(self.claims) if r["answer_id"] == latest_id), None)
            return {"state": "ready", "answer_id": latest_id, "prompt_id": prior["id"] if eligible else None,
                    "active": visible, "recent": {"state": recent["state"]} if recent else None}
        if name == "cancel_edit":
            row = next((r for r in self.claims if (r["user_id"],r["conversation_id"],r["answer_id"],r["request_id"])
                        == (uid,cid,aid,rid) and r.get("edit_prompt")), None)
            if not row or not by_id.get(aid, {}).get("reply_to_message_id"):
                return {"state":"missing"}
            if row.get("cancel_result"):
                return {"state":row["cancel_result"]}
            if row["state"] in ("running","unknown"):
                row["cancel_result"] = "discarded"
                return {"state":"discarded"}
            if row["state"] == "saved":
                invalid_prior = row.get("previous_edit_id") is not None and not any(
                    prior["request_id"] == row["previous_edit_id"] and prior["answer_id"] == aid
                    and prior["state"] == "saved" and prior.get("edit_prompt") is not None
                    and prior.get("cancel_result") != "restored" for prior in self.claims)
                if invalid_prior or not row.get("cancel_restorable") or not row["exchange_selected"] or aid != latest_id or self.active(cid=cid):
                    return {"state":"saved_unchanged"}
                row.update(cancel_result="restored", cancel_restorable=False, exchange_selected=False)
                for old in self.claims:
                    if old["request_id"] == row["previous_edit_id"] and old["answer_id"] == aid:
                        old["exchange_selected"] = True
                return {"state":"restored"}
            return {"state":"ended"}
        if name == "delete_exchange":
            reply = next((m for m in messages if m.get("reply_to_message_id") == pid), None)
            prompt = by_id.get(pid, {})
            if not reply and not (prompt.get("status") == "failed" and prompt.get("managed_prompt")):
                return {"state": "ineligible"}
            if self.active(cid=cid) or self.pending(cid):
                return {"state": "busy"}
            if self.fail_delete:
                raise OSError("synthetic transaction rollback")
            ids = {pid, reply["id"]} if reply else {pid}
            remaining = [row for row in self.records["messages"] if row["id"] not in ids]
            remove_parent = self.empty_delete_migrated and not any(row["conversation_id"] == cid for row in remaining)
            if remove_parent and self.fail_parent_delete:
                raise OSError("synthetic parent deletion rollback")
            self.records["messages"][:] = [row for row in self.records["messages"] if row["id"] not in ids]
            self.claims[:] = [row for row in self.claims if row["answer_id"] not in ids]
            if remove_parent:
                self.records["conversations"][:] = [row for row in self.records["conversations"] if row["id"] != cid]
            result = {"state": "deleted", "answer_id": str(reply["id"]) if reply else None}
            if self.empty_delete_migrated:
                result["conversation_deleted"] = remove_parent
            return result
        if name in ("claim", "exchange_claim") and (uid, rid) in self.fences:
            return {"state": "duplicate"}
        if aid != latest_id or not latest_id or (edited is not None and not verified):
            return {"state": "ineligible"}
        selected = self.selected_edit(aid)
        revision = selected["request_id"] if selected else None
        if check_revision and revision != expected_revision:
            return {"state": "changed"}
        if name in ("select", "exchange_select"):
            if self.active(cid=cid):
                return {"state": "ineligible"}
            choices = [r for r in self.claims if r["answer_id"] == aid and r["state"] == "saved" and r.get("cancel_result") != "restored" and
                       not any(parent["request_id"] == r.get("revision_id") and parent["answer_id"] == aid
                               and parent.get("cancel_result") == "restored" for parent in self.claims) and
                       (r["edit_prompt"] is not None if pick_revision else
                        r["edit_prompt"] is None and r["revision_id"] == revision)]
            if rid and not any(r["request_id"] == rid for r in choices):
                return {"state": "missing"}
            for old in self.claims:
                if old["answer_id"] == aid:
                    old["cancel_restorable"] = False
            for r in choices:
                r["exchange_selected" if pick_revision else "selected"] = r["request_id"] == rid
            return {"state": "selected"}
        prompt = selected["edit_prompt"] if selected else prior["content"]
        if edited is not None and edited == prompt:
            return {"state": "invalid_edit"}
        if active:
            if not (replace_id == active["request_id"] and active["conversation_id"] == cid and
                    active["answer_id"] == aid and (active["edit_prompt"] is None) == (edited is None) and
                    active["state"] == "unknown" and active["checked"] and self.clock >= active["deadline"]):
                return {"state": "busy"}
            active["state"] = "superseded"
        elif replace_id:
            return {"state": "changed"}
        self.fences.add((uid, rid))
        self.claims.append(dict(request_id=rid, user_id=uid, conversation_id=cid, answer_id=aid,
                                state="running", deadline=self.clock+360, checked=False, selected=False,
                                revision_id=revision if edited is None else None, edit_prompt=edited,
                                exchange_selected=False, previous_edit_id=revision if edited is not None else None, started_at=datetime.now(timezone.utc).isoformat()))
        return {"state": "claimed", "prompt_id": prior["id"], "prompt": edited if edited is not None else prompt}
