(() => {
    "use strict";

    const input = document.getElementById("prompt-input");
    const starters = document.querySelector(".starter-prompts");
    const examples = new Set(Array.from(starters?.querySelectorAll("[data-starter-prompt]") || [],
        card => card.dataset.starterPrompt));
    starters?.addEventListener("click", async event => {
        const card = event.target.closest("button[data-starter-prompt]");
        if (!card || document.querySelector("dialog[open]")) return;

        const suggestion = card.dataset.starterPrompt;
        const draft = input.value;
        if (draft !== suggestion) {
            if (draft && !examples.has(draft)) {
                const replace = await window.tarvxConfirm({
                    title: "Replace draft?",
                    message: "Replace your current draft with this example prompt?",
                    confirmLabel: "Replace",
                    invoker: card
                });
                if (!card.isConnected || input.value !== draft) return;
                if (!replace) {
                    input.focus({ preventScroll: true });
                    return;
                }
            }
            input.value = suggestion;
            input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        input.focus({ preventScroll: true });
        const first = suggestion.indexOf("[");
        const last = suggestion.indexOf("]", first);
        if (first >= 0 && last > first) {
            try {
                input.setSelectionRange(first, last + 1);
            } catch (_) {
                // Unsupported selection must not prevent ordinary draft editing.
            }
        }
    });

    const dialog = document.getElementById("help-about-dialog");
    const launcher = document.getElementById("help-about-launcher");
    const account = document.getElementById("account-trigger");
    const sidebar = document.getElementById("conversation-sidebar");
    const content = dialog.querySelector(".help-about-content");
    const sections = Array.from(dialog.querySelectorAll("[aria-controls]"));

    function showSection(active) {
        for (const button of sections) {
            const selected = button === active;
            button.setAttribute("aria-pressed", String(selected));
            document.getElementById(button.getAttribute("aria-controls")).hidden = !selected;
        }
        content.scrollTop = 0;
    }

    for (const button of sections) {
        button.addEventListener("click", () => showSection(button));
    }

    launcher.addEventListener("click", () => {
        if (document.querySelector("dialog[open]")) return;
        closeAccountMenu();
        showSection(sections[0]);
        dialog.showModal();
    });

    dialog.addEventListener("close", () => {
        const target = sidebar.inert ? document.getElementById("sidebar-toggle") : account;
        target.focus({ preventScroll: true });
    });

    // Keep Escape from also dismissing the mobile sidebar or another chat control.
    dialog.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) dialog.close();
    });
})();
