(() => {
    "use strict";
    const config = JSON.parse(document.getElementById("chat-page-config").textContent);
    const dialog = document.getElementById("walkthrough-dialog");
    const card = document.getElementById("walkthrough-card");
    const spotlight = document.getElementById("walkthrough-spotlight");
    const title = document.getElementById("walkthrough-title");
    const text = document.getElementById("walkthrough-text");
    const progress = document.getElementById("walkthrough-progress");
    const actions = document.getElementById("walkthrough-actions");
    const errorText = document.getElementById("walkthrough-error");
    const feedback = document.getElementById("walkthrough-feedback");
    const sidebar = document.getElementById("conversation-sidebar");
    const toggle = document.getElementById("sidebar-toggle");
    const scrollList = document.querySelector(".conversation-list");
    const steps = (window.tarvxTourSteps || []).filter(step => step && step.title && step.text && step.target);
    const launch = document.getElementById("guided-tour-launcher");
    const parameters = new URLSearchParams(location.search);
    const manual = parameters.get("tour") === "1";
    if (parameters.has("tour")) {
        parameters.delete("tour");
        history.replaceState(history.state, "", location.pathname + (parameters.size ? "?" + parameters : "") + location.hash);
    }
    let mode = null;
    let previousMode = null;
    let index = 0;
    let original = null;
    let invoker = null;
    let working = false;
    let warning = "";
    let automatic = false;
    let frame = null;
    let controller = null;
    let departed = false;

    function busyChat() {
        return isRequestInProgress || outcomeUnknown || modelSaving || fallbackSaving || fallbackDirty ||
            Boolean(document.querySelector('.exchange-editor, .recovery-notice, .regeneration-status:not([hidden])')) ||
            window.tarvxConversationSendGuard?.blocked(conversationIdInput.value);
    }
    function notify(message) {
        document.getElementById("walkthrough-feedback-text").textContent = message;
        feedback.hidden = !message;
    }
    async function status(action) {
        controller?.abort();
        const operation = new AbortController();
        controller = operation;
        const timer = setTimeout(() => operation.abort(), 8000);
        try {
            const response = await fetch(config.tourEndpoint, {
                method: action ? "POST" : "GET", credentials: "same-origin", cache: "no-store",
                signal: operation.signal,
                headers: {"Content-Type": "application/json", "X-CSRF-Token": config.csrfToken},
                ...(action ? {body: JSON.stringify({action})} : {})
            });
            const data = await response.json();
            if (!response.ok) {
                const error = Error("Tour progress could not be confirmed.");
                error.status = response.status;
                throw error;
            }
            return data;
        } finally {
            clearTimeout(timer);
            if (controller === operation) controller = null;
        }
    }
    async function save(action) {
        working = true;
        actions.querySelectorAll("button").forEach(button => { button.disabled = true; });
        card.setAttribute("aria-busy", "true");
        try {
            if (!config.tour.ready) throw Error("Tour progress is unavailable until the guided-tour migration is applied.");
            await status(action);
            return true;
        } catch (error) {
            warning = error.status === 401
                ? "Your session expired. Log in again to save tour progress. You can close this tour."
                : config.tour.ready
                ? "Tour progress could not be confirmed. You can continue chatting and reopen the tour from Help & About."
                : "Tour progress is unavailable until migrations/20261113180926_first_time_walkthrough.sql is applied. You can still explore and keep using chat.";
            return false;
        } finally {
            working = false;
            card.removeAttribute("aria-busy");
            actions.querySelectorAll("button").forEach(button => { button.disabled = false; });
        }
    }
    function rememberLayout() {
        original = {
            open: document.body.classList.contains("sidebar-open"),
            collapsed: document.body.classList.contains("sidebar-collapsed"),
            scroll: scrollList?.scrollTop || 0,
            x: window.scrollX, y: window.scrollY
        };
    }
    function showSidebar(wanted) {
        const mobile = matchMedia("(max-width: 700px)").matches;
        const open = mobile ? document.body.classList.contains("sidebar-open") : !document.body.classList.contains("sidebar-collapsed");
        const desired = wanted || (!mobile && !original.collapsed);
        if (open !== desired) toggle.click();
    }
    function stop() {
        mode = null;
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        if (dialog.open) dialog.close();
        spotlight.hidden = true;
        if (original) {
            document.body.classList.toggle("sidebar-open", original.open);
            document.body.classList.toggle("sidebar-collapsed", original.collapsed);
            updateSidebarState();
            if (scrollList) scrollList.scrollTop = original.scroll;
            window.scrollTo(original.x, original.y);
        }
        if (!departed) {
            const visible = invoker?.isConnected && invoker.getClientRects().length &&
                invoker.matches('button, a[href], input, select, textarea, [tabindex]') &&
                !invoker.matches(':disabled') && !invoker.closest('dialog:not([open]), [inert]');
            (visible ? invoker : document.getElementById("prompt-input")).focus({preventScroll: true});
            notify(warning);
        }
        original = null;
    }
    function button(label, action, primary = false) {
        const node = document.createElement("button");
        node.type = "button";
        node.textContent = label;
        if (primary) node.dataset.primary = "";
        node.addEventListener("click", () => { if (!working) action(); });
        actions.append(node);
        return node;
    }
    function center() {
        const width = visualViewport?.width || innerWidth;
        const height = visualViewport?.height || innerHeight;
        card.style.left = Math.max(12, (width - card.offsetWidth) / 2) + "px";
        card.style.top = Math.max(12, (height - card.offsetHeight) / 2) + "px";
    }
    function position() {
        if (!mode) return;
        if (mode !== "step") { center(); return; }
        showSidebar(!!steps[index].sidebar);
        const target = document.querySelector(steps[index].target);
        const visible = target && target.getClientRects().length && !target.closest('[hidden], [inert]') &&
            getComputedStyle(target).visibility !== "hidden";
        if (!visible) {
            spotlight.hidden = true;
            dialog.style.background = "rgb(0 0 0 / .65)";
            text.textContent = steps[index].text + " This control isn't visible in the current layout.";
            center();
            return;
        }
        dialog.style.background = "";
        text.textContent = steps[index].text;
        const rect = target.getBoundingClientRect();
        const width = visualViewport?.width || innerWidth;
        const height = visualViewport?.height || innerHeight;
        const left = Math.max(2, rect.left - 4);
        const top = Math.max(2, rect.top - 4);
        spotlight.hidden = false;
        Object.assign(spotlight.style, {left: left + "px", top: top + "px",
            width: Math.max(0, Math.min(width - left - 2, rect.right - left + 4)) + "px",
            height: Math.max(0, Math.min(height - top - 2, rect.bottom - top + 4)) + "px"});
        const beside = rect.right + 12 + card.offsetWidth <= width - 12;
        const below = rect.bottom + 12;
        const above = rect.top - card.offsetHeight - 12;
        const cardLeft = beside ? rect.right + 12 : rect.left;
        let cardTop = (rect.top + rect.bottom - card.offsetHeight) / 2;
        if (!beside) {
            cardTop = below + card.offsetHeight <= height - 12 ? below
                : above >= 12 ? above : (height - card.offsetHeight) / 2;
        }
        card.style.left = Math.max(12, Math.min(width - card.offsetWidth - 12, cardLeft)) + "px";
        card.style.top = Math.max(12, Math.min(height - card.offsetHeight - 12, cardTop)) + "px";
    }
    function schedulePosition() {
        if (!mode || frame !== null) return;
        frame = requestAnimationFrame(() => { frame = null; position(); });
    }
    function confirmSkip() {
        if (!mode || working) return;
        previousMode = mode;
        mode = "confirm";
        render();
    }
    async function begin() {
        if (working) return;
        await save("start");
        if (departed) return;
        mode = "step";
        index = 0;
        render();
    }
    function render() {
        dialog.dataset.mode = mode;
        dialog.style.background = "";
        spotlight.hidden = true;
        actions.replaceChildren();
        errorText.textContent = warning;
        progress.textContent = mode === "step" ? "Step " + (index + 1) + " of " + steps.length : "";
        if (mode === "invite") {
            title.textContent = "Welcome to TARVX";
            text.textContent = "Would you like a guided tour of TARVX's features?";
            button("Start Tour", begin, true);
            button("Skip", confirmSkip);
        } else if (mode === "confirm") {
            title.textContent = "Skip the guided tour?";
            text.textContent = "Proceed with Skip stops the automatic walkthrough for this account. You can reopen it any time from Help & About or Profile.";
            button("Cancel", () => { mode = previousMode; render(); actions.lastElementChild.focus(); }, true);
            button("Proceed with Skip", async () => { await save("skip"); stop(); });
        } else {
            title.textContent = steps[index].title;
            text.textContent = steps[index].text;
            if (index > 0) button("Back", () => { index--; render(); });
            button(index === steps.length - 1 ? "Done" : "Next", async () => {
                if (index === steps.length - 1) { await save("complete"); stop(); }
                else { index++; render(); }
            }, true);
            button("Skip", confirmSkip);
            showSidebar(!!steps[index].sidebar);
            const target = document.querySelector(steps[index].target);
            target?.scrollIntoView({block: "nearest", inline: "nearest", behavior: "instant"});
        }
        position();
        card.focus({preventScroll: true});
    }
    async function open(manualLaunch) {
        if (mode || !steps.length || busyChat() || document.querySelector("dialog[open]")) return;
        if (!manualLaunch && (conversationIdInput.value || promptInput.value)) return;
        if (!manualLaunch) {
            try {
                const latest = await status();
                if (!latest.ready || latest.status !== "pending" || departed || busyChat() || promptInput.value) return;
            } catch (_) { return; } // Invitation can wait; chat remains available.
        }
        if (document.querySelector("dialog[open]") || departed) return;
        invoker = document.activeElement;
        automatic = !manualLaunch;
        warning = "";
        rememberLayout();
        mode = "invite";
        dialog.showModal();
        render();
        if (manualLaunch) await begin();
    }
    document.getElementById("walkthrough-feedback-dismiss").addEventListener("click", () => {
        notify("");
        document.getElementById("prompt-input").focus({preventScroll: true});
    });
    launch.addEventListener("click", () => {
        if (busyChat()) {
            document.getElementById("guided-tour-launch-feedback").textContent = "Finish or resolve the current message before starting the tour.";
            return;
        }
        document.getElementById("help-about-dialog").close();
        if (conversationIdInput.value) location.assign("/?tour=1");
        else open(true);
    });
    window.addEventListener("keydown", event => {
        if (!mode || event.isComposing) return;
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (working || event.repeat) return;
            if (mode === "confirm") { mode = previousMode; render(); }
            else confirmSkip();
        }
    }, true);
    dialog.addEventListener("cancel", event => { event.preventDefault(); if (mode !== "confirm") confirmSkip(); });
    dialog.addEventListener("click", event => { if (event.target === dialog && mode !== "confirm") confirmSkip(); });
    window.addEventListener("resize", schedulePosition);
    window.addEventListener("scroll", schedulePosition, true);
    visualViewport?.addEventListener("resize", schedulePosition);
    window.addEventListener("focus", async () => {
        if (mode !== "invite" || !automatic || working || controller) return;
        try { if ((await status()).status !== "pending" && mode === "invite" && !working) stop(); } catch (_) {}
    });
    window.addEventListener("pagehide", () => { departed = true; controller?.abort(); stop(); });
    window.addEventListener("pageshow", event => { if (event.persisted) { departed = false; stop(); } });
    if (manual) open(true);
    else if (config.tour?.ready && config.tour.status === "pending") open(false);
})();
