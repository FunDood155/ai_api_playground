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
        const links = Array.from(sidebar.querySelectorAll(".conversation-row > a")).filter(available);
        const active = links.findIndex(link => link.matches('[aria-current="page"]'));
        const neighbor = active === -1 ? null : links[active + step];
        return !!neighbor && navigate(() => click(neighbor));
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

    function navigate(action) {
        // The chat script loads first and owns the live request state.
        if (isRequestInProgress) return false;
        if (get("prompt-input").value.length > 0 &&
            !window.confirm("Leave this chat and discard your unsent message?")) return true;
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
        return !!document.querySelector('dialog[open], details.export-menu[open], #account-menu:not([hidden])') ||
            Array.from(sidebar.querySelectorAll(".rename-form")).some(available);
    }

    function openGuide() {
        if (guide.open || overlayOpen() || document.body.classList.contains("sidebar-open")) return false;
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

    // Capture only the Escape we own before existing document-level handlers.
    window.addEventListener("keydown", event => {
        if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 ||
            event.ctrlKey || event.metaKey || event.shiftKey || event.getModifierState("AltGraph")) return;

        if (event.key === "Escape" && !event.altKey && guide.open) {
            event.preventDefault();
            event.stopPropagation();
            guide.close();
            return;
        }
        if (!event.altKey || overlayOpen()) return;

        const key = event.code === "Slash" ? "/" : event.key.toLowerCase();
        if (document.body.classList.contains("sidebar-open") && !sidebarCommands.has(key)) return;
        if (Object.hasOwn(commands, key) && commands[key]()) event.preventDefault();
    }, true);
})();
