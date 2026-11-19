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
    const counter = document.getElementById("walkthrough-counter");
    const meter = document.getElementById("walkthrough-meter");
    const preview = document.getElementById("walkthrough-preview");
    const copy = card.querySelector(".walkthrough-copy");
    const steps = window.tarvxTourSteps || [];
    meter.replaceChildren(...steps.map(() => document.createElement("li")));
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
    let invoker = null;
    let working = false;
    let warning = "";
    let automatic = false;
    let frame = null;
    let controller = null;
    let departed = false;

    function block(event) {
        event.preventDefault();
        event.stopImmediatePropagation();
    }

    // Native modality makes every real control inert. Capture the remaining
    // event paths (including synthetic clicks/submits) before app handlers.
    for (const name of ["click", "submit", "change", "input", "auxclick", "contextmenu", "pointerdown", "pointerup"]) {
        window.addEventListener(name, event => {
            if (mode && !card.contains(event.target)) block(event);
        }, true);
    }
    for (const name of ["wheel", "touchmove"]) {
        window.addEventListener(name, event => {
            if (mode && !copy.contains(event.target)) block(event);
        }, {capture:true, passive:false});
    }
    const sizes = new ResizeObserver(schedulePosition);
    sizes.observe(card);
    sizes.observe(document.querySelector(".container"));

    function busyChat() {
        return window.tarvxAutomationActive || document.querySelector(
                ".voice-input[data-phase]:not([data-phase=idle]):not([data-phase=preview]), #tools-sidebar:not([hidden]), #workspace-dialog:not([hidden])"
            ) ||
            isRequestInProgress || outcomeUnknown || modelSaving || fallbackSaving || window.tarvxToolsModels?.state().dirty ||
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
            if (!response.ok || typeof data?.ready !== "boolean" || ![null, "pending", "started", "skipped", "completed"].includes(data.status)) {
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
    function stop() {
        mode = null;
        window.tarvxTourActive = false;
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        if (dialog.open) dialog.close();
        spotlight.hidden = true;
        if (!departed && !document.hidden) {
            const visible = invoker?.isConnected && invoker.getClientRects().length &&
                invoker.matches('button, a[href], input, select, textarea, [tabindex]') &&
                !invoker.matches(':disabled') && !invoker.closest('dialog:not([open]), [inert]');
            (visible ? invoker : document.getElementById("prompt-input")).focus({preventScroll: true});
            notify(warning);
        }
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
    function position() {
        if (!dialog.open) return;
        const width = document.documentElement.clientWidth;
        const height = innerHeight;
        const stage = mode === "step" ? steps[index] : null;
        const target = stage?.target ? document.querySelector(stage.target) : null;
        const rect = target && target.getClientRects().length && !target.closest("[hidden], [inert]") &&
            getComputedStyle(target).visibility === "visible" ? target.getBoundingClientRect() : null;
        const clamp = (value, max) => Math.max(12, Math.min(max - 12, value));
        const cardWidth = card.offsetWidth;
        let point = null;
        if (rect && rect.left >= 0 && rect.top >= 0 && rect.right <= width && rect.bottom <= height) {
            // Require space around the entire control. If the viewport cannot fit
            // both, use the same centered preview we use for missing controls.
            const h = card.offsetHeight;
            const x = clamp(rect.left, width - cardWidth);
            const y = clamp((rect.top + rect.bottom - h) / 2, height - h);
            const gap = 14;
            if (rect.top - gap - h >= 12) point = [x, rect.top - gap - h];
            else if (rect.bottom + gap + h <= height - 12) point = [x, rect.bottom + gap];
            else if (rect.right + gap + cardWidth <= width - 12) point = [rect.right + gap, y];
            else if (rect.left - gap - cardWidth >= 12) point = [rect.left - gap - cardWidth, y];
        }
        spotlight.hidden = !point;
        dialog.classList.toggle("has-spotlight", Boolean(point));
        if (point) {
            Object.assign(spotlight.style, {
                left: Math.max(0, rect.left - 4) + "px",
                top: Math.max(0, rect.top - 4) + "px",
                width: Math.min(width - rect.left, rect.width + 8) + "px",
                height: Math.min(height - rect.top, rect.height + 8) + "px"
            });
        }
        const [left, top] = point || [clamp((width - cardWidth) / 2, width - cardWidth),
            clamp((height - card.offsetHeight) / 2, height - card.offsetHeight)];
        card.style.left = left + "px";
        card.style.top = top + "px";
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
        if (departed || !mode) return;
        mode = "step";
        index = 0;
        render();
    }
    function render() {
        dialog.dataset.mode = mode;
        if (!dialog.open) dialog.showModal();
        actions.replaceChildren();
        errorText.textContent = warning;
        const stage = mode === "step" ? steps[index] : null;
        document.getElementById("walkthrough-brand").textContent = mode === "invite" ? "Welcome to TARVX" : "Discover TARVX";
        counter.hidden = meter.hidden = !stage;
        preview.hidden = !stage?.preview?.length;
        progress.textContent = stage ? "Step " + (index + 1) + " of " + steps.length : "";
        if (stage) {
            const padded = number => String(number).padStart(2, "0");
            counter.textContent = padded(index + 1) + " / " + padded(steps.length);
            Array.from(meter.children).forEach((segment, step) => { segment.dataset.reached = String(step <= index); });
            title.textContent = stage.title;
            text.textContent = stage.text;
            const flow = preview.querySelector("ul");
            flow.replaceChildren();
            for (const label of stage.preview || []) {
                const item = document.createElement("li");
                item.textContent = label;
                flow.append(item);
            }
            if (index > 0) button("Back", () => { index--; render(); });
            button(index === steps.length - 1 ? "Done" : "Next", async () => {
                if (index === steps.length - 1) { if (!warning) await save("complete"); stop(); }
                else { index++; render(); }
            }, true);
            button("Skip tour", confirmSkip);
        } else if (mode === "invite") {
            title.textContent = "Make AI work your way.";
            text.textContent = "Discover smarter prompting, automation, memory and flexible AI models in one workspace. You can skip anytime and revisit the tour later.";
            button("Explore TARVX", begin, true);
            button("Skip for now", confirmSkip);
        } else {
            title.textContent = "Skip the guided tour?";
            text.textContent = "Proceed with Skip stops the automatic walkthrough for this account. You can reopen it from Help & About or the Dashboard Profile.";
            button("Cancel", () => { mode = previousMode; render(); actions.lastElementChild.focus(); }, true);
            button("Proceed with Skip", async () => { if (!warning) await save("skip"); stop(); });
        }
        copy.scrollTop = 0;
        position();
        if (mode === "confirm") actions.firstElementChild.focus({preventScroll:true});
        else card.focus({preventScroll:true});
    }
    async function open(manualLaunch) {
        if (mode || working || document.hidden || !steps.length || busyChat() || document.querySelector("dialog[open]")) return;
        if (!manualLaunch && (conversationIdInput.value || promptInput.value)) return;
        if (!manualLaunch) {
            try {
                const latest = await status();
                if (!latest.ready || latest.status !== "pending" || departed || busyChat() || conversationIdInput.value || promptInput.value) return;
            } catch (_) { return; } // Invitation can wait; chat remains available.
        }
        if (mode || document.querySelector("dialog[open]") || document.hidden || departed) return;
        invoker = document.activeElement;
        automatic = !manualLaunch;
        warning = "";
        window.tarvxTourActive = true;
        if (manualLaunch) {
            // Reserve the launch during the Start write without rendering an invitation.
            mode = "starting";
            await begin();
        } else {
            mode = "invite";
            render();
        }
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
            block(event);
            if (working || event.repeat) return;
            if (mode === "confirm") { mode = previousMode; render(); }
            else confirmSkip();
            return;
        }
        if (event.altKey || ((event.ctrlKey || event.metaKey) && event.key === "Enter")) { block(event);return; }
        if (!card.contains(event.target)) { block(event);return; }
        if (event.key === "Tab") {
            block(event);
            const available = Array.from(actions.querySelectorAll("button:not(:disabled)"));
            if (copy.scrollHeight > copy.clientHeight) available.unshift(copy);
            const current = available.indexOf(document.activeElement);
            const next = event.shiftKey ? (current <= 0 ? available.length - 1 : current - 1) : (current + 1) % available.length;
            (available[next] || card).focus({preventScroll:true});
        }
    }, true);
    dialog.addEventListener("cancel", event => { event.preventDefault(); if (mode !== "confirm") confirmSkip(); });
    dialog.addEventListener("click", event => event.stopPropagation());
    window.addEventListener("resize", schedulePosition);
    window.addEventListener("scroll", schedulePosition, true);
    visualViewport?.addEventListener("resize", schedulePosition);
    window.addEventListener("focus", async () => {
        if (mode !== "invite" || !automatic || working || controller) return;
        try { if ((await status()).status !== "pending" && mode === "invite" && !working) stop(); } catch (_) {}
    });
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) return;
        controller?.abort();
        if (mode) stop();
    });
    window.addEventListener("pagehide", () => { departed = true; controller?.abort(); stop(); });
    window.addEventListener("pageshow", event => { if (event.persisted) { departed = false; stop(); } });
    if (manual) open(true);
    else if (config.tour?.ready && config.tour.status === "pending") open(false);
})();
