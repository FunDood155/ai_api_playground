(() => {
    "use strict";

    const popup = document.getElementById("conversation-action-menu");
    const list = document.querySelector(".conversation-list");
    const sidebar = document.getElementById("conversation-sidebar");
    const pin = popup.querySelector('[data-row-action="pin"]');
    const archive = popup.querySelector('[data-row-action="archive"]');
    const archived = chatPageConfig.sidebarView === "archived";
    let trigger = null;

    function close(restoreFocus = false) {
        if (!trigger) return;
        const previous = trigger;
        trigger = null;
        popup.hidden = true;
        previous.setAttribute("aria-expanded", "false");
        if (restoreFocus && previous.isConnected && !previous.closest("[hidden], [inert]")) {
            previous.focus({ preventScroll: true });
        }
    }

    function position() {
        const rect = trigger.getBoundingClientRect();
        const bounds = popup.getBoundingClientRect();
        const right = document.documentElement.clientWidth - bounds.width - 8;
        const top = rect.bottom + 4 + bounds.height <= window.innerHeight - 8
            ? rect.bottom + 4 : rect.top - bounds.height - 4;
        popup.style.left = Math.max(8, Math.min(right, rect.right - bounds.width)) + "px";
        popup.style.top = Math.max(8, Math.min(top, window.innerHeight - bounds.height - 8)) + "px";
    }

    document.addEventListener("click", event => {
        if (isRequestInProgress && event.target.closest(".archive-navigation")) {
            event.preventDefault();
            return;
        }
        const button = event.target.closest(".conversation-actions");
        if (button && sidebar.contains(button) && !document.querySelector("dialog[open]")) {
            const toggle = button === trigger;
            close();
            if (toggle) return;
            trigger = button;
            const item = trigger.closest(".conversation-item");
            pin.hidden = archived;
            pin.textContent = item.dataset.pinned === "true" ? "Unpin" : "Pin";
            archive.textContent = archived ? "Unarchive" : "Archive";
            popup.hidden = false;
            trigger.setAttribute("aria-expanded", "true");
            position();
            popup.querySelector("button:not([hidden])").focus({ preventScroll: true });
        } else if (!popup.contains(event.target)) {
            close();
        }
    });

    popup.addEventListener("click", event => {
        const action = event.target.closest("[data-row-action]")?.dataset.rowAction;
        if (!trigger || !action) return;
        const item = trigger.closest(".conversation-item");
        close(true);
        if (action === "rename") {
            showRenameForm(item.dataset.conversationId);
            return;
        }
        if (isRequestInProgress) return;
        if (action === "delete") {
            item.querySelector("[data-confirm-delete]").requestSubmit();
            return;
        }
        const form = item.querySelector("[data-conversation-state]");
        form.elements.action.value = action === "archive" && archived ? "unarchive"
            : action === "pin" && item.dataset.pinned === "true" ? "unpin" : action;
        form.requestSubmit();
    });

    popup.addEventListener("focusout", event => {
        if (!popup.contains(event.relatedTarget)) close();
    });
    window.addEventListener("keydown", event => {
        if (!trigger || event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        close(true);
    }, true);
    list.addEventListener("scroll", () => close(true));
    window.addEventListener("resize", () => close(true));
    document.addEventListener("sidebar-state-changed", () => close());
    window.addEventListener("pageshow", () => close());
})();
