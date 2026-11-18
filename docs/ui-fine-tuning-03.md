# UI fine-tuning #3 — partial, code-only delivery

Branch: `feature/ui_fine_tuning`. Base:
`1c3be144918eb6c3065915600b8adf4657e45af0`.
At preflight the branch was three commits ahead of main and none behind.
No branch creation, merge, reset, live SQL or Storage operation was performed.

**The combined four-requirement task is not complete.** Requirements 2/4–4/4
have code implementations; requirement 1/4 remains blocked below.

| Requirement | Old behavior / new implementation | Verification |
| --- | --- | --- |
| 1/4 Project deletion | Original empty-only deletion is retained. No apparently functional filled-project deletion UI was introduced. | BLOCKED / NOT IMPLEMENTED / NOT ACTIVATED / NOT VERIFIED. |
| 2/4 Starter cards | Four text-only examples become compact icon-led Explain a topic, Help me code, Compare options and Create a plan cards. Desktop remains 2×2; narrow screens use one column. Exact draft payloads, insertion handler and greeting are unchanged. | Source/diff reviewed; browser tests updated, NOT RUN. |
| 3/4 Sidebar switching | A bounded initial conversation-list mask avoids exposing server Recent rows before asynchronous grouping settles. Existing settled events reveal the grouped list; a 1.2-second timer always releases it on slow/failed scripts or reads. Header, Search, New Chat, archive and account controls remain visible. | Mitigation implemented; the suspected flicker cause and visual outcome remain runtime-unconfirmed. Tests updated, NOT RUN. |
| 4/4 One Details control | Remove the second Details button beside the privacy reminder and its event handler. Keep the existing native summary beside recipient count, original full ordered/key/quota/policy text and dynamic nonclickable risk notice. | Source/diff reviewed; routing disclosure regression updated, NOT RUN. |

## 1/4 deletion blocker and required follow-up

Inspection reconfirmed the empty-only RPC guard in the historical workspace
migration, and the separate `file_delete_begin` → Storage removal →
`file_delete_finish` lifecycle. Uploading/uncertain files cannot currently be
deleted safely because an in-flight upload may still commit. Individual RPC
transactions do not lock the entire multi-request Storage orchestration.

There is no persisted project deletion operation, replay-safe confirmation
snapshot, project-deleting guard covering all writers/grants, or atomic finalizer
for the keep-chats/delete-chats alternatives. Shipping a cascade or frontend
loop could orphan blobs, lose retry tracking or delete changed membership.
A complete implementation needs a reviewed state machine and runnable owner,
concurrency, conversation-lock and fault-injection/Storage tests. These cannot
be executed in the unavailable runtime. No destructive backend or misleading new
Delete Project confirmation has been introduced.

The approved design remains pending: named destructive confirmation; explicit
Project Memory/Dropbox warning; **Also permanently delete project conversations**
unchecked on every open; preserve chats/messages/Chat Memory/pins by default;
delete only confirmed owned member chats when checked; freeze conflicting
writers and grants; reconcile pending uploads; track each file removal and
uncertain outcome; finalize atomically and recover the active chat safely.
Common Dropbox, other projects and unrelated data must remain untouched.

**Migration status:** no new migration was prepared or executed in this delivery.
The required state/RPC migration must accompany the completed, reviewed lifecycle
and receive separate approval before application. Historical SQL was not edited.
The original empty-project-only backend is unchanged, not replaced or presented
as the requested completed flow. See also `ui-fine-tuning-02.md`.

## Sidebar first-paint coordination and limits

The inline pre-paint coordinator runs only in the normal view. It stores no
project names, IDs, membership or content in browser storage. CSS visibility
reserves the list's geometry while a small loading status is shown. Other sidebar
controls and the chat page are not blanked. The existing grouping script,
preferences, selected state, search updates and scroll-restoration listeners remain
unchanged. Revealing on the settled event occurs in the same event turn as the
other restoration listeners. Later project operations do not re-hide the list.

The deadline deliberately favors access to ordinary chats over waiting forever.
A response arriving after it can still change grouping: slow/failure fallback
takes precedence over a guarantee of zero layout changes. Visual flicker removal
is therefore **pending actual browser verification**, not established by review.
Existing overview failure recovery remains available. Archived view skips this
mask. Page exit cancels the pending coordination.

## Verification status and local acceptance

Automated Python tests: **NOT RUN — runtime unavailable**.
Browser tests: **NOT RUN — runtime unavailable**.
Visual, cross-browser and seven-theme checks: **PENDING LOCAL VERIFICATION**.
JavaScript syntax and scoped GitHub diffs were reviewed only. No dependency added.
No live Supabase, private byte deletion or destructive acceptance test was run.

Updated cases in `new_chat.cjs` retain exact payload/no-auto-send/focus/draft
checks while checking the new titles, icons, 2×2 desktop and one-column mobile
geometry. `sidebar_projects.cjs` adds held-overview grouped reveal, bounded
ordinary-chat fallback and failed-read recovery checks. `mixed_fallback.cjs`
uses the sole keyboard-accessible native disclosure and asserts the privacy
reminder contains no second action.

Before acceptance run relevant Python tests and existing new-chat, sidebar,
sidebar-projects, workspace and mixed-fallback browser suites. Locally:
- Verify all four cards fill only the draft, including keyboard selection,
  replace-draft confirmation, busy behavior, refresh persistence and all themes.
- Repeat regular/pinned/project conversation switches with saved collapse/scroll
  choices and search/jump navigation. Test slow, failed and unavailable workspaces,
  archived/back navigation, ordinary chat access and contextual recovery.
- Confirm one routing Details summary across Off/Automatic/Custom, personal/TARVX
  and disabled provider settings; full order/source/quota/upstream text remains
  available and essential risk reminders remain visible on narrow screens.
- Do not attempt or claim the requested filled-project deletion: it remains
  blocked pending the separately implemented and verified lifecycle.

## Superseded sidebar mitigation — UI fine-tuning #4

The first-paint mask described above is removed by UI fine-tuning #4 because it
caused an unwanted delay in conversation visibility. Its inline coordinator,
loading placeholder and hiding CSS have been removed. Server-rendered
conversations remain visible immediately while the existing asynchronous
project overview/grouping runs. Grouping, selected rows, disclosure preferences,
search restoration, scrolling, archived navigation and overview recovery are
unchanged. Immediate-visibility/held-overview/failure cases replace the mask
tests; they are **NOT RUN** pending an available runtime. This rollback does not
establish that all prior grouping flicker is eliminated. Project deletion
remains unchanged, unfinished and not activated as the requested redesign.
