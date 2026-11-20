/* Settings edits the same account preferences as Dashboard. */
(() => {
    const get = id => document.getElementById('settings-' + id);
    const config = JSON.parse(get('config').textContent);
    const dialog = get('dialog'), editor = get('editor'), tone = get('tone');
    const voiceMode = document.getElementById('voice-mode');
    const voiceStatus = document.getElementById('voice-settings-status');
    let savedVoiceMode = config.voice.mode, voiceReady = config.voice.ready;
    let voiceSaving = false, voiceUncertain = false;
    const voiceUnavailable = 'Account-wide voice setting unavailable until the database update is applied.';
    const tabs = Array.from(dialog.querySelectorAll('[role=tab]'));
    const radios = Array.from(dialog.querySelectorAll('[name=settings-theme]'));
    let savedTheme = config.theme, preview = savedTheme;
    let greetings = config.personal.greetings, savedTone = config.personal.tone;
    let editing = null, busy = false, uncertain = false;
    function say(message) { get('feedback').textContent = message; }
    function dirty() { return editor.value !== (editing === null ? '' : greetings[editing]); }
    function discardEditor() { return !dirty() || window.confirm('Discard your unsaved welcome message?'); }
    function selectTheme(value) {
        preview = value;
        document.documentElement.dataset.theme = value;
        radios.forEach(radio => { radio.checked = radio.value === value; });
    }
    function controls() {
        const locked = busy || uncertain;
        const unavailable = locked || !config.ready;
        voiceMode.dataset.preferenceReadonly = String(locked || !voiceReady);
        voiceMode.dataset.preferenceBlocked = String(voiceSaving || voiceUncertain);
        document.dispatchEvent(new Event('tarvx-voice-preference'));
        tone.disabled = unavailable;
        editor.readOnly = unavailable;
        for (const button of get('personal').querySelectorAll('button')) button.disabled = unavailable;
        get('theme-grid').disabled = locked || !config.themeReady;
        get('theme-save').disabled = locked || !config.themeReady || savedTheme === preview;
        get('theme-default').disabled = locked || !config.themeReady;
        get('close').disabled = busy;
        get('verify').hidden = !uncertain;
        tabs.forEach(tab => { tab.disabled = busy; });
        get('length').textContent = Array.from(editor.value.trim()).length + ' / 100';
        get('cancel-edit').hidden = editing === null;
        get('tone-description').textContent = tone.selectedOptions[0].dataset.description;
    }
    function edit(index) {
        editing = index;
        editor.value = index === null ? '' : greetings[index];
        get('editor-label').textContent = index === null ? 'Add a welcome message' : 'Edit welcome message';
        get('apply').textContent = index === null ? '+ Add' : 'Save changes';
        controls();
    }
    function renderList() {
        const list = get('greetings');
        list.replaceChildren();
        get('count').textContent = greetings.length + ' / 30';
        if (!greetings.length) {
            const item = document.createElement('li');
            item.className = 'settings-greeting-empty';
            item.textContent = 'Default greeting · ' + config.defaultWelcome;
            list.append(item);
        }
        greetings.forEach((value, index) => {
            const item = document.createElement('li'), label = document.createElement('span');
            label.textContent = value;
            const buttons = document.createElement('div');
            buttons.className = 'settings-row-actions';
            item.append(label, buttons);
            for (const action of ['Edit','Delete']) {
                const button = document.createElement('button');
                button.type = 'button';
                const description = action + ' welcome message: ' + value;
                button.setAttribute('aria-label', description);
                button.title = description;
                button.append(get(action.toLowerCase() + '-icon').content.cloneNode(true));
                button.onclick = () => {
                    if (action === 'Edit') {
                        if (discardEditor()) { edit(index); editor.focus(); }
                    } else if (window.confirm('Delete welcome message “' + value + '”?') && discardEditor()) {
                        save('greetings', greetings.filter((_, i) => i !== index));
                    }
                };
                buttons.append(button);
            }
            list.append(item);
        });
    }
    async function save(action, value) {
        if (busy || uncertain) return;
        const theme = action === 'appearance';
        const voice = action === 'voice';
        const feedback = voice ? message => { voiceStatus.textContent = message; } : say;
        const field = voice ? 'mode' : action === 'greetings' ? 'welcome_messages' : action === 'tone' ? 'response_tone' : action;
        busy = true;
        voiceSaving = voice;
        controls();
        feedback('Saving…');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch(voice ? '/settings/voice-input' : theme ? '/dashboard/appearance' : '/dashboard/personalization', {
                method:'POST', signal:controller.signal, redirect:'error',
                headers:{'Content-Type':'application/json','X-CSRF-Token':config.csrf},
                body:JSON.stringify(voice ? {mode:value} : theme ? {appearance:value} : {action,[action]:value})
            });
            if ([400,401,403,409,413].includes(response.status)) {
                const error = await response.json().catch(() => ({}));
                if (theme) selectTheme(savedTheme);
                tone.value = savedTone;
                if (voice) {
                    if (response.status === 409) voiceReady = false;
                    voiceMode.value = savedVoiceMode;
                    feedback(voiceReady ? 'Could not save that choice. Previous setting restored.' : voiceUnavailable);
                } else feedback(error.error || 'Save rejected. Review your settings.');
                return;
            }
            const data = await response.json();
            if (!response.ok || JSON.stringify(data.saved?.[field]) !== JSON.stringify(value)) throw Error();
            if (theme) savedTheme = value;
            else if (voice) voiceMode.value = savedVoiceMode = value;
            else if (action === 'tone') savedTone = value;
            else { greetings = value; edit(null); renderList(); }
            feedback(voice ? 'Saved to your account. Applies to future recordings on all devices.' : 'Saved.');
        } catch {
            uncertain = true;
            if (theme) selectTheme(savedTheme);
            tone.value = savedTone;
            if (voice) {
                voiceUncertain = true;
                voiceMode.value = savedVoiceMode;
                feedback('Save not confirmed. Reload to verify before changing again.');
            } else feedback('Save unconfirmed. Copy any unsaved text and reload to verify before editing.');
        } finally {
            clearTimeout(timer);
            busy = false;
            voiceSaving = false;
            controls();
        }
    }
    function activate(tab) {
        for (const item of tabs) {
            const selected = item === tab;
            item.tabIndex = selected ? 0 : -1;
            item.setAttribute('aria-selected', String(selected));
            document.getElementById(item.getAttribute('aria-controls')).hidden = !selected;
        }
        if (!uncertain) {
            let message = '';
            if (tab === tabs[0]) message = !config.themeReady ? 'Theme saving is unavailable.' : preview !== savedTheme ? 'Unsaved preview' : '';
            if (tab === tabs[1] && !config.ready) message = 'Personalization is unavailable for this account.';
            say(message);
        }
    }
    tabs.forEach((tab,i) => {
        tab.onclick = () => activate(tab);
        tab.onkeydown = event => {
            const target = {ArrowLeft:(i+2)%3,ArrowRight:(i+1)%3,Home:0,End:2}[event.key];
            if (target === undefined) return;
            event.preventDefault(); activate(tabs[target]); tabs[target].focus();
        };
    });
    radios.forEach(radio => { radio.onchange = () => {
        selectTheme(radio.value); say(preview === savedTheme ? '' : 'Unsaved preview'); controls();
    }; });
    get('theme-default').onclick = () => {
        selectTheme(config.defaultTheme); say(preview === savedTheme ? '' : 'Unsaved preview'); controls();
    };
    get('theme-save').onclick = () => save('appearance', preview);
    voiceMode.addEventListener('change', () => {
        if (busy || uncertain || !voiceReady || window.tarvxVoiceRecording || !dialog.open) {
            voiceMode.value = savedVoiceMode;
            return;
        }
        if (voiceMode.value !== savedVoiceMode) void save('voice', voiceMode.value);
    });
    tone.onchange = () => { if (tone.value !== savedTone) save('tone', tone.value); };
    editor.oninput = controls;
    get('apply').onclick = () => {
        const text = editor.value.trim();
        if (Array.from(text).length > 100 || !/[\p{L}\p{N}\p{S}\p{P}]/u.test(text) ||
            /\p{C}/u.test(text.replaceAll('\u200d',''))) return say('Enter 1–100 plain-text characters.');
        if (editing === null && greetings.length >= 30) return say('You can save up to 30 welcome messages.');
        if (greetings.some((v,i) => i !== editing && v.normalize() === text.normalize())) return say('That message already exists.');
        const next = greetings.slice();
        next[editing ?? next.length] = text;
        save('greetings', next);
    };
    get('cancel-edit').onclick = () => edit(null);
    function close() {
        if (busy) return;
        if (uncertain) { get('verify').focus(); return; }
        if (!discardEditor()) return;
        edit(null); selectTheme(savedTheme); controls(); dialog.close();
        activate(tabs[0]);
    }
    get('close').onclick = close;
    dialog.oncancel = event => { event.preventDefault(); close(); };
    function isBackdrop(event) {
        if (event.target !== dialog) return false;
        const {left, top, right, bottom} = dialog.getBoundingClientRect();
        return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
    }
    let backdropPress = false;
    dialog.addEventListener('pointerdown', event => {
        backdropPress = event.isPrimary && event.button === 0 && isBackdrop(event);
    });
    dialog.addEventListener('pointercancel', () => { backdropPress = false; });
    dialog.addEventListener('click', event => {
        const shouldClose = backdropPress && isBackdrop(event);
        backdropPress = false;
        if (shouldClose) close();
    });
    get('dashboard').onclick = event => { if (busy || uncertain || !discardEditor()) event.preventDefault(); };
    get('verify').onclick = () => { if (discardEditor()) location.reload(); };
    window.addEventListener('pageshow', event => {
        if (event.persisted) {
            if (voiceReady) {
                voiceUncertain = true;
                voiceStatus.textContent = 'Reload to verify the current voice setting.';
            }
            uncertain = true; controls(); say('Reload to verify current account settings before editing.');
        }
    });
    tone.value = savedTone;
    renderList(); controls(); activate(tabs[0]);
})();
