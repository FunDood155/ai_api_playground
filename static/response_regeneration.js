(() => {
    "use strict";

    const banner = document.createElement("div");
    banner.className = "regeneration-status";
    banner.hidden = true;
    const note = document.createElement("span");
    note.setAttribute("role", "status");
    const check = button("Check status", () => refresh());
    const recover = button("Retry regeneration", () => start(snapshot?.active?.id));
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
            ? "A response is being regenerated."
            : active?.state === "unknown"
                ? "The result is unclear. Check saved status before trying again."
                : recent === "failed" ? "Regeneration failed. Your saved answer is unchanged." : "";
        const retryTime = active?.state === "unknown" && isHere && !active.can_retry
            ? " If unresolved, check again after " + new Date(active.retry_after).toLocaleTimeString() + "." : "";
        const textToShow = text || (busy ? "Working on the regeneration request…" : stateText + retryTime);
        note.textContent = textToShow;
        banner.hidden = !textToShow;
        check.disabled = busy;
        recover.hidden = !(isHere && active?.can_retry);
        recover.disabled = busy;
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
        for (const message of chat.querySelectorAll(".ai-message[id]")) {
            const id = message.id.slice("message-".length);
            const versions = snapshot.versions[id] || [];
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
            ui.bar.hidden = !versions.length;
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
            snapshot = data;
            needsCheck = false;
            render();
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
        const versions = snapshot?.versions[id];
        if (!versions) return;
        const index = (previews.get(id) ?? versions.findIndex(row => row.selected)) + step;
        if (!versions[index]) return;
        if (id !== snapshot.answer_id) {
            previews.set(id, index);
            render();
            return;
        }
        await perform(endpoint() + "/selection", {answer_id: id, version_id: versions[index].version_id});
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
            ...(replace ? {replace, acknowledged: true} : {})});
    }

    document.addEventListener("tarvx-chat-updated", refresh);
    window.addEventListener("focus", () => { if (!busy) refresh(); });
    refresh();
})();
