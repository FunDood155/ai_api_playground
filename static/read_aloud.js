/* User-triggered, memory-only WAV playback. Each next chunk waits for ended. */
(() => {
    'use strict';
    const ui = new WeakMap();
    let active = null, sequence = 0, syncQueued = false;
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
    async function start(message, view) {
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
            const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
            if (!current(run)) return;
            run.base = {...(message.id ? {message_id:message.id.slice(8)} : {prompt_id:message.dataset.regenerationPrompt}), content_digest:[...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('')};
            const response = await post(run, run.base), plan = await response.json();
            if (!current(run)) return;
            if (!Number.isInteger(plan.chunks) || plan.chunks < 1 || plan.chunks > 20 || typeof plan.playback_id !== 'string') throw Error('Invalid speech plan. Nothing will be retried.');
            if (!/^[1-9]\d*$/.test(plan.message_id)) throw Error('Invalid saved response reference.');
            run.base = {message_id:plan.message_id, content_digest:run.base.content_digest};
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
    function sync() {
        syncQueued = false;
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
        if (target?.closest('.regeneration-controls button')) stop('Stopped: response selection changed.');
        const anchor=target?.closest('a[href]');
        if (anchor && new URL(anchor.href,location.href).origin===location.origin && anchor.href!==location.href) stop();
    },true);
    window.addEventListener('popstate',()=>stop());
    document.addEventListener('tarvx-voice-start',()=>stop('Stopped for voice recording.'));
    window.addEventListener('pagehide',()=>stop());
    document.addEventListener('visibilitychange',()=>{ if(document.hidden)stop(); });
    sync();
})();
