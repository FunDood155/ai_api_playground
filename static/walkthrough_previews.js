/* These controls use only sample content, with no access to app handlers or services. */
window.tarvxWalkthroughPreview = (() => {
    function element(root, tag, text) {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        root.append(node);
        return node;
    }
    function output(root, text) {
        const node = element(root, 'p', text);
        node.setAttribute('role', 'status');
        return value => { node.textContent = value; };
    }
    function button(root, label, run) {
        const node = element(root, 'button', label);
        node.type = 'button';
        node.addEventListener('click', run);
        return node;
    }
    function select(root, label, values, run) {
        const field = element(root, 'label', label);
        const node = element(field, 'select');
        node.setAttribute('aria-label', label);
        values.forEach(value => element(node, 'option', value));
        node.addEventListener('change', () => run(node.value));
        return node;
    }
    function models(root) {
        let order = ['GroqCloud model', 'OpenRouter model'];
        let primary = 'Gemini model';
        const mode = select(root, 'Sample routing mode', ['Automatic', 'Custom', 'Off'], update);
        const candidate = select(root, 'Sample primary', ['Gemini model', ...order], value => { primary = value; update(); });
        const swap = button(root, 'Swap sample backups', () => { order.reverse(); update(); });
        const show = output(root);
        function update() {
            swap.disabled = mode.value !== 'Custom';
            candidate.disabled = mode.value === 'Automatic';
            const plan = mode.value === 'Automatic' ? ['GroqCloud model', 'OpenRouter model'] :
                mode.value === 'Off' ? [primary] : [primary, ...order.filter(value => value !== primary)];
            show(plan.join(' → '));
        }
        update();
    }
    function prompt(root) {
        const original = 'Explain rain.';
        const show = output(root, original);
        const suggestion = select(root, 'Sample suggestion', ['Use an analogy', 'Add an example'], () => {});
        const undo = button(root, 'Undo preview', () => {
            show(original);
            undo.disabled = true;
        });
        undo.disabled = true;
        button(root, 'Preview improvement', () => {
            show(original + ' ' + suggestion.value + ' for a beginner.');
            undo.disabled = false;
        });
    }
    function quick(root) {
        const show = output(root, 'Choose a sample prompt to see what it would send to chat.');
        button(root, 'Summarize', () => show('Would send: Summarize the key points in three bullets.'));
        button(root, 'Compare', () => show('Would send: Compare the two approaches in a table.'));
    }
    function repeat(root) {
        let completed = 0;
        const status = output(root);
        const count = select(root, 'Sample repetitions', ['1', '2', '3'], () => { completed = 0; update(); });
        element(root, 'p', 'Sample prompt: Give the next practice question.');
        const next = button(root, 'Simulate next repetition', () => { completed++; update(); });
        function update() {
            next.disabled = completed >= Number(count.value);
            status('Simulated progress: ' + completed + ' / ' + count.value);
        }
        update();
    }
    function exports(root) {
        const contents = select(root, 'Sample content', ['Clean', 'Complete', 'Selected'], update);
        const format = select(root, 'Sample format', ['PDF', 'Markdown', 'Text'], update);
        const show = output(root);
        function update() {
            const lines = {
                Clean: 'Question and reply',
                Complete: 'Question, reply and sample edit history',
                Selected: 'One selected exchange'
            };
            show(format.value + ' preview · ' + lines[contents.value] + ' · Sample topic: Planning a study session.');
        }
        update();
    }
    function memory(root) {
        const show = output(root, 'Sample chat: Use short code examples.');
        const folder = button(root, 'Open sample project: Study notes', () => {
            const open = folder.getAttribute('aria-expanded') !== 'true';
            folder.setAttribute('aria-expanded', String(open));
            show(open ? 'Sample project: Study notes → Week 1 · Prefer worked examples in project chats.' :
                'Project memory applies to chats inside Study notes.');
        });
        folder.setAttribute('aria-expanded','false');
        folder.hidden = true;
        const scope = select(root, 'Sample memory scope', ['Chat Memory', 'Project Memory'], value => {
            folder.hidden = value === 'Chat Memory';
            folder.setAttribute('aria-expanded','false');
            show(folder.hidden ? 'Sample chat: Use short code examples.' : 'Project memory applies to chats inside Study notes.');
        });
        root.prepend(scope.parentElement);
    }
    function dropbox(root) {
        const file = button(root, 'Select reading-notes.txt', selectFile);
        let selected = false;
        const scope = select(root, 'Sample Dropbox', ['Common Dropbox', 'Project Dropbox'], value => {
            selected = false;
            file.textContent = value === 'Common Dropbox' ? 'Select reading-notes.txt' : 'Select project-outline.txt';
            consent.disabled = true;
            show('Choose a fictional file from ' + value + '.');
        });
        root.prepend(scope.parentElement);
        const consent = button(root, 'Review sample consent', () => {
            if (selected) show('Recipient: sample selected model · Access for one send only · No consent granted.');
        });
        consent.disabled = true;
        const show = output(root, 'Choose a fictional file from Common Dropbox.');
        function selectFile() { selected = true; consent.disabled = false; show(file.textContent.slice(7) + ' selected for preview.'); }
    }
    function responses(root) {
        const versions = ['Try reviewing a small set of questions.', 'Start with active recall, then review your notes.'];
        let current = 0, deleted = false;
        const show = output(root);
        const change = button(root, 'Switch sample version', () => { current = (current + 1) % versions.length; update(); });
        const regenerate = button(root, 'Preview regeneration', () => {
            versions.push('Try a short quiz and review the missed questions.');
            current = versions.length - 1;
            update();
        });
        const copy = button(root, 'Preview Copy', () => show('Would copy sample reply: ' + versions[current]));
        const edit = button(root, 'Preview edit', () => {
            show('Sample edited prompt: Suggest a ten-minute study routine.');
        });
        const confirm = element(root, 'div');
        confirm.hidden = true;
        const remove = button(root, 'Preview deletion', () => { confirm.hidden = false; cancel.focus(); });
        element(confirm, 'p', 'Delete this sample exchange?');
        const cancel = button(confirm, 'Cancel sample deletion', () => { confirm.hidden = true; remove.focus(); });
        button(confirm, 'Delete sample exchange', () => { deleted = true; confirm.hidden = true; update(); });
        function update() {
            for (const node of [change, regenerate, copy, edit, remove]) node.disabled = deleted;
            show(deleted ? 'Sample exchange removed. Your chats are unaffected.' :
                'Version ' + (current + 1) + ' / ' + versions.length + ' · ' + versions[current]);
        }
        update();
        return () => {
            if (confirm.hidden) return false;
            confirm.hidden = true;
            remove.focus();
            return true;
        };
    }
    function navigation(root) {
        const label = element(root, 'label', 'Search sample conversations');
        const input = element(label, 'input');
        input.type = 'search';
        const match = button(root, 'Study plan · exam practice', () => {
            excerpt.replaceChildren(document.createTextNode('Result preview: Review the '));
            element(excerpt, 'mark', 'study plan');
            excerpt.append(' before exam practice.');
        });
        const excerpt = element(root, 'p');
        excerpt.setAttribute('role', 'status');
        input.addEventListener('input', () => {
            match.hidden = !match.textContent.toLowerCase().includes(input.value.trim().toLowerCase());
            excerpt.textContent = match.hidden ? 'No sample match.' : '';
        });
    }
    function audio(root) {
        let recording = 'idle', playback = 'idle';
        const recordStatus = output(root, 'Voice Input supports up to 60 seconds.');
        const readStatus = output(root, 'Read Aloud plays eligible replies.');
        const record = button(root, 'Simulate record', () => {
            recording = recording === 'recording' ? 'paused' : 'recording';
            record.textContent = recording === 'paused' ? 'Resume sample recording' : 'Pause sample recording';
            stop.disabled = false;
            recordStatus(recording === 'paused' ? 'Sample recording paused.' : 'Sample recording · no microphone access.');
        });
        const transcriptLabel = element(root, 'label', 'Sample transcript');
        const transcript = element(transcriptLabel, 'input');
        transcript.type = 'text';
        transcriptLabel.hidden = true;
        const stop = button(root, 'Stop sample recording', () => {
            recording = 'idle'; stop.disabled = true; record.textContent = 'Simulate record';
            transcriptLabel.hidden = false;
            transcript.value = 'Can you outline a study plan?';
            recordStatus('Editable transcript. Nothing was sent.');
        });
        stop.disabled = true;
        const play = button(root, 'Simulate Read Aloud', () => {
            playback = playback === 'playing' ? 'paused' : 'playing';
            play.textContent = playback === 'paused' ? 'Resume sample playback' : 'Pause sample playback';
            stopPlayback.disabled = false;
            readStatus(playback === 'paused' ? 'Sample playback paused.' : 'Sample playback · no audio output.');
        });
        const stopPlayback = button(root, 'Stop sample playback', () => {
            playback = 'idle'; stopPlayback.disabled = true; play.textContent = 'Simulate Read Aloud';
            readStatus('Sample playback stopped.');
        });
        stopPlayback.disabled = true;
    }
    function preferences(root) {
        const themes = new Map(Array.from(document.querySelectorAll('#settings-theme-grid label'), label =>
            [label.textContent.trim(), label.querySelector('input').value]));
        const names = [...themes.keys()];
        const sample = element(root, 'div', 'Sample palette');
        sample.className = 'walkthrough-sample-palette';
        select(root, 'Sample theme', names, value => { sample.dataset.theme = themes.get(value); });
        sample.dataset.theme = themes.get(names[0]);
        const show = output(root, 'Balanced · Welcome back.');
        const tone = select(root, 'Sample tone', ['Balanced', 'Friendly', 'Professional', 'Concise'], update);
        const greeting = select(root, 'Sample greeting', ['Welcome back.', 'Ready to explore?'], update);
        const edit = element(root, 'label', 'Edit sample greeting');
        const input = element(edit, 'input');
        input.type = 'text'; input.maxLength = 80; edit.hidden = true;
        const apply = button(root, 'Apply sample greeting', () => {
            const text = input.value.trim();
            edit.hidden = cancel.hidden = apply.hidden = true;
            show(tone.value + ' · ' + (text || greeting.value));
            editButton.focus();
        });
        const cancel = button(root, 'Cancel sample greeting edit', () => {
            edit.hidden = cancel.hidden = apply.hidden = true;
            editButton.focus();
        });
        const editButton = button(root, 'Edit sample greeting', () => {
            input.value = greeting.value; edit.hidden = cancel.hidden = apply.hidden = false; input.focus();
        });
        apply.hidden = cancel.hidden = true;
        function update() { show(tone.value + ' · ' + greeting.value); }
    }
    return {models, prompt, quick, repeat, exports, memory, dropbox, responses, navigation, audio, preferences};
})();
