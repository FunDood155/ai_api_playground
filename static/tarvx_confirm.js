(() => {
    "use strict";

    const dialog = document.getElementById("tarvx-confirm");
    const title = document.getElementById("tarvx-confirm-title");
    const message = document.getElementById("tarvx-confirm-message");
    const cancel = dialog.querySelector("[data-confirm-cancel]");
    const accept = dialog.querySelector("[data-confirm-accept]");
    let pending;
    let backdropPress = false;

    const dismiss = () => dialog.close("cancel");
    cancel.addEventListener("click", dismiss);
    dialog.querySelector("[data-confirm-close]").addEventListener("click", dismiss);
    accept.addEventListener("click", () => dialog.close("accept"));
    dialog.addEventListener("keydown", event => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) dismiss();
    });
    dialog.addEventListener("pointerdown", event => { backdropPress = event.target === dialog; });
    dialog.addEventListener("click", event => {
        if (backdropPress && event.target === dialog) dismiss();
        backdropPress = false;
    });
    dialog.addEventListener("close", () => {
        if (!pending) return;
        const { resolve, invoker } = pending;
        pending = null;
        if (invoker?.isConnected && !invoker.closest("[hidden], [inert]")) {
            invoker.focus({ preventScroll: true });
        }
        resolve(dialog.returnValue === "accept");
    });

    window.tarvxConfirm = ({ title: heading, message: description, confirmLabel, danger = false, invoker = document.activeElement }) => {
        if (pending || document.querySelector("dialog[open]:not(#tools-window)") || !dialog.showModal) return Promise.resolve(false);

        title.textContent = heading;
        message.textContent = description;
        accept.textContent = confirmLabel;
        dialog.toggleAttribute("data-danger", danger);
        dialog.returnValue = "cancel";
        backdropPress = false;
        return new Promise(resolve => {
            pending = { resolve, invoker };
            dialog.showModal();
            cancel.focus();
        });
    };
})();
