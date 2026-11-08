(() => {
    "use strict";

    const input = document.getElementById("prompt-input");
    document.querySelector(".starter-prompts")?.addEventListener("click", event => {
        const card = event.target.closest("button[data-starter-prompt]");
        if (!card) return;

        const suggestion = card.dataset.starterPrompt;
        if (input.value !== suggestion) {
            if (input.value && !window.confirm("Replace your current draft with this example prompt?")) return;
            input.value = suggestion;
            input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        input.focus({ preventScroll: true });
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
