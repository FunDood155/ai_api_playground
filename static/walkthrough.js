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
    const demo = document.getElementById("walkthrough-demo");
    const toolsHost = document.getElementById("walkthrough-tools");
    const sectionIds = {
        models: "fallback-settings",
        quick: "tools-quick-section",
        repeat: "tools-auto-section",
        exports: "export-menu",
        shortcuts: "keyboard-shortcuts-guide"
    };
    const controls = new Set();
    const restore = [];
    const summaryActions = new Map();
    let cancelDemo;
    // Assistant destinations are rendered only when the deployment enables them.
    const assistantAvailable = Boolean(document.getElementById("sidebar-today") &&
        document.getElementById("sidebar-tasks"));
    const steps = (window.tarvxTourSteps || []).filter(stage =>
        !stage.assistantOnly || (assistantAvailable && document.querySelector(stage.target)));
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

    function permitted(target) {
        const control = target instanceof Element && target.closest("button, input, select, summary, option");
        return controls.has(control?.closest("select") || control);
    }

    // The app stays outside a native modal. Even the live drawer's business
    // controls are inert. Use object identity for the remaining exact controls.
    const interactions = ["click", "change", "input", "pointerdown", "pointerup", "mousedown", "mouseup"];
    for (const name of interactions) {
        window.addEventListener(name, event => {
            if (!mode) return;
            if (name === "click" && summaryActions.has(event.target.closest?.("summary"))) {
                block(event);
                if (!working) summaryActions.get(event.target.closest("summary"))();
                return;
            }
            const scrolling = /^(pointer|mouse)/.test(name) &&
                (event.target === copy || event.target === toolsHost.firstElementChild);
            if (working || (!scrolling && !permitted(event.target))) block(event);
        }, true);
    }
    for (const name of ["submit", "reset", "auxclick", "contextmenu", "dragstart", "dragover", "drop"]) {
        window.addEventListener(name, event => { if (mode) block(event); }, true);
    }
    for (const name of ["wheel", "touchstart", "touchmove"]) {
        window.addEventListener(name, event => {
            if (mode && !copy.contains(event.target) && !toolsHost.contains(event.target) && !permitted(event.target)) block(event);
        }, {capture:true, passive:false});
    }
    for (const name of [...interactions, "keydown", "keyup", "wheel", "touchstart", "touchmove"]) {
        dialog.addEventListener(name, event => event.stopPropagation());
    }
    window.addEventListener("focusin", event => {
        if (mode && dialog.open && event.target !== card && event.target !== copy &&
            event.target !== toolsHost.firstElementChild && !permitted(event.target)) {
            event.stopImmediatePropagation();
            card.focus({preventScroll:true});
        }
    }, true);

    function register(root) {
        root.querySelectorAll("button, input, select").forEach(node => controls.add(node));
    }
    function clearStep() {
        while (restore.length) restore.pop()();
        demo.replaceChildren();
        cancelDemo = undefined;
        controls.clear();
        summaryActions.clear();
        dialog.classList.remove("has-tools");
    }
    function reveal(stage) {
        if (!stage?.reveal) return;
        const sidebar = document.getElementById("conversation-sidebar");
        if (!sidebar) return;
        const menu = document.getElementById("account-menu");
        const scroll = sidebar.querySelector(".conversation-list");
        const saved = {sidebar:sidebar.scrollTop, list:scroll?.scrollTop, menu:menu?.hidden};
        sidebar.classList.add("walkthrough-reveal-sidebar");
        if (stage.reveal === "account" && menu) menu.hidden = false;
        restore.push(() => {
            sidebar.classList.remove("walkthrough-reveal-sidebar");
            if (menu) menu.hidden = saved.menu;
            sidebar.scrollTop = saved.sidebar;
            if (scroll) scroll.scrollTop = saved.list;
        });
    }

    function previewTools(stage) {
        if (window.tarvxTools?.canPreview?.() === false) return false;
        const drawer = document.getElementById("tools-sidebar");
        const sections = Object.entries(sectionIds).map(([kind,id]) => {
            const node = document.getElementById(id);
            return {kind, node, summary: node?.querySelector(":scope > summary")};
        });
        if (!drawer || sections.some(({node,summary}) => node?.parentElement !== drawer || !summary)) return false;

        const position = document.createComment("Tools preview position");
        drawer.before(position);
        const saved = {hidden:drawer.hidden, scroll:drawer.scrollTop, tabindex:drawer.getAttribute("tabindex")};
        const sectionState = sections.map(({node}) => [node, node.open, node.hidden]);
        const inert = new Map();
        const preventInteraction = node => { inert.set(node,node.inert); node.inert = true; };
        for (const child of drawer.children) {
            const section = sections.find(section => section.node === child);
            if (section) {
                for (const part of child.children) if (part !== section.summary) preventInteraction(part);
            } else preventInteraction(child);
        }
        toolsHost.append(drawer);
        toolsHost.hidden = drawer.hidden = false;
        drawer.tabIndex = 0;
        dialog.classList.add("has-tools");
        const panel = document.createElement("div");
        panel.className = "walkthrough-tool-demo";
        const allowed = stage.tools === "all" ? sections : sections.filter(s => s.kind === stage.tools);
        function inspect(section, open) {
            for (const item of sections) {
                item.node.open = item === section && open;
                item.node.classList.remove("walkthrough-show-models");
            }
            if (!open) { panel.remove(); return; }
            panel.querySelectorAll("button, input, select").forEach(node => controls.delete(node));
            panel.replaceChildren();
            section.node.append(panel);
            const note = document.createElement("p");
            note.className = "walkthrough-tool-note";
            note.textContent = "Preview — no changes saved";
            panel.append(note);
            window.tarvxWalkthroughPreview[section.kind]?.(panel);
            if (section.kind === "models") {
                const inspect = document.createElement("button");
                inspect.type = "button";
                inspect.textContent = "Show read-only model controls";
                inspect.setAttribute("aria-expanded","false");
                inspect.addEventListener("click", () => {
                    const show = section.node.classList.toggle("walkthrough-show-models");
                    inspect.setAttribute("aria-expanded", String(show));
                    inspect.textContent = show ? "Hide read-only model controls" : "Show read-only model controls";
                });
                panel.append(inspect);
            }
            register(panel);
        }
        sections.forEach(section => {
            section.node.hidden = !allowed.includes(section);
            if (!section.node.hidden) {
                controls.add(section.summary);
                summaryActions.set(section.summary, () => inspect(section,!section.node.open));
            }
        });
        inspect(allowed[0], true);
        drawer.scrollTop = 0;
        restore.push(() => {
            panel.remove();
            for (const [node,open,hidden] of sectionState) {
                node.open = open; node.hidden = hidden;
                node.classList.remove("walkthrough-show-models");
            }
            for (const [node,state] of inert) node.inert = state;
            position.replaceWith(drawer);
            drawer.hidden = saved.hidden;
            drawer.scrollTop = saved.scroll;
            if (saved.tabindex === null) drawer.removeAttribute("tabindex");
            else drawer.setAttribute("tabindex", saved.tabindex);
            toolsHost.hidden = true;
        });
        return true;
    }

    function renderDemo(stage) {
        reveal(stage);
        const reply = stage?.demo === "responses" && document.querySelector(stage.target);
        if (reply) {
            reply.classList.add("walkthrough-response-anchor");
            restore.push(() => reply.classList.remove("walkthrough-response-anchor"));
        }
        const tools = stage?.tools && previewTools(stage);
        const builder = window.tarvxWalkthroughPreview[stage?.demo];
        const showCardDemo = builder && (!tools || stage.demo === "navigation");
        preview.hidden = !(showCardDemo || (stage?.demo === "tools" && !tools));
        if (showCardDemo) {
            cancelDemo = builder(demo);
            register(demo);
        } else if (stage?.demo === "tools" && !tools) {
            for (const [kind,label] of Object.entries({
                models:"Models & Fallback", quick:"Quick Prompts", repeat:"Auto Repeat",
                exports:"Export Conversation", shortcuts:"Keyboard Shortcuts"
            })) {
                const toggle = document.createElement("button");
                toggle.type = "button";
                toggle.textContent = label;
                toggle.addEventListener("click", () => {
                    body.querySelectorAll("button, input, select").forEach(node => controls.delete(node));
                    body.replaceChildren();
                    if (kind === "shortcuts") body.textContent = "Alt + / opens the guide. Alt + M focuses the composer.";
                    else window.tarvxWalkthroughPreview[kind](body);
                    register(body);
                });
                demo.append(toggle);
            }
            const body = document.createElement("div");
            demo.append(body);
            register(demo);
        }
    }
    const sizes = new ResizeObserver(schedulePosition);
    sizes.observe(card);
    sizes.observe(document.querySelector(".container"));

    function busyChat() {
        return window.tarvxAutomationActive || document.querySelector(
                ".voice-input[data-phase]:not([data-phase=idle]):not([data-phase=preview]), #workspace-dialog:not([hidden])"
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
                : "Tour progress is unavailable until database/20261113180926_first_time_walkthrough.sql is applied. You can still explore and keep using chat.";
            return false;
        } finally {
            working = false;
            card.removeAttribute("aria-busy");
            actions.querySelectorAll("button").forEach(button => { button.disabled = false; });
        }
    }
    function stop() {
        clearStep();
        mode = null;
        window.tarvxTourActive = false;
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        if (dialog.open) dialog.close();
        spotlight.hidden = true;
        if (!departed && !document.hidden) {
            const visible = invoker?.isConnected && invoker.getClientRects().length &&
                invoker.matches('button, a[href], input, select, textarea, summary, [tabindex]') &&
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
        controls.add(node);
        return node;
    }
    function position() {
        if (!dialog.open) return;
        const width = document.documentElement.clientWidth;
        const height = innerHeight;
        const stage = mode === "step" ? steps[index] : null;
        const target = stage?.target ? document.querySelector(stage.target) : null;
        const rect = target && target.getClientRects().length && !target.closest("[hidden]") &&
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
        if (dialog.classList.contains("has-tools")) {
            const drawer = toolsHost.firstElementChild.getBoundingClientRect();
            if (width < 830 || height < 400) point = null;
            else if (rect && stage.demo !== "tools" && rect.right < drawer.left && rect.top >= 0 && rect.bottom <= height) {
                point = [12, 12];
                const h = card.offsetHeight;
                if (rect.top >= h + 26) point[1] = rect.top - h - 14;
                else if (rect.bottom + h + 26 <= height) point[1] = rect.bottom + 14;
                else point = null;
            } else point = null;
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
        const availableWidth = dialog.classList.contains("has-tools") && width >= 830 && height >= 400
            ? toolsHost.firstElementChild.getBoundingClientRect().left : width;
        const [left, top] = point || [clamp((availableWidth - cardWidth) / 2, availableWidth - cardWidth),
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
        clearStep();
        dialog.dataset.mode = mode;
        if (!dialog.open) dialog.showModal();
        actions.replaceChildren();
        errorText.textContent = warning;
        const stage = mode === "step" ? steps[index] : null;
        document.getElementById("walkthrough-brand").textContent = mode === "invite" ? "Welcome to TARVX" : "Discover TARVX";
        counter.hidden = meter.hidden = !stage;
        renderDemo(stage);
        progress.textContent = stage ? "Step " + (index + 1) + " of " + steps.length : "";
        if (stage) {
            const padded = number => String(number).padStart(2, "0");
            counter.textContent = padded(index + 1) + " / " + padded(steps.length);
            Array.from(meter.children).forEach((segment, step) => { segment.dataset.reached = String(step <= index); });
            title.textContent = stage.title;
            text.textContent = stage.text;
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
        open(true);
    });
    window.addEventListener("keydown", event => {
        if (!mode || event.isComposing) return;
        if (event.key === "Escape") {
            block(event);
            if (working || event.repeat) return;
            if (mode === "step" && cancelDemo?.()) return;
            if (mode === "confirm") { mode = previousMode; render(); }
            else confirmSkip();
            return;
        }
        if (event.altKey || ((event.ctrlKey || event.metaKey) && event.key === "Enter")) { block(event);return; }
        if (event.key === "Tab") {
            block(event);
            const available = Array.from(dialog.querySelectorAll("button, input, select, summary, [tabindex]")).filter(node =>
                node.getClientRects().length && !node.disabled && !node.closest("[inert]") &&
                (permitted(node) || node === toolsHost.firstElementChild || (node === copy && copy.scrollHeight > copy.clientHeight)));
            const current = available.indexOf(document.activeElement);
            const next = event.shiftKey ? (current <= 0 ? available.length - 1 : current - 1) : (current + 1) % available.length;
            (available[next] || card).focus();
            return;
        }
        if (!permitted(event.target) && event.target !== copy && event.target !== toolsHost.firstElementChild) block(event);
    }, true);
    dialog.addEventListener("cancel", event => { event.preventDefault(); if (mode !== "confirm") confirmSkip(); });
    window.addEventListener("resize", schedulePosition);
    window.addEventListener("scroll", schedulePosition, true);
    visualViewport?.addEventListener("resize", schedulePosition);
    new MutationObserver(schedulePosition).observe(document.querySelector(".container"), {childList:true, subtree:true});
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
