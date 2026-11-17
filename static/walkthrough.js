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

    const search = document.getElementById("conversation-search");
    const composer = document.getElementById("prompt-input");
    const model = document.getElementById("model-selector");
    const fallback = document.getElementById("fallback-settings");
    const fallbackToggle = document.getElementById("tools-toggle");
    const account = document.getElementById("account-trigger");
    const menu = document.getElementById("account-menu");
    const accessState = new Map();
    let stepState = null;
    let stepIndex = -1;
    let adjustingLayout = false;
    const interactionTargets = {
        scroll: () => [scrollList],
        "new-chat": () => [document.querySelector(".new-chat")],
        search: () => [search],
        composer: () => [composer, document.getElementById("send-button")],
        model: () => [model],
        tools: () => [fallbackToggle],
        fallback: () => [fallbackToggle, ...fallback.querySelectorAll("select")],
        account: () => [account]
    };
    function interaction() { return steps[index]?.interaction; }
    function targets() { return (interactionTargets[interaction()]?.() || []).filter(Boolean); }
    function readRegions() {
        if (interaction() === "scroll" || interaction() === "search") return [scrollList];
        if (interaction() === "fallback" && fallback.open) return [fallback];
        if (interaction() === "account" && !menu.hidden) return [menu];
        return [];
    }
    function rememberAccess(node) {
        if (!accessState.has(node)) accessState.set(node, {
            inert: node.inert, tabindex: node.getAttribute("tabindex"), disabled: node.getAttribute("aria-disabled"),
            label: node.getAttribute("aria-label"), role: node.getAttribute("role")
        });
    }
    function restoreAttribute(node, name, value) {
        if (value === null) node.removeAttribute(name);
        else node.setAttribute(name, value);
    }
    function clearAccess() {
        for (const [node, saved] of accessState) {
            node.inert = saved.inert;
            restoreAttribute(node, "tabindex", saved.tabindex);
            restoreAttribute(node, "aria-disabled", saved.disabled);
            restoreAttribute(node, "aria-label", saved.label);
            restoreAttribute(node, "role", saved.role);
        }
        accessState.clear();
    }
    function updateAccess() {
        clearAccess();
        if (mode !== "step") return;
        const active = targets();
        const regions = readRegions();
        const keep = [dialog, ...active, ...regions];
        function protect(node) {
            if (node === dialog || active.includes(node)) {
                if (node === scrollList) {
                    rememberAccess(node);node.tabIndex = 0;
                    node.setAttribute("role", "region");node.setAttribute("aria-label", "Conversation list — tour preview");
                }
                if (node !== scrollList) return;
            }
            if (regions.includes(node)) {
                for (const control of node.querySelectorAll('a, button, input, select, textarea, [tabindex]')) {
                    if (active.includes(control)) continue;
                    rememberAccess(control);control.tabIndex = -1;control.setAttribute("aria-disabled", "true");
                }
                return;
            }
            if (keep.some(target => node.contains(target))) {
                Array.from(node.children).forEach(protect);
            } else {
                rememberAccess(node);node.inert = true;
            }
        }
        Array.from(document.body.children).forEach(protect);
    }
    function cleanStep() {
        clearAccess();
        if (!stepState) return;
        if (stepState.kind === "search") {
            scrollList.classList.remove("tour-search-results");
            search.value = stepState.query;
            searchRole = stepState.role;
            updateSearchRoleButtons();
            updateConversationSearch(true);
            scrollList.scrollTop = stepState.scroll;
        }
        if (stepState.kind === "model") model.value = stepState.model;
        if (stepState.kind === "fallback") {
            fallback.querySelectorAll("select").forEach((select, number) => { select.value = stepState.values[number]; });
            setFallbackControls();
            setFallbackPanelOpen(stepState.open);
            if(!stepState.open)window.tarvxTools?.close(false);
            fallback.classList.remove("tour-inspection-panel");
            scheduleComposerAlignment();
        }
        if (stepState.kind === "account") {
            menu.hidden = stepState.hidden;
            account.setAttribute("aria-expanded", String(!stepState.hidden));
        }
        stepState = null;stepIndex = -1;
    }
    function prepareStep() {
        if (stepIndex !== index) {
            cleanStep();
            stepIndex = index;
            stepState = {kind: interaction()};
            if (interaction() === "search") {
                Object.assign(stepState, {query:search.value, role:searchRole, scroll:scrollList.scrollTop});
                scrollList.classList.add("tour-search-results");
            }
            if (interaction() === "model") stepState.model = model.value;
            if (interaction() === "fallback") {
                Object.assign(stepState, {values:Array.from(fallback.querySelectorAll("select"), select => select.value), open:fallback.open});
                fallback.classList.add("tour-inspection-panel");
            }
            if (interaction() === "account") stepState.hidden = menu.hidden;
        }
    }
    function block(event) { event.preventDefault();event.stopImmediatePropagation(); }
    function onTarget(node) { return targets().some(target => target === node || target.contains(node)); }
    function visible(node) {
        return node.getClientRects().length && !node.closest('[hidden], [inert]') && !node.matches(':disabled');
    }
    function focusTargets() {
        return [...targets(), ...actions.querySelectorAll("button")].filter(visible);
    }
    function guardClick(event) {
        if (!mode || adjustingLayout || card.contains(event.target)) return;
        if (mode !== "step" || working || !onTarget(event.target)) { block(event);return; }
        const kind = interaction();
        if(kind === "tools"){block(event);errorText.textContent="Models & Fallback is in Tools. Close this preview to review and save global settings.";}
        if (kind === "scroll") { block(event);scrollList.focus({preventScroll:true}); }
        if (kind === "new-chat" || (kind === "composer" && event.target.closest("#send-button"))) {
            block(event);errorText.textContent = warning || "Tour preview only. Your draft is kept and chat actions resume when you leave the tour.";
        }
        if (kind === "fallback" && fallbackToggle.contains(event.target)) {
            block(event);setFallbackPanelOpen(!fallback.open);schedulePosition();
        }
        if (kind === "account") schedulePosition();
    }
    window.addEventListener("click", guardClick, true);
    window.addEventListener("submit", event => { if (mode) block(event); }, true);
    for (const name of ["pointerdown", "pointerup", "mousedown", "mouseup"]) {
        window.addEventListener(name, event => {
            if (!mode || adjustingLayout || card.contains(event.target)) return;
            if (mode !== "step" || working || !onTarget(event.target)) block(event);
        }, true);
    }
    for (const name of ["wheel", "touchstart", "touchmove"]) {
        window.addEventListener(name, event => {
            if (!mode || card.contains(event.target)) return;
            const scrollable = mode === "step" && [...targets(), ...readRegions()].some(node => node.contains(event.target));
            if (!scrollable || working) block(event);
        }, {capture:true, passive:false});
    }
    for (const name of ["auxclick", "dragstart", "contextmenu"]) {
        window.addEventListener(name, event => {
            if (mode && !card.contains(event.target) && !event.target.matches("input, textarea")) block(event);
        }, true);
    }
    for (const name of ["input", "change"]) {
        window.addEventListener(name, event => {
            if (!mode || adjustingLayout || card.contains(event.target)) return;
            if (mode !== "step" || working || !onTarget(event.target)) { block(event);return; }
            if (interaction() === "model" || interaction() === "fallback") {
                block(event);
                if (interaction() === "fallback") setFallbackControls();
                schedulePosition();
            }
        }, true);
    }
    window.addEventListener("focusin", event => {
        if (mode === "step" && !adjustingLayout && !card.contains(event.target) && !targets().includes(event.target)) {
            event.stopImmediatePropagation();card.focus({preventScroll:true});
        } else if (mode === "step") schedulePosition();
    }, true);
    const changes = new MutationObserver(schedulePosition);
    changes.observe(document.querySelector(".container"), {childList:true, subtree:true});
    const sizes = new ResizeObserver(schedulePosition);
    [card, sidebar, scrollList, document.querySelector(".chat-main")].forEach(node => sizes.observe(node));
    sidebar.addEventListener("transitionend", schedulePosition);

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
            menuHidden: menu.hidden,
            x: window.scrollX, y: window.scrollY
        };
    }
    function showSidebar(wanted) {
        const mobile = matchMedia("(max-width: 700px)").matches;
        const open = mobile ? document.body.classList.contains("sidebar-open") : !document.body.classList.contains("sidebar-collapsed");
        const desired = wanted || (!mobile && !original.collapsed);
        if (open !== desired) {
            adjustingLayout = true;
            try { toggle.click(); } finally { adjustingLayout = false; }
        }
    }
    function stop() {
        mode = null;
        cleanStep();
        window.tarvxTourActive = false;
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        if (dialog.open) dialog.close();
        spotlight.hidden = true;
        if (original) {
            document.body.classList.toggle("sidebar-open", original.open);
            document.body.classList.toggle("sidebar-collapsed", original.collapsed);
            updateSidebarState();
            menu.hidden = original.menuHidden;
            account.setAttribute("aria-expanded", String(!original.menuHidden));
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
        card.style.maxHeight = "";
        if (mode !== "step") { center(); return; }
        clearAccess();
        showSidebar(!!steps[index].sidebar);
        updateAccess();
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
        let rect = target.getBoundingClientRect();
        if (interaction() === "search") {
            // Reveal only the visible result content, including async previews or
            // empty-state feedback. The list keeps its own clipped scrolling area.
            const listBox = scrollList.getBoundingClientRect();
            let bottom = listBox.top;
            for (const result of scrollList.querySelectorAll(".conversation-item, #search-empty, .conversation-list-note")) {
                if (result.closest("[hidden]") || !result.getClientRects().length) continue;
                const box = result.getBoundingClientRect();
                if (box.bottom > listBox.top && box.top < listBox.bottom) bottom = Math.max(bottom, Math.min(box.bottom, listBox.bottom));
            }
            if (bottom > listBox.top) rect = {
                left:Math.min(rect.left, listBox.left), right:Math.max(rect.right, listBox.right),
                top:rect.top, bottom:Math.max(rect.bottom, bottom)
            };
        }
        const exposedPanel = interaction() === "account" && !menu.hidden ? menu
            : interaction() === "fallback" && fallback.open ? fallback : null;
        if (exposedPanel) {
            const box = exposedPanel.getBoundingClientRect();
            rect = {left:Math.min(rect.left, box.left), right:Math.max(rect.right, box.right),
                top:Math.min(rect.top, box.top), bottom:Math.max(rect.bottom, box.bottom)};
        }
        const width = visualViewport?.width || innerWidth;
        const height = visualViewport?.height || innerHeight;
        const left = Math.max(2, rect.left - 4);
        const top = Math.max(2, rect.top - 4);
        spotlight.hidden = false;
        Object.assign(spotlight.style, {left: left + "px", top: top + "px",
            width: Math.max(0, Math.min(width - left - 2, rect.right - left + 4)) + "px",
            height: Math.max(0, Math.min(height - top - 2, rect.bottom - top + 4)) + "px"});
        let anchor = rect;
        if (interaction() === "composer") anchor = composer.getBoundingClientRect();
        if (interaction() === "fallback" && fallback.open) {
            const field = targets().includes(document.activeElement) && document.activeElement.matches("select")
                ? document.activeElement : fallback.querySelector("select");
            anchor = field.getBoundingClientRect();
        }
        if (interaction() === "account" && height < 480) anchor = account.getBoundingClientRect();
        const beside = rect.right + 12 + card.offsetWidth <= width - 12;
        const available = Math.max(anchor.top - 24, height - anchor.bottom - 24);
        if (!beside && available >= 120 && available < card.offsetHeight) card.style.maxHeight = available + "px";
        if (!beside && available < 120 && interaction() === "composer" && !stepState.adjustedForSpace) {
            stepState.adjustedForSpace = true;
            composer.scrollIntoView({block:"start", behavior:"instant"});schedulePosition();return;
        }
        const below = anchor.bottom + 12;
        const above = anchor.top - card.offsetHeight - 12;
        const cardLeft = beside ? rect.right + 12 : anchor.left;
        let cardTop = (anchor.top + anchor.bottom - card.offsetHeight) / 2;
        if (!beside) {
            cardTop = below + card.offsetHeight <= height - 12 ? below
                : above >= 12 ? above : (height - card.offsetHeight) / 2;
        }
        if (interaction() === "scroll" && height < 480) cardTop = 12;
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
        clearAccess();
        if (mode === "step") prepareStep();
        // Native modality is reserved for invitation/confirmation. Active steps
        // protect other branches with inert and a step-specific input policy.
        if (dialog.open && (mode === "step") === dialog.matches(":modal")) dialog.close();
        if (!dialog.open) {
            if (mode === "step") dialog.show();
            else dialog.showModal();
        }
        dialog.dataset.mode = mode;
        dialog.setAttribute("aria-modal", String(mode !== "step"));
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
            const toReveal = interaction() === "composer" ? composer : target;
            toReveal?.scrollIntoView({block: "nearest", inline: "nearest", behavior: "instant"});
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
        window.tarvxTourActive = true;
        if (manualLaunch) {
            // Reserve the launch during the Start write without rendering an invitation.
            mode = "starting";
            await begin();
        } else {
            mode = "invite";
            dialog.showModal();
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
        if (mode !== "step") return;
        if (event.key === "Tab") {
            block(event);
            const available = focusTargets();
            const current = available.indexOf(document.activeElement);
            const next = event.shiftKey ? (current <= 0 ? available.length - 1 : current - 1) : (current + 1) % available.length;
            (available[next] || card).focus({preventScroll:true});
            return;
        }
        if (!card.contains(event.target) && (working || !targets().includes(event.target))) { block(event);return; }
        if (event.key === "Enter" && (event.target === search || (event.target === composer && !event.shiftKey))) block(event);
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
    window.addEventListener("pagehide", () => { departed = true; controller?.abort(); stop(); });
    window.addEventListener("pageshow", event => { if (event.persisted) { departed = false; stop(); } });
    if (manual) open(true);
    else if (config.tour?.ready && config.tour.status === "pending") open(false);
})();
