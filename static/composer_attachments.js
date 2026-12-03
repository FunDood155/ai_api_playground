/* Local documents share the existing private Dropbox flow. Audio uses its own picker. */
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
    const dropTarget = toggle.closest('.prompt-composer');
    let dragChat = null;
    let dragDepth = 0;
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
    let controller = null, busy = false, waiting = false, departed = false;
    let documentChat = null;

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

    function show(message, { recover = false, cancelUpload = false, withoutFile = false } = {}) {
        status.textContent = message;
        feedback.hidden = !message;
        retry.hidden = !recover;
        cancel.disabled = busy && !cancelUpload;
        cancel.textContent = cancelUpload ? 'Cancel upload' : recover ? 'Leave file in Dropbox' :
            withoutFile ? 'Continue without new file' : 'Dismiss';
    }

    function hold(value) {
        waiting = value;
        workspace.renderAttachment();
    }

    function canBegin(allowModelCheck = false) {
        const state = composer.state();
        const voicePhase = document.querySelector('.voice-input').dataset.phase;
        const checkingModels = allowModelCheck && routingStale && !routingNeedsReload &&
            !conversationSendBlocked() && !document.querySelector('.exchange-editor');
        return !departed && !loggingOut && !state.busy && !state.unknown && (!state.blocked || checkingModels) &&
            (!voicePhase || voicePhase === 'idle') && !window.tarvxAutomationActive &&
            !window.tarvxTourActive && !document.querySelector('dialog[open]');
    }

    function closeMenu(restore) {
        menu.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        if (restore) toggle.focus({preventScroll:true});
    }

    function openMenu(index = 0) {
        if (departed || loggingOut || window.tarvxTourActive || document.querySelector('dialog[open]')) return;
        if (busy) return;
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
        try {
            // Keep the native picker in the original click, tap or keyboard activation.
            picker.value = '';
            if (typeof picker.showPicker === 'function') picker.showPicker();
            else picker.click();
        } catch (_) {
            show('Your browser could not open the local picker. Activate the upload option again.');
        } finally {
            closeMenu(true);
        }
    }
    items[0].addEventListener('click', () => {
        if (!chatId() && pending()) {
            closeMenu(true);
            show('A saved document is awaiting its attachment chat. Open it or leave the file in Dropbox.', {recover:true});
            return;
        }
        documentChat = chatId();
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

    async function uploadDocument(file, expectedCid) {
        if (busy) return;
        if (!live(expectedCid)) return;
        if (!canBegin(true)) {
            show('Finish the current chat, model review, or audio operation before attaching a file.');
            return;
        }
        if (workspace.documentValidation(file)) {
            show('Select a nonempty TXT, MD, Markdown, CSV, JSON, PY, JS, JAVA, PDF or DOCX file up to 5 MiB.');
            return;
        }
        const replace = workspace.hasAttachment();
        const size = new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format(file.size/1024);
        const previouslyWaiting = waiting;
        busy = true;
        hold(true);
        let saved = false, needsDecision = previouslyWaiting, deadline;
        try {
            if (!workspace.available()) {
                show('Checking Common Dropbox availability…');
                let ready;
                try { ready = await workspace.readyForUpload(); }
                catch (_) { throw Error('Could not check Common Dropbox. Check your connection and select the file again.'); }
                if (!ready) throw Error('Common Dropbox uploads are unavailable. Ask the workspace owner to check Storage setup.');
                if (!live(expectedCid)) return;
                if (!canBegin(true)) throw Error('The chat changed while checking Common Dropbox. Select the file again when the chat is ready.');
                show('');
            }
            const agreed = await window.tarvxConfirm({
                title:replace ? 'Replace the attachment?' : 'Upload to private Common Dropbox?',
                message:`${file.name} (${size} KiB) will be saved to private Common Dropbox, where you can manage or delete it. After attaching, your next manual Send may share up to 12,000 extracted characters with the displayed recipients (PDF: 100 pages, no OCR, encryption or active content).` +
                    (expectedCid ? '' : ' A usable file will also create an empty chat. Your draft will move with you.') +
                    (replace ? ' After validation, this replaces your current attachment and removes its authorization. Both saved files stay in Dropbox.' : ''),
                confirmLabel:replace ? 'Upload and replace' : 'Upload file', invoker:toggle
            });
            if (!live(expectedCid)) return;
            if (!agreed) {
                if (previouslyWaiting) show('The previous file was not attached.', {withoutFile:true});
                return;
            }
            if (!canBegin(true) || workspace.hasAttachment() !== replace) throw Error('The chat or attachment changed. Select the file again.');
            needsDecision = true;
            controller = new AbortController();
            const signal = controller.signal;
            deadline = setTimeout(() => controller?.abort(), 90000);
            show('Uploading to private Common Dropbox…', {cancelUpload:true});
            const result = await workspace.uploadCommon(file, signal, message => show(message, {cancelUpload:true}));
            signal.throwIfAborted();
            if (!live(expectedCid)) return;
            controller = null;
            if (!result || result.state !== 'ready' || !uuid.test(result.id))
                throw Error('File completion was not confirmed. Inspect Common Dropbox before retrying.');
            saved = true;
            if (!result.extractable) {
                show(`Saved in Common Dropbox. No new attachment: ${result.reason || 'No usable text was extracted.'}`, {withoutFile:true});
                return;
            }
            show('Saved in private Common Dropbox.');
            if (expectedCid) {
                if (!await workspace.stageCommon(result, expectedCid, () => live(expectedCid)))
                    throw Error('The chat changed. Open Common Dropbox to attach the saved file.');
                needsDecision = false;
            } else {
                const record = {file:result.id, request:crypto.randomUUID()};
                savePending(record);
                show('Saved in Common Dropbox. Creating the confirmed empty chat…');
                await openNewChat(record);
            }
        } catch (error) {
            if (departed) return;
            const recover = !expectedCid && Boolean(pending());
            const warning = saved ? 'Saved in Common Dropbox. ' : !needsDecision ? '' :
                error.status>=400 && error.status<500 ? '' : 'Inspect Common Dropbox before repeating the upload. ';
            show(warning + (controller?.signal.aborted ? 'Upload canceled or timed out.' :
                recover ? 'The attachment chat was not confirmed. Use recovery to open the same chat.' :
                (error.name==='TypeError' ? 'The connection was interrupted.' : error.message)),
                {recover, withoutFile:needsDecision});
        } finally {
            clearTimeout(deadline);
            controller = null;
            busy = false;
            if (!feedback.hidden) cancel.disabled = false;
            hold(needsDecision || (!expectedCid && Boolean(pending())));
            if (!departed && document.activeElement===document.body && !document.querySelector('dialog[open]'))
                toggle.focus({preventScroll:true});
        }
    }

    const carriesFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files') ||
        Boolean(event.dataTransfer?.files.length);

    function clearDropTarget() {
        dragChat = null;
        dragDepth = 0;
        dropTarget.classList.remove('composer-file-drag');
    }

    function trackDropTarget() {
        if (dragChat === null) dragChat = chatId();
        dropTarget.classList.toggle('composer-file-drag', dragChat === chatId() && !busy && canBegin(true));
    }

    document.addEventListener('dragenter', event => {
        if (!carriesFiles(event) || !dropTarget.contains(event.target)) return;
        event.preventDefault();
        dragDepth++;
        trackDropTarget();
    });
    document.addEventListener('dragover', event => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        if (dropTarget.contains(event.target)) {
            trackDropTarget();
            event.dataTransfer.dropEffect = dropTarget.classList.contains('composer-file-drag') ? 'copy' : 'none';
        } else {
            clearDropTarget();
            event.dataTransfer.dropEffect = 'none';
        }
    });
    dropTarget.addEventListener('dragleave', event => {
        if (!carriesFiles(event) || !dragDepth) return;
        if (--dragDepth === 0 && !dropTarget.contains(event.relatedTarget)) clearDropTarget();
    });
    document.addEventListener('dragleave', event => {
        if (!event.relatedTarget && (event.target === document.documentElement || event.target === document.body))
            clearDropTarget();
    });
    document.addEventListener('dragend', clearDropTarget);
    window.addEventListener('blur', clearDropTarget);

    document.addEventListener('drop', event => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        const expectedCid = dragChat ?? chatId();
        clearDropTarget();
        if (!dropTarget.contains(event.target) || busy || departed) return;
        if (!live(expectedCid)) {
            show('The chat changed. Drop the file again in the intended chat.');
            return;
        }
        closeMenu(false);
        if (!expectedCid && pending()) {
            show('A saved document is awaiting its attachment chat. Open it or leave the file in Dropbox.', {recover:true});
            return;
        }
        const files = event.dataTransfer.files;
        if (files.length !== 1) {
            show('Drop one document at a time. Use Upload audio for recordings.');
            return;
        }
        void uploadDocument(files[0], expectedCid);
    });

    documentPicker.addEventListener('change', () => {
        const file = documentPicker.files[0];
        const expectedCid = documentChat ?? chatId();
        documentChat = null;
        documentPicker.value = '';
        if (file) void uploadDocument(file, expectedCid);
    });
    documentPicker.addEventListener('cancel', () => { documentChat=null; toggle.focus({preventScroll:true}); });
    audioPicker.addEventListener('cancel', () => toggle.focus({preventScroll:true}));
    audioPicker.addEventListener('change', async () => {
        const file = audioPicker.files[0];
        audioPicker.value = '';
        if (!file || busy) return;
        if (!canBegin()) {
            show('Finish the current chat, model review, or audio operation before transcribing a file.');
            return;
        }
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
        if (busy || chatId() || !record || !canBegin(true)) return;
        busy = true;
        show('Checking the attachment chat…');
        try { await openNewChat(record); }
        catch (_) { if (!departed) show('The chat could not be opened. Use recovery again or inspect Recent chats and Common Dropbox.', {recover:true}); }
        finally { busy = false; cancel.disabled = false; }
    });

    window.tarvxComposerAttachments = {blocksSend: () => waiting};
    window.addEventListener('pagehide', () => {
        departed = true;
        clearDropTarget();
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
