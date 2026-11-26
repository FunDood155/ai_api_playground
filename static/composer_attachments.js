/* Local pickers share the existing private Dropbox and transcription flows. */
(() => {
    'use strict';
    const byId = id => document.getElementById(id);
    const toggle = byId('composer-attachment-toggle');
    const menu = byId('composer-attachment-menu');
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    const documentPicker = byId('composer-local-file');
    const audioPicker = byId('composer-local-audio');
    const feedback = byId('composer-attachment-feedback');
    const status = byId('composer-attachment-status');
    const cancel = byId('composer-attachment-cancel');
    const retry = byId('composer-attachment-retry');
    const workspace = window.tarvxWorkspace;
    const composer = window.tarvxChat;
    const key = 'tarvx-attachment-chat:' + chatPageConfig.userId;
    const chatId = () => composer.state().conversationId;
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
    let controller = null, busy = false, waiting = false, departed = false;

    function pending() {
        try {
            const value = JSON.parse(sessionStorage.getItem(key));
            return value && uuid.test(value.request) && uuid.test(value.file) ? value : null;
        } catch (_) {
            return null;
        }
    }

    function savePending(value) {
        const record = JSON.stringify(value);
        sessionStorage.setItem(key, record);
        if (sessionStorage.getItem(key) !== record) throw Error('The browser could not save the attachment recovery record.');
    }

    function show(message, { recover = false, cancelUpload = false } = {}) {
        status.textContent = message;
        feedback.hidden = !message;
        retry.hidden = !recover;
        cancel.disabled = busy && !cancelUpload;
        cancel.textContent = cancelUpload ? 'Cancel upload' : recover ? 'Leave file in Dropbox' : 'Dismiss';
    }

    function hold(value) {
        waiting = value;
        updateManualSendButton();
    }

    function canBegin() {
        const state = composer.state();
        const voicePhase = document.querySelector('.voice-input').dataset.phase;
        return !departed && !loggingOut && !state.busy && !state.unknown && !state.blocked &&
            (!voicePhase || voicePhase === 'idle') && !window.tarvxAutomationActive &&
            !window.tarvxTourActive && !document.querySelector('dialog[open]');
    }

    function closeMenu(restore) {
        menu.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        if (restore) toggle.focus({preventScroll:true});
    }

    function openMenu(index = 0) {
        if (busy || !canBegin()) return;
        menu.hidden = false;
        toggle.setAttribute('aria-expanded', 'true');
        items[index].focus();
    }

    toggle.addEventListener('click', () => menu.hidden ? openMenu() : closeMenu(true));
    toggle.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            openMenu(event.key === 'ArrowUp' ? items.length - 1 : 0);
        }
    });
    menu.addEventListener('keydown', event => {
        const index = items.indexOf(document.activeElement);
        const next = {ArrowDown:(index+1)%items.length, ArrowUp:(index+items.length-1)%items.length, Home:0, End:items.length-1}[event.key];
        if (next !== undefined) {
            event.preventDefault();
            items[next].focus();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeMenu(true);
        } else if (event.key === 'Tab') {
            closeMenu(true);
        }
    });
    document.addEventListener('pointerdown', event => {
        if (!menu.hidden && !menu.parentElement.contains(event.target)) closeMenu(menu.contains(document.activeElement));
    });
    document.addEventListener('focusin', event => {
        if (!menu.hidden && !menu.parentElement.contains(event.target)) closeMenu(false);
    });

    function choose(picker) {
        closeMenu(true);
        picker.value = '';
        picker.click();
    }
    items[0].addEventListener('click', () => {
        if (!workspace.available()) {
            show('Common Dropbox is inactive or unavailable. Refresh the workspace before uploading.');
            closeMenu(true);
            return;
        }
        if (!chatId() && pending()) {
            closeMenu(true);
            show('A saved document is awaiting its attachment chat. Open it or leave the file in Dropbox.', {recover:true});
            return;
        }
        choose(documentPicker);
    });
    items[1].addEventListener('click', () => choose(audioPicker));

    function live(expectedCid, signal) {
        return !departed && !loggingOut && chatId() === expectedCid && !signal?.aborted;
    }

    async function openNewChat(record) {
        const signal = AbortSignal.timeout(15000);
        const result = record.cid ? {conversation_id:record.cid} : await workspace.attachmentChat(record.request, signal);
        if (!live('', signal)) throw Error('Open the saved chat from the sidebar or use the recovery option.');
        if (!/^[1-9]\d{0,18}$/.test(result.conversation_id)) throw Error('The attachment chat could not be confirmed.');
        savePending({...record, cid:result.conversation_id});
        composer.openAttachmentChat(result.conversation_id);
    }

    async function uploadDocument(file) {
        if (busy || !workspace.available() || !canBegin()) return;
        if (!/\.(txt|md|markdown|csv|json|py|js|java|pdf|docx)$/i.test(file.name) || !file.size || file.size>5*1024*1024) {
            show('Select a nonempty TXT, MD, Markdown, CSV, JSON, PY, JS, JAVA, PDF or DOCX file up to 5 MiB.');
            return;
        }
        const expectedCid = chatId();
        const replace = workspace.hasAttachment();
        const size = new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(file.size/1024);
        const agreed = await window.tarvxConfirm({
            title:replace ? 'Replace the attachment?' : 'Upload to private Common Dropbox?',
            message:`${file.name} (${size} KiB) will be saved to private Common Dropbox, where you can manage or delete it. AI use requires a separate one-send review and at most 12,000 extracted characters (PDF: 100 pages, no OCR, encryption or active content).` +
                (expectedCid ? '' : ' A usable file will also create an empty chat. Your draft will move with you.') +
                (replace ? ' After validation, this replaces your current attachment and revokes its consent. Both saved files stay in Dropbox.' : ''),
            confirmLabel:replace ? 'Upload and replace' : 'Upload file', invoker:toggle
        });
        if (!agreed || !live(expectedCid) || !canBegin() || workspace.hasAttachment() !== replace) return;
        busy = true;
        hold(true);
        controller = new AbortController();
        const signal = controller.signal;
        const deadline = setTimeout(() => controller?.abort(), 90000);
        let saved = false;
        try {
            show('Uploading to private Common Dropbox…', {cancelUpload:true});
            const result = await workspace.uploadCommon(file, signal, message => show(message, {cancelUpload:true}));
            signal.throwIfAborted();
            if (!live(expectedCid)) return;
            controller = null;
            if (!result || result.state !== 'ready' || !uuid.test(result.id))
                throw Error('File completion was not confirmed. Inspect Common Dropbox before retrying.');
            saved = true;
            if (!result.extractable) {
                show(`Saved in Common Dropbox. No new attachment: ${result.reason || 'No usable text was extracted.'}`);
                return;
            }
            show('Saved in private Common Dropbox.');
            if (expectedCid) {
                if (!await workspace.stageCommon(result, expectedCid, () => live(expectedCid)))
                    throw Error('The chat changed. Open Common Dropbox to attach the saved file.');
            } else {
                const record = {file:result.id, request:crypto.randomUUID()};
                savePending(record);
                show('Saved in Common Dropbox. Creating the confirmed empty chat…');
                await openNewChat(record);
            }
        } catch (error) {
            if (departed) return;
            const recover = !expectedCid && Boolean(pending());
            const warning = saved ? 'Saved in Common Dropbox. ' :
                error.status>=400 && error.status<500 ? '' : 'Inspect Common Dropbox before repeating the upload. ';
            show(warning + (signal.aborted ? 'Upload canceled or timed out.' :
                recover ? 'The attachment chat was not confirmed. Use recovery to open the same chat.' :
                (error.name==='TypeError' ? 'The connection was interrupted.' : error.message)), {recover});
        } finally {
            clearTimeout(deadline);
            controller = null;
            busy = false;
            if (!feedback.hidden) cancel.disabled = false;
            hold(!expectedCid && Boolean(pending()));
            if (!departed && document.activeElement===document.body && !document.querySelector('dialog[open]'))
                toggle.focus({preventScroll:true});
        }
    }

    documentPicker.addEventListener('change', () => {
        const file = documentPicker.files[0];
        documentPicker.value = '';
        if (file) void uploadDocument(file);
    });
    audioPicker.addEventListener('change', async () => {
        const file = audioPicker.files[0];
        audioPicker.value = '';
        if (!file || busy || !canBegin()) return;
        try { await window.tarvxLocalAudio(file, toggle); }
        catch (error) { if (!departed) show(error.message); }
    });
    cancel.addEventListener('click', () => {
        if (controller) {
            controller.abort();
            cancel.disabled = true;
            return;
        }
        const record = pending();
        if (record && (!chatId() || record.cid === chatId())) {
            try {
                sessionStorage.removeItem(key);
                if (pending()) throw Error();
            } catch (_) {
                show('Could not clear the recovery record. The file remains in Common Dropbox.');
                return;
            }
        }
        show('');
        hold(false);
        toggle.focus({preventScroll:true});
    });
    retry.addEventListener('click', async () => {
        const record = pending();
        if (busy || chatId() || !record || !canBegin()) return;
        busy = true;
        show('Checking the attachment chat…');
        try { await openNewChat(record); }
        catch (_) { if (!departed) show('The chat could not be opened. Use recovery again or inspect Recent chats and Common Dropbox.', {recover:true}); }
        finally { busy = false; cancel.disabled = false; }
    });

    window.tarvxComposerAttachments = {blocksSend: () => waiting};
    window.addEventListener('pagehide', () => {
        departed = true;
        controller?.abort();
        closeMenu(false);
    });
    window.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        if (waiting) location.reload();
        else departed = false;
    });
    const record = pending();
    if (record && !chatId()) {
        hold(true);
        show('A saved document is awaiting its attachment chat. Open it or leave the file in Dropbox.', {recover:true});
    } else if (record?.cid === chatId()) {
        hold(true);
        busy = true;
        show('Loading the saved attachment…');
        workspace.commonFile(record.file).then(async file => {
            if (!live(record.cid)) return;
            if (!file || !await workspace.stageCommon(file, record.cid, () => live(record.cid)))
                throw Error('The file could not be staged. Inspect Common Dropbox before sending.');
            sessionStorage.removeItem(key);
            show('Saved in private Common Dropbox. This chat will remain in Recent if you leave it unused.');
            hold(false);
        }).catch(error => { if (!departed) show(error.message); })
          .finally(() => { busy = false; cancel.disabled = false; });
    }
})();
