"""Account-only text routing, optimistic saves and immutable send snapshots."""
from flask import jsonify, session, request
from time import sleep
from httpx import TransportError
from backend.model_fallback import MODEL_CATALOG, DEFAULT_GEMINI_MODEL, FALLBACK_MODES, automatic_backup_models, normalize_backup_models, validate_attempt_limit
from backend.abuse_protection import QuotaBlocked, blocked_models, usage_request

COLUMNS = 'id,default_model_id,default_fallback_mode,default_fallback_models,default_fallback_max_attempts,model_routing_revision'
SETUP = 'Global Models & Fallback is unavailable. Verify the MODEL_01 migration before sending. Your draft is unchanged.'

class RoutingError(ValueError):
    def __init__(self, text=SETUP, status=503):
        super().__init__(text); self.status=status

class GlobalRouting:
    def __init__(self, database, keys, *, quota_aware=False):
        self.database, self.keys=database,keys
        self.quota_aware = quota_aware
    def read(self, uid):
        if type(uid) is not int or uid<1:raise RoutingError('Please log in again.',401)
        try:
            for attempt in range(3):
                try:
                    rows=self.database().table('users').select(COLUMNS).eq('id',uid).limit(2).execute().data
                    break
                except Exception as error:
                    if attempt == 2 or not (isinstance(error, TransportError) or
                            str(getattr(error, 'code', '')) in {'502', '503', '504', 'PGRST000', 'PGRST001', 'PGRST002'}):
                        raise
                    sleep(0.05 * (attempt + 1))
            if not isinstance(rows,list) or len(rows)!=1 or rows[0].get('id')!=uid:raise ValueError()
            r=rows[0]; revision=r.get('model_routing_revision')
            if type(revision) is not int or not 0<revision<9223372036854775807:raise ValueError()
            config=dict(primary=r['default_model_id'] if r['default_model_id'] is not None else DEFAULT_GEMINI_MODEL,mode=r['default_fallback_mode'] if r['default_fallback_mode'] is not None else 'auto',backups=r['default_fallback_models'] if r['default_fallback_models'] is not None else [],max_attempts=r['default_fallback_max_attempts'],revision=revision)
            self.validate(config)
            return config
        except Exception:raise RoutingError() from None
    def validate(self, c):
        if not isinstance(c.get('primary'),str) or c['primary'] not in MODEL_CATALOG or c.get('mode') not in FALLBACK_MODES:raise ValueError('Choose a supported model and mode.')
        validate_attempt_limit(c.get('max_attempts'))
        # Saved backup preferences can include a model temporarily promoted to primary.
        normalize_backup_models(None,c.get('backups'),c['max_attempts'])
    def order(self, c, keys):
        return keys.order(c['primary'], c['mode'], c['backups'], c['max_attempts'])
    def current(self, uid):
        c=self.read(uid); keys=self.keys.read(uid)
        try: order=self.order(c,keys)
        except ValueError as e:raise RoutingError(str(e),409) from None
        return c,keys,order
    def verify(self, uid, c, key_revision):
        if self.read(uid)!=c or self.keys.read(uid).revision!=key_revision:
            raise RoutingError('Model or key settings changed. Reload and review recipients; no further model attempt was made.',409)
    def public(self, uid):
        c=self.read(uid);keys=self.keys.read(uid)
        try:order=self.order(c,keys);error=None
        except ValueError as e:order=[];error=str(e)
        automatic_orders = {}
        for limit in (3, 6):
            try: automatic_orders[str(limit)] = self.order(dict(c, mode='auto', backups=[], max_attempts=limit), keys)
            except ValueError: automatic_orders[str(limit)] = []
        return dict(**c,key_revision=keys.revision,order=order,
                    effective_primary=order[0] if order else None, automatic_orders=automatic_orders,
                    automatic_backups=automatic_backup_models(keys.eligible),
                    eligible=keys.eligible,
                    sources={p:r['mode'] for p,r in keys.rows.items()},error=error)
    def select_primary(self, uid, body):
        old=self.read(uid)
        if type(body['revision']) is not int or body['revision']!=old['revision']:
            raise RoutingError('Another tab changed model settings. Reload saved settings and select again.',409)
        keys=self.keys.read(uid)
        if body['key_revision']!=keys.revision:
            raise RoutingError('Key settings changed. Reload saved settings and select again.',409)
        primary=body['primary']
        if not isinstance(primary,str) or primary not in MODEL_CATALOG:
            raise RoutingError('Choose a supported model.',400)
        c=dict(old,primary=primary)
        try:self.order(c,keys)
        except ValueError as e:raise RoutingError(str(e),409) from None
        if primary==old['primary']:
            return self.public(uid)
        return self._write(uid,old,c,keys,dict(default_model_id=primary))
    def save(self, uid, body):
        if not isinstance(body,dict) or set(body)!={'primary','mode','backups','max_attempts','revision','key_revision','confirmed_models'}:raise RoutingError('Invalid global settings request.',400)
        old=self.read(uid)
        if type(body['revision']) is not int or body['revision']!=old['revision']:raise RoutingError('Another tab changed global settings. Reload and review before saving.',409)
        c={k:body[k] for k in ('primary','mode','backups','max_attempts')}
        try:self.validate(c)
        except ValueError as e:raise RoutingError(str(e),400) from None
        if c['primary'] in c['backups'] and (c['primary']!=old['primary'] or c['primary'] not in old['backups']):
            raise RoutingError('The primary cannot also be added as a backup.',400)
        keys=self.keys.read(uid)
        if body['key_revision']!=keys.revision:raise RoutingError('Key settings changed. Reload and review recipients.',409)
        try:order=self.order(c,keys)
        except ValueError as e:raise RoutingError(str(e),409) from None
        if body['confirmed_models']!=order:raise RoutingError('Review the exact recipient order before saving.',409)
        if self.quota_aware and c['mode'] != 'auto':
            previous = {old['primary'], *old['backups']}
            fresh = [model for model in order if model not in previous or
                     (model == c['primary'] and c['primary'] != old['primary'])]
            unavailable = blocked_models(usage_request(uid), keys, fresh)
            if unavailable:
                raise next(iter(unavailable.values()))

        updates=dict(default_model_id=c['primary'],default_fallback_mode=c['mode'],default_fallback_models=c['backups'],default_fallback_max_attempts=c['max_attempts'])
        return self._write(uid,old,c,keys,updates)

    def _write(self, uid, old, c, keys, updates):
        updates['model_routing_revision']=old['revision']+1
        try:
            result=self.database().table('users').update(updates).eq('id',uid).eq('model_routing_revision',old['revision']).execute().data
        except Exception:
            # Read-after-uncertain-write is safe; never replay an update blindly.
            try:latest=self.read(uid)
            except RoutingError:raise RoutingError('Save outcome uncertain. Reload global settings before trying again.') from None
            if latest != dict(c,revision=old['revision']+1):raise RoutingError('Save outcome uncertain or settings changed. Reload and review.',409) from None
        else:
            if not isinstance(result,list) or len(result)!=1:raise RoutingError('Settings changed or save was not acknowledged. Reload and review.',409)
        latest=self.read(uid)
        if latest!=dict(c,revision=old['revision']+1) or self.keys.read(uid).revision!=keys.revision:
            raise RoutingError('Settings or keys changed while saving. Reload and review the current route.',409)
        return self.public(uid)

def install_global_routing(app, service):
    app.extensions['global_routing']=service
    @app.route('/models/settings',methods=['GET','POST'])
    def global_model_settings():
        if 'user_id' not in session:return jsonify(error='Please log in again.'),401
        try:
            uid=session['user_id']
            if request.method=='GET':
                value=service.public(uid)
            else:
                body=request.get_json(silent=True)
                if isinstance(body,dict) and set(body)=={'primary','revision','key_revision'}:
                    value=service.select_primary(uid,body)
                else:
                    value=service.save(uid,body)
            response=jsonify(value)
        except QuotaBlocked as e:
            response = e.response()
        except (RoutingError,ValueError) as e:
            response=jsonify(error=str(e),outcome='rejected',retry_allowed=False);response.status_code=getattr(e,'status',503)
        except Exception:
            response=jsonify(error=SETUP,outcome='rejected',retry_allowed=False);response.status_code=503
        response.headers['Cache-Control']='private, no-store'
        return response
