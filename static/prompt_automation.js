/* Saved configuration only; no durable/background execution or provider calls. */
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const panel = $('tools-sidebar'), toggle = $('tools-toggle'), close = $('tools-close');
    const backdrop = $('tools-backdrop'), editor = $('tools-prompt-editor');
    const list = $('quick-prompt-list'), add = $('quick-prompt-add'), status = $('tools-settings-status');
    const prompt = $('auto-repeat-prompt'), count = $('auto-repeat-count'), retry = $('auto-repeat-retry');
    const start = $('auto-repeat-start'), stop = $('auto-repeat-stop'), outsideStop = $('tools-stop-outside'), headerStop = $('tools-stop-header');
    const saveAuto = $('auto-repeat-save'), reload = $('tools-reload');
    const narrow = matchMedia('(max-width:1199px)');
    let settings = {quick_prompts:[], auto_repeat:{prompt:'', count:1, retry_once:false}};
    let boundId = window.tarvxChat.state().conversationId;
    let ready = !boundId, saving = false, dirty = false, staged = false, departed = false, binding = false;
    let editing = null, run = null, queued = false;
    const clone = value => JSON.parse(JSON.stringify(value));
    function say(text) { if (status.textContent !== text) status.textContent = text; }
    function disabled(node,value) { if (node.disabled !== Boolean(value)) node.disabled = Boolean(value); }
    function hidden(node,value) { if (node.hidden !== Boolean(value)) node.hidden = Boolean(value); }
    function busy() { return window.tarvxChat.state(); }
    function changed() { document.dispatchEvent(new Event('tarvx-chat-updated')); }
    function setStatus(text) {
        $('auto-repeat-status').textContent = text;
        $('tools-run-summary').textContent = text;
    }
    function chatInert(value) {
        [...document.querySelector('.chat-main').children].filter(n => !n.matches('.chat-toolbar, dialog')).forEach(n => { n.inert=value; });
    }
    function showTools(open, focus = true) {
        const fresh=panel.hidden && open;
        if (open && (window.tarvxTourActive || document.querySelector('dialog[open]'))) return;
        if (open) {
            window.tarvxWorkspace?.close(false);
            if (fresh) panel.querySelectorAll(':scope > details').forEach(d => { d.open=false; });
            if (!$('prompt-suggestions-menu').hidden) $('prompt-suggestions-toggle').click();
        }
        if (open && narrow.matches && document.body.classList.contains('sidebar-open')) $('sidebar-toggle').click();
        panel.hidden = !open;document.body.classList.toggle('tools-open', open);
        if (open) $('user-prompt-navigation').hidden = true;
        document.body.style.overflow = (open && narrow.matches) || document.body.classList.contains('sidebar-open') ? 'hidden' : '';
        toggle.setAttribute('aria-expanded', String(open));
        backdrop.hidden = !open || !narrow.matches;
        panel.setAttribute('role', narrow.matches ? 'dialog' : 'complementary');
        if (open && narrow.matches) panel.setAttribute('aria-modal', 'true');else panel.removeAttribute('aria-modal');
        // Modal-like inertness without moving or rebuilding existing content.
        chatInert(open && narrow.matches);
        $('conversation-sidebar').inert = open && narrow.matches ? true :
            (matchMedia('(max-width:700px)').matches ? !document.body.classList.contains('sidebar-open') : document.body.classList.contains('sidebar-collapsed'));
        window.dispatchEvent(new Event('resize'));
        if (focus) (open ? close : toggle).focus({preventScroll:true});
    }
    window.addEventListener('resize', () => {
        if (panel.hidden) return;
        backdrop.hidden = !narrow.matches;
        chatInert(narrow.matches);
        if (narrow.matches) {
            $('conversation-sidebar').inert = true;
            document.body.style.overflow = 'hidden';
        }
    });
    window.tarvxTools={close:focus=>showTools(false,focus),open(section){
        showTools(true,false);if(panel.hidden)return false;
        const target=$(section==='export'?'export-menu':section==='shortcuts'?'keyboard-shortcuts-guide':section);
        if(target){target.open=true;target.querySelector('summary').focus({preventScroll:true});}else close.focus({preventScroll:true});
        return true;
    }};
    toggle.addEventListener('click', () => showTools(panel.hidden));
    ['selected-export-dialog','export-preview-dialog'].forEach(id=>$(id).addEventListener('close',()=>setTimeout(()=>{
        if(!document.querySelector('dialog[open]')&&!window.tarvxTourActive)window.tarvxTools.open('export');
    },0)));
    close.addEventListener('click', () => showTools(false));backdrop.addEventListener('click', () => showTools(false));
    narrow.addEventListener('change', () => showTools(!panel.hidden, false));
    document.addEventListener('keydown', event => {
        if (panel.hidden || editor.open || event.defaultPrevented || document.querySelector('dialog[open]')) return;
        if (event.key === 'Escape') { event.preventDefault();showTools(false); }
        if (event.key === 'Tab' && narrow.matches) {
            const nodes = [...panel.querySelectorAll('button, textarea, input, select, summary, a[href]')].filter(n => !n.disabled && n.getClientRects().length);
            const first = nodes[0], last = nodes[nodes.length-1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault();last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault();first.focus(); }
        }
    });
    // Opening a different modal/sidebar wins; no simultaneous narrow overlays.
    document.addEventListener('sidebar-state-changed', () => {
        if (narrow.matches && document.body.classList.contains('sidebar-open') && !panel.hidden) showTools(false, false);
    });
    function sync() {
        queued = false;if (departed) return;
        if (!panel.hidden && (window.tarvxTourActive || document.querySelector('dialog[open]:not(#tools-prompt-editor), #prompt-suggestions-menu:not([hidden])'))) showTools(false,false);
        const state = busy(), active = Boolean(run);
        const guarded = state.blocked || state.busy || saving || binding || active || !ready || !boundId;
        list.querySelectorAll('.quick-send').forEach(b => { disabled(b,guarded || editor.open); });
        list.querySelectorAll('.quick-edit, .quick-delete').forEach(b => { disabled(b,saving || active || !ready); });
        disabled(add,!ready || saving || active || settings.quick_prompts.length >= 5);
        [prompt,count,retry,saveAuto].forEach(n => { disabled(n,saving || active || !ready); });
        disabled(retry,saving || active || !ready || geminiOnlyPlanBlocked());
        const canArm = state.busy && state.request?.source === 'manual' && !state.unknown && !state.modelBlocked;
        disabled(start,active || saving || binding || !ready || dirty || !settings.auto_repeat.prompt ||
            (!boundId && !(canArm && staged)) || (!canArm && (state.busy || state.blocked)) ||
            !navigator.locks || window.tarvxTourActive || Boolean(document.querySelector('dialog[open]')));
        start.textContent = canArm ? 'Start after current reply' : 'Start';
        disabled(stop,!active || run.stop);disabled(outsideStop,stop.disabled);disabled(headerStop,stop.disabled);hidden(headerStop,!active);
        hidden($('tools-run-indicator'),!active);
        // Leave the draft editable. Its Send path is separately gated as well.
        if (active) {
            document.querySelectorAll('#fallback-settings input, #fallback-settings select, #fallback-settings button').forEach(n=>disabled(n,true));
            disabled($('send-button'),true);
            [$('model-selector'), $('fallback-mode'), $('fallback-first'), $('fallback-second'), $('fallback-third'), $('fallback-fourth'), $('fallback-fifth'), $('fallback-max-attempts'), $('fallback-save')]
                .filter(Boolean).forEach(n => { disabled(n,true); });
        }
        if (!navigator.locks && ready) say('Auto Repeat needs browser tab coordination (Web Locks). Quick Prompts remain available.');
    }
    function schedule() { if (!queued && !departed) { queued = true;requestAnimationFrame(sync); } }
    function fillAuto() {
        prompt.value = settings.auto_repeat.prompt;count.value = settings.auto_repeat.count;retry.checked = settings.auto_repeat.retry_once;dirty = false;
    }
    function button(text, className, action, label) {
        const b = document.createElement('button');b.type = 'button';b.textContent = text;b.className = className;
        if (label) b.setAttribute('aria-label', label);b.addEventListener('click', action);return b;
    }
    function renderQuick() {
        list.replaceChildren();
        if (!settings.quick_prompts.length) { const p = document.createElement('p');p.className='tools-hint';p.textContent='No Quick Prompts yet (up to five).';list.append(p); }
        settings.quick_prompts.forEach((entry,index) => {
            const row = document.createElement('div');row.className = 'quick-prompt-row';
            row.append(button(entry.label,'quick-send',async () => {
                const state = busy();if (run || !ready || saving || binding || !boundId || state.busy || state.blocked) return;
                await window.tarvxChat.submit(entry.prompt,'quick');schedule();
            }, 'Send Quick Prompt: '+entry.label),
            button('Edit','quick-edit',() => openEditor(index),'Edit '+entry.label),
            button('Delete','quick-delete',async () => {
                if (run || saving || !ready) return;
                const next = clone(settings);next.quick_prompts.splice(index,1);
                await persist(next);renderQuick();
            },'Delete '+entry.label));list.append(row);
        });schedule();
    }
    async function requestSettings(id, data) {
        const controller = new AbortController(), timer = setTimeout(() => controller.abort(),15000);
        try {
            const response = await fetch('/conversation/'+encodeURIComponent(id)+'/tools', {
                method:data ? 'POST' : 'GET', cache:'no-store', redirect:'error', signal:controller.signal,
                headers:data ? {'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken} : {},
                ...(data ? {body:JSON.stringify(data)} : {})});
            const result = await response.json();
            if (!response.ok || !result.settings) {
                if ([401,403,404].includes(response.status)) stopRun('Error — authentication or conversation access changed');
                throw new Error(result.error || 'Tools settings unavailable.');
            }
            return result.settings;
        } finally { clearTimeout(timer); }
    }
    async function load() {
        if (!boundId) { say('New Chat: save configuration here to stage it for the first confirmed conversation.');return; }
        ready = false;saving = true;schedule();const id = boundId;
        try { const data = await requestSettings(id);if (departed || id !== busy().conversationId) return;
            settings = data;ready = true;fillAuto();renderQuick();say('Saved per conversation.');reload.hidden=true;
        } catch (_) { say('Tools unavailable. Check the manual Tools migration and database access. Your chat and draft are unchanged.');reload.hidden=false; }
        finally { saving = false;schedule(); }
    }
    async function persist(next) {
        if (departed || saving || run && !binding) return false;
        saving = true;schedule();
        try {
            const id = boundId;
            const data = id ? await requestSettings(id,next) : clone(next);
            if (departed || id !== busy().conversationId) return false;
            settings = data;ready = true;staged = !id;
            say(id ? 'Saved per conversation.' : 'Staged in this page only; saved after the first confirmed reply.');
            reload.hidden=true;return true;
        } catch (_) { ready = false;reload.hidden=false;say('Save could not be confirmed. Check the manual Tools migration and database access, then reload settings to verify. Your chat and draft are unchanged.');return false; }
        finally { saving = false;schedule(); }
    }
    reload.addEventListener('click', () => { if (!run && !saving) void load(); });
    function openEditor(index) {
        if (!ready || run || saving) return;
        editing = index;const item = index === null ? {label:'',prompt:''} : settings.quick_prompts[index];
        $('tools-label').value = item.label;$('tools-message').value = item.prompt;$('tools-editor-error').textContent='';
        editor.showModal();$('tools-label').focus();schedule();
    }
    add.addEventListener('click', () => openEditor(null));
    $('tools-editor-cancel').addEventListener('click', () => { if (!saving) editor.close(); });
    editor.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    editor.addEventListener('close', schedule);
    $('tools-editor-form').addEventListener('submit', async event => {
        event.preventDefault();if (saving || run) return;
        const entry = {label:$('tools-label').value.trim(),prompt:$('tools-message').value.trim()};
        if (!entry.label || !entry.prompt) { $('tools-editor-error').textContent='Enter a label and message.';return; }
        const next = clone(settings);if (editing === null) next.quick_prompts.push(entry);else next.quick_prompts[editing]=entry;
        editor.querySelectorAll('button').forEach(b => { b.disabled=true; });
        if (await persist(next)) { renderQuick();editor.close(); } else $('tools-editor-error').textContent=status.textContent;
        editor.querySelectorAll('button').forEach(b => { b.disabled=false; });
    });
    [prompt,count,retry].forEach(n => n.addEventListener('input', () => { dirty=true;disabled(start,true);schedule(); }));
    saveAuto.addEventListener('click', async () => {
        if (run || saving) return;
        const n=Number(count.value);if (!Number.isInteger(n) || n<1 || n>15 || prompt.value.length>32000) { say('Choose 1–15 repetitions and a message up to 32,000 characters.');return; }
        const next=clone(settings);next.auto_repeat={prompt:prompt.value.trim(),count:n,retry_once:retry.checked};
        if (await persist(next)) fillAuto();schedule();
    });
    function finish(job, text) {
        if (run !== job) return;
        run=null;window.tarvxAutomationActive=false;setStatus(text+' — '+job.completed+' of '+job.config.count+' completed');
        // Restore through existing model/fallback guards, then let their renderers refresh.
        if (!busy().busy) {
            modelSelector.disabled = modelSaving || fallbackSaving;
            [fallbackModeSelect,fallbackFirst,fallbackSecond,fallbackSaveButton].forEach(n => { n.disabled=false; });
            sendButton.disabled=customReviewRequired() || providerUnavailable() || conversationSendBlocked() || outcomeUnknown || modelSaving || fallbackSaving || fallbackDirty || !promptInput.value.trim();
        }
        updateFallbackDirty();changed();schedule();
    }
    function stopRun(reason='Stopped') {
        const job=run;if (!job) return;job.stop=true;job.reason=reason;
        window.tarvxAutomationRevision=(window.tarvxAutomationRevision||0)+1;
        if (job.wake) job.wake();
        if (job.inFlight) setStatus('Stopping — dispatched request may finish and be saved');
        else if (!job.driving) finish(job,reason);
        schedule();
    }
    document.addEventListener('tarvx-routing-settings-changed',()=>stopRun('Stopped — global model settings changed; review before restarting.'));
    document.addEventListener('tarvx-key-settings-changed',()=>stopRun('Stopped — key settings changed; review recipients before starting again.'));
    stop.addEventListener('click', () => stopRun());outsideStop.addEventListener('click', () => stopRun());headerStop.addEventListener('click', () => stopRun());
    async function awaitSendGate(job) {
        const deadline=Date.now()+10000;
        while (!departed && run===job && !job.stop) {
            const state=busy();
            if (state.unknown || state.modelBlocked || state.conversationId!==job.cid) return false;
            if (!state.busy && !state.blocked) return true;
            if (Date.now()>=deadline) return false;
            await new Promise(resolve => setTimeout(resolve,100));
        }
        return false;
    }
    async function drive(job) {
        if (run!==job || job.stop || departed) return;
        job.driving=true;
        try {
            await navigator.locks.request('tarvx-auto:'+chatPageConfig.userId+':'+job.cid,{ifAvailable:true},async lock => {
                if (run!==job || job.stop || departed) return;
                if (!lock) { job.reason='Error — Auto Repeat is active in another tab';return; }
                while (!job.stop && !departed && job.completed<job.config.count) {
                    let result;
                    for (let attempt=0;attempt<2;attempt++) {
                        const allowed=await awaitSendGate(job);
                        if (job.stop || departed) break;
                        if (!allowed || window.tarvxTourActive || document.querySelector('dialog[open]')) {
                            job.reason='Error — conversation or send state changed';job.stop=true;break;
                        }
                        job.inFlight=true;setStatus('Running — '+job.completed+' of '+job.config.count+' completed');schedule();
                        result=await window.tarvxChat.submit(job.config.prompt,'auto');job.inFlight=false;
                        if (job.stop || departed) {
                            if (result?.outcome==='saved') job.completed++;
                            break;
                        }
                        if (result?.outcome==='saved' && result.conversationId===job.cid) break;
                        if (attempt===0 && result?.outcome==='failed' && result.autoRetrySafe===true && job.config.retry_once) {
                            setStatus('Retrying in 30s — '+job.completed+' of '+job.config.count+' completed');
                            await new Promise(resolve => {
                                const timer=setTimeout(() => { job.wake=null;resolve(); },30000);
                                job.wake=() => { clearTimeout(timer);job.wake=null;resolve(); };
                            });
                            if (job.stop || departed) break;
                        } else { job.reason='Error — reply was not confirmed saved; review chat before continuing';job.stop=true;break; }
                    }
                    if (job.stop || departed) break;
                    if (result?.outcome!=='saved') { job.reason='Error — completion could not be confirmed';break; }
                    job.completed++;
                }
            });
        } catch (_) { job.reason='Error — run interrupted; review chat before continuing'; }
        finally { job.driving=false;if (!departed) finish(job,job.reason || (job.completed===job.config.count ? 'Finished' : 'Stopped')); }
    }
    start.addEventListener('click', () => {
        sync();if (start.disabled || run) return;
        const state=busy();
        run={config:clone(settings.auto_repeat),completed:0,cid:boundId,stop:false,inFlight:false,driving:false,
            waiting:state.busy ? state.request.requestId : null};
        window.tarvxAutomationActive=true;
        if (run.waiting!==null) setStatus('Armed / Waiting for current AI response — 0 completed');else void drive(run);
        changed();schedule();
    });
    document.addEventListener('tarvx-chat-request-complete', async event => {
        const result=event.detail, job=run;
        if (departed) return;
        if (job?.waiting===result.requestId && result.outcome!=='saved') { stopRun('Error — original manual reply was not confirmed saved');return; }
        if (!boundId && (result.startedConversationId==='' || result.startedConversationId===result.conversationId) && result.outcome==='saved' && result.source==='manual' && result.conversationId===busy().conversationId) {
            boundId=result.conversationId;binding=true;schedule();
            if (staged) await persist(clone(settings));else await load();
            binding=false;
        }
        if (job && run===job && !job.stop && job.waiting===result.requestId) {
            if (!ready || busy().conversationId!==result.conversationId || (job.cid && job.cid!==result.conversationId)) { stopRun('Error — conversation binding could not be confirmed');return; }
            job.cid=result.conversationId;job.waiting=null;void drive(job);
        }
        schedule();
    });
    // Mutating chat/model controls cannot interleave during the entire sequence,
    // including retry countdowns and Armed. Draft text itself remains editable.
    const mutationControls = '#send-button, #model-selector, #fallback-mode, #fallback-first, #fallback-second, #fallback-third, #fallback-fourth, #fallback-fifth, #fallback-max-attempts, #fallback-save, .retry-button, .user-message-actions button:not(.copy-message-button), .regenerate-response-button, .regeneration-controls button, .exchange-editor button';
    for (const name of ['click','change','submit']) document.addEventListener(name,event => {
        if (!run) return;
        if (event.target.closest(mutationControls) || (name==='submit' && event.target.id==='prompt-form')) {
            event.preventDefault();event.stopImmediatePropagation();
        }
    },true);
    const leave = () => { departed=true;stopRun(); };
    window.addEventListener('pagehide',leave);window.addEventListener('beforeunload',() => stopRun());
    window.addEventListener('pageshow',event => { if (event.persisted) location.reload(); });
    document.querySelector('form[action="/logout"]')?.addEventListener('submit',leave);
    for (const name of ['tarvx-chat-updated','tarvx-chat-request-state','tarvx-conversation-send-state']) document.addEventListener(name,schedule);
    new MutationObserver(schedule).observe(document.body,{subtree:true,attributes:true,attributeFilter:['disabled','open','class','hidden']});
    fillAuto();renderQuick();void load();
})();
