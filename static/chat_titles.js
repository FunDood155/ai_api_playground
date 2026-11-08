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

    window.requestConversationTitle = async function (data) {
        if (!data.is_new_conversation || !data.title_ticket || !config.csrf) return;
        const id = String(data.conversation_id);
        if (!/^\d+$/.test(id) || requested.has(id) || manuallyRenamed.has(id)) return;
        requested.add(id);
        const fallback = data.conversation_title;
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
            if (String(result.conversation_id) !== id || typeof result.title !== "string" || !result.title || manuallyRenamed.has(id)) return;
            const form = document.getElementById("rename-form-" + id);
            const item = form?.closest(".conversation-item");
            const link = item?.querySelector(".conversation-row a");
            if (!link || link.textContent.trim() !== fallback) return;
            link.textContent = result.title;
            link.dataset.searchOriginalTitle = result.title;
            item.querySelector(".conversation-actions")?.setAttribute("aria-label", "Actions for " + result.title);
            const input = form.querySelector('[name="title"]');
            // Do not overwrite an in-progress manual edit, even before it is saved.
            if (input && input.value === fallback && document.activeElement !== input) {
                input.value = result.title;
            }
            document.dispatchEvent(new Event("conversation-title-updated"));
        } catch (error) {
            // The successful chat remains usable; do not retry a title request.
        }
    };
})();
