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
    // With the mobile sidebar open, only its navigation controls are in front of the backdrop.
    const sidebarCommands = new Set(["n", "a", "q", "u", "j", "k"]);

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
        const seen = new Set();
        const links = Array.from(sidebar.querySelectorAll(".conversation-row > a")).filter(link => {
            if (!available(link) || seen.has(link.href)) return false;
            seen.add(link.href); return true;
        });
        const active = links.findIndex(link => link.matches('[aria-current="page"]'));
        const neighbor = active === -1 ? null : links[active + step];
        return !!neighbor && navigate(() => click(neighbor));
    }

    function openExport() {
        return window.tarvxTools?.open('export') || false;
    }

    function openFallback() {
        if (!available(fallbackToggle) || get("fallback-mode").disabled) return false;
        // Clicking an open panel can save dirty settings. Only click to open.
        if (fallback.hidden) fallbackToggle.click();
        return !fallback.hidden && (focus(get("fallback-mode")) || focus(fallbackToggle));
    }

    function navigate(action) {
        // The chat script loads first and owns the live request state.
        if (isRequestInProgress) return false;
        action();
        return true;
    }

    const commands = {
        n: () => navigate(() => {
            const link = sidebar.querySelector(".new-chat");
            // The link can be inert when the sidebar is collapsed.
            if (!click(link)) location.assign(link.href);
        }),
        a: () => {
            if (sidebarToggle.getAttribute("aria-expanded") === "false") click(sidebarToggle);
            return focus(search);
        },
        m: () => focus(get("prompt-input")),
        q: () => click(sidebarToggle),
        l: () => click(get("jump-to-latest")),
        x: openExport,
        p: () => focus(get("model-selector")),
        r: openFallback,
        u: () => navigate(() => location.assign(get("account-menu").querySelector("a").href)),
        j: () => adjacentConversation(1),
        k: () => adjacentConversation(-1),
        "/": openGuide,
    };

    function overlayOpen() {
        return !!document.querySelector('dialog[open], #account-menu:not([hidden]), #conversation-action-menu:not([hidden])') ||
            Array.from(sidebar.querySelectorAll(".rename-form")).some(available);
    }

    function openGuide() {
        if (overlayOpen() || document.body.classList.contains("sidebar-open")) return false;
        return window.tarvxTools?.open('shortcuts') || false;
    }

    // Preserve Alt-key guards; drawers own their Escape/focus dismissal.
    window.addEventListener("keydown", event => {
        if (window.tarvxTourActive) return;
        if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 ||
            event.ctrlKey || event.metaKey || event.shiftKey || event.getModifierState("AltGraph")) return;

        if (!event.altKey || overlayOpen()) return;

        const key = event.code === "Slash" ? "/" : event.key.toLowerCase();
        if (document.body.classList.contains("sidebar-open") && !sidebarCommands.has(key)) return;
        if (Object.hasOwn(commands,key)) {
            if (key!=='x' && key!=='/') {
                window.tarvxTools?.close(false);window.tarvxWorkspace?.close(false);
            }
            if(commands[key]())event.preventDefault();
        }
    }, true);
})();
