# Stage 6 — review-only database hardening proposal (NOT APPLIED)

Status: requires separate design/authorization and disposable-environment validation.
No SQL migrations, grants, policies, RPCs, schema, configuration or data were changed.
The application continues using its existing RPC signature to avoid a deployment
mismatch. Do not execute this document as a migration.

## Read-only evidence, 2026-10-30

The connected project named `ai api playground` was inspected through catalog
SELECTs and the security advisor. No users/conversations/messages row values,
credentials or environment files were accessed. This is a metadata snapshot, not
proof of the role/key used by the running Flask server or all API exposure settings.

- `public.users`, `public.conversations`, `public.messages`: RLS enabled; FORCE RLS
  false; no policies. Broad table ACLs include anon, authenticated and service_role.
- Catalog role flags: anon/authenticated do not bypass RLS; service_role does.
  No-policy RLS therefore denies ordinary row access for those non-bypass roles.
  Broad grants alone do not prove public row exposure. RLS does not protect every
  SQL operation (e.g. TRUNCATE), and owners/privileged roles need separate review.
- Both deployed completion functions are SECURITY INVOKER (not SECURITY DEFINER),
  have EXECUTE grants to PUBLIC, anon, authenticated and service_role, and no fixed
  search_path. Both reference `public.messages` explicitly. Their pending-row
  predicates check message ID, conversation ID, role=user and status=pending;
  neither authenticates an application owner. The model-aware definition agrees
  with the checked-in migration. The older function is now also catalog-reviewed.
- FK metadata: conversations.user_id references users.id ON DELETE CASCADE;
  messages.conversation_id references conversations.id ON DELETE CASCADE.
  Each table has its ID primary key; users.username has a uniqueness constraint.
- Advisor: three INFO no-policy-RLS notices; two WARN mutable-function-search_path
  notices. No other findings were returned by that advisor snapshot.

Advisor references:
https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy
https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable

## Findings / scope

**Conditional high-impact trust boundary:** a bypass-RLS server role can act on all
rows. Flask's custom signed-cookie integer account ID is not Supabase Auth auth.uid().
Public grants on invoker RPCs do not bypass no-policy RLS by themselves, but the RPC
has no application-owner check when invoked by a privileged caller. The Stage 3
checks reduce stale-request risk but are separate network requests, not atomic.
Stage 6 and final release sign-off remain blocked on an agreed trusted identity
model and database-level verification. There is no evidence here that arbitrary
anonymous callers can currently read account data; no direct access exploits were
run against live data.

**Low / defense in depth:** mutable function search_path is flagged by the advisor.
Explicit public.messages references reduce this particular risk; use a fixed safe
search_path during the authorized function revision rather than adding DEFINER.

## Proposed design (prerequisites before any DDL)

1. Confirm privately that Flask alone holds a server credential and identify its
   effective role, without disclosing the key. Inventory every API consumer, exposed
   schema/view, role membership, default privileges, sequence grant and RPC overload.
   Establish whether anonymous registration/login must be served exclusively by
   Flask (the current source design) or an alternate supported client exists.
2. For the current Flask-only model, retain fail-closed no-policy RLS for public
   clients and propose revoking unnecessary table/sequence privileges from anon
   and authenticated, plus PUBLIC function execution. Grant only the confirmed
   server role what it needs. Account for inherited/default privileges and older
   RPC callers. Do not revoke access until compatibility is tested.
3. Add a *new*, versioned completion RPC taking a trusted server-supplied owner ID.
   It must be SECURITY INVOKER, schema-qualified and have a fixed safe search_path.
   Restrict its EXECUTE to the server role only (PUBLIC/anon/authenticated revoked).
   An arbitrary owner parameter is safe only behind that trusted server boundary;
   never expose it as a substitute for authenticated identity.
4. Within one transaction: SELECT the conversation WHERE id=p_conversation_id AND
   user_id=p_trusted_user_id FOR UPDATE; return false if absent. Then UPDATE the
   matching pending user message (id, conversation, role, status), inserting the AI
   reply only on a successful update. Keep model/usage attribution and boolean
   expired-request behavior unchanged. The conversation-row lock must span both
   writes to serialize with deletion/ownership changes. Evaluate message insertion
   and sensitive reads for the same atomic-ownership requirement.
5. Add the new function first, verify its grants and concurrency on a disposable
   clone, then separately authorize the app's signature switch. Restrict/retire old
   RPC execution only after all supported callers migrate. Never break the current
   branch by deploying only one half of this coordinated change.
6. A least-privilege dedicated backend role would reduce service_role exposure, but
   designing/issuing that role/token is an infrastructure decision. If Supabase Auth
   is chosen instead, explicitly migrate/mapping account identity first; do not
   compare current bigint account IDs with auth.uid() UUIDs blindly.

## Verification and rollback plan

- Snapshot function definitions, ACLs/default ACLs, policies, role memberships and
  constraints before changes; exclude row data and secrets from review artifacts.
- Use a disposable clone and two fake accounts, with separate non-bypass client
  roles and the trusted backend role. Prove unauthorized direct table/RPC calls
  fail, and normal registration/login/chat/export/Profile still work through Flask.
- Test mismatched message/conversation/owner, nonexistent/deleted conversation,
  duplicate completion, pending/failed/completed transitions, concurrent delete vs
  completion and owner change vs completion. Assert no orphan or cross-owner write.
- Re-run advisors, inspect actual function EXECUTE privileges, then repeat the
  application's two-account regression suite against the authorized test DB.
- Keep a reviewed rollback restoring only the captured prior ACLs/function
  definitions and matching application version. No DROP/TRUNCATE/data reset.
  Do not restore public access automatically as a shortcut; evaluate security impact.
- Final deployment and live verification require separate explicit approval.
