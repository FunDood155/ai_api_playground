(() => {
    "use strict";

    const get = id => document.getElementById(id);
    const launcher = get("keyboard-shortcuts-launcher");
    const guide = get("keyboard-shortcuts-guide");
    const sidebarToggle = get("sidebar-toggle");
    const sidebar = get("conversation-sidebar");
    const search = get("conversation-search");
    const fallback = get("fallback-settings");
    const fallbackToggle = get("fallback-settings-toggle");
    const exportMenu = get("export-menu");
    const leaderWindow = 1200;
    // With the mobile sidebar open, only its navigation controls are in front of the backdrop.
    const sidebarCommands = new Set(["n", "s", "b", "d", "j", "k"]);
    let leaderUntil = 0;
    let leaderHeld = false;

    function available(control) {
        return control && !control.closest('[hidden], [inert], [aria-hidden="true"]') &&
            !control.matches(':disabled, [aria-disabled="true"]') &&
            control.getClientRects().length > 0 && getComputedStyle(control).visibility === "visible";
    }

    function focus(control) {
        if (!available(control)) return false;
        control.focus();
        return true;
    }

    function click(control) {
        if (!available(control)) return false;
        control.click();
        return true;
    }

    function adjacentConversation(step) {
        // Real conversation links are direct children of the row; search previews are not.
        const links = Array.from(sidebar.querySelectorAll(".conversation-row > a")).filter(available);
        const active = links.findIndex(link => link.matches('[aria-current="page"]'));
        return active !== -1 && click(links[active + step]);
    }

    function openExport() {
        const summary = exportMenu.querySelector("summary");
        if (!available(summary)) return false;
        if (!exportMenu.open) summary.click();
        return focus(summary);
    }

    function openFallback() {
        if (!available(fallbackToggle) || get("fallback-mode").disabled) return false;
        // Clicking an open panel can save dirty settings. Only click to open.
        if (fallback.hidden) fallbackToggle.click();
        return !fallback.hidden && (focus(get("fallback-mode")) || focus(fallbackToggle));
    }

    const commands = {
        n: () => click(sidebar.querySelector(".new-chat")) || navigateNewChat(),
        s: () => {
            if (sidebarToggle.getAttribute("aria-expanded") === "false") click(sidebarToggle);
            return focus(search);
        },
        c: () => focus(get("prompt-input")),
        b: () => click(sidebarToggle),
        l: () => click(get("jump-to-latest")),
        e: openExport,
        m: () => focus(get("model-selector")),
        f: openFallback,
        d: () => {
            location.assign(get("account-menu").querySelector("a").href);
            return true;
        },
        j: () => adjacentConversation(1),
        k: () => adjacentConversation(-1),
    };

    function navigateNewChat() {
        // The existing link can be inert when the sidebar is collapsed.
        location.assign(sidebar.querySelector(".new-chat").href);
        return true;
    }

    function overlayOpen() {
        return !!document.querySelector('dialog[open], details.export-menu[open], #account-menu:not([hidden])') ||
            Array.from(sidebar.querySelectorAll(".rename-form")).some(available);
    }

    function typing(target) {
        return target instanceof Element &&
            (target.isContentEditable ||
                target.closest('input, textarea, select, [role="textbox"], [contenteditable]:not([contenteditable="false"])'));
    }

    function resetLeader() {
        leaderUntil = 0;
        leaderHeld = false;
    }

    function openGuide() {
        if (guide.open || overlayOpen() || document.body.classList.contains("sidebar-open")) return false;
        resetLeader();
        guide.showModal();
        return true;
    }

    // Let existing outside-click handlers dismiss menus before opening the guide.
    launcher.addEventListener("click", () => setTimeout(openGuide, 0));
    guide.addEventListener("close", () => launcher.focus());
    guide.addEventListener("click", event => {
        if (event.target !== guide) return;
        const rect = guide.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) guide.close();
    });

    window.addEventListener("blur", resetLeader);
    document.addEventListener("pointerdown", resetLeader);
    document.addEventListener("compositionstart", resetLeader);
    document.addEventListener("focusin", resetLeader);
    window.addEventListener("keyup", event => {
        if (event.key.toLowerCase() === "g") leaderHeld = false;
    });

    // Capture only the Escape we own before existing document-level handlers.
    window.addEventListener("keydown", event => {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
            event.ctrlKey || event.altKey || event.metaKey) {
            resetLeader();
            return;
        }
        if (event.repeat) return;

        const pending = performance.now() < leaderUntil;
        if (event.key === "Escape" && (guide.open || (pending && !overlayOpen()))) {
            event.preventDefault();
            event.stopPropagation();
            resetLeader();
            if (guide.open) guide.close();
            return;
        }
        if (typing(event.target) || overlayOpen()) {
            resetLeader();
            return;
        }
        if (event.key === "?") {
            if (openGuide()) event.preventDefault();
            return;
        }
        const key = event.key.toLowerCase();
        if (!event.shiftKey && key === "g" && !pending) {
            leaderUntil = performance.now() + leaderWindow;
            leaderHeld = true;
            event.preventDefault();
            return;
        }
        const behindSidebar = document.body.classList.contains("sidebar-open") && !sidebarCommands.has(key);
        const command = pending && !leaderHeld && !event.shiftKey && !behindSidebar && Object.hasOwn(commands, key)
            ? commands[key] : null;
        resetLeader();
        if (command && command()) event.preventDefault();
    }, true);
})();
