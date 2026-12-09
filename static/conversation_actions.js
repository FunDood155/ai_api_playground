(() => {
    "use strict";

    const popup = document.getElementById("conversation-action-menu");
    const list = document.querySelector(".conversation-list");
    const sidebar = document.getElementById("conversation-sidebar");
    const pin = popup.querySelector('[data-row-action="pin"]');
    const archive = popup.querySelector('[data-row-action="archive"]');
    const archived = chatPageConfig.sidebarView === "archived";
    let trigger = null;
    const scrollKey = "tarvx-sidebar-action-scroll-" + chatPageConfig.userId;
    const scrollLifetime = 20000;
    let nextScroll = null;
    const searchInput = document.getElementById("conversation-search");
    let searchPosition = null;
    // Archived views have no grouped project tree, but their workspace
    // recovery panel can still change the scrollable height after navigation.
    let archiveWorkspacePending = archived;
    const projectLayoutPending = () => archiveWorkspacePending ||
        Boolean(window.tarvxSidebarProjects && !window.tarvxSidebarProjects.ready());

    function searchContext() {
        return {query: searchInput.value.trim().toLowerCase(), role: searchInput.dataset.searchRole || "all"};
    }
    function sameSearch(a, b = searchContext()) { return a.query === b.query && a.role === b.role; }
    function destinationKey(url) {
        const params = new URLSearchParams(url.search);
        params.sort();
        return url.pathname + "?" + params.toString();
    }
    function finishSearchScroll() {
        if (!searchPosition) return;
        clearTimeout(searchPosition.deadline);
        searchPosition.listeners.abort();
        searchPosition = null;
    }
    function keepSearchScroll(saved, navigation = false) {
        finishSearchScroll();
        if (saved.query.length < 2 || saved.top <= 0) return;
        const listeners = new AbortController();
        searchPosition = {...saved, navigation, listeners};
        // Bound delayed restoration. A late result must never reclaim manual scrolling.
        searchPosition.deadline = setTimeout(finishSearchScroll, 11000);
        for (const type of ["pointerdown", "wheel", "keydown", "touchstart", "pagehide"]) {
            window.addEventListener(type, finishSearchScroll, {signal:listeners.signal, capture:true, passive:true});
        }
    }
    function applySearchScroll() {
        if (!searchPosition) return;
        if (!sameSearch(searchPosition)) { finishSearchScroll(); return; }
        const pending = searchInput.dataset.searchPending === "true" || projectLayoutPending();
        // Navigation waits for final results/grouping, not the cached interim pass.
        if (!searchPosition.navigation || !pending) {
            list.scrollTop = Math.min(searchPosition.top, Math.max(0, list.scrollHeight - list.clientHeight));
        }
        if (!pending) finishSearchScroll();
    }
    document.addEventListener("sidebar-search-rendering", () => {
        const context = searchContext();
        if (searchPosition && !sameSearch(searchPosition, context)) finishSearchScroll();
        if (!searchPosition) keepSearchScroll({...context, top:list.scrollTop});
    });
    document.addEventListener("sidebar-search-rendered", applySearchScroll);
    document.addEventListener("sidebar-search-settled", applySearchScroll);
    document.addEventListener("sidebar-projects-settled", () => {
        archiveWorkspacePending = false;
        applySearchScroll();
    });

    function restoreActionScroll() {
        let saved;
        try {
            const raw = sessionStorage.getItem(scrollKey);
            sessionStorage.removeItem(scrollKey);
            saved = JSON.parse(raw);
        } catch (_) { return; }

        const params = new URLSearchParams(location.search);
        const age = Date.now() - saved?.at;
        const navigation = performance.getEntriesByType("navigation")[0]?.type;
        if (navigation === "reload" || navigation === "back_forward") return;
        if (location.pathname !== "/" || (saved?.kind !== "search" && params.has("jump_message_id")) ||
            saved?.archived !== archived || saved?.selected !== (params.get("conversation_id") || "") ||
            !Number.isFinite(saved?.top) || saved.top <= 0 ||
            !Number.isFinite(age) || age < 0 || age > scrollLifetime) return;

        if (saved.kind === "search") {
            if (saved.user !== String(chatPageConfig.userId) || !sameSearch(saved) ||
                saved.destination !== destinationKey(new URL(location.href)) || !document.referrer ||
                saved.source !== destinationKey(new URL(document.referrer))) return;
            keepSearchScroll(saved, true);
            applySearchScroll();
            return;
        }

        const apply = () => {
            list.scrollTop = Math.min(saved.top, Math.max(0, list.scrollHeight - list.clientHeight));
        };

        // Project grouping arrives asynchronously. Preserve the one-shot offset
        // through that layout change too, but yield immediately to user input.
        let projectsPending = projectLayoutPending();
        let searchPending = document.getElementById("conversation-search").value.trim().length >= 2 &&
            list.scrollHeight - list.clientHeight < saved.top;
        if (!searchPending) apply();
        if (!projectsPending && !searchPending) return;
        const listeners = new AbortController();
        const options = { signal: listeners.signal, capture: true };
        const finish = () => { clearTimeout(deadline); listeners.abort(); };
        const settle = event => {
            if (event.type === "sidebar-search-settled") searchPending = false;
            if (event.type === "sidebar-projects-settled") projectsPending = false;
            if (!searchPending) apply();
            if (!projectsPending && !searchPending) finish();
        };
        const deadline = setTimeout(() => { finish(); apply(); }, projectsPending ? 11000 : 1500);
        document.addEventListener("sidebar-search-settled", settle, options);
        document.addEventListener("sidebar-projects-settled", settle, options);
        for (const type of ["pointerdown", "wheel", "keydown", "touchstart"]) {
            window.addEventListener(type, finish, { ...options, passive: true });
        }
    }

    restoreActionScroll();

    // Commit the bridge only when the current document actually leaves.
    // If a browser draft warning cancels navigation, the next gesture drops it.
    for (const type of ["pointerdown", "keydown"]) {
        window.addEventListener(type, () => { nextScroll = null; }, true);
    }
    window.addEventListener("pagehide", () => {
        if (!nextScroll || Date.now() - nextScroll.at > scrollLifetime) return;
        if (nextScroll.kind === "search" && !sameSearch(nextScroll)) { nextScroll = null; return; }
        try { sessionStorage.setItem(scrollKey, JSON.stringify(nextScroll)); } catch (_) {}
        nextScroll = null;
    });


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
        const link = event.target.closest(".conversation-row > a, a.search-match-preview");
        if (link && list.contains(link) && !event.defaultPrevented && event.button === 0 &&
            !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && !link.target) {
            const url = new URL(link.href, location.href);
            const id = url.pathname.match(/^\/conversation\/([1-9]\d*)$/)?.[1] ||
                (url.pathname === "/" ? url.searchParams.get("conversation_id") : null);
            if (url.origin === location.origin && id &&
                (url.pathname.startsWith("/conversation/") || (url.searchParams.get("view") === "archived") === archived)) {
                const context = searchContext();
                if (context.query.length >= 2) {
                    // Title routes redirect to the owned conversation's canonical sidebar view.
                    const destination = new URL(url);
                    if (destination.pathname.startsWith("/conversation/")) {
                        destination.pathname = "/";
                        destination.search = "";
                        destination.searchParams.set("conversation_id", id);
                        if (archived) destination.searchParams.set("view", "archived");
                    }
                    nextScroll = {kind:"search", user:String(chatPageConfig.userId), ...context,
                        top:list.scrollTop, archived, selected:id, at:Date.now(),
                        source:destinationKey(new URL(location.href)), destination:destinationKey(destination)};
                } else if (!url.searchParams.has("jump_message_id")) {
                    nextScroll = {top: list.scrollTop, archived, selected: id, at: Date.now()};
                }
            }
        }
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
            const org = window.tarvxProjectOrganization;
            const member = org?.membership(item.dataset.conversationId);
            popup.querySelector('[data-row-action=project]').hidden = !org?.ready();
            popup.querySelector('[data-row-action=project]').textContent = member ? 'Move to Project' : 'Add to Project';
            popup.querySelector('[data-row-action=unassign]').hidden = !org?.ready() || !member;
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
        const invoked = trigger;
        const clicked = trigger.closest(".conversation-item");
        const item = list.querySelector('.conversation-item:not([data-sidebar-shortcut])[data-conversation-id="'+CSS.escape(clicked.dataset.conversationId)+'"]') || clicked;
        close(true);
        if (action === "project" || action === "unassign") {
            if (!isRequestInProgress && !window.tarvxAutomationActive) window.tarvxProjectOrganization?.assign(item.dataset.conversationId, action === "unassign", invoked);
            return;
        }
        if (action === "rename") {
            const form = document.getElementById("rename-form-" + item.dataset.conversationId);
            if (form && form.parentElement !== clicked) {
                form.classList.remove("is-editing");
                form.style.display = "";
                clicked.append(form);
                if (clicked !== item) form.dataset.renameHome = item.dataset.conversationId;
                else delete form.dataset.renameHome;
            }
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
        const selected = form.elements.return_conversation_id.value;
        const affectsSelected = selected === item.dataset.conversationId;
        if (list.scrollTop > 0 && !(archived && affectsSelected && form.elements.action.value === "unarchive")) {
            nextScroll = {
                top: list.scrollTop,
                archived,
                selected: affectsSelected && form.elements.action.value === "archive" ? "" : selected,
                at: Date.now()
            };
        }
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
