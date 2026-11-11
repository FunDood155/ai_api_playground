# Edit and delete sent prompts

New completed exchanges store the canonical user message ID on the canonical
AI reply (`messages.reply_to_message_id`). A unique index allows one canonical
answer per prompt. The completion transaction marks the prompt verified and
inserts the linked reply together. Database checks enforce roles, conversation,
status, and immutable canonical content for the verified pair. No historical
rows are paired or backfilled. Legacy unlinked rows do not offer Edit/Delete;
their existing regeneration keeps its original rules. A new standalone prompt
can be deleted only after a trusted send is definitively marked failed and has
no linked reply. Pending and unknown outcomes are protected.

The Feature 6 operation table holds edit requests and response regenerations.
A saved edit is one prompt/reply revision with attribution, and regeneration rows
refer to that revision or the original. The effective view retains canonical IDs
and picks one pair and one answer together. When a follow-up is accepted, earlier
verified pairs are frozen even if that follow-up is later deleted. Historical
navigation previews only. The original texts and successful, uncanceled edits stay available in Complete History;
other exports and search use the selected content. Dashboard canonical activity
and model use retain original send records; edits and regenerations appear in
separate usage totals.

Edit and regeneration share the account-wide operation slot. Sends in another
conversation still work. A status check after the cooldown can allow an explicit
retry of an uncertain operation; the earlier Gemini request could still run and
both may use quota. No request is automatically replayed. Deleting a pair removes
its content and all versions in one transaction, with no modification to later
messages. The server retains an opaque one-way request digest without content,
user IDs or message IDs so a late worker cannot reuse a deleted request ID.
External Gemini records and independently retained backups are outside deletion.

## Manual Supabase preparation

1. Back up and review first. Use PostgreSQL 15+ with the existing Feature 6
   migration (`20261109_ai_response_regeneration.sql`) installed and the trusted
   Flask `service_role` configuration. Verify completion callers use server roles.
   Stop if the migration preflight rejects the current setup. Pause app writes
   and wait for active generation before the schema change.
2. In Supabase SQL Editor, run
   `migrations/20261109_link_edit_delete_exchanges.sql` as one script. Do not run
   the optional review-only owner-check migration. If v2 was previously installed
   and deliberately selected, this migration keeps its signature and reviewed
   trusted grants. The normal Flask default uses the new owner-checked entry point
   when available. The old server-only RPC still works for pre-upgrade callers.
3. Restart locally, open Firefox and send a new prompt in an existing conversation.
   Use the numeric conversation ID in the read-only query below. Verify the new
   reply points at the expected completed user row and old replies remain NULL.
   The query deliberately omits prompt text.

```sql
SELECT a.id AS ai_message_id, a.reply_to_message_id, p.id AS user_message_id,
       p.status AS prompt_status, p.verified_prompt, a.created_at
FROM public.messages AS a
LEFT JOIN public.messages AS p
  ON p.id = a.reply_to_message_id AND p.conversation_id = a.conversation_id
WHERE a.role = 'ai' AND a.conversation_id = 123
ORDER BY a.id DESC
LIMIT 20;
```

Then edit the new prompt, switch prompt/reply versions, regenerate an edited
revision, and send a follow-up. Confirm older choices are preview-only. Delete
the older linked exchange, keeping the follow-up and any composer draft. Check
search, Complete History vs Clean exports, dashboard usage, and that a separate
account cannot reach the data. Try an older unlinked exchange and verify it has
no Edit/Delete actions.

The SQL transaction rolls back if a migration statement fails. After a successful
apply, reverting only the application does not undo schema or deleted content.
Do not drop link/revision columns to roll back after users create edits. Pause
writes and plan any schema rollback with a database backup and a review of
versions to preserve. A successful Delete cannot be undone from TARVX.

## Cancel an edited generation

After the exchange-link migration above, apply
`migrations/20261109_cancel_edited_generation.sql` manually. This adds the
cancellation state to the existing generation table and replaces the RPC
bodies in one transaction. It does not change historical selections or require
a backfill. Pause app writes and let active edits settle before applying it.
Only edits claimed after this migration have a captured selection for
restoration if their save wins the race.

Cancel generation discards the incoming edit if it is still running. It leaves
the previously selected exchange effective and preserves any recorded provider
usage. It does not stop Gemini or free the account slot while a request may
still be running. The slot releases when the worker confirms a terminal result;
an unknown outcome keeps the existing cooldown, status check and explicit
recovery rules. A cancel that arrives just as the request starts waits briefly
for its ID to become visible. If cancellation cannot be confirmed, check saved
status before taking further action.

If saving wins first, Cancel restores the prior selection only while the saved
edit is still eligible and no other selection, regeneration, or follow-up has
changed it. A successfully restored/canceled edit is excluded from selectable
version history and all conversation exports; its operation and known usage
remain recorded internally. If Cancel returns `saved_unchanged`, the successful
edit remains available because restoration was not accepted. A failed connection during
Cancel does not trigger another cancellation or another Gemini request.

For a local Firefox check, submit an edit, click Cancel generation while it is
working, then refresh and compare both messages with the prior exchange. Keep
an unsent composer draft to verify it survives. Confirm that the prompt action
icons reveal together on hover and keyboard focus, and stay visible on touch.


## Hide successfully canceled edits from history

After the two edit/link and cancellation migrations above, manually apply
`migrations/20261111_hide_canceled_edit_revisions.sql`. This preserves operation
rows and usage, rejects selecting a `cancel_result='restored'` edit (or its child
answer versions), and prevents a later cancellation from restoring another
canceled edit. It does not delete data or renumber stored version numbers.
Visible exchange numbering is continuous after filtering.

Pause writes before applying. The migration stops and rolls back if a previously
canceled edit was reselected using the old code. Do not clear that condition by
guessing: review any frozen follow-up context before changing its selection.
No automatic repair of those pre-existing selections is included.

Read-only verification, omitting prompt/answer content:

```sql
SELECT answer_id, request_id, state, cancel_result, exchange_selected,
       ai_model_usage IS NOT NULL AS has_recorded_usage
FROM public.tarvx_regenerations
WHERE cancel_result = 'restored'
ORDER BY started_at DESC;
```

For Firefox acceptance, submit a new edit and cancel it. After confirmation,
refresh and reopen the conversation: if only the original revision remains,
there should be no exchange arrows or counter. Repeat with an earlier successful
edit: it must remain navigable, with no count for the canceled attempt. Check
Complete History exports and usage totals. Cancellation still cannot promise
that Gemini stopped processing or that no quota was consumed.

Application rollback alone does not undo the SQL guard. Retain the guard and
operation rows; review any rollback before exposing canceled versions again.
