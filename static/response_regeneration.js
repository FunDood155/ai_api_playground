(() => {
    "use strict";

    const banner = document.createElement("div");
    banner.className = "regeneration-status";
    banner.hidden = true;
    const spinner=document.createElement("span");spinner.className="loading-spinner";spinner.hidden=true;spinner.setAttribute("aria-hidden","true");
    const note = document.createElement("span");
    note.setAttribute("role", "status");
    const check = button("Check status", () => { pollAttempts = 0; return refresh(); });
    const recover = button("Retry regeneration", () => recoverGeneration());
    const other = document.createElement("a");
    other.textContent = "Open that conversation";
    other.hidden = true;
    const cancelActive = button("Cancel generation", () => {
        const active = snapshot?.active;
        if (active?.edit_prompt) cancelGeneration(active.answer_id, active.id);
    });
    const restoreDraft = button("Restore edited draft", () => {
        if (!recoveryDraft || busy || needsCheck || cancelAttempt) return;
        const draft = recoveryDraft;
        openEditor(draft.id, draft.text);
        if (editor) { recoveryDraft = null; cancellationMessage = null; }
        if (editor && snapshot?.active?.id === draft.request) editor.request = draft.request;
        render();
        showStatus();
    });
    banner.append(spinner,note, check, recover, cancelActive, restoreDraft, other);

    let snapshot;
    let busy = false;
    let generationWorking=false;
    let needsCheck = Boolean(conversationIdInput.value);
    let lastRequest;
    let revision = 0;
    const previews = new Map();
    const controls = new Map();
    const exchangeControls = new Map();
    const exchangePreviews = new Map();
    let editor;
    let cancelAttempt;
    let cancellationMessage;
    let recoveryDraft;
    let deletedConversation = false;
    let statusTimer;
    let statusLoading = false;
    let dismissedTerminal = "";
    let terminalDeadline = 0;
    let timedTerminal = "";
    let cancellationWatch;
    let cancellationError = false;
    let cancellationExceptionText = "";
    let pollTimer;
    let pollAttempts = 0;
    let pollErrors = 0;
    let nextPollAt = 0;
    let leftPage = false;
    let statusRead;
    let statusAbort;
    let refreshWork;
    let refreshQueued = false;
    let statusRetryTimer;
    let statusRetryCount = 0;
    let ordinarySendVerified = false;
    let storedEditOperation = false;
    let unverifiedMutation = false;
    let lastEligibleAnswer;

    function watchKey() { return cancelKey() + "-status"; }
    function saveWatch() {
        try {
            if (cancellationWatch) sessionStorage.setItem(watchKey(), JSON.stringify(cancellationWatch));
            else sessionStorage.removeItem(watchKey());
        } catch (_) { /* Current-page protection and server status still apply. */ }
    }
    function startWatch(id, request) {
        cancellationWatch = {id, request};
        pollAttempts = 0;
        pollErrors = 0;
        nextPollAt = Date.now() + 3000;
        cancellationError = false;
        cancellationExceptionText = "";
        saveWatch();
        schedulePoll();
    }
    function schedulePoll() {
        clearTimeout(pollTimer);
        if (!cancellationWatch || leftPage || document.hidden || refreshWork || statusRead) return;
        if (pollAttempts >= 30) {
            cancellationError = true;
            cancellationExceptionText = "Cancellation couldn't be confirmed. Refresh the page or check status to continue.";
            showStatus(cancellationExceptionText);
            return;
        }
        pollTimer = setTimeout(() => {
            if (!cancellationWatch || leftPage || document.hidden) return;
            pollAttempts++;
            refresh();
        }, Math.max(0, nextPollAt - Date.now()));
    }
    function resumeChecks() {
        if (document.hidden || leftPage) return;
        if (cancellationWatch) {
            if (pollAttempts >= 30) pollAttempts = 0;
            schedulePoll();
        } else if (!busy && !refreshWork) {
            // Focus/online events must not repeatedly restart a quiet retry.
            if (!needsCheck || statusRetryCount >= 3) statusRetryCount = 0;
            refresh();
        }
    }
    window.addEventListener("pagehide", () => {
        leftPage = true;
        clearTimeout(statusTimer);
        clearTimeout(statusRetryTimer);
        clearTimeout(pollTimer);
        statusAbort?.abort();
    });
    window.addEventListener("pageshow", event => {
        if (event.persisted) { leftPage = false; resumeChecks(); }
    });
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) clearTimeout(pollTimer);
        else resumeChecks();
    });
    window.addEventListener("online", resumeChecks);

    async function readStatus(url) {
        if (statusRead) {
            if (statusRead.url === url) return statusRead.promise;
            await statusRead.promise.catch(() => {});
            return readStatus(url);
        }
        if (leftPage) throw new Error("Page left");
        const controller = statusAbort = new AbortController();
        const deadline = setTimeout(() => controller.abort(), 12000);
        const promise = api(url, undefined, controller.signal);
        statusRead = {url, promise};
        try { return await promise; }
        finally {
            clearTimeout(deadline);
            if (statusRead?.promise === promise) statusRead = null;
            schedulePoll();
        }
    }

    function statusCheckControl() {
        check.textContent = statusLoading ? "Checking…" : "Check status";
        check.setAttribute("aria-label", statusLoading ? "Checking saved status" : "Check status");
        check.disabled = statusLoading || (!cancelAttempt && busy && !editor?.request && !snapshot?.active?.cancel_result);
        banner.setAttribute("aria-busy", String(statusLoading));
    }

    function syncSendGuard() {
        const here = conversationIdInput.value;
        const activeHere = snapshot?.active?.conversation_id === here;
        const terminal = ["saved", "failed", "superseded"].includes(snapshot?.requested);
        window.tarvxConversationSendGuard.update(here,
            Boolean(deletedConversation || cancellationWatch || cancelAttempt || (needsCheck && !ordinarySendVerified) || unverifiedMutation || storedEditOperation || activeHere || snapshot?.pending_send || (busy && !terminal)));
    }

    function forgetRecoveryDraft() {
        recoveryDraft = null;
        try { sessionStorage.removeItem(editDraftKey()); } catch (_) {}
    }

    function cancelKey() { return editDraftKey() + "-cancellation"; }

    function rememberCancellation() {
        try {
            if (cancelAttempt) sessionStorage.setItem(cancelKey(), JSON.stringify(cancelAttempt));
            else sessionStorage.removeItem(cancelKey());
        } catch (_) { /* The status endpoint still exposes confirmed cancellation. */ }
    }

    function cancelNotice(result) {
        if (result === "saved_unchanged") return "The edit had already saved. The selection or conversation changed, so it was left as saved.";
        if (result === "ended") return "This generation already ended. Review the saved exchange.";
        if (!["discarded", "restored"].includes(result)) return "Cancellation could not be confirmed. Check saved status.";
        return snapshot?.active?.cancel_result === "discarded"
            ? "Canceling edit…"
            : "Edit canceled.";
    }

    async function cancelGeneration(id, request) {
        if (!request || cancelAttempt || isRequestInProgress) return;
        cancellationMessage = null;
        const pair = currentExchange(id);
        const fallback = editor?.confirmedExchange || pair?.exchange;
        if (editor) {
            recoveryDraft = {id, request, revision: editor.revision, text: editor.input.value};
        } else if (!recoveryDraft) {
            try { recoveryDraft = JSON.parse(sessionStorage.getItem(editDraftKey())); } catch (_) {}
        }
        const attempt = {id, request, sending: true, fallback, draft: recoveryDraft};
        cancelAttempt = attempt;
        lastRequest = request;
        startWatch(id, request);
        needsCheck = true;
        if (editor) keepEditDraft();
        clearEditor(true);
        rememberCancellation();
        // Local display only: do not wait for the provider, status, or Cancel.
        render();
        showStatus();
        promptInput.focus({preventScroll: true});
        try {
            // Read-only checks let the Save request claim its ID before the
            // cancel mutation. Never repeat the mutation after a lost reply.
            for (let n = 0; n < 10; n++) {
                const status = await readStatus(endpoint() + "?request_id=" + encodeURIComponent(request));
                if (leftPage || cancelAttempt !== attempt) return;
                if (!status.ok) throw new Error("Status unavailable");
                if (status.data.requested !== "not_found") break;
                if (n === 9) throw new Error("The edit is not yet visible");
                await new Promise(resolve => setTimeout(resolve, 125));
            }
            if (leftPage || cancelAttempt !== attempt) return;
            const {ok, data} = await api(endpoint() + "/edit/cancel", {answer_id: id, request_id: request});
            if (!ok) throw new Error(data.error || "Cancellation unconfirmed");
            attempt.result = data.state;
        } catch (_) {
            // The server may have committed the cancellation despite a lost reply.
        }
        if (leftPage || cancelAttempt !== attempt) return; // A status check already confirmed it.
        attempt.sending = false;
        rememberCancellation();
        needsCheck = true;
        showStatus();
        await refresh();
        render();
    }

    function reconcileCancellation(data) {
        if (!cancelAttempt || (cancelAttempt.sending && !data.requested_cancel)) return;
        const result = data.requested_cancel || cancelAttempt.result;
        if (!result) {
            // The status check itself succeeded. Keep the draft; permit an
            // explicit cancel again only if the same request is known.
            if (data.requested !== "not_found" || !busy) {
                cancelAttempt = null;
                rememberCancellation();
                cancellationMessage = "Cancellation was not confirmed. Check status or restore the edited draft.";
                return cancellationMessage;
            }
            return;
        }
        const id = cancelAttempt.id;
        if (cancellationWatch) { cancellationWatch.result = result; saveWatch(); }
        cancelAttempt = null;
        rememberCancellation();
        if (["discarded", "restored", "saved_unchanged", "ended"].includes(result)) forgetRecoveryDraft();
        if (editor?.id === id && ["discarded", "restored", "saved_unchanged", "ended"].includes(result)) {
            clearEditor();
            const edit = exchangeControls.get(id)?.edit;
            (edit && !edit.hidden && !edit.disabled ? edit : promptInput).focus({preventScroll: true});
        }
        document.dispatchEvent(new Event("tarvx-effective-history-changed"));
        if (result === "saved_unchanged" || result === "ended") cancellationMessage = cancelNotice(result);
        return cancelNotice(result);
    }

    function editDraftKey() {
        return "tarvx-edit-draft-" + chatPageConfig.userId + "-" + conversationIdInput.value;
    }

    function keepEditDraft() {
        try {
            if (editor) sessionStorage.setItem(editDraftKey(), JSON.stringify({
                id: editor.id, revision: editor.revision, text: editor.input.value, request: editor.request,
                confirmedExchange: editor.confirmedExchange
            }));
            else sessionStorage.removeItem(editDraftKey());
        } catch (_) { /* An active editor still retains its draft in memory. */ }
    }

    function currentExchange(id) {
        const exchange = cancelAttempt?.id === id && cancelAttempt.fallback
            ? cancelAttempt.fallback : snapshot?.exchanges?.[id];
        if (!exchange) return null;
        const selected = exchange.revisions.find(row => row.selected);
        const shown = id === snapshot.answer_id ? selected :
            exchange.revisions.find(row => row.id === exchangePreviews.get(id)) || selected;
        return {exchange, selected, shown};
    }

    function clearEditor(preserveDraft = false) {
        if (!editor) return;
        editor.form.remove();
        editor = null;
        if (!preserveDraft) keepEditDraft();
    }

    function assistantReceipt(id){return Boolean(snapshot?.assistant_results?.includes(id) || document.getElementById("message-" + id)?.querySelector(".assistant-result"));}

    function openEditor(id, draft, focus = true) {
        if (assistantReceipt(id)) return;
        if (regenerationPlanReason(snapshot?.lifetime_protocol)) return;
        if (window.tarvxAutomationActive) return;
        const pair = currentExchange(id);
        if (!pair || id !== snapshot.answer_id || snapshot.pending_send || busy || needsCheck || isRequestInProgress) return;
        if (editor?.id === id) { editor.input.focus(); return; }
        clearEditor();
        const message = document.getElementById("message-" + pair.exchange.prompt_id);
        if (!message) return;
        const form = document.createElement("form");
        form.className = "exchange-editor";
        const input = document.createElement("textarea");
        input.setAttribute("aria-label", "Edit sent prompt");
        input.rows = 4;
        input.value = draft ?? pair.selected.prompt.content;
        const cancel = button("Cancel", () => {
            if (editor?.request || (snapshot?.active?.edit_prompt && snapshot.active.answer_id === id)) {
                cancelGeneration(id, editor.request || snapshot.active.id);
                return;
            }
            clearEditor();
            exchangeControls.get(id)?.edit.focus();
        });
        const save = button("Save & Resend", () => {});
        save.type = "submit";
        form.append(input, cancel, save);
        input.addEventListener("input", keepEditDraft);
        form.addEventListener("keydown", event => {
            if (event.key === "Escape" && !busy) {
                event.preventDefault();
                event.stopPropagation();
                if (!editor?.request) cancel.click();
            }
        });
        form.addEventListener("submit", event => {
            event.preventDefault();
            submitEdit();
        });
        message.querySelector(":scope > p").after(form);
        editor = {id, revision: pair.selected.id, input, form, save, cancel};
        keepEditDraft();
        render();
        if (focus) input.focus();
    }

    async function submitEdit(replace) {
        if (regenerationPlanReason(snapshot?.lifetime_protocol)) return;
        if (window.tarvxAutomationActive) return;
        const editing = editor;
        const pair = editing && currentExchange(editing.id);
        if (!pair || snapshot.pending_send || busy || needsCheck || isRequestInProgress || outcomeUnknown ||
            modelSaving || fallbackSaving || fallbackDirty || editing.id !== snapshot.answer_id ||
            editing.revision !== pair.selected.id || (snapshot.active && !replace)) return;
        const prompt = editing.input.value.trim();
        if (!prompt || [...prompt].length > 32000 || prompt === pair.selected.prompt.content.trim()) {
            showStatus("Enter a changed prompt of at most 32,000 characters.");
            editing.input.focus();
            return;
        }
        if (!await reviewRouting("regeneration") || editor !== editing || editing.input.value.trim() !== prompt ||
            Boolean(regenerationPlanReason(snapshot?.lifetime_protocol)) || snapshot.pending_send || busy || needsCheck || isRequestInProgress || outcomeUnknown ||
            snapshot.answer_id !== editing.id || currentExchange(editing.id)?.selected.id !== editing.revision ||
            (snapshot.active && !replace)) return;
        editing.request = crypto.randomUUID();
        // Snapshot the complete last confirmed pair before this edit can save.
        editing.confirmedExchange = structuredClone(pair.exchange);
        keepEditDraft();
        await perform(endpoint() + "/edit", {prompt_id: pair.exchange.prompt_id, prompt,
            revision_id: pair.selected.id, request_id: editing.request,
            ...(replace ? {replace, acknowledged: true} : {})});
    }

    async function recoverGeneration() {
        if (window.tarvxAutomationActive) return;
        const active = snapshot?.active;
        if (!active?.edit_prompt) return start(active?.id);
        if (busy || !active.can_retry || !await window.tarvxConfirm({
            title: "Retry unresolved edit?",
            message: "The earlier provider request may still be processing. Retrying may overlap with it and both requests may consume usage or quota.",
            confirmLabel: "Retry edit"
        })) return;
        if (snapshot?.active?.id !== active.id || busy) return;
        if (!editor) openEditor(active.answer_id, active.edit_prompt);
        await submitEdit(active.id);
    }

    async function switchExchange(id, step) {
        if (window.tarvxAutomationActive) return;
        const pair = currentExchange(id);
        if (!pair || snapshot.pending_send || busy || needsCheck || isRequestInProgress || editor?.id === id) return;
        const next = pair.exchange.revisions[pair.exchange.revisions.indexOf(pair.shown) + step];
        if (!next) return;
        previews.delete(id);
        if (id !== snapshot.answer_id) {
            exchangePreviews.set(id, next.id);
            render();
            return;
        }
        if (snapshot.active?.conversation_id === conversationIdInput.value) return;
        await perform(endpoint() + "/selection", {
            answer_id: id, version_id: next.id, revision_id: pair.selected.id, pick_revision: true
        });
    }

    async function removeExchange(id, standalonePromptId = null) {
        if (window.tarvxAutomationActive) return;
        const pair = currentExchange(id);
        if ((!pair && !standalonePromptId) || busy || needsCheck || isRequestInProgress || outcomeUnknown || snapshot.pending_send ||
            snapshot.active?.conversation_id === conversationIdInput.value) return;
        if (!await window.tarvxConfirm({
            title: standalonePromptId ? "Delete failed prompt?" : "Delete prompt and AI response?",
            message: standalonePromptId ? "This permanently deletes the failed prompt." :
                "This permanently deletes the prompt, its AI response, and all their versions." +
                (id !== snapshot.answer_id ? " Later messages may refer to this exchange and will not be regenerated." : ""),
            confirmLabel: "Delete"
        })) return;
        if (busy || needsCheck || isRequestInProgress || outcomeUnknown) return;
        const promptId = standalonePromptId || pair.exchange.prompt_id;
        busy = true;
        render();
        try {
            const {ok, data} = await api(endpoint() + "/delete", {prompt_id: promptId});
            if (!ok || data.state !== "deleted") {
                await refresh();
                showStatus(data.error || "The deletion could not be confirmed. Check status.");
                return;
            }
            if (data.conversation_deleted === true) {
                deletedConversation = true;
                syncSendGuard();
                document.getElementById("message-" + promptId)?.remove();
                if (id) document.getElementById("message-" + id)?.remove();
                // Persist before navigating. Never overwrite another New Chat draft.
                let preserved = !promptInput.value;
                if (promptInput.value && rememberDraft()) {
                    try {
                        const raw = sessionStorage.getItem(draftKey(""));
                        sessionStorage.getItem(legacyDraftKey); // Verify reads before any move.
                        const existing = readDraft("");
                        if ((!existing && !raw) || (existing && !existing.text && !existing.unknown)) {
                            sessionStorage.setItem(draftKey(""), JSON.stringify({
                                id: "", text: promptInput.value, submitted: "", unknown: false, refreshToken: ""
                            }));
                            preserved = JSON.parse(sessionStorage.getItem(draftKey("")))?.text === promptInput.value;
                        }
                    } catch (_) { /* Keep the draft visible if storage is denied. */ }
                }
                if (preserved) location.assign("/new-chat");
                else showStatus("Conversation deleted. Your draft is still here. Copy it before opening New Chat; browser storage may be unavailable or another New Chat draft is already saved.");
                return;
            }
            if (id && editor?.id === id) clearEditor();
            const scrollTop = chat.scrollTop;
            document.getElementById("message-" + promptId)?.remove();
            if (id) document.getElementById("message-" + id)?.remove();
            chat.scrollTop=scrollTop;
            const url = new URL(location.href);
            if ([promptId, id].includes(url.searchParams.get("jump_message_id"))) {
                url.searchParams.delete("jump_message_id");
                url.searchParams.delete("jump_query");
                history.replaceState(history.state, "", url);
            }
            document.dispatchEvent(new Event("tarvx-effective-history-changed"));
            if (typeof data.conversation_deleted !== "boolean") {
                await refresh();
                showStatus("Exchange deleted. Install the empty-conversation deletion migration to enable automatic removal of empty chats.");
                return;
            }
            if (await refresh()) {
                busy = false;
                render();
                showStatus(standalonePromptId ? "Failed prompt deleted." : "Exchange deleted.", true);
            }
            promptInput.focus({preventScroll: true});
        } catch (_) {
            needsCheck = true;
            showStatus("The deletion could not be confirmed. Check status or refresh saved history.");
        } finally {
            busy = false;
            render();
        }
    }

    function iconButton(icon, handler, label) {
        const node = button("", handler, label);
        node.title = label;
        node.className = "prompt-action-icon";
        const paths = icon === "edit"
            ? '<path d="m16 4 4 4M4 20l4.5-1 12-12a2.8 2.8 0 0 0-4-4l-12 12z"/>'
            : '<path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m5 4v6m4-6v6"/>';
        node.innerHTML = '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
        return node;
    }

    function userActions(message, remove, edit) {
        let actions = message.querySelector(":scope > .user-message-actions");
        if (!actions) {
            actions = document.createElement("div");
            actions.className = "user-message-actions";
            const copy = message.querySelector(":scope > .copy-message-button");
            if (copy) actions.append(copy);
            message.append(actions);
        }
        if (edit) actions.append(edit);
        actions.append(remove);
        return actions;
    }

    function displayPrompt(message, version, revisionId = null) {
        const prompt = message.querySelector(":scope > p");
        updateCopyRevision(message, version, revisionId);
        if (prompt.textContent !== version.content) {
            prompt.textContent = version.content;
            const params = new URLSearchParams(location.search);
            if (message.id === "message-" + params.get("jump_message_id") && params.get("jump_query")) {
                highlightJumpKeywords(message, params.get("jump_query"));
            }
        }
        const time = message.querySelector(".message-time");
        const stamp = version.version_created_at || version.created_at;
        if (time && stamp && time.getAttribute("datetime") !== stamp) {
            time.setAttribute("datetime", stamp);
            formatTimestampElement(time);
        }
    }

    function renderPendingFallback() {
        const pending = cancelAttempt;
        const previous = pending?.fallback;
        if (!previous) return;
        const selected = previous.revisions.find(row => row.selected);
        const prompt = document.getElementById("message-" + previous.prompt_id);
        const answer = document.getElementById("message-" + pending.id);
        if (selected && prompt && answer) {
            displayPrompt(prompt, selected.prompt, selected.id);
            display(answer, selected.answers.find(row => row.selected));
        }
    }

    function renderExchanges() {
        const locked = window.tarvxAutomationActive || busy || needsCheck || snapshot.pending_send ||
            snapshot.active?.conversation_id === conversationIdInput.value;
        for (const id of Object.keys(snapshot.exchanges || {})) {
            const pair = currentExchange(id);
            const exchange = pair.exchange;
            const message = document.getElementById("message-" + exchange.prompt_id);
            if (!message) continue;
            let ui = exchangeControls.get(id);
            if (!ui || !ui.actions.isConnected) {
                const edit = iconButton("edit", () => openEditor(id), "Edit sent prompt");
                const remove = iconButton("delete", () => removeExchange(id), "Delete sent prompt");
                const actions = userActions(message, remove, edit);
                const bar = document.createElement("div");
                bar.className = "exchange-revision-controls regeneration-controls";
                const count = document.createElement("span");
                count.setAttribute("aria-live", "polite");
                const prev = button("‹", () => switchExchange(id, -1), "Previous exchange revision");
                const next = button("›", () => switchExchange(id, 1), "Next exchange revision");
                bar.append(prev, count, next);
                message.insertBefore(bar, actions);
                ui = {actions, edit, remove, bar, count, prev, next};
                exchangeControls.set(id, ui);
            }
            displayPrompt(message, pair.shown.prompt, pair.shown.id);
            ui.edit.hidden = id !== snapshot.answer_id;
            ui.edit.disabled = assistantReceipt(id) || locked || Boolean(snapshot.active) || Boolean(regenerationPlanReason(snapshot?.lifetime_protocol));
            ui.edit.title = assistantReceipt(id) ? "Saved assistant result cannot be edited into a new action." : (regenerationPlanReason(snapshot?.lifetime_protocol) || "Edit sent prompt");
            ui.remove.disabled = locked;
            ui.bar.hidden = exchange.revisions.length < 2;
            ui.count.textContent = "Exchange " + pair.shown.number + " / " + exchange.revisions.length +
                (id !== snapshot.answer_id ? " · Preview" : "");
            ui.prev.disabled = locked || editor?.id === id || pair.shown.number <= 1;
            ui.next.disabled = locked || editor?.id === id || pair.shown.number >= exchange.revisions.length;
        }
        for (const pid of snapshot.failed_prompts || []) {
            const message = document.getElementById("message-" + pid);
            if (!message) continue;
            let remove = message.querySelector(".delete-failed-prompt");
            if (!remove) {
                remove = iconButton("delete", () => removeExchange(null, pid), "Delete failed prompt");
                remove.classList.add("delete-failed-prompt");
                userActions(message, remove);
            }
            remove.disabled = locked;
        }
        if (editor) {
            const active = snapshot.active;
            editor.input.disabled = busy;
            const canCancelGeneration = Boolean(editor.request || (active?.edit_prompt && active.answer_id === editor.id));
            editor.cancel.disabled = Boolean(cancelAttempt) || (busy && !canCancelGeneration);
            editor.cancel.textContent = canCancelGeneration ? "Cancel generation" : "Cancel";
            editor.cancel.setAttribute("aria-label", editor.cancel.textContent);
            editor.save.disabled = locked || Boolean(active) || editor.id !== snapshot.answer_id ||
                editor.revision !== currentExchange(editor.id)?.selected.id;
            editor.save.textContent = busy ? "Saving…" : "Save & Resend";
        }
    }

    function button(text, handler, label = text) {
        const node = document.createElement("button");
        node.type = "button";
        node.textContent = text;
        node.setAttribute("aria-label", label);
        node.addEventListener("click", handler);
        return node;
    }

    function endpoint() {
        return "/conversation/" + encodeURIComponent(conversationIdInput.value) + "/regeneration";
    }

    async function api(url, payload, signal) {
        const headers = {"X-CSRF-Token": chatPageConfig.csrfToken};
        const options = {headers, cache: "no-store"};
        if (signal) options.signal = signal;
        if (payload !== undefined) {
            headers["Content-Type"] = "application/json";
            options.method = "POST";
            options.body = JSON.stringify({...payload,routing_revision:chatPageConfig.globalRouting?.revision,credential_revision:chatPageConfig.keySettingsRevision,confirmed_models:[...(chatPageConfig.globalRouting?.order || [])]});
        }
        const response = await fetch(url, options);
        const data = await response.json();
        return {ok: response.ok, status: response.status, data};
    }

    function showStatus(text = "", completedAction = false) {
        clearTimeout(statusTimer);
        syncSendGuard();
        const active = snapshot?.active;
        const isHere = active?.conversation_id === conversationIdInput.value;
        const recent = snapshot?.recent?.state;
        const stateText = active?.cancel_result === "discarded"
            ? (isHere ? "Canceling edit…" : "A generation request in another conversation is still active.")
            : active?.state === "running"
            ? (active.edit_prompt ? "An edited prompt is being sent." : "A response is being regenerated.")
            : active?.state === "unknown"
                ? "The result is unclear. Check saved status before trying again."
                : recent === "failed" ? "Generation failed. Your saved exchange is unchanged." : "";
        const retryTime = active?.state === "unknown" && isHere && !active.can_retry
            ? " If unresolved, check again after " + new Date(active.retry_after).toLocaleTimeString() + "." : "";
        const textToShow = text || (cancellationWatch && cancellationError
            ? cancellationExceptionText || cancellationMessage || "Cancellation couldn't be confirmed. TARVX will check again; refresh the page if needed."
            : cancelAttempt
            ? "Canceling edit…"
            : cancellationMessage || (cancellationWatch && !cancellationError ? "Canceling edit…" : stateText ? stateText + retryTime
            : snapshot?.requested_cancel ? cancelNotice(snapshot.requested_cancel)
            : (busy ? "Working on the generation request…" : "")));
        const generating=!text && !cancellationWatch && !cancelAttempt && !cancellationMessage && ((isHere && active?.state==="running" && !active.cancel_result) || (generationWorking && !active));
        banner.classList.toggle("is-generating",generating);
        spinner.hidden=!generating;
        note.textContent=generating?"Generating response…":textToShow;
        banner.hidden = !textToShow;
        statusCheckControl();
        restoreDraft.hidden = !recoveryDraft || Boolean(editor) || Boolean(cancelAttempt);
        restoreDraft.disabled = busy || needsCheck || recoveryDraft?.id !== snapshot?.answer_id;
        cancelActive.hidden = !(isHere && active?.edit_prompt && !active.cancel_result && !editor);
        cancelActive.disabled = Boolean(cancelAttempt);
        recover.hidden = !(isHere && active?.can_retry);
        recover.disabled = busy;
        recover.textContent = active?.edit_prompt ? "Retry edit" : "Retry regeneration";
        recover.setAttribute("aria-label", recover.textContent);
        other.hidden = !active || isHere;
        if (!other.hidden) other.href = "/conversation/" + encodeURIComponent(active.conversation_id);
        const terminal = snapshot?.requested_cancel;
        const terminalKey = completedAction ? text + ":" + revision : lastRequest + ":" + terminal;
        const safeTerminal = (completedAction || (["discarded", "restored"].includes(terminal) &&
            textToShow === cancelNotice(terminal))) && !active && !editor && !recoveryDraft &&
            !outcomeUnknown && !window.tarvxConversationSendGuard.blocked(conversationIdInput.value);
        const normalCancellation = !cancellationError && !cancellationMessage &&
            (Boolean(cancellationWatch || cancelAttempt || (isHere && active?.cancel_result === "discarded")) || safeTerminal);
        check.hidden = deletedConversation || safeTerminal || normalCancellation || generating;
        if (normalCancellation) {
            recover.hidden = true;
            cancelActive.hidden = true;
            restoreDraft.hidden = true;
            other.hidden = true;
        }
        if (safeTerminal) {
            if (dismissedTerminal === terminalKey) banner.hidden = true;
            else {
                if (timedTerminal !== terminalKey) {
                    timedTerminal = terminalKey;
                    terminalDeadline = Date.now() + 4000;
                }
                statusTimer = setTimeout(() => {
                    if (statusLoading || note.textContent !== textToShow ||
                        window.tarvxConversationSendGuard.blocked(conversationIdInput.value)) return;
                    dismissedTerminal = terminalKey;
                    banner.hidden = true;
                }, Math.max(0, terminalDeadline - Date.now()));
            }
        } else {
            timedTerminal = "";
            terminalDeadline = 0;
        }
        if (!banner.hidden) chat.append(banner);
    }

    function updateCopyRevision(message, version, revisionId = null) {
        const stamp = JSON.stringify([revisionId, version.version_id || null, version.version_created_at || version.created_at || null]);
        if (message.dataset.copyRevision !== stamp) {
            if (message.dataset.copyRevision !== undefined) invalidateCopyFeedback(message);
            message.dataset.copyRevision = stamp;
        }
    }

    function display(message, version) {
        updateCopyRevision(message, version, currentExchange(message.id.slice("message-".length))?.shown.id || null);
        const response = message.querySelector(".ai-response");
        if (originalAiMarkdown.get(response) !== version.content) {
            renderAiMarkdown(response, version.content);
            const params = new URLSearchParams(location.search);
            if (message.id === "message-" + params.get("jump_message_id") && params.get("jump_query")) {
                highlightJumpKeywords(message, params.get("jump_query"));
            }
        }
        const time = message.querySelector(".message-time");
        const stamp = version.version_created_at || version.created_at;
        if (time && stamp && time.getAttribute("datetime") !== stamp) {
            time.setAttribute("datetime", stamp);
            formatTimestampElement(time);
        }
        let line = message.querySelector(".ai-model-line");
        if (!version.ai_model_id) { line?.remove(); return; }
        if (!line) {
            line = document.createElement("div");
            line.className = "ai-model-line";
            response.before(line);
        }
        let label = line.querySelector(".ai-model-label");
        if (!label) {
            label = document.createElement("span");
            label.className = "ai-model-label";
            line.append(label);
        }
        const labelText = chatPageConfig.modelCatalog[version.ai_model_id]?.label || version.ai_model_id;
        const title = "API model version: " + (version.ai_model_version || "Not reported");
        if (label.textContent !== labelText) label.textContent = labelText;
        if (label.title !== title) label.title = title;
        const backup = version.ai_preferred_model_id && version.ai_preferred_model_id !== version.ai_model_id;
        let fallback = line.querySelector(".fallback-label");
        if (backup && !fallback) {
            fallback = document.createElement("span");
            fallback.className = "fallback-label";
            fallback.textContent = "Backup response";
            line.append(fallback);
        } else if (!backup) fallback?.remove();
    }

    function render() {
        return (window.tarvxPreserveHistoryPosition || (fn=>fn()))(renderHistory);
    }
    function renderHistory() {
        syncSendGuard();
        const latest = snapshot?.answer_id;
        if (latest) lastEligibleAnswer = latest;
        // Keep a visible, disabled control during an unresolved status check.
        // Only an authoritative snapshot can make a response eligible.
        const tail = Array.from(chat.querySelectorAll(".message")).at(-1);
        const pending = snapshot?.pending_send || (!snapshot && tail?.querySelector(".status-pending"));
        const candidateMessage = pending
            ? Array.from(chat.querySelectorAll(".ai-message[id]")).at(-1)
            : (!snapshot || needsCheck) && tail?.matches(".ai-message[id]") ? tail : null;
        const candidate = (pending && lastEligibleAnswer) || candidateMessage?.id.slice("message-".length);
        if (latest && !document.getElementById("message-" + latest)) {
            for (const message of chat.querySelectorAll("[data-regeneration-prompt]")) {
                if (message.dataset.regenerationPrompt === snapshot.prompt_id) message.id = "message-" + latest;
            }
        }
        if (snapshot) renderExchanges();
        for (const message of chat.querySelectorAll(".ai-message[id]")) {
            const id = message.id.slice("message-".length);
            const versions = (snapshot && currentExchange(id)?.shown.answers) || snapshot?.versions[id] || [];
            const eligible = id === latest;
            const checking = id === candidate && !eligible && !assistantReceipt(id);
            let ui = controls.get(message);
            if (!eligible && !checking && !versions.length) {
                ui?.regenerate.remove();
                ui?.bar.remove();
                controls.delete(message);
                continue;
            }
            if (!ui) {
                const bar = document.createElement("div");
                bar.className = "regeneration-controls";
                const count = document.createElement("span");
                count.setAttribute("aria-live", "polite");
                const previous = button("‹", () => switchVersion(message.id.slice("message-".length), -1), "Previous response version");
                const next = button("›", () => switchVersion(message.id.slice("message-".length), 1), "Next response version");
                const regenerate = button("", () => start(undefined, message.id.slice("message-".length)), "Regenerate Response");
                regenerate.className = "regenerate-response-button";
                regenerate.innerHTML = '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 7a7 7 0 0 1 11.5-1L20 9M4 15l2.4 3A7 7 0 0 0 17.9 17"/></svg>';
                bar.append(previous, count, next);
                const actions = message.querySelector(":scope > .ai-message-actions");
                const following = actions.querySelector(".workspace-save-response, .read-aloud-button");
                actions.insertBefore(regenerate, following);
                actions.append(bar);
                ui = {bar, count, previous, next, regenerate};
                controls.set(message, ui);
            }
            const selected = versions.findIndex(row => row.selected);
            const index = !eligible && previews.has(id) ? previews.get(id) : selected;
            if (versions[index]) display(message, versions[index]);
            ui.count.textContent = versions.length ? (index + 1) + " / " + versions.length : "";
            ui.bar.hidden = versions.length < 2;
            const locked = window.tarvxAutomationActive || busy || needsCheck || snapshot?.pending_send || (eligible && snapshot?.active?.conversation_id === conversationIdInput.value);
            ui.previous.setAttribute("aria-disabled", String(locked || index <= 0));
            ui.next.setAttribute("aria-disabled", String(locked || index >= versions.length - 1));
            ui.regenerate.hidden = !eligible && !checking;
            const reason = (assistantReceipt(id) ? "Saved assistant result cannot be regenerated; review the original receipt." : "") || (needsCheck || !snapshot ? "Check saved status before regenerating." :
                snapshot.pending_send ? "Wait for the pending message to finish." : "") ||
                regenerationPlanReason(snapshot?.lifetime_protocol) || (window.tarvxAutomationActive ? "Regeneration is unavailable during Auto Repeat."
                : busy ? "A response operation is in progress."
                : snapshot?.active ? "Resolve the current response operation before regenerating." : "");
            ui.regenerate.title = reason || "Regenerate Response";
            if (reason) ui.regenerate.setAttribute("aria-description", reason);
            else ui.regenerate.removeAttribute("aria-description");
            ui.regenerate.setAttribute("aria-disabled", String(!eligible || Boolean(reason)));
        }
    }

    function refresh() {
        if (leftPage) return Promise.resolve(false);
        if (refreshWork) {
            revision++;
            refreshQueued = true;
            return refreshWork;
        }
        refreshWork = (async () => {
            let found = false;
            do {
                refreshQueued = false;
                found = await refreshSnapshot();
            } while (refreshQueued && !leftPage);
            return found;
        })().then(found => {
            if (cancellationWatch) {
                pollErrors = found ? 0 : Math.min(3, pollErrors + 1);
                nextPollAt = Date.now() + Math.min(15000, 3000 * 2 ** pollErrors);
            }
            return found;
        }).finally(() => {
            refreshWork = null;
            schedulePoll();
        });
        return refreshWork;
    }

    function statusFailed(data, status) {
        const needsRecovery = cancellationWatch || cancelAttempt || busy || storedEditOperation || unverifiedMutation ||
            outcomeUnknown || editor?.request || snapshot?.active?.conversation_id === conversationIdInput.value || snapshot?.pending_send;
        const independentProof = status === 503 && data?.send_safe === true &&
            ["regeneration_schema_missing", "regeneration_status_unverified"].includes(data.error_code);
        // A transport failure that returns no state cannot invalidate a previously
        // verified ordinary send. Server INSERT guards still fence concurrent work.
        // An explicit inconclusive/blocked server result revokes that permission.
        ordinarySendVerified = !needsRecovery && (independentProof ||
            (ordinarySendVerified && status === undefined && snapshot?.state === "ready"));
        if (cancellationWatch) {
            cancellationError = true;
            cancellationExceptionText = "Unable to check saved response status.";
        }
        // A single clean background read failure may recover automatically.
        // The composer and response operations remain locked while unverified.
        // Persisting errors and unresolved operations retain actionable notices.
        const transient = status === undefined || (status >= 500 && data?.error_code === "regeneration_status_unverified");
        const retryingQuietly = transient && !needsRecovery && snapshot?.state === "ready" &&
            !snapshot.active && !snapshot.pending_send && banner.hidden && statusRetryCount === 0 &&
            !document.hidden;
        if (ordinarySendVerified && independentProof) showStatus();
        else if (!retryingQuietly) showStatus("Unable to check saved response status. Check again to continue.");
        render();
        const delays = [1500, 3500, 7000];
        if (!(ordinarySendVerified && data?.error_code === "regeneration_schema_missing") &&
            !cancellationWatch && !document.hidden && statusRetryCount < delays.length) {
            statusRetryTimer = setTimeout(() => { if (!document.hidden) refresh(); }, delays[statusRetryCount++]);
        }
        return false;
    }

    async function refreshSnapshot() {
        clearTimeout(statusRetryTimer);
        if (!conversationIdInput.value) return false;
        const ticket = ++revision;
        const checksMutation = unverifiedMutation && !busy;
        needsCheck = true;
        // A prior independent send-safe result remains usable during a
        // read-only recheck. A local mutation or a new blocked/unverified
        // result still revokes that permission before the next dispatch.
        if (unverifiedMutation || outcomeUnknown || storedEditOperation ||
            snapshot?.pending_send || snapshot?.active || cancelAttempt || cancellationWatch) ordinarySendVerified = false;
        statusLoading = true;
        render();
        if (!snapshot && !cancelAttempt) {
            try {
                const savedEdit = JSON.parse(sessionStorage.getItem(editDraftKey()));
                storedEditOperation = Boolean(savedEdit?.request);
                const watched = JSON.parse(sessionStorage.getItem(watchKey()));
                if (watched?.id && /^[0-9a-f-]{36}$/i.test(watched.request || "")) {
                    cancellationWatch = watched;
                    lastRequest = watched.request;
                }
                const stored = JSON.parse(sessionStorage.getItem(cancelKey()));
                if (stored?.id && stored?.request) {
                    cancelAttempt = {...stored, sending: false};
                    if (!cancellationWatch) startWatch(stored.id, stored.request);
                    recoveryDraft = stored.draft;
                    lastRequest = stored.request;
                    needsCheck = true;
                    renderPendingFallback();
                    showStatus();
                }
            } catch (_) { /* Tab storage may be unavailable. */ }
        }
        // Keep cancellation's current phase/warning stable during the request.
        // Loading uses aria-busy (and the exceptional Check status button).
        // Only a verified response may advance the normal two-message flow.
        if (cancellationWatch || cancelAttempt || cancellationMessage || recoveryDraft || snapshot?.requested_cancel || snapshot?.active?.cancel_result) {
            if (banner.hidden && cancellationWatch && !snapshot) showStatus();
            statusCheckControl();
        } else {
            // Routine reads stay silent; keep any existing operation/recovery notice.
            statusCheckControl();
        }
        try {
            const requestAtStart = lastRequest;
            const {ok, data, status} = await readStatus(endpoint() + (requestAtStart ? "?request_id=" + encodeURIComponent(requestAtStart) : ""));
            if (leftPage || ticket !== revision || requestAtStart !== lastRequest) return false;
            if (!ok || data?.state !== "ready" || typeof data.pending_send !== "boolean" ||
                !data.versions || typeof data.versions !== "object" || Array.isArray(data.versions) ||
                !Object.hasOwn(data, "answer_id") || (data.active !== null &&
                    (!data.active || !["running", "unknown"].includes(data.active.state) ||
                        !/^[1-9][0-9]*$/.test(data.active.conversation_id)))) return statusFailed(data, status);
            statusRetryCount = 0;
            ordinarySendVerified = !data.pending_send && data.active === null;
            storedEditOperation = false;
            const first = !snapshot;
            // A different tab may have canceled the revision being previewed.
            // Clear only previews whose prompt revision is no longer displayed.
            for (const id of Object.keys(snapshot?.exchanges || {})) {
                const previous = currentExchange(id)?.shown;
                const available = data.exchanges?.[id]?.revisions || [];
                if (exchangePreviews.has(id) && !available.some(row => row.id === exchangePreviews.get(id))) {
                    exchangePreviews.delete(id);
                }
                const next = id !== data.answer_id && exchangePreviews.has(id)
                    ? available.find(row => row.id === exchangePreviews.get(id))
                    : available.find(row => row.selected);
                if (previous?.id !== next?.id) previews.delete(id);
            }
            snapshot = data;
            needsCheck = false;
            if (checksMutation && !busy) unverifiedMutation = false;
            const wasCanceling = Boolean(cancelAttempt);
            const cancellationNote = reconcileCancellation(data);
            if (!cancellationWatch && data.active?.cancel_result === "discarded" &&
                data.active.conversation_id === conversationIdInput.value) {
                startWatch(String(data.active.answer_id), data.active.id);
                lastRequest = data.active.id;
            }
            if (cancellationWatch) {
                const result = data.requested_cancel;
                const succeeded = ["discarded", "restored"].includes(result);
                if (result) cancellationWatch.result = result;
                if (succeeded) {
                    cancellationError = false;
                    cancellationMessage = null;
                    if (!editor && recoveryDraft?.request === cancellationWatch.request) forgetRecoveryDraft();
                }
                if ((succeeded || ["saved_unchanged", "ended"].includes(result) ||
                    ["saved_unchanged", "ended"].includes(cancellationWatch.result)) &&
                    !data.active && !data.pending_send && ["saved", "failed", "superseded"].includes(data.requested)) {
                    cancellationWatch = null;
                    clearTimeout(pollTimer);
                } else if (data.requested === "not_found" || data.requested === "unknown" ||
                    data.active?.state === "unknown" || cancellationMessage) {
                    cancellationError = true;
                    cancellationExceptionText = cancellationMessage || "Cancellation couldn't be confirmed. TARVX will check again; refresh the page if needed.";
                } else {
                    cancellationError = false;
                    cancellationExceptionText = "";
                }
                saveWatch();
            }
            if (cancelAttempt) needsCheck = true;
            if (!wasCanceling && editor?.request && (editor.request === lastRequest &&
                (data.requested === "saved" || data.requested_cancel) ||
                editor.request === data.active?.id && data.active.cancel_result)) clearEditor();
            render();
            if (first && !editor && !cancelAttempt && !recoveryDraft) {
                try {
                    const draft = JSON.parse(sessionStorage.getItem(editDraftKey()));
                    if (!data.requested_cancel && !(draft?.request === data.active?.id && data.active?.cancel_result) &&
                        draft?.id === snapshot.answer_id &&
                        draft.revision === currentExchange(draft.id)?.selected.id && typeof draft.text === "string") {
                        openEditor(draft.id, draft.text, false);
                        if (editor && data.active?.id === draft.request && !data.active.cancel_result) {
                            editor.request = draft.request;
                            editor.confirmedExchange = draft.confirmedExchange;
                        }
                        render();
                    } else if (draft?.request && typeof draft.text === "string" && !data.requested_cancel &&
                        data.active?.cancel_result !== "discarded") {
                        recoveryDraft = draft;
                        cancellationMessage = "Check saved status or restore the edited draft.";
                    } else if (draft) keepEditDraft();
                } catch (_) { /* Tab storage may be unavailable. */ }
            }
            showStatus(cancellationWatch && cancellationError ? cancellationExceptionText :
                cancellationWatch && !cancellationMessage ? "Canceling edit…" : cancellationNote);
            // Completed ordinary operations no longer require a request-specific
            // lookup on every focus/online event. Keep cancellation/edit receipts.
            if (data.requested === "saved" && !data.requested_cancel && !data.active &&
                !editor && !recoveryDraft && !cancelAttempt && !cancellationWatch) lastRequest = undefined;
            return true;
        } catch (_) {
            return leftPage || ticket !== revision ? false : statusFailed();
        } finally {
            if (ticket === revision) {
                statusLoading = false;
                statusCheckControl();
            }
        }
    }

    async function switchVersion(id, step) {
        if (window.tarvxAutomationActive) return;
        if (busy || needsCheck || isRequestInProgress || snapshot?.pending_send) return;
        if (id === snapshot?.answer_id && snapshot.active?.conversation_id === conversationIdInput.value) return;
        const pair = currentExchange(id);
        const versions = pair?.shown.answers || snapshot?.versions[id];
        if (!versions) return;
        const index = (previews.get(id) ?? versions.findIndex(row => row.selected)) + step;
        if (!versions[index]) return;
        if (id !== snapshot.answer_id) {
            previews.set(id, index);
            render();
            return;
        }
        await perform(endpoint() + "/selection", {answer_id: id, version_id: versions[index].version_id,
            ...(pair ? {revision_id: pair.selected.id} : {})});
    }

    async function perform(url, payload) {
        cancellationMessage = null;
        if (payload.request_id && cancellationWatch?.request !== payload.request_id) {
            cancellationWatch = null;
            clearTimeout(pollTimer);
            saveWatch();
        }
        busy = true;generationWorking=Boolean(payload.request_id);
        needsCheck = true;
        unverifiedMutation = true;
        if (payload.request_id) lastRequest = payload.request_id;
        render();
        showStatus();
        let error;
        try {
            const {ok, data} = await api(url, payload);
            if (!ok) error = data.error || "The result is unclear. Check saved status.";
        } catch (_) {
            error = "The result is unclear. Check saved status before trying again.";
        } finally {
            busy = false;generationWorking=false;
            if (payload.request_id) document.dispatchEvent(new Event("tarvx-generation-settled"));
            const found = await refresh();
            if (found && !cancelAttempt && url.endsWith("/edit") && snapshot?.requested === "saved") clearEditor();
            if (found && editor?.request === payload.request_id && !cancelAttempt &&
                snapshot?.requested !== "running" && snapshot?.requested !== "unknown") {
                if (editor) { delete editor.request; keepEditDraft(); }
            }
            if (found && (snapshot?.requested === "saved" || url.endsWith("/selection"))) {
                document.dispatchEvent(new Event("tarvx-effective-history-changed"));
            }
            render();
            showStatus();
            if (!cancelAttempt && !cancellationMessage && !snapshot?.requested_cancel &&
                (!found || (error && !snapshot?.active && snapshot?.recent?.state !== "saved"))) showStatus(error || "Check saved status.");
        }
    }

    async function start(replace, expectedAnswer) {
        if (regenerationPlanReason(snapshot?.lifetime_protocol)) return;
        if (window.tarvxAutomationActive) return;
        const id = snapshot?.answer_id;
        if (!id || assistantReceipt(id) || (expectedAnswer && expectedAnswer !== id) || snapshot.pending_send || busy || needsCheck || unverifiedMutation || isRequestInProgress || outcomeUnknown || modelSaving || fallbackSaving || fallbackDirty) return;
        if (replace) {
            const active = snapshot.active;
            if (active?.id !== replace || !active.can_retry ||
                !await window.tarvxConfirm({
                    title: "Retry unresolved regeneration?",
                    message: "The earlier provider request may still be processing. Retrying may overlap with it and both requests may consume usage or quota.",
                    confirmLabel: "Retry regeneration"
                })) return;
            if (busy || isRequestInProgress || outcomeUnknown || modelSaving || fallbackSaving ||
                fallbackDirty || snapshot?.active?.id !== replace || snapshot.answer_id !== id) return;
        } else if (snapshot.active) {
            return;
        }
        if (!await reviewRouting("regeneration") || Boolean(regenerationPlanReason(snapshot?.lifetime_protocol)) ||
            busy || needsCheck || unverifiedMutation || isRequestInProgress || outcomeUnknown || snapshot.pending_send || snapshot.answer_id !== id ||
            (replace ? snapshot.active?.id !== replace || !snapshot.active.can_retry : Boolean(snapshot.active))) return;
        await perform(endpoint(), {answer_id: id, request_id: crypto.randomUUID(),
            ...(currentExchange(id) ? {revision_id: currentExchange(id).selected.id} : {}),
            ...(replace ? {replace, acknowledged: true} : {})});
    }

    // An ordinary status read gates Send, but by itself does not mutate a chat.
    window.tarvxResponseOperationActive = () => Boolean(deletedConversation || busy ||
        unverifiedMutation || cancellationWatch || cancelAttempt || storedEditOperation ||
        editor || snapshot?.active?.conversation_id === conversationIdInput.value || snapshot?.pending_send);

    window.tarvxExistingRecoveryReady = id => conversationIdInput.value === id &&
        snapshot?.state === "ready" && snapshot.pending_send === false && snapshot.active === null && !unverifiedMutation &&
        !leftPage && !deletedConversation && (!needsCheck || ordinarySendVerified) && !busy &&
        !editor && !recoveryDraft && !cancelAttempt && !cancellationWatch;

    document.addEventListener("tarvx-chat-request-state", () => {
        if (!isRequestInProgress) return;
        ordinarySendVerified = false;
        revision++; // A read started before dispatch cannot re-authorize this conversation.
    });
    document.addEventListener("tarvx-chat-request-complete", event => {
        if (["saved", "failed"].includes(event.detail?.outcome) &&
            !unverifiedMutation && !storedEditOperation && !cancelAttempt && !cancellationWatch) {
            ordinarySendVerified = true;
            if (snapshot) snapshot.pending_send = false;
            syncSendGuard();
        }
    });
    document.addEventListener("tarvx-chat-updated", refresh);
    document.addEventListener("tarvx-provider-changed", render);
    window.addEventListener("focus", resumeChecks);
    refresh();
})();
