/* Saved configuration only; no durable/background execution or provider calls. */
(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const panel = $('tools-sidebar'), toggle = $('tools-toggle'), close = $('tools-close');
    const toolsWindow = $('tools-window'), editor = $('tools-prompt-editor');
    const tabs = [...panel.querySelectorAll('[role=tab]')];
    const otherDialog = () => document.querySelector('dialog[open]:not(#tools-window)');
    const mobileTools = matchMedia('(max-width:680px)');
    const tabList = panel.querySelector('.tools-nav');
    const quickLists = {global:$('quick-global-list'), local:$('quick-local-list')};
    const add = $('quick-prompt-add'), status = $('tools-settings-status');
    const scopeSelect = $('tools-prompt-scope'), autoScopes = $('auto-repeat-scope');
    const scopeNames = {global:'Global', local:'This Chat'};
    const prompt = $('auto-repeat-prompt'), count = $('auto-repeat-count'), retry = $('auto-repeat-retry');
    const start = $('auto-repeat-start'), stop = $('auto-repeat-stop'), outsideStop = $('tools-stop-outside'), headerStop = $('tools-stop-header');
    const saveAuto = $('auto-repeat-save'), reload = $('tools-reload');
    const closeReview = $('tools-close-review'), models = window.tarvxToolsModels;
    let closing = false, pressedBackdrop = false, activeSection = 'fallback-settings', toolsInvoker;
    const emptyAuto = () => ({prompt:'', count:1, retry_once:false});
    const emptySettings = () => ({quick_prompts:[], auto_repeat:emptyAuto()});
    let boundId = window.tarvxChat.state().conversationId;
    const stores = {global:null, local:boundId ? null : emptySettings()};
    let autoScope = 'global', pendingWrite, loadSerial = 0;
    let saving = false, dirty = false, staged = false, departed = false, binding = false;
    let editing = null, editorOriginal, run = null, queued = false;
    const clone = value => JSON.parse(JSON.stringify(value));
    const config = () => stores[autoScope]?.auto_repeat;
    const autoDraft = () => ({prompt:prompt.value.trim(),count:Number(count.value),retry_once:retry.checked});
    const quickDraft = () => [scopeSelect.value, $('tools-label').value, $('tools-message').value];
    function autoDraftError(draft) {
        if (!Number.isInteger(draft.count) || draft.count < 1 || draft.count > 15 || prompt.value.length > 32000)
            return 'Choose 1–15 repetitions and a message up to 32,000 characters.';
        if (autoScope === 'local' && !draft.prompt)
            return 'Enter a Repeat prompt for This Chat, or use Remove override to return to Global.';
        return '';
    }
    function markUnsaved(section, unsaved) {
        const tab = $('tools-tab-' + section);
        hidden(tab.querySelector('.tools-dirty-mark'), !unsaved);
        if (unsaved) tab.setAttribute('aria-describedby', 'tools-unsaved-description');
        else tab.removeAttribute('aria-describedby');
    }
    const canAdd = scope => Boolean(stores[scope] && stores[scope].quick_prompts.length < 5);
    const defaultScope = () => (stores.local?.auto_repeat.prompt || !stores.global) ? 'local' : 'global';
    const activeChat = () => Boolean(boundId && boundId === busy().conversationId);
    function say(text) { if (status.textContent !== text) status.textContent = text; }
    function disabled(node,value) { if (node.disabled !== Boolean(value)) node.disabled = Boolean(value); }
    function hidden(node,value) { if (node.hidden !== Boolean(value)) node.hidden = Boolean(value); }
    function busy() { return window.tarvxChat.state(); }
    function changed() { document.dispatchEvent(new Event('tarvx-chat-updated')); }
    let hasRunStatus = false;
    function setStatus(label, job = run) {
        if (job) hasRunStatus = true;
        const text = label + ' · ' + (job?.completed ?? 0) + '/' + (job?.config.count ?? (config()?.count ?? 1)) + ' completed';
        for (const id of ['auto-repeat-status', 'tools-run-summary', 'tools-header-run']) {
            if ($(id).textContent !== text) $(id).textContent = text;
        }
    }
    function selectSection(id, focus = false) {
        const chosen = tabs.find(tab => tab.getAttribute('aria-controls') === id);
        if (!chosen) return;
        activeSection = id;
        for (const tab of tabs) {
            const section = $(tab.getAttribute('aria-controls'));
            const selected = tab === chosen;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            section.hidden = !selected;
            section.open = selected;
            section.setAttribute('role', 'tabpanel');
            section.setAttribute('aria-labelledby', tab.id);
        }
        if (focus) chosen.focus({preventScroll:true});
    }
    function showTools(section) {
        if (window.tarvxTourActive || otherDialog()) return false;
        if (!toolsWindow.open) {
            toolsInvoker = document.activeElement;
            window.tarvxWorkspace?.close(false);
            if (!$('prompt-suggestions-menu').hidden) $('prompt-suggestions-toggle').click();
            if (matchMedia('(max-width:700px)').matches && document.body.classList.contains('sidebar-open')) $('sidebar-toggle').click();
            panel.hidden = false;
            toolsWindow.showModal();
            toggle.setAttribute('aria-expanded', 'true');
            document.body.classList.add('tools-open');
            $('user-prompt-navigation').hidden = true;
        }
        selectSection(section || activeSection, Boolean(section));
        if (!section) close.focus({preventScroll:true});
        schedule();
        return true;
    }
    function transferTools(focus = true) {
        if (!toolsWindow.open) return;
        toolsWindow.close();
        panel.hidden = true;
        for (const tab of tabs) {
            const section = $(tab.getAttribute('aria-controls'));
            section.open = false;
            section.removeAttribute('role');
            section.removeAttribute('aria-labelledby');
        }
        toggle.setAttribute('aria-expanded', 'false');
        document.body.classList.remove('tools-open');
        if (focus) {
            const target = toolsInvoker?.isConnected && toolsInvoker.tabIndex >= 0 && toolsInvoker.getClientRects().length && !toolsInvoker.disabled
                ? toolsInvoker : toggle;
            target.focus({preventScroll:true});
        }
        document.dispatchEvent(new Event('tarvx-chat-updated'));
        schedule();
    }

    function chooseClose(title, detail, saveLabel, discardLabel, cancelLabel = 'Keep editing') {
        $('tools-close-heading').textContent = title;
        $('tools-close-detail').textContent = detail;
        $('tools-close-save').textContent = saveLabel;
        $('tools-close-discard').textContent = discardLabel;
        $('tools-close-keep').textContent = cancelLabel;
        closeReview.returnValue = 'keep';
        return new Promise(resolve => {
            closeReview.addEventListener('close', () => resolve(closeReview.returnValue), {once:true});
            closeReview.showModal();
        });
    }

    async function requestToolsClose() {
        if (!toolsWindow.open || closing || otherDialog()) return;
        if (saving || models.state().saving) {
            say('Wait for settings to finish saving before closing Tools.');
            return;
        }
        const invoker = document.activeElement;
        let focusReview = false;
        closing = true;
        try {
            if (models.state().dirty || models.state().pending) {
                selectSection('fallback-settings');
                let outcome = await models.save();
                while (outcome === 'failed' && !departed && toolsWindow.open) {
                    const choice = await chooseClose('Model settings could not be saved', models.state().error,
                        'Retry', 'Discard changes', 'Cancel');
                    if (departed || !toolsWindow.open || !['save','discard'].includes(choice)) return;
                    if (choice === 'discard') {
                        if (!await models.discard()) continue;
                        outcome = 'saved';
                    } else outcome = await models.save();
                }
                focusReview = outcome === 'review';
                if (outcome !== 'saved') return;
            }
            if (dirty && !departed && !panel.hidden) {
                selectSection('tools-auto-section');
                const choice = await chooseClose('Unsaved Auto Repeat settings', 'Save or discard your staged Auto Repeat changes before closing Tools.', 'Save changes', 'Discard changes');
                if (departed || panel.hidden || !['save','discard'].includes(choice)) return;
                if (choice === 'save' && !await saveAutoSettings()) return;
                if (choice === 'discard') {
                    if (!stores[autoScope]) {
                        await load();
                        if (!stores[autoScope]) return;
                        fillAuto();
                    } else {
                        fillAuto();
                        say('Restored ' + scopeNames[autoScope] + ' Auto Repeat settings.');
                    }
                }
            }
            if (!departed) transferTools();
        } finally {
            closing = false;
            if (toolsWindow.open && !otherDialog()) {
                if (focusReview) $('fallback-approve-recipients').focus();
                else {
                    const focus = panel.contains(invoker) && invoker.tabIndex >= 0 && invoker.getClientRects().length && !invoker.disabled ? invoker : close;
                    focus.focus({preventScroll:true});
                }
            }
            schedule();
        }
    }
    window.tarvxTools = {
        close(focus) {
            const model = models.state();
            if (!closing && !model.dirty && !model.pending && !model.saving) transferTools(focus);
        },
        canPreview:() => !toolsWindow.open && !pendingWrite && !binding && !closing && !run,
        open(section) {
            return showTools(section === 'export' ? 'export-menu' : section === 'shortcuts' ? 'keyboard-shortcuts-guide' : section);
        }
    };
    toggle.addEventListener('click', () => toolsWindow.open ? void requestToolsClose() : showTools());
    close.addEventListener('click', requestToolsClose);
    toolsWindow.addEventListener('cancel', event => {
        event.preventDefault();
        void requestToolsClose();
    });
    toolsWindow.addEventListener('pointerdown', event => { pressedBackdrop = event.target === toolsWindow; });
    toolsWindow.addEventListener('click', event => {
        if (pressedBackdrop && event.target === toolsWindow) void requestToolsClose();
        pressedBackdrop = false;
    });
    toolsWindow.addEventListener('keydown', event => {
        if (event.key !== 'Tab' || event.defaultPrevented) return;
        const controls = [...panel.querySelectorAll('button, input, select, textarea, summary, a[href]')]
            .filter(node => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length);
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
        }
    });
    function orientTabs() {
        tabList.setAttribute('aria-orientation', mobileTools.matches ? 'horizontal' : 'vertical');
    }
    mobileTools.addEventListener('change', orientTabs);
    orientTabs();
    window.addEventListener('load', () => {
        const target = new URLSearchParams(location.search).get('tools');
        const sections = {models:'fallback-settings', quick:'tools-quick-section', repeat:'tools-auto-section',
            export:'export-menu', shortcuts:'keyboard-shortcuts-guide'};
        if (Object.hasOwn(sections, target)) showTools(sections[target]);
    });
    for (const [index, tab] of tabs.entries()) {
        tab.addEventListener('click', () => selectSection(tab.getAttribute('aria-controls')));
        tab.addEventListener('keydown', event => {
            const steps = {ArrowLeft:-1, ArrowUp:-1, ArrowRight:1, ArrowDown:1};
            if (!(event.key in steps) && event.key !== 'Home' && event.key !== 'End') return;
            event.preventDefault();
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                : (index + steps[event.key] + tabs.length) % tabs.length;
            selectSection(tabs[next].getAttribute('aria-controls'), true);
        });
    }
    function sync() {
        queued = false;if (departed || window.tarvxTourActive) return;
        markUnsaved('fallback-settings', models.state().dirty);
        markUnsaved('tools-auto-section', dirty);
        markUnsaved('tools-quick-section', editor.open && quickDraft().some((value, i) => value !== editorOriginal[i]));
        const state = busy(), active = Boolean(run);
        const guarded = departed || state.blocked || state.busy || saving || binding || active || !activeChat();
        for (const [scope, list] of Object.entries(quickLists)) {
            list.querySelectorAll('.quick-send').forEach(b => { disabled(b,guarded || !stores[scope] || editor.open); });
            list.querySelectorAll('.quick-edit, .quick-delete').forEach(b => { disabled(b,saving || active || !stores[scope]); });
        }
        disabled(add,saving || binding || active || !Object.keys(stores).some(canAdd));
        const locked = saving || binding || active;
        const saved = config(), source = $('auto-repeat-source');
        const sourceText = !saved ? scopeNames[autoScope] + ' settings unavailable.' :
            autoScope === 'local' && !boundId ? 'This Chat settings are staged until the first reply is saved.' :
            autoScope === 'global' ? (saved.prompt ? 'Using Global settings.' : 'No Global repeat prompt saved.') :
            saved.prompt ? 'Using this chat’s override.' : 'No override. This chat uses Global settings.';
        if (source.textContent !== sourceText) source.textContent = sourceText;
        [prompt,count].forEach(n => { disabled(n,locked || !saved); });
        disabled(saveAuto, locked || !saved || !dirty);
        const localStaged = autoScope === 'local' && !boundId;
        const autoSaveState = saveAuto.getAttribute('aria-busy') === 'true' ? 'saving' :
            !saved ? 'unavailable' : dirty ? (autoDraftError(autoDraft()) ? 'invalid' : 'dirty') :
            localStaged ? 'staged' : 'saved';
        saveAuto.dataset.state = autoSaveState;
        const autoSaveLabel = autoSaveState === 'saved' ? 'Settings saved' : autoSaveState === 'saving' ? 'Saving…' :
            autoSaveState === 'staged' && staged ? 'Settings staged' : 'Save settings';
        if (saveAuto.textContent !== autoSaveLabel) saveAuto.textContent = autoSaveLabel;
        disabled(retry,locked || !config() || !models.retryEligible());
        for (const control of autoScopes.querySelectorAll('button')) {
            disabled(control,locked || !stores[control.dataset.scope]);
            control.setAttribute('aria-pressed',String(control.dataset.scope === autoScope));
        }
        hidden($('auto-repeat-discard'),!dirty);
        disabled($('auto-repeat-discard'),locked);
        const remove = $('auto-repeat-remove-override');
        hidden(remove,autoScope !== 'local' || !config()?.prompt);
        disabled(remove,locked || dirty || !stores.global);
        const canArm = state.busy && state.request?.source === 'manual' && !state.unknown && !state.modelBlocked;
        const canBindNew = !boundId && !state.conversationId && canArm && (autoScope === 'global' || staged);
        disabled(start,active || saving || binding || dirty || !config()?.prompt ||
            (!activeChat() && !canBindNew) || (!canArm && (state.busy || state.blocked)) ||
            !navigator.locks || window.tarvxTourActive || Boolean(otherDialog()));
        start.textContent = canArm ? 'Start after current reply' : 'Start';
        disabled(stop,!active || run.stop);disabled(outsideStop,stop.disabled);disabled(headerStop,stop.disabled);hidden(headerStop,!active);hidden($('tools-header-run'),!active);
        hidden($('tools-run-indicator'),!active);
        // Leave the draft editable. Its Send path is separately gated as well.
        if (active) {
            document.querySelectorAll('#fallback-settings input, #fallback-settings select, #fallback-settings button').forEach(n=>disabled(n,true));
            disabled($('send-button'),true);
            [$('model-selector'), $('fallback-mode'), $('fallback-first'), $('fallback-second'), $('fallback-third'), $('fallback-fourth'), $('fallback-fifth'), $('fallback-max-attempts')]
                .filter(Boolean).forEach(n => { disabled(n,true); });
        }
        if (!navigator.locks && (stores.global || stores.local)) say('Auto Repeat needs browser tab coordination (Web Locks). Quick Prompts remain available.');
    }
    function schedule() { if (!queued && !departed) { queued = true;requestAnimationFrame(sync); } }
    function fillAuto() {
        const saved = config() || emptyAuto();
        prompt.value = saved.prompt;count.value = saved.count;retry.checked = saved.retry_once;dirty = false;
        if (!hasRunStatus) setStatus('Stopped');
    }
    function chooseAutoScope(scope) {
        if (!stores[scope] || scope === autoScope || saving || binding || run) return;
        if (dirty) { say('Save or discard the current Auto Repeat edits before switching scope.');return; }
        autoScope = scope;
        hasRunStatus = false;
        fillAuto();schedule();
    }
    autoScopes.addEventListener('click', event => {
        const control = event.target.closest('button[data-scope]');
        if (control) chooseAutoScope(control.dataset.scope);
    });
    $('auto-repeat-discard').addEventListener('click', () => {
        if (run || saving || binding) return;
        const restored = Boolean(config());
        fillAuto();say(restored ? 'Restored ' + scopeNames[autoScope] + ' Auto Repeat settings.' : 'Unsaved edits discarded. Reload to review saved settings.');schedule();
    });
    function button(text, className, action, label) {
        const b = document.createElement('button');b.type = 'button';b.textContent = text;b.className = className;
        if (label) b.setAttribute('aria-label', label);b.addEventListener('click', action);return b;
    }
    function renderQuick() {
        for (const [scope, list] of Object.entries(quickLists)) {
            list.replaceChildren();
            const current = stores[scope];
            if (!current?.quick_prompts.length) {
                const p = document.createElement('p');p.className='tools-hint';
                p.textContent = current ? 'No Quick Prompts yet.' : 'Settings unavailable.';
                list.append(p);
            }
            current?.quick_prompts.forEach((entry,index) => {
                const row = document.createElement('div');row.className = 'quick-prompt-row';
                row.append(button(entry.label,'quick-send',async () => {
                    const state = busy();
                    if (departed || run || stores[scope] !== current || saving || binding ||
                        !activeChat() || state.busy || state.blocked) return;
                    await window.tarvxChat.submit(entry.prompt,'quick');schedule();
                }, 'Send Quick Prompt: '+entry.label),
                button('Edit','quick-edit',() => openEditor(scope,index),'Edit '+entry.label+' ('+scopeNames[scope]+')'),
                button('Delete','quick-delete',async () => {
                    if (departed || run || saving || stores[scope] !== current) return;
                    const next = clone(current);next.quick_prompts.splice(index,1);
                    await persist(scope,next);
                },'Delete '+entry.label+' ('+scopeNames[scope]+')'));list.append(row);
            });
        }
        schedule();
    }
    function equalSettings(actual, expected) {
        return actual.quick_prompts.length === expected.quick_prompts.length &&
            actual.quick_prompts.every((entry,index) => entry.label === expected.quick_prompts[index].label &&
                entry.prompt === expected.quick_prompts[index].prompt) &&
            Object.entries(expected.auto_repeat).every(([key,value]) => actual.auto_repeat[key] === value);
    }
    async function requestSettings(scope, id, data) {
        const url = scope === 'global' ? '/account/prompt-tools' : '/conversation/'+encodeURIComponent(id)+'/tools';
        const controller = new AbortController(), timer = setTimeout(() => controller.abort(),15000);
        try {
            const response = await fetch(url, {
                method:data ? 'POST' : 'GET', cache:'no-store', redirect:'error', signal:controller.signal,
                headers:data ? {'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken} : {},
                ...(data ? {body:JSON.stringify(data)} : {})});
            const result = await response.json();
            if ([400,413].includes(response.status) && typeof result?.error === 'string') {
                const error = new Error(result.error);
                error.rejected = true;
                throw error;
            }
            const settings = result?.settings, auto = settings?.auto_repeat;
            if (!response.ok || !Array.isArray(settings?.quick_prompts) || settings.quick_prompts.length > 5 ||
                settings.quick_prompts.some(entry => typeof entry?.label !== 'string' || typeof entry?.prompt !== 'string') ||
                typeof auto?.prompt !== 'string' || !Number.isInteger(auto.count) || auto.count < 1 || auto.count > 15 ||
                typeof auto.retry_once !== 'boolean') {
                if ([401,403,404].includes(response.status)) stopRun('Error — authentication or conversation access changed');
                throw new Error('Tools settings unavailable.');
            }
            if (data && !equalSettings(settings,data)) throw new Error('Tools save not confirmed.');
            return settings;
        } finally { clearTimeout(timer); }
    }
    async function load(preserveEdits = false, localOnly = false) {
        const serial = ++loadSerial, id = boundId;
        const scopes = localOnly ? ['local'] : id ? ['global','local'] : ['global'];
        saving = true;schedule();
        try {
            const values = await Promise.allSettled(scopes.map(scope => requestSettings(scope,id)));
            if (departed || serial !== loadSerial || id !== boundId || id !== busy().conversationId) return;
            const failures = [];
            for (const [index,scope] of scopes.entries()) {
                const result = values[index];
                stores[scope] = result.status === 'fulfilled' ? result.value : null;
                if (!stores[scope]) failures.push(scopeNames[scope]);
            }
            // A failed reload cannot discard a staged edit or silently switch its scope.
            if (!(dirty && (preserveEdits || failures.length))) {
                if (!preserveEdits || !stores[autoScope]) autoScope = defaultScope();
                fillAuto();
            }
            renderQuick();
            say(failures.length ? failures.join(' and ') + ' settings unavailable. Check the manual Tools migration and reload.' :
                stores.global ? 'Global settings apply to all chats.' : '');
            reload.hidden = failures.length === 0 && Boolean(stores.global) && Boolean(stores.local);
        } finally { if (serial === loadSerial) { saving = false;schedule(); } }
    }
    function persist(scope, next) {
        if (departed || saving || run && !binding || !stores[scope]) return Promise.resolve(false);
        saving = true;schedule();
        const id = boundId;
        pendingWrite = (async () => {
            try {
                const data = scope === 'local' && !id ? clone(next) : await requestSettings(scope,id,next);
                if (departed || scope === 'local' && id !== busy().conversationId) return false;
                stores[scope] = data;
                if (scope === 'local') staged = !id;
                say(scope === 'local' && !id ? 'Staged in this page only; saved after the first confirmed reply.' :
                    'Saved ' + (scope === 'global' ? 'globally.' : 'to this chat.'));
                reload.hidden = Boolean(stores.global) && Boolean(stores.local);
                renderQuick();
                return true;
            } catch (error) {
                if (error.rejected) {
                    say(error.message);
                    return false;
                }
                stores[scope] = null;reload.hidden = false;
                say(scopeNames[scope] + ' save could not be confirmed. Reload Tools settings before trying again.');
                renderQuick();
                return false;
            }
        })().finally(() => { pendingWrite = null;saving = false;schedule(); });
        return pendingWrite;
    }
    reload.addEventListener('click', () => { if (!run && !saving && !binding) void load(true); });
    function openEditor(scope, index = null) {
        if (run || saving || binding) return;
        if (index === null) scope = ['local','global'].find(canAdd);
        if (!scope || !stores[scope]) return;
        editing = index === null ? null : {scope,index};
        const item = editing ? stores[scope].quick_prompts[index] : {label:'',prompt:''};
        for (const option of scopeSelect.options) option.disabled = !editing && !canAdd(option.value);
        scopeSelect.value = scope;scopeSelect.disabled = Boolean(editing);
        $('tools-label').value = item.label;$('tools-message').value = item.prompt;$('tools-editor-error').textContent='';
        editorOriginal = quickDraft();
        editor.showModal();$('tools-label').focus();schedule();
    }
    add.addEventListener('click', () => openEditor());
    $('tools-editor-cancel').addEventListener('click', () => { if (!saving) editor.close(); });
    editor.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    editor.addEventListener('input', schedule);
    editor.addEventListener('close', schedule);
    $('tools-editor-form').addEventListener('submit', async event => {
        event.preventDefault();if (saving || run || binding) return;
        const scope = editing?.scope || scopeSelect.value;
        if (!stores[scope] || (!editing && !canAdd(scope))) return;
        const entry = {label:$('tools-label').value.trim(),prompt:$('tools-message').value.trim()};
        if (!entry.label || !entry.prompt) { $('tools-editor-error').textContent='Enter a label and message.';return; }
        const next = clone(stores[scope]);if (editing === null) next.quick_prompts.push(entry);else next.quick_prompts[editing.index]=entry;
        scopeSelect.disabled = true;
        editor.querySelectorAll('button').forEach(b => { b.disabled=true; });
        if (await persist(scope,next)) editor.close();
        else $('tools-editor-error').textContent=status.textContent;
        scopeSelect.disabled = Boolean(editing);
        editor.querySelectorAll('button').forEach(b => { b.disabled=false; });
    });
    [prompt,count,retry].forEach(n => n.addEventListener('input', () => {
        const saved = config();
        if (saved) dirty = prompt.value !== saved.prompt || count.value !== String(saved.count) || retry.checked !== saved.retry_once;
        disabled(start,true);
        schedule();
    }));
    async function saveAutoSettings() {
        if (run || saving || binding || !config() || !dirty) return false;
        const draft = autoDraft();
        const error = autoDraftError(draft);
        if (error) {
            say(error);
            return false;
        }
        const scope = autoScope, next=clone(stores[scope]);
        next.auto_repeat = draft;
        saveAuto.setAttribute('aria-busy', 'true');
        try {
            const saved = await persist(scope,next);
            if (saved) fillAuto();
            return saved;
        } finally {
            saveAuto.setAttribute('aria-busy', 'false');
            schedule();
        }
    }
    saveAuto.addEventListener('click', saveAutoSettings);
    $('auto-repeat-remove-override').addEventListener('click', async () => {
        if (autoScope !== 'local' || run || saving || binding || dirty || !stores.local?.auto_repeat.prompt || !stores.global) return;
        const next = clone(stores.local);next.auto_repeat = emptyAuto();
        if (await persist('local',next)) {
            chooseAutoScope('global');
            say(boundId ? 'This Chat override removed. Using saved Global settings.' : 'Staged override removed. Using saved Global settings.');
        }
    });
    function finish(job, text) {
        if (run !== job) return;
        run=null;window.tarvxAutomationActive=false;setStatus(text,job);
        // Restore through existing model/fallback guards, then let their renderers refresh.
        if (!busy().busy) {
            modelSelector.disabled = modelSaving || fallbackSaving;
            [fallbackModeSelect,fallbackFirst,fallbackSecond].forEach(n => { n.disabled=false; });
            updateManualSendButton();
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
                        if (!allowed || window.tarvxTourActive || otherDialog()) {
                            job.reason='Error — conversation or send state changed';job.stop=true;break;
                        }
                        job.inFlight=true;setStatus('Running');schedule();
                        result=await window.tarvxChat.submit(job.config.prompt, 'auto', attempt ? result?.retryTicket : null);job.inFlight=false;
                        if (job.stop || departed) {
                            if (result?.outcome==='saved') job.completed++;
                            break;
                        }
                        if (result?.outcome==='saved' && result.conversationId===job.cid) break;
                        if (attempt===0 && result?.outcome==='failed' && result.autoRetrySafe===true && result.retryTicket && job.config.retry_once && models.retryEligible()) {
                            setStatus('Retrying in 30s');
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
                    if (job.completed < job.config.count) setStatus('Running');
                }
            });
        } catch (_) { job.reason='Error — run interrupted; review chat before continuing'; }
        finally { job.driving=false;if (!departed) finish(job,job.reason || (job.completed===job.config.count ? 'Finished' : 'Stopped')); }
    }
    start.addEventListener('click', () => {
        sync();if (start.disabled || run) return;
        const state=busy();
        run={config:clone(config()),scope:autoScope,completed:0,cid:boundId,stop:false,inFlight:false,driving:false,
            waiting:state.busy ? state.request.requestId : null};
        window.tarvxAutomationActive=true;
        if (run.waiting!==null) setStatus('Armed / Waiting for current AI response');else void drive(run);
        changed();schedule();
    });
    document.addEventListener('tarvx-chat-request-complete', async event => {
        const result=event.detail, job=run;
        if (departed) return;
        if (job?.waiting===result.requestId && result.outcome!=='saved') { stopRun('Error — original manual reply was not confirmed saved');return; }
        if (!boundId && (result.startedConversationId==='' || result.startedConversationId===result.conversationId) && result.outcome==='saved' && result.source==='manual' && result.conversationId===busy().conversationId) {
            binding=true;schedule();
            try {
                if (pendingWrite) await pendingWrite;
                if (departed || busy().conversationId !== result.conversationId) return;
                boundId = result.conversationId;
                if (staged && stores.local) {
                    if (!await persist('local', clone(stores.local))) {
                        if (job?.waiting === result.requestId) stopRun('Error — staged settings could not be confirmed');
                        return;
                    }
                } else await load(true, Boolean(stores.global));
            } finally {
                binding = false;
                schedule();
            }
        }
        if (job && run===job && !job.stop && job.waiting===result.requestId) {
            if (!stores[job.scope] || busy().conversationId!==result.conversationId || (job.cid && job.cid!==result.conversationId)) { stopRun('Error — conversation binding could not be confirmed');return; }
            job.cid=result.conversationId;job.waiting=null;void drive(job);
        }
        schedule();
    });
    // Mutating chat/model controls cannot interleave during the entire sequence,
    // including retry countdowns and Armed. Draft text itself remains editable.
    const mutationControls = '#send-button, #model-selector, #fallback-mode, #fallback-first, #fallback-second, #fallback-third, #fallback-fourth, #fallback-fifth, #fallback-max-attempts, .retry-button, .user-message-actions button:not(.copy-message-button), .regenerate-response-button, .regeneration-controls button, .exchange-editor button';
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
    for (const name of ['tarvx-chat-updated','tarvx-chat-request-state','tarvx-conversation-send-state','tarvx-provider-changed']) document.addEventListener(name,schedule);
    new MutationObserver(schedule).observe(document.body,{subtree:true,attributes:true,attributeFilter:['disabled','open','class','hidden']});
    fillAuto();renderQuick();void load();
})();
