/* Optional title updates never select a chat, scroll, or change the composer. */
(function () {
    "use strict";
    const configNode = document.getElementById("chat-title-config");
    if (!configNode) return;
    const config = JSON.parse(configNode.textContent);
    const requested = new Set();
    const manuallyRenamed = new Set();
    let channel = null;
    try {
        channel = new BroadcastChannel("ai-playground-titles-" + config.userId);
        channel.onmessage = function (event) {
            if (event.data?.type === "manual-rename") {
                manuallyRenamed.add(String(event.data.conversationId));
            }
        };
    } catch (error) {
        // Cross-tab notification is optional; server-side ownership/CAS still apply.
    }

    document.addEventListener("submit", function (event) {
        const form = event.target.closest(".rename-form");
        if (!form || !form.querySelector('[name="title"]')?.value.trim()) return;
        const match = new URL(form.action, location.href).pathname.match(/^\/rename-conversation\/(\d+)$/);
        if (!match) return;
        manuallyRenamed.add(match[1]);
        channel?.postMessage({type: "manual-rename", conversationId: match[1]});
    }, true);

    function updateTitle(id, expected, title) {
        if (manuallyRenamed.has(id)) return;
        let updated = false;
        for (const item of document.querySelectorAll(`.conversation-item[data-conversation-id="${id}"]`)) {
            const link = item.querySelector(".conversation-row a");
            if (!link || (link.dataset.searchOriginalTitle || link.textContent.trim()) !== expected) continue;
            link.textContent = title;
            link.dataset.searchOriginalTitle = title;
            item.querySelector(".conversation-actions")?.setAttribute("aria-label", "Actions for " + title);
            const input = item.querySelector('.rename-form [name="title"]');
            if (input) {
                const value = input.value;
                input.defaultValue = title;
                if (value !== expected || document.activeElement === input) input.value = value;
                else input.value = title;
            }
            updated = true;
        }
        if (updated) document.dispatchEvent(new Event("conversation-title-updated"));
    }

    window.requestConversationTitle = async function (data) {
        const id = String(data.conversation_id);
        if (!/^\d+$/.test(id) || manuallyRenamed.has(id)) return;
        const fallback = data.conversation_title;
        if (data.workspace_title_saved && typeof fallback === "string") updateTitle(id, "New chat", fallback);
        if (!data.title_ticket || !config.csrf || requested.has(id)) return;
        requested.add(id);
        try {
            const response = await fetch("/conversation/" + encodeURIComponent(id) + "/title", {
                method: "POST",
                credentials: "same-origin",
                keepalive: true,
                headers: {"Content-Type": "application/json", "X-CSRF-Token": config.csrf},
                body: JSON.stringify({ticket: data.title_ticket}),
            });
            if (!response.ok) return;
            const result = await response.json();
            if (String(result.conversation_id) !== id || typeof result.title !== "string" || !result.title) return;
            updateTitle(id, fallback, result.title);
        } catch (error) {
            // The successful chat remains usable; do not retry a title request.
        }
    };
})();
