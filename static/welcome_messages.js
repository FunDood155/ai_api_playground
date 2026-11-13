/* Greeting text and the shuffled queue stay separate from chat drafts/history. */
(() => {
    const config = JSON.parse(document.getElementById("chat-page-config").textContent);
    const heading = document.getElementById("welcome-heading");
    const intentional = location.hash === "#welcome-new";
    if (intentional) history.replaceState(history.state, "", location.pathname + location.search);
    if (!heading) return;
    const greetings = config.welcomeMessages || [];
    const key = "tarvx-welcome-v1:" + config.userId;
    const fingerprint = JSON.stringify(greetings);
    const fallback = greetings[0] || "What can I help you with?";
    let state;
    let draft;
    try {
        state = JSON.parse(sessionStorage.getItem(key));
        draft = JSON.parse(sessionStorage.getItem("chat-draft-v1:" + config.userId + ":new"));
        const legacy = JSON.parse(sessionStorage.getItem("chat-recovery-" + config.userId));
        if (!draft && legacy && String(legacy.id) === "") draft = legacy;
    } catch (_) { /* A valid server-rendered greeting remains usable. */ }
    const valid = state && state.fingerprint === fingerprint &&
        greetings.includes(state.current) && Array.isArray(state.queue) &&
        state.queue.length <= greetings.length && new Set(state.queue).size === state.queue.length &&
        state.queue.every(text => greetings.includes(text) && text !== state.current);
    if (!valid) state = {fingerprint, current: null, queue: []};
    const hasDraft = draft && (draft.text || draft.submitted || draft.unknown);
    if (!state.current || (intentional && !hasDraft)) {
        if (!state.queue.length) {
            state.queue = greetings.slice();
            for (let index = state.queue.length - 1; index > 0; index--) {
                const other = Math.floor(Math.random() * (index + 1));
                [state.queue[index], state.queue[other]] = [state.queue[other], state.queue[index]];
            }
            if (state.queue.length > 1 && state.queue[0] === state.current) {
                [state.queue[0], state.queue[1]] = [state.queue[1], state.queue[0]];
            }
        }
        state.current = state.queue.shift() || fallback;
    }
    heading.textContent = state.current;
    try { sessionStorage.setItem(key, JSON.stringify(state)); } catch (_) {
        // Without storage, use a deterministic saved message across ordinary reloads.
        heading.textContent = fallback;
    }
})();
