(() => {
    "use strict";

    const banner = document.createElement("div");
    banner.className = "regeneration-status";
    banner.hidden = true;
    const note = document.createElement("span");
    note.setAttribute("role", "status");
    const check = button("Check status", () => refresh());
    const recover = button("Retry regeneration", () => recoverGeneration());
    const other = document.createElement("a");
    other.textContent = "Open that conversation";
    other.hidden = true;
    banner.append(note, check, recover, other);

    let snapshot;
    let busy = false;
    let needsCheck = false;
    let lastRequest;
    let revision = 0;
    const previews = new Map();
    const controls = new Map();
    const exchangeControls = new Map();
    const exchangePreviews = new Map();
    let editor;

    function editDraftKey() {
        return "tarvx-edit-draft-" + chatPageConfig.userId + "-" + conversationIdInput.value;
    }

    function keepEditDraft() {
        try {
            if (editor) sessionStorage.setItem(editDraftKey(), JSON.stringify({
                id: editor.id, revision: editor.revision, text: editor.input.value
            }));
            else sessionStorage.removeItem(editDraftKey());
        } catch (_) { /* An active editor still retains its draft in memory. */ }
    }

    function currentExchange(id) {
        const exchange = snapshot?.exchanges?.[id];
        if (!exchange) return null;
        const selected = exchange.revisions.find(row => row.selected);
        const shown = id === snapshot.answer_id ? selected :
            exchange.revisions.find(row => row.id === exchangePreviews.get(id)) || selected;
        return {exchange, selected, shown};
    }

    function clearEditor() {
        if (!editor) return;
        editor.form.remove();
        editor = null;
        keepEditDraft();
    }

    function openEditor(id, draft, focus = true) {
        const pair = currentExchange(id);
        if (!pair || id !== snapshot.answer_id || busy || needsCheck || isRequestInProgress) return;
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
                cancel.click();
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
        const editing = editor;
        const pair = editing && currentExchange(editing.id);
        if (!pair || busy || needsCheck || isRequestInProgress || outcomeUnknown ||
            modelSaving || fallbackSaving || fallbackDirty || editing.id !== snapshot.answer_id ||
            editing.revision !== pair.selected.id || (snapshot.active && !replace)) return;
        const prompt = editing.input.value.trim();
        if (!prompt || [...prompt].length > 32000 || prompt === pair.selected.prompt.content.trim()) {
            showStatus("Enter a changed prompt of at most 32,000 characters.");
            editing.input.focus();
            return;
        }
        editing.request = crypto.randomUUID();
        await perform(endpoint() + "/edit", {prompt_id: pair.exchange.prompt_id, prompt,
            revision_id: pair.selected.id, request_id: editing.request,
            ...(replace ? {replace, acknowledged: true} : {})});
    }

    async function recoverGeneration() {
        const active = snapshot?.active;
        if (!active?.edit_prompt) return start(active?.id);
        if (busy || !active.can_retry || !await window.tarvxConfirm({
            title: "Retry unresolved edit?",
            message: "The earlier Gemini request may still be processing. Retrying may overlap with it and both requests may consume usage or quota.",
            confirmLabel: "Retry edit"
        })) return;
        if (snapshot?.active?.id !== active.id || busy) return;
        if (!editor) openEditor(active.answer_id, active.edit_prompt);
        await submitEdit(active.id);
    }

    async function switchExchange(id, step) {
        const pair = currentExchange(id);
        if (!pair || busy || needsCheck || isRequestInProgress || editor?.id === id) return;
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
            if (id && editor?.id === id) clearEditor();
            const scrollTop = window.scrollY;
            document.getElementById("message-" + promptId)?.remove();
            if (id) document.getElementById("message-" + id)?.remove();
            window.scrollTo(0, scrollTop);
            const url = new URL(location.href);
            if ([promptId, id].includes(url.searchParams.get("jump_message_id"))) {
                url.searchParams.delete("jump_message_id");
                url.searchParams.delete("jump_query");
                history.replaceState(history.state, "", url);
            }
            document.dispatchEvent(new Event("tarvx-effective-history-changed"));
            if (!chat.querySelector(".message") && rememberDraft()) {
                location.reload();
                return;
            }
            await refresh();
            showStatus(standalonePromptId ? "Failed prompt deleted." : "Exchange deleted.");
            promptInput.focus({preventScroll: true});
        } catch (_) {
            needsCheck = true;
            showStatus("The deletion could not be confirmed. Check status or refresh saved history.");
        } finally {
            busy = false;
            render();
        }
    }

    function userActions(message, remove) {
        const actions = document.createElement("div");
        actions.className = "user-message-actions";
        const copy = message.querySelector(":scope > .copy-message-button");
        actions.append(remove);
        if (copy) actions.append(copy);
        message.append(actions);
        return actions;
    }

    function renderExchanges() {
        const locked = busy || needsCheck || snapshot.pending_send ||
            snapshot.active?.conversation_id === conversationIdInput.value;
        for (const [id, exchange] of Object.entries(snapshot.exchanges || {})) {
            const message = document.getElementById("message-" + exchange.prompt_id);
            if (!message) continue;
            const pair = currentExchange(id);
            let ui = exchangeControls.get(id);
            if (!ui || !ui.actions.isConnected) {
                const edit = button("Edit", () => openEditor(id), "Edit sent prompt");
                const remove = button("Delete", () => removeExchange(id), "Delete sent prompt");
                const actions = userActions(message, remove);
                actions.prepend(edit);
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
            const prompt = message.querySelector(":scope > p");
            if (prompt.textContent !== pair.shown.prompt.content) {
                prompt.textContent = pair.shown.prompt.content;
                const params = new URLSearchParams(location.search);
                if (message.id === "message-" + params.get("jump_message_id") && params.get("jump_query")) {
                    highlightJumpKeywords(message, params.get("jump_query"));
                }
            }
            const time = message.querySelector(".message-time");
            const stamp = pair.shown.prompt.version_created_at || pair.shown.prompt.created_at;
            if (time && stamp && time.getAttribute("datetime") !== stamp) {
                time.setAttribute("datetime", stamp);
                formatTimestampElement(time);
            }
            ui.edit.hidden = id !== snapshot.answer_id;
            ui.edit.disabled = locked || Boolean(snapshot.active);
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
                remove = button("Delete", () => removeExchange(null, pid), "Delete failed prompt");
                remove.className = "delete-failed-prompt";
                userActions(message, remove);
            }
            remove.disabled = locked;
        }
        if (editor) {
            const active = snapshot.active;
            editor.input.disabled = busy;
            editor.cancel.disabled = busy;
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

    async function api(url, payload) {
        const headers = {"X-CSRF-Token": chatPageConfig.csrfToken};
        const options = {headers, cache: "no-store"};
        if (payload !== undefined) {
            headers["Content-Type"] = "application/json";
            options.method = "POST";
            options.body = JSON.stringify(payload);
        }
        const response = await fetch(url, options);
        const data = await response.json();
        return {ok: response.ok, data};
    }

    function showStatus(text = "") {
        const active = snapshot?.active;
        const isHere = active?.conversation_id === conversationIdInput.value;
        const recent = snapshot?.recent?.state;
        const stateText = active?.state === "running"
            ? (active.edit_prompt ? "An edited prompt is being sent." : "A response is being regenerated.")
            : active?.state === "unknown"
                ? "The result is unclear. Check saved status before trying again."
                : recent === "failed" ? "Generation failed. Your saved exchange is unchanged." : "";
        const retryTime = active?.state === "unknown" && isHere && !active.can_retry
            ? " If unresolved, check again after " + new Date(active.retry_after).toLocaleTimeString() + "." : "";
        const textToShow = text || (busy ? "Working on the generation request…" : stateText + retryTime);
        note.textContent = textToShow;
        banner.hidden = !textToShow;
        check.disabled = busy;
        recover.hidden = !(isHere && active?.can_retry);
        recover.disabled = busy;
        recover.textContent = active?.edit_prompt ? "Retry edit" : "Retry regeneration";
        recover.setAttribute("aria-label", recover.textContent);
        other.hidden = !active || isHere;
        if (!other.hidden) other.href = "/conversation/" + encodeURIComponent(active.conversation_id);
        if (!banner.hidden) chat.append(banner);
    }

    function display(message, version) {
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
        message.querySelector(".ai-model-line")?.remove();
        if (version.ai_model_id) {
            const line = document.createElement("div");
            line.className = "ai-model-line";
            const label = document.createElement("span");
            label.className = "ai-model-label";
            label.textContent = chatPageConfig.modelCatalog[version.ai_model_id]?.label || version.ai_model_id;
            label.title = "API model version: " + (version.ai_model_version || "Not reported");
            line.append(label);
            if (version.ai_preferred_model_id && version.ai_preferred_model_id !== version.ai_model_id) {
                const fallback = document.createElement("span");
                fallback.className = "fallback-label";
                fallback.textContent = "Backup response";
                line.append(fallback);
            }
            response.before(line);
        }
    }

    function render() {
        if (!snapshot) return;
        const latest = snapshot.answer_id;
        if (latest && !document.getElementById("message-" + latest)) {
            for (const message of chat.querySelectorAll("[data-regeneration-prompt]")) {
                if (message.dataset.regenerationPrompt === snapshot.prompt_id) message.id = "message-" + latest;
            }
        }
        renderExchanges();
        for (const message of chat.querySelectorAll(".ai-message[id]")) {
            const id = message.id.slice("message-".length);
            const versions = currentExchange(id)?.shown.answers || snapshot.versions[id] || [];
            const eligible = id === latest;
            let ui = controls.get(message);
            if (!eligible && !versions.length) {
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
                const previous = button("‹", () => switchVersion(id, -1), "Previous response version");
                const next = button("›", () => switchVersion(id, 1), "Next response version");
                const regenerate = button("Regenerate", () => start());
                regenerate.className = "regenerate-response-button";
                bar.append(previous, count, next);
                message.querySelector(":scope > .ai-message-actions").append(regenerate, bar);
                ui = {bar, count, previous, next, regenerate};
                controls.set(message, ui);
            }
            const selected = versions.findIndex(row => row.selected);
            const index = !eligible && previews.has(id) ? previews.get(id) : selected;
            if (versions[index]) display(message, versions[index]);
            ui.count.textContent = versions.length ? (index + 1) + " / " + versions.length : "";
            ui.bar.hidden = versions.length < 2;
            const locked = busy || needsCheck || (eligible && snapshot.active?.conversation_id === conversationIdInput.value);
            ui.previous.setAttribute("aria-disabled", String(locked || index <= 0));
            ui.next.setAttribute("aria-disabled", String(locked || index >= versions.length - 1));
            ui.regenerate.hidden = !eligible;
            ui.regenerate.setAttribute("aria-disabled", String(busy || needsCheck || Boolean(snapshot.active)));
        }
    }

    async function refresh() {
        if (!conversationIdInput.value) return false;
        const ticket = ++revision;
        try {
            const {ok, data} = await api(endpoint() + (lastRequest ? "?request_id=" + encodeURIComponent(lastRequest) : ""));
            if (ticket !== revision) return false;
            if (!ok) {
                if (data.state !== "unavailable") showStatus(data.error || "Unable to check regeneration status.");
                return false;
            }
            const first = !snapshot;
            snapshot = data;
            needsCheck = false;
            if (editor?.request && editor.request === lastRequest && data.requested === "saved") clearEditor();
            render();
            if (first && !editor) {
                try {
                    const draft = JSON.parse(sessionStorage.getItem(editDraftKey()));
                    if (draft?.id === snapshot.answer_id &&
                        draft.revision === currentExchange(draft.id)?.selected.id && typeof draft.text === "string") {
                        openEditor(draft.id, draft.text, false);
                    } else if (draft) keepEditDraft();
                } catch (_) { /* Tab storage may be unavailable. */ }
            }
            showStatus();
            return true;
        } catch (_) {
            if (ticket === revision) showStatus("Unable to check regeneration status.");
            return false;
        }
    }

    async function switchVersion(id, step) {
        if (busy || needsCheck || isRequestInProgress) return;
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
        busy = true;
        needsCheck = true;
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
            const found = await refresh();
            if (found && url.endsWith("/edit") && snapshot?.requested === "saved") clearEditor();
            if (found && (snapshot?.requested === "saved" || url.endsWith("/selection"))) {
                document.dispatchEvent(new Event("tarvx-effective-history-changed"));
            }
            busy = false;
            render();
            showStatus();
            if (!found || (error && !snapshot?.active && snapshot?.recent?.state !== "saved")) showStatus(error || "Check saved status.");
        }
    }

    async function start(replace) {
        const id = snapshot?.answer_id;
        if (!id || busy || needsCheck || isRequestInProgress || outcomeUnknown || modelSaving || fallbackSaving || fallbackDirty) return;
        if (replace) {
            const active = snapshot.active;
            if (active?.id !== replace || !active.can_retry ||
                !await window.tarvxConfirm({
                    title: "Retry unresolved regeneration?",
                    message: "The earlier Gemini request may still be processing. Retrying may overlap with it and both requests may consume usage or quota.",
                    confirmLabel: "Retry regeneration"
                })) return;
            if (busy || isRequestInProgress || outcomeUnknown || modelSaving || fallbackSaving ||
                fallbackDirty || snapshot?.active?.id !== replace || snapshot.answer_id !== id) return;
        } else if (snapshot.active) {
            return;
        }
        await perform(endpoint(), {answer_id: id, request_id: crypto.randomUUID(),
            ...(currentExchange(id) ? {revision_id: currentExchange(id).selected.id} : {}),
            ...(replace ? {replace, acknowledged: true} : {})});
    }

    document.addEventListener("tarvx-chat-updated", refresh);
    window.addEventListener("focus", () => { if (!busy) refresh(); });
    refresh();
})();
