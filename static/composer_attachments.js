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
    const auxiliaryStatus = byId('composer-attachment-notice');
    const cancel = byId('composer-attachment-cancel');
    const retry = byId('composer-attachment-retry');
    const uploadName = byId('composer-upload-name');
    const uploadMeta = byId('composer-upload-meta');
    const progress = byId('composer-upload-progress');
    const icon = feedback.querySelector('.workspace-attachment-icon');
    const cardSlot = byId('composer-file-cards');
    const feedbackParent = feedback.parentElement;
    const feedbackNext = feedback.nextElementSibling;
    let retryAction = null;
    let currentUpload = null;
    const workspace = window.tarvxWorkspace;
    const composer = window.tarvxChat;
    const key = 'tarvx-attachment-chat:' + chatPageConfig.userId;
    const chatId = () => composer.state().conversationId;
    const dropTarget = toggle.closest('.chat-main');
    const dropHint = byId('composer-drop-hint');
    const disclosure = byId('composer-document-disclosure');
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

    function show(message, { file = null, loading = false, cancelUpload = false, withoutFile = false, action = null } = {}) {
        auxiliaryStatus.hidden = true;
        const card = Boolean(file || loading || withoutFile || action);
        const focused = feedback.contains(document.activeElement) ? document.activeElement : null;
        if (card && feedback.parentElement !== cardSlot) cardSlot.append(feedback);
        if (!card && feedback.parentElement !== feedbackParent) feedbackParent.insertBefore(feedback, feedbackNext);
        feedback.classList.toggle('composer-upload-card', card);
        feedback.toggleAttribute('data-loading', loading);
        uploadName.hidden = uploadMeta.hidden = !file;
        icon.hidden = !card;
        uploadName.textContent = uploadName.title = file?.name || '';
        const type = file?.name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase() || 'Document';
        uploadMeta.textContent = file ? type + (file.size > 0 ? ' · ' + workspace.fileSize(file.size) : '') : '';
        if (status.textContent !== message) status.textContent = message;
        feedback.hidden = !message;
        progress.hidden = !loading;
        retryAction = action;
        retry.hidden = !action;
        retry.textContent = action?.label || '';
        const label = cancelUpload ? 'Cancel upload' : action?.label === 'Open saved attachment chat' ?
            'Leave file in Dropbox' : withoutFile ? 'Continue without new file' : 'Dismiss';
        cancel.disabled = busy && !cancelUpload;
        cancel.classList.toggle('composer-upload-dismiss', card);
        cancel.textContent = card ? '×' : label;
        cancel.setAttribute('aria-label', label);
        cancel.title = label;
        if (focused && (focused.hidden || feedback.hidden || focused.disabled)) toggle.focus({preventScroll:true});
    }

    function notice(message) {
        if (feedback.hidden || !feedback.classList.contains('composer-upload-card')) show(message);
        else {
            auxiliaryStatus.hidden = false;
            auxiliaryStatus.textContent = message;
        }
    }

    function recoverAttachmentChat(file = null) {
        show('Attachment chat needs recovery.', {
            file, withoutFile:true,
            action:{label:'Open saved attachment chat', run:resumeAttachmentChat},
        });
    }

    function hold(value) {
        waiting = value;
        workspace.renderAttachment();
    }

    function uploadBlockReason() {
        const state = composer.state();
        if (departed || loggingOut) return 'The chat is closing. Open the intended chat and select the file again.';
        if (state.unknown) return 'Check the previous message outcome before attaching a file.';
        if (state.busy || window.tarvxAutomationActive) return 'Wait for the current send to finish before attaching a file.';
        if (window.tarvxResponseOperationActive() || document.querySelector('.exchange-editor'))
            return 'Finish or check the current response operation before attaching a file.';
        const voicePhase = document.querySelector('.voice-input').dataset.phase;
        if (voicePhase && voicePhase !== 'idle') return 'Finish the current audio operation before attaching a file.';
        if (window.tarvxTourActive || document.querySelector('dialog[open], #workspace-dialog[aria-modal="true"]:not([hidden])'))
            return 'Close the open panel before attaching a file.';
        return '';
    }

    function documentDisclosure() {
        const context = !chatId() ? ' A usable file opens a new chat.' :
            workspace.selection() ? ' A usable file replaces the current attachment.' : '';
        return 'Files save to private Common Dropbox. Your next manual Send may share extracted text with the displayed recipients.' + context;
    }

    function pendingAttachmentChat() {
        if (chatId() || !pending()) return false;
        recoverAttachmentChat();
        return true;
    }

    function closeMenu(restore) {
        menu.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        if (restore) toggle.focus({preventScroll:true});
    }

    function openMenu(index = 0) {
        if (departed || loggingOut || window.tarvxTourActive || document.querySelector('dialog[open]')) return;
        if (busy) return;
        disclosure.textContent = documentDisclosure();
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
            notice('Your browser could not open the local picker. Activate the upload option again.');
        } finally {
            closeMenu(true);
        }
    }
    items[0].addEventListener('click', () => {
        if (pendingAttachmentChat()) {
            closeMenu(true);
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
        if (busy || !live(expectedCid) || pendingAttachmentChat()) return;
        const blocked = uploadBlockReason();
        if (blocked) {
            notice(blocked);
            return;
        }
        const validation = workspace.documentValidation(file);
        if (validation) {
            if (waiting) notice(validation);
            else show(validation, {file});
            return;
        }
        const previous = workspace.selection();
        const displayedProject = workspace.currentAttachmentProject();
        const waitingBeforeUpload = waiting;
        busy = true;
        hold(true);
        controller = new AbortController();
        currentUpload = expectedCid;
        const signal = controller.signal;
        const deadline = setTimeout(() => controller?.abort(), 90000);
        const phase = label => show(label, {file, loading:true, cancelUpload:true});
        phase('Preparing upload…');
        let saved = false, needsDecision = waitingBeforeUpload;
        try {
            if (!workspace.available()) {
                let ready;
                try { ready = await workspace.readyForUpload(); }
                catch (_) { throw Error('Could not check Common Dropbox.'); }
                if (!ready) throw Error('Common Dropbox uploads are unavailable.');
            }
            signal.throwIfAborted();
            const project = expectedCid ? await workspace.attachmentProject() : null;
            signal.throwIfAborted();
            if (!live(expectedCid)) return;
            const reason = uploadBlockReason();
            if (reason) throw Error(reason);
            if ((displayedProject !== undefined && displayedProject !== project) || workspace.selection() !== previous)
                throw Error('The project or attachment changed. Select the file again.');
            needsDecision = true;
            const result = await workspace.uploadCommon(file, signal, phase);
            if (!live(expectedCid)) return;
            controller = null;
            saved = true;
            if (!result.extractable) {
                show(result.reason || 'Saved without usable text.', {file, withoutFile:true,
                    action:{label:'Inspect Dropbox', run:inspectDropbox}});
                return;
            }
            show('Attaching…', {file, loading:true});
            if (expectedCid) {
                const stillCurrent = () => live(expectedCid) && !uploadBlockReason() && workspace.selection() === previous;
                if (!await workspace.stageCommon(result, expectedCid, stillCurrent, project))
                    throw Error('Could not attach to this chat.');
                needsDecision = false;
                show('');
            } else {
                const record = {file:result.id, request:crypto.randomUUID()};
                savePending(record);
                await openNewChat(record);
            }
        } catch (error) {
            if (!live(expectedCid)) return;
            if (!expectedCid && pending()) {
                recoverAttachmentChat(file);
            } else if (error.uploadOutcome === 'uncertain') {
                showUploadRecovery(file);
            } else if (saved) {
                show('Saved in Common Dropbox. Could not attach.', {
                    file, withoutFile:true, action:{label:'Inspect Dropbox', run:inspectDropbox},
                });
            } else {
                const message = signal.aborted ? 'Upload canceled or timed out.' :
                    error.name === 'TypeError' ? 'The connection was interrupted.' : error.message;
                show(message, {file, withoutFile:needsDecision,
                    action:error.retryUpload && !signal.aborted
                        ? {label:'Retry', run:() => uploadDocument(file, expectedCid)} : null});
            }
        } finally {
            clearTimeout(deadline);
            controller = null;
            currentUpload = null;
            busy = false;
            if (chatId() !== expectedCid) {
                show('');
                hold(false);
            } else {
                cancel.disabled = false;
                hold(needsDecision || (!expectedCid && Boolean(pending())));
            }
            if (!departed && document.activeElement===document.body && !document.querySelector('dialog[open]'))
                toggle.focus({preventScroll:true});
        }
    }

    function inspectDropbox() {
        workspace.open('files');
    }

    function showUploadRecovery(file = null) {
        show('Upload outcome is uncertain. Inspect Common Dropbox.', {
            file, withoutFile:true, action:{label:'Refresh', run:() => refreshDropbox(file)},
        });
    }

    async function refreshDropbox(file) {
        if (busy) return;
        busy = true;
        show('Checking Dropbox…', {file, loading:true, withoutFile:true});
        try {
            await workspace.refreshProjects(true);
            show('Inspect Common Dropbox before uploading again.', {
                file, withoutFile:true, action:{label:'Inspect Dropbox', run:inspectDropbox},
            });
            inspectDropbox();
        } catch (_) {
            show('Dropbox could not be refreshed.', {file, withoutFile:true,
                action:{label:'Refresh', run:() => refreshDropbox(file)}});
        } finally {
            busy = false;
            cancel.disabled = false;
        }
    }

    const isDropTarget = target => target instanceof Element &&
        dropTarget.contains(target) && !target.closest('dialog, [inert]');
    const carriesFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files') ||
        Boolean(event.dataTransfer?.files.length);

    function clearDropTarget() {
        dragChat = null;
        dragDepth = 0;
        dropTarget.classList.remove('composer-file-drag');
    }

    function trackDropTarget() {
        if (dragChat === null) dragChat = chatId();
        const ready = dragChat === chatId() && !busy && !uploadBlockReason();
        if (ready && !dropTarget.classList.contains('composer-file-drag')) {
            const bounds = dropTarget.getBoundingClientRect();
            dropHint.style.left = (bounds.left + bounds.width / 2) + 'px';
            dropHint.textContent = 'Drop one document. ' + documentDisclosure();
        }
        dropTarget.classList.toggle('composer-file-drag', ready);
    }

    document.addEventListener('dragenter', event => {
        if (!carriesFiles(event) || !isDropTarget(event.target)) return;
        event.preventDefault();
        dragDepth++;
        trackDropTarget();
    });
    document.addEventListener('dragover', event => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        if (isDropTarget(event.target)) {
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
        if (!isDropTarget(event.target) || busy || departed) return;
        if (!live(expectedCid)) {
            notice('The chat changed. Drop the file again in the intended chat.');
            return;
        }
        closeMenu(false);
        if (pendingAttachmentChat()) return;
        const files = event.dataTransfer.files;
        if (files.length !== 1) {
            notice('Drop one document at a time. Use Upload audio for recordings.');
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
        if (uploadBlockReason() || composer.state().blocked) {
            notice('Finish the current chat, model review, or audio operation before transcribing a file.');
            return;
        }
        try { await window.tarvxLocalAudio(file, toggle); }
        catch (error) { if (!departed) notice(error.message); }
    });
    cancel.addEventListener('click', () => {
        if (controller) {
            controller.abort();
            status.textContent = 'Canceling…';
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
    retry.addEventListener('click', () => {
        if (!busy && retryAction) void retryAction.run();
    });
    async function resumeAttachmentChat() {
        const record = pending();
        if (busy || chatId() || !record) return;
        if (uploadBlockReason()) {
            recoverAttachmentChat();
            return;
        }
        busy = true;
        show('Opening saved attachment chat…', {loading:true});
        try { await openNewChat(record); }
        catch (_) { if (!departed) recoverAttachmentChat(); }
        finally { busy = false; cancel.disabled = false; }
    }

    document.addEventListener('tarvx-chat-updated', () => {
        if (currentUpload !== null && currentUpload !== chatId()) controller?.abort();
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
        recoverAttachmentChat();
    } else if (record?.cid === chatId()) {
        hold(true);
        busy = true;
        show('Attaching…', {loading:true});
        workspace.commonFile(record.file).then(async file => {
            if (!live(record.cid)) return;
            if (!file || !await workspace.stageCommon(file, record.cid, () => live(record.cid) && !uploadBlockReason()))
                throw Error('The file could not be staged. Inspect Common Dropbox before sending.');
            sessionStorage.removeItem(key);
            show('');
            hold(false);
        }).catch(() => {
            if (!departed) show('Saved in Common Dropbox. Could not attach.', {
                withoutFile:true, action:{label:'Inspect Dropbox', run:inspectDropbox},
            });
        })
          .finally(() => { busy = false; cancel.disabled = false; });
    } else if (workspace.commonRecoveryPending()) {
        hold(true);
        showUploadRecovery();
    }
})();
