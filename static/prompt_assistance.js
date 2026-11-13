(() => {
    "use strict";
    const root = document.querySelector('.prompt-assistance');
    const input = document.getElementById('prompt-input');
    const improve = document.getElementById('improve-prompt');
    const toggle = document.getElementById('prompt-suggestions-toggle');
    const menu = document.getElementById('prompt-suggestions-menu');
    const undoButton = document.getElementById('prompt-assistance-undo');
    const status = document.getElementById('prompt-assistance-status');
    const suggestions = [
        ['Explain step by step', 'Explain this step by step.'],
        ['Include examples', 'Include a few clear examples.'],
        ['Make it beginner-friendly', 'Use simple, beginner-friendly language.'],
        ['Add diagrams', 'Include a diagram where it would help.'],
        ['Compare alternatives', 'Compare the main alternatives and their trade-offs.'],
        ['Keep it concise', 'Keep the response concise while covering the essentials.']
    ];
    let pending = null, undo = null, departed = false, queued = false;
    const cid = () => conversationIdInput.value;
    const configKey = () => JSON.stringify([modelSelector.value, currentFallbackConfig()]);
    function reason() {
        if (departed || !input.isConnected) return 'This composer is no longer active.';
        if (window.tarvxTourActive || document.querySelector('dialog[open]')) return 'Finish the open guide or dialog first.';
        if (isRequestInProgress || outcomeUnknown || conversationSendBlocked() ||
            document.querySelector('.exchange-editor, .recovery-notice, .regeneration-status:not([hidden])'))
            return 'Finish or resolve the current message before using prompt assistance.';
        if (modelSaving || fallbackSaving || fallbackDirty) return 'Finish saving model and fallback settings first.';
        if (!input.value.trim()) return 'Enter a draft first.';
        if (input.value.length > input.maxLength) return 'Keep the draft within 32,000 characters.';
        try { currentFallbackConfig(); } catch (error) { return error.message; }
        return '';
    }
    function say(message) { if (status.textContent !== message) status.textContent = message; }
    function closeMenu(focus = false) {
        if (!menu.hidden) menu.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        if (focus && !toggle.disabled) toggle.focus({preventScroll:true});
    }
    function cancel(message) {
        if (!pending) return;
        const job = pending;pending = null;
        clearTimeout(job.timer);job.controller.abort();
        say(message + ' Gemini may still consume quota.');
    }
    function undoEligible() {
        return undo && !undo.invalid && undo.cid === cid() && undo.after === input.value && undo.revision === draftRevision;
    }
    function sync() {
        const blocked = reason();
        if (pending && (blocked || pending.cid !== cid() || pending.revision !== draftRevision || pending.before !== input.value || pending.config !== configKey()))
            cancel('Rewrite stopped; your latest draft was kept.');
        const disabled = Boolean(blocked || pending);
        if (improve.disabled !== disabled) improve.disabled = disabled;
        if (toggle.disabled !== disabled) toggle.disabled = disabled;
        improve.title = 'Uses Gemini quota. ' + (blocked || 'Replace this draft with a clearer prompt; Undo is available.');
        if (disabled) closeMenu();
        if (undo && undo.cid !== cid()) undo = null;
        undoButton.hidden = !undo;
        undoButton.disabled = Boolean(blocked || pending || !undoEligible());
        const undoLabel = undo?.kind === 'suggestion' ? 'Undo suggestion' : 'Undo rewrite';
        if (undoButton.textContent !== undoLabel) undoButton.textContent = undoLabel;
        undoButton.title = undo && !undoEligible() ? 'Draft changed. Undo is unavailable so your newer text stays safe.' : 'Restore the exact draft before this change.';
        const lines = input.value.split(/\r?\n/);
        for (const button of menu.querySelectorAll('[data-suggestion]')) {
            const applied = lines.includes(suggestions[Number(button.dataset.suggestion)][1]);
            button.setAttribute('aria-disabled', String(applied));
            const badge = button.querySelector('.suggestion-applied');
            const label = applied ? 'Added' : '';
            if (badge.textContent !== label) badge.textContent = label;
        }
    }
    function schedule() {
        if (queued) return;
        queued = true;queueMicrotask(() => { queued = false;sync(); });
    }
    function replace(before, after, kind, focus = true) {
        undo = null;
        input.value = after;
        input.dispatchEvent(new Event('input', {bubbles:true}));
        undo = {before, after, kind, cid:cid(), revision:draftRevision};
        if (focus) input.focus({preventScroll:true});sync();
    }
    input.addEventListener('input', () => {
        if (pending) cancel('Draft changed; the rewrite will not replace it.');
        if (undo && !undo.invalid) {
            undo.invalid = true;say('Draft edited. Undo is unavailable to protect your newer text.');
        }
        schedule();
    });
    for (const [index, [label, snippet]] of suggestions.entries()) {
        const button = document.createElement('button');button.type = 'button';button.role = 'menuitem';
        button.dataset.suggestion = index;
        const text = document.createElement('span');text.textContent = label;
        const added = document.createElement('span');added.className = 'suggestion-applied';
        button.append(text, added);menu.append(button);
        button.addEventListener('click', () => {
            if (reason() || pending) return;
            if (input.value.split(/\r?\n/).includes(snippet)) {
                say('Already included. Use Undo suggestion or edit the draft to change it.');return;
            }
            const before = input.value;
            const after = before + (before.endsWith('\n') ? '' : '\n') + snippet;
            if (after.length > input.maxLength) { say('That suggestion would exceed 32,000 characters.');return; }
            replace(before, after, 'suggestion', false);say('Suggestion added.');
            // Stay open for additional choices; keep focus in the menu.
            button.focus({preventScroll:true});
        });
    }
    toggle.addEventListener('click', () => {
        if (reason() || pending) return;
        const open = menu.hidden;menu.hidden = !open;toggle.setAttribute('aria-expanded', String(open));
        if (open) menu.querySelector('button').focus({preventScroll:true});
    });
    root.addEventListener('keydown', event => {
        if (menu.hidden) return;
        const buttons = [...menu.querySelectorAll('button')];
        if (event.key === 'Escape') {
            event.preventDefault();event.stopImmediatePropagation();closeMenu(true);
        } else if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
            event.preventDefault();event.stopPropagation();
            const index = buttons.indexOf(document.activeElement);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length-1
                : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
            buttons[next].focus({preventScroll:true});
        }
    });
    document.addEventListener('click', event => {
        if (!root.contains(event.target)) closeMenu();
        if (pending && event.target.closest('a[href]')) cancel('Navigation started; the rewrite will not replace your draft.');
    }, true);
    document.addEventListener('focusin', event => { if (!root.contains(event.target)) closeMenu(); });
    // A normal Send remains available and cancels display of a pending rewrite.
    form.addEventListener('submit', () => { cancel('Sending kept your current draft; the rewrite was stopped.');undo = null;sync(); }, true);
    for (const control of [modelSelector, fallbackModeSelect, fallbackFirst, fallbackSecond])
        control.addEventListener('change', () => { cancel('Model settings changed; the rewrite was stopped.');schedule(); });
    document.addEventListener('tarvx-conversation-send-state', sync);
    document.addEventListener('tarvx-chat-updated', sync);
    new MutationObserver(records => {
        if (records.some(record => !root.contains(record.target))) schedule();
    }).observe(document.body, {subtree:true, childList:true, attributes:true,
        attributeFilter:['disabled','hidden','open','class','inert','aria-busy','data-mode','value']});
    undoButton.addEventListener('click', () => {
        if (reason() || pending || !undoEligible()) { sync();return; }
        const original = undo.before;undo = null;
        input.value = original;input.dispatchEvent(new Event('input', {bubbles:true}));
        say('Original draft restored.');closeMenu();input.focus({preventScroll:true});sync();
    });
    improve.addEventListener('click', async () => {
        if (reason() || pending) return;
        closeMenu();undo = null;
        const settings = currentFallbackConfig();
        const job = {before:input.value, cid:cid(), revision:draftRevision, config:configKey(), controller:new AbortController()};
        pending = job;say('Improving…');sync();
        job.timer = setTimeout(() => { if (pending === job) { cancel('Rewrite timed out; your draft was kept.');sync(); } }, 50000);
        try {
            const response = await fetch(chatPageConfig.rewriteEndpoint, {
                method:'POST', credentials:'same-origin', cache:'no-store', signal:job.controller.signal,
                headers:{'Content-Type':'application/json', 'X-CSRF-Token':chatPageConfig.csrfToken},
                body:JSON.stringify({prompt:job.before, conversation_id:job.cid || null,
                    model_id:modelSelector.value, fallback_mode:settings.mode, backup_models:settings.backups})
            });
            if (!response.headers.get('content-type')?.includes('application/json')) throw Error('Unconfirmed response');
            const data = await response.json();
            if (pending !== job) return;
            if (!response.ok) {
                // Server messages are fixed public strings; never render provider HTML.
                say(typeof data?.error === 'string' ? data.error : 'Prompt improvement failed. Your draft was kept.');return;
            }
            if (!data || Object.keys(data).length !== 1 || typeof data.prompt !== 'string' || !data.prompt.trim() || data.prompt.length > input.maxLength)
                throw Error('Invalid rewrite');
            if (reason() || departed || job.cid !== cid() || job.revision !== draftRevision || job.before !== input.value || job.config !== configKey()) {
                say('The draft or chat changed. The rewrite was not applied.');return;
            }
            pending = null;replace(job.before, data.prompt, 'rewrite');say('Prompt improved');
        } catch (_) {
            if (pending === job) say('Rewrite could not be confirmed. Your draft was kept; Gemini quota may have been used. Retry only when you choose.');
        } finally {
            clearTimeout(job.timer);
            if (pending === job) pending = null;
            sync();
        }
    });
    window.addEventListener('pagehide', () => { departed = true;cancel('Page left; the rewrite was stopped.');undo = null; });
    window.addEventListener('pageshow', event => { if (event.persisted) { departed = false;undo = null;sync(); } });
    sync();
})();
