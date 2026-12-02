(() => {
    "use strict";

    const input = document.getElementById("prompt-input");
    const starters = document.querySelector(".starter-prompts");
    starters?.addEventListener("click", async event => {
        const card = event.target.closest("button[data-starter-prompt]");
        if (!card || document.querySelector("dialog[open]") ||
            window.tarvxChat?.state().busy || window.tarvxChat?.state().unknown || window.tarvxAutomationActive) return;

        const suggestion = card.dataset.starterPrompt;
        const draft = input.value;
        if (draft && !window.tarvxStarterDraft?.isPristine()) {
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
        if (!window.tarvxStarterDraft?.insert(card)) return;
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
    const sections = Array.from(dialog.querySelectorAll(".help-about-sections > button[aria-controls]"));

    function showSection(active) {
        for (const button of sections) {
            const selected = button === active;
            button.setAttribute("aria-pressed", String(selected));
            document.getElementById(button.getAttribute("aria-controls")).hidden = !selected;
        }
        content.scrollTo({ top: 0, behavior: "instant" });
    }

    for (const button of sections) {
        button.addEventListener("click", () => showSection(button));
    }

    function openHelp(resetSection = false) {
        if (document.querySelector("dialog[open]")) return;
        closeAccountMenu();
        dialog.querySelectorAll("details[open]").forEach(topic => { topic.open = false; });
        document.getElementById("guided-tour-launch-feedback").textContent = "";
        dialog.showModal();
        showSection(resetSection ? sections[0] : sections.find(button => button.getAttribute("aria-pressed") === "true"));
    }
    window.tarvxHelp = {open: openHelp};
    launcher.addEventListener("click", () => openHelp(true));

    document.getElementById("help-support-link").addEventListener("click", event => {
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) dialog.close();
    });

    function isBackdrop(event) {
        if (event.target !== dialog) return false;
        const {left, right, top, bottom} = dialog.getBoundingClientRect();
        return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
    }
    let backdropPress = false;
    dialog.addEventListener("pointerdown", event => {
        backdropPress = event.isPrimary && event.button === 0 && isBackdrop(event);
    });
    dialog.addEventListener("pointerup", event => { backdropPress = backdropPress && isBackdrop(event); });
    dialog.addEventListener("pointercancel", () => { backdropPress = false; });
    dialog.addEventListener("click", event => {
        const close = backdropPress && isBackdrop(event);
        backdropPress = false;
        if (close) dialog.close();
    });

    dialog.addEventListener("close", () => {
        backdropPress = false;
        if (window.tarvxTourActive) return;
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
