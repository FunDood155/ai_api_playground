"""Opt-in server-only dispatch fencing. No provider timeouts, retries or timers."""
from uuid import uuid4


class OperationStopped(RuntimeError):
    """No further dispatch is authorized; never a fallback-eligible API error."""


class RegenerationLifetime:
    def __init__(self, rpc, uid, cid, aid, rid, route, key_revision):
        self.rpc = rpc
        self.identity = dict(uid=uid, cid=cid, aid=aid, rid=rid)
        self.worker = str(uuid4())
        self.route = route
        self.key_revision = key_revision
        self.ticket = None

    def claim(self, params, order, *, edited=None, revision=None, check_revision=False):
        contract = self.rpc('lifetime_contract')
        if contract != {'version': 1}:
            raise OperationStopped('Regeneration lifecycle is not activated.')
        return self.rpc('lifetime_claim', **params, edited=edited,
                        expected_revision=revision, check_revision=check_revision,
                        worker=self.worker, cap=1 if self.route['mode'] == 'off' else self.route['max_attempts'],
                        models=order, routing_revision=self.route['revision'],
                        credential_revision=self.key_revision)

    def begin(self, model):
        if self.ticket is not None:
            raise OperationStopped('A dispatch is already unresolved.')
        ticket = str(uuid4())
        result = self.rpc('lifetime_step', **self.identity, worker=self.worker,
                          ticket=ticket, model=model, phase='begin')
        if result.get('state') != 'permitted':
            raise OperationStopped('Dispatch permission could not be confirmed.')
        self.ticket = (ticket, model)

    def skip(self, model):
        ticket = str(uuid4())
        result = self.rpc('lifetime_step', **self.identity, worker=self.worker,
                          ticket=ticket, model=model, phase='skip')
        if result.get('state') != 'skipped':
            raise OperationStopped('Candidate skip could not be confirmed.')

    def returned(self, *, uncertain=False, undispatched=False):
        if self.ticket is None:
            raise OperationStopped('No matching dispatch permission.')
        ticket, model = self.ticket
        # Retain ticket on any unconfirmed DB response. Never retry a dispatch.
        result = self.rpc('lifetime_step', **self.identity, worker=self.worker,
                          ticket=ticket, model=model, phase='unknown' if uncertain else 'undispatched' if undispatched else 'returned')
        if result.get('state') != 'returned':
            raise OperationStopped('The operation no longer authorizes further attempts.')
        self.ticket = None

    def finish(self, outcome, payload):
        return self.rpc('lifetime_finish', **self.identity, worker=self.worker,
                        outcome=outcome, payload=payload)
