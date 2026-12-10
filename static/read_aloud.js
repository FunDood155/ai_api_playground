/* User-triggered, memory-only WAV playback. Each next chunk waits for ended. */
(() => {
    'use strict';
    const ui = new WeakMap();
    let active = null, sequence = 0, syncQueued = false;
    let selected = null;
    const selectionAction = document.createElement('div');
    selectionAction.className = 'read-aloud-selection';
    selectionAction.hidden = true;
    const selectionButton = document.createElement('button');
    selectionButton.type = 'button';
    selectionButton.textContent = 'Read selected text';
    selectionButton.title = 'Read selected text (Alt+Shift+R)';
    selectionButton.setAttribute('aria-keyshortcuts', 'Alt+Shift+R');
    const selectionStatus = document.createElement('span');
    selectionStatus.setAttribute('role', 'status');
    selectionAction.append(selectionButton, selectionStatus);
    const skipped = '.code-header, button, input, textarea, select, [hidden], [aria-hidden="true"]';
    const block = 'address, article, aside, blockquote, br, div, dl, dt, dd, h1, h2, h3, h4, h5, h6, hr, li, ol, p, pre, section, table, tr, td, th, ul';
    function source(message) { return originalAiMarkdown.get(message.querySelector('.ai-response')); }
    function setStatus(view, text) { if (view.status.textContent !== text) view.status.textContent = text; }
    const dismissals = new Map();
    function hideStatus(message) {
        const pending = dismissals.get(message);
        if (!pending) return;
        clearTimeout(pending.timer);
        pending.view.panel.hidden = true;
        dismissals.delete(message);
    }
    function release(run) {
        run.controller?.abort();
        if (run.audio) {
            run.audio.onended = null; run.audio.onerror = null;
            run.audio.pause(); run.audio.removeAttribute('src'); run.audio.load(); run.audio = null;
        }
        if (run.url) { URL.revokeObjectURL(run.url); run.url = null; }
    }
    function stop(text = 'Stopped. An already submitted request may still consume quota.') {
        if (!active) return;
        const run = active; active = null; sequence++; release(run);
        if (text.startsWith('Stopped')) run.view.startedAt=0;
        if ([run.view.pause, run.view.stop].includes(document.activeElement)) run.view.button.focus({preventScroll:true});
        run.view.pause.hidden = run.view.stop.hidden = true;
        const timer = setTimeout(() => hideStatus(run.message), text.startsWith('Failed') ? 8000 : 3000);
        dismissals.set(run.message, {timer, view:run.view, text:run.text});
        setStatus(run.view, text);
    }
    function current(run) { return active === run && run.id === sequence; }
    async function post(run, data, fallback = false) {
        run.controller = new AbortController();
        const response = await fetch('/conversation/'+run.cid+'/read-aloud', {
            method:'POST', headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},
            body:JSON.stringify(data), signal:run.controller.signal, cache:'no-store'
        });
        if (!response.ok) {
            let rejection; try { rejection = await response.json(); } catch (_) { /* safe generic message */ }
            if (response.status === 403 && rejection?.audio_fallback === true && !fallback && current(run) && data.playback_id) {
                return post(run, {...data, app_fallback:true}, true);
            }
            throw Error(rejection?.error || 'Speech request could not be confirmed. No automatic retry; quota may have been used.');
        }
        return response;
    }
    function failed(run, error) {
        if (current(run)) stop('Failed: '+(error?.message || 'Playback interrupted. No automatic retry.'));
    }
    async function next(run) {
        if (!current(run)) return;
        if (run.index >= run.count) { stop('Finished.'); return; }
        setStatus(run.view, 'Loading speech '+(run.index+1)+' / '+run.count+'…');
        run.view.pause.disabled = true;
        try {
            const response = await post(run, {...run.base, playback_id:run.token, chunk_index:run.index});
            if (!current(run)) return;
            if (!response.headers.get('Content-Type')?.startsWith('audio/wav')) throw Error('Invalid speech audio. No automatic retry.');
            const blob = await response.blob();
            if (!current(run)) return;
            if (blob.size > 4*1024*1024 || blob.size < 44) throw Error('Invalid speech audio size. No automatic retry.');
            run.url = URL.createObjectURL(blob); run.audio.src = run.url;
            run.view.pause.disabled = false;
            await run.audio.play();
            if (!current(run)) return;
            run.view.pause.textContent = 'Pause';
            setStatus(run.view, 'Playing '+(run.index+1)+' / '+run.count);
        } catch (error) { failed(run, error); }
    }
    async function fingerprint(text) {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    }
    async function start(message, view, selection) {
        if (window.tarvxVoiceRecording || window.tarvxTourActive || document.querySelector('dialog[open]')) return;
        if (active?.message === message || Date.now()-(view.startedAt || 0)<750) return;
        view.startedAt=Date.now(); // also suppress a rapid second click after a fast rejection
        stop();
        const text = source(message), cid = conversationIdInput.value;
        if (!cid || typeof text !== 'string' || !text.trim()) return;
        const run = {id:++sequence, message, view, text, cid, index:0}; active = run;
        hideStatus(message);
        view.panel.hidden = false; view.stop.hidden = false; view.pause.hidden = true;
        setStatus(view, 'Loading speech plan…');
        try {
            if (!globalThis.crypto?.subtle) throw Error('Read aloud requires a secure HTTPS or localhost browser context.');
            const contentDigest = await fingerprint(text);
            const range = selection && {start:selection.start, end:selection.end,
                digest:await fingerprint(selection.full), span_digest:await fingerprint(selection.span)};
            if (!current(run)) return;
            if (source(message) !== text || conversationIdInput.value !== cid) {
                stop('Stopped: response or conversation changed.');
                return;
            }
            run.base = {...(message.id ? {message_id:message.id.slice(8)} : {prompt_id:message.dataset.regenerationPrompt}),
                content_digest:contentDigest, ...(range ? {selection:range} : {})};
            const response = await post(run, run.base), plan = await response.json();
            if (!current(run)) return;
            if (!Number.isInteger(plan.chunks) || plan.chunks < 1 || plan.chunks > 20 || typeof plan.playback_id !== 'string') throw Error('Invalid speech plan. Nothing will be retried.');
            if (!/^[1-9]\d*$/.test(plan.message_id)) throw Error('Invalid saved response reference.');
            delete run.base.prompt_id;
            run.base.message_id = plan.message_id;
            run.token = plan.playback_id; run.count = plan.chunks;
            run.audio = new Audio(); run.audio.preload = 'none';
            run.audio.onended = () => {
                if (!current(run)) return;
                if (run.url) { URL.revokeObjectURL(run.url); run.url = null; }
                run.index++; next(run);
            };
            run.audio.onerror = () => failed(run, Error('Audio playback failed. No automatic replay.'));
            view.pause.hidden = false;
            await next(run);
        } catch (error) { failed(run, error); }
    }
    function hideSelection() {
        selected = null;
        selectionAction.hidden = true;
    }
    function canonical(node) {
        const parts = [];
        function collect(child) {
            if (child.nodeType === Node.TEXT_NODE) {
                parts.push(child.data);
                return;
            }
            if (child.matches?.(skipped)) return;
            const boundary = child.matches?.(block);
            if (boundary) parts.push(' ');
            child.childNodes.forEach(collect);
            if (boundary) parts.push(' ');
        }
        collect(node);
        return parts.join('').trim().replace(/\s+/gu, ' ').normalize('NFC');
    }
    function updateSelection() {
        if (selectionAction.contains(document.activeElement)) return;
        const selection = window.getSelection();
        if (!selection || selection.rangeCount !== 1 || selection.isCollapsed ||
            document.querySelector('dialog[open]') || window.tarvxTourActive) return hideSelection();
        const range = selection.getRangeAt(0);
        const ancestor = range.commonAncestorContainer;
        let response = (ancestor.nodeType === Node.ELEMENT_NODE ? ancestor : ancestor.parentElement)?.closest('.ai-response');
        const message = response?.closest('.ai-message'), view = ui.get(message);
        // A verified action summary is a live receipt view, not stored reply
        // text. Selection offsets must still be measured against the original
        // Markdown projection; the whole-response speaker is unchanged.
        if(response?.querySelector('.assistant-action-summary')){
            const original=response.querySelector('.assistant-original-response');
            if(!original?.contains(ancestor))return hideSelection();
            response=original;
        }
        const markdown = message && source(message);
        if (!view || !markdown || !response.contains(range.startContainer) || !response.contains(range.endContainer) ||
            [...response.querySelectorAll(skipped)].some(node => range.intersectsNode(node))) return hideSelection();
        const box = range.getBoundingClientRect();
        if (!box.width || !box.height || box.bottom <= 0 || box.top >= window.innerHeight) return hideSelection();

        const span = canonical(range.cloneContents());
        if (!span) return hideSelection();
        const prefix = document.createRange();
        prefix.selectNodeContents(response);
        prefix.setEnd(range.endContainer, range.endOffset);
        const full = canonical(response), through = canonical(prefix.cloneContents());
        const end = [...through].length, start = end - [...span].length;
        const error = end - start > 3000 ? 'Select up to 3,000 characters.' :
            markdown.length > 100000 || !full.startsWith(through) || !through.endsWith(span) ?
                'This text cannot be selected for speech.' : '';
        selected = error ? null : {message, view, markdown, cid:conversationIdInput.value, full, span, start, end};
        selectionButton.hidden = Boolean(error);
        if (selectionStatus.textContent !== error) selectionStatus.textContent = error;
        selectionStatus.hidden = !error;
        response.after(selectionAction);
        selectionAction.hidden = false;
        const width = selectionAction.offsetWidth, height = selectionAction.offsetHeight;
        selectionAction.style.left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) + 'px';
        const top = box.top - height - 6 >= 8 ? box.top - height - 6 : box.bottom + 6;
        selectionAction.style.top = Math.max(8, Math.min(top, window.innerHeight - height - 8)) + 'px';
    }
    selectionButton.addEventListener('mousedown', event => event.preventDefault());
    selectionButton.addEventListener('click', () => {
        const snapshot = selected, focused = document.activeElement === selectionButton;
        hideSelection();
        if (!snapshot || !snapshot.message.isConnected || source(snapshot.message) !== snapshot.markdown ||
            conversationIdInput.value !== snapshot.cid) return;
        start(snapshot.message, snapshot.view, snapshot);
        if (focused && !snapshot.view.stop.hidden) snapshot.view.stop.focus({preventScroll:true});
    });
    selectionButton.addEventListener('blur', hideSelection);
    document.addEventListener('selectionchange', updateSelection);
    document.addEventListener('pointerdown', event => {
        if (!selectionAction.contains(event.target)) hideSelection();
    }, true);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            const focused = selectionButton === document.activeElement;
            const button = selected?.view.button;
            hideSelection();
            if (focused) button?.focus({preventScroll:true});
        } else if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyR' && selected) {
            event.preventDefault();
            selectionButton.focus({preventScroll:true});
        }
    });
    document.addEventListener('scroll', hideSelection, {capture:true, passive:true});
    window.addEventListener('scroll', hideSelection, {passive:true});
    window.addEventListener('resize', hideSelection);
    window.addEventListener('pagehide', hideSelection);
    window.addEventListener('popstate', hideSelection);
    document.addEventListener('tarvx-chat-updated', hideSelection);
    new MutationObserver(() => {
        if (document.querySelector('dialog[open]')) hideSelection();
    }).observe(document.body, {subtree:true, attributes:true, attributeFilter:['open']});

    function sync() {
        syncQueued = false;
        if (selected && (!selected.message.isConnected || source(selected.message) !== selected.markdown ||
            conversationIdInput.value !== selected.cid)) hideSelection();
        if (active && (!active.message.isConnected || source(active.message) !== active.text || conversationIdInput.value !== active.cid)) stop('Stopped: response or conversation changed.');
        for (const [message, pending] of dismissals) {
            if (!message.isConnected || source(message) !== pending.text) hideStatus(message);
        }
        for (const message of document.querySelectorAll('.ai-message')) {
            if ((!/^message-[1-9]\d*$/.test(message.id) && !/^[1-9]\d*$/.test(message.dataset.regenerationPrompt || '')) || !source(message)?.trim()) continue;
            const actions = message.querySelector(':scope > .ai-message-actions');
            if (!actions) continue;
            if (ui.has(message)) {
                const existing = ui.get(message).button;
                // Restore only a replaced action container; never reorder a live row.
                if (existing.parentElement !== actions) actions.insertBefore(existing,actions.querySelector('.regeneration-controls'));
                continue;
            }
            const button = document.createElement('button'); button.type = 'button'; button.className = 'read-aloud-button';
            button.setAttribute('aria-label','Read Aloud'); button.title = 'Read Aloud';
            button.setAttribute('aria-description','Groq Orpheus speech is English, with limited length and quota.');
            const icon = document.createElementNS('http://www.w3.org/2000/svg','svg');
            icon.setAttribute('width','14');icon.setAttribute('height','14');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');
            const path = document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M3 9h4l5-4v14l-5-4H3z M16 8q5 4 0 8 M19 5q8 7 0 14');
            path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.7');icon.append(path);
            icon.setAttribute('focusable','false');button.append(icon);
            const panel = document.createElement('div'); panel.className = 'read-aloud-panel'; panel.hidden = true;
            const status = document.createElement('span'); status.className = 'read-aloud-status'; status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
            const pause = document.createElement('button'); pause.type = 'button'; pause.textContent = 'Pause'; pause.hidden = true;
            const stopButton = document.createElement('button'); stopButton.type = 'button'; stopButton.textContent = 'Stop'; stopButton.hidden = true;
            panel.append(status,pause,stopButton); actions.insertBefore(button,actions.querySelector('.regeneration-controls')); message.append(panel);
            const view = {button,panel,status,pause,stop:stopButton}; ui.set(message,view);
            button.addEventListener('click',()=>start(message,view));
            stopButton.addEventListener('click',()=>{ if (active?.message === message) stop(); });
            pause.addEventListener('click',async()=>{
                const run = active; if (!run || run.message !== message || !run.audio || pause.disabled) return;
                if (run.audio.paused) {
                    try { await run.audio.play(); if(current(run)) { pause.textContent='Pause';setStatus(view,'Playing '+(run.index+1)+' / '+run.count); } }
                    catch(error) { failed(run,error); }
                } else { run.audio.pause();pause.textContent='Resume';setStatus(view,'Paused.'); }
            });
        }
    }
    function schedule() { if (!syncQueued) { syncQueued = true; queueMicrotask(sync); } }
    new MutationObserver(schedule).observe(document.querySelector('.chat'), {subtree:true,childList:true,attributes:true,attributeFilter:['id']});
    document.addEventListener('tarvx-chat-updated',schedule);
    document.addEventListener('click',event=>{
        const target=event.target instanceof Element ? event.target : null;
        if (target?.closest('.regeneration-controls button')) {
            hideSelection();
            stop('Stopped: response selection changed.');
        }
        const anchor=target?.closest('a[href]');
        if (anchor && new URL(anchor.href,location.href).origin===location.origin && anchor.href!==location.href) stop();
    },true);
    window.addEventListener('popstate',()=>stop());
    document.addEventListener('tarvx-voice-start',()=>stop('Stopped for voice recording.'));
    window.addEventListener('pagehide',()=>stop());
    document.addEventListener('visibilitychange',()=>{ if(document.hidden)stop(); });
    sync();
})();
