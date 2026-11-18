/* Save explicit list actions and tone changes immediately, one write at a time. */
(() => {
    const section = document.getElementById("profile-personalization");
    if (!section) return;
    const config = JSON.parse(document.getElementById("personalization-config").textContent);
    const list = document.getElementById("greeting-list");
    const editor = document.getElementById("greeting-editor");
    const tone = document.getElementById("response-tone");
    const restore = document.getElementById("personalization-restore");
    const cancel = document.getElementById("greeting-cancel");
    const status = document.getElementById("personalization-status");
    const reload = document.getElementById("personalization-reload");
    const ready = document.getElementById("personalization-controls").dataset.ready === "true";
    let greetings = config.greetings.slice();
    let savedTone = config.tone;
    let editing = null;
    let revision = 0;
    let busy = false;
    let confirming = false;
    let uncertain = false;
    let timer;
    let requestController;
    let departed = false;
    let tonePicker;
    const samples = {
        balanced: "An API lets applications communicate by exchanging requests and responses.",
        friendly: "Think of an API as a helpful messenger. It carries your app's request and brings back a response.",
        professional: "An API defines how applications exchange requests and responses through an agreed interface.",
        concise: "An API lets apps exchange requests and responses."
    };
    const descriptions = {balanced: "Clear and balanced", friendly: "Warm and approachable",
        professional: "Clear and professional", concise: "Brief and direct"};
    function locked() { return !ready || busy || confirming || uncertain; }
    function controls() {
        section.querySelectorAll("fieldset").forEach(node => { node.disabled = !ready || busy || confirming; });
        section.querySelectorAll("fieldset button").forEach(node => { node.disabled = locked(); });
        tone.disabled = locked();
        tonePicker?.update();
        restore.disabled = locked();
        // An uncertain draft stays selectable for copying, with further writes blocked.
        editor.disabled = !ready || busy || confirming;
        editor.readOnly = uncertain;
        section.setAttribute("aria-busy", String(busy));
    }
    function feedback(message, kind = "status") {
        clearTimeout(timer);
        status.textContent = message;
        status.dataset.kind = kind;
        reload.hidden = !uncertain;
        if (kind === "success") timer = setTimeout(() => { status.textContent = ""; }, 2800);
    }
    function preview() {
        document.getElementById("greeting-length").textContent = Array.from(editor.value.trim()).length + " / 100";
        document.getElementById("welcome-preview").textContent = editor.value.trim() || editing || greetings[0] || config.defaultWelcome;
        document.getElementById("tone-preview").textContent = samples[tone.value];
        document.getElementById("tone-description").textContent = descriptions[tone.value];
        tonePicker?.update();
    }
    function choose(value, clear = false) {
        editing = value;
        if (value !== null) editor.value = value;
        else if (clear) editor.value = "";
        document.getElementById("greeting-editor-label").textContent = value === null ? "Add a welcome message" : "Edit welcome message";
        document.getElementById("greeting-apply").textContent = value === null ? "+ Add" : "Save changes";
        document.getElementById("greeting-apply").closest(".personalization-input").classList.toggle("is-editing", value !== null);
        cancel.hidden = value === null;
        preview();
    }
    function dirtyEditor() {
        return editing === null ? Boolean(editor.value) : editor.value !== editing;
    }
    async function confirm(options) {
        if (locked()) return false;
        confirming = true;
        controls();
        try { return Boolean(await window.tarvxConfirm(options)); }
        finally {
            confirming = false;controls();
            if (options.invoker?.isConnected && !options.invoker.disabled) options.invoker.focus({preventScroll:true});
        }
    }
    function iconButton(label, path, run) {
        const node = document.createElement("button");
        node.type = "button";
        node.className = "personalization-row-action";
        node.setAttribute("aria-label", label);
        node.title = label;
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        for (const [name, value] of Object.entries({width:"15", height:"15", viewBox:"0 0 24 24", fill:"none", stroke:"currentColor", "stroke-width":"1.6", "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"})) svg.setAttribute(name, value);
        const shape = document.createElementNS(svg.namespaceURI, "path");
        shape.setAttribute("d", path);
        svg.append(shape);node.append(svg);
        node.addEventListener("click", run);
        return node;
    }
    function render() {
        list.replaceChildren();
        greetings.forEach(value => {
            const row = document.createElement("li");
            const text = document.createElement("span");text.className = "personalization-message";text.textContent = value;
            const actions = document.createElement("div");actions.className = "personalization-row-actions";
            const version = revision;
            const current = () => row.isConnected && revision === version && greetings.includes(value);
            actions.append(iconButton("Edit welcome message: " + value, "M16 3l5 5M3 21l5-1L21 7a3.5 3.5 0 0 0-5-5L4 15l-1 6Z", async () => {
                if (locked() || !current()) return;
                if (dirtyEditor() && !await confirm({title:"Replace unsaved text?", message:"Replace the text in the welcome editor with this message?", confirmLabel:"Replace", invoker:actions.firstElementChild})) return;
                if (!current() || locked()) return;
                choose(value);editor.focus();
            }));
            actions.append(iconButton("Delete welcome message: " + value, "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7", async () => {
                if (locked() || !current()) return;
                if (!await confirm({title:"Delete welcome message?", message:"Remove “" + value + "” from your welcome messages?", confirmLabel:"Delete", danger:true, invoker:actions.lastElementChild})) return;
                if (!current() || locked()) return;
                await save({action:"greetings", greetings:greetings.filter(text => text !== value)});
                if (!departed) editor.focus({preventScroll:true});
            }));
            row.append(text, actions);list.append(row);
        });
        if (!greetings.length) {
            const empty = document.createElement("li");empty.className = "personalization-empty";
            empty.textContent = "Using the default welcome message";list.append(empty);
        }
        document.getElementById("greeting-count").textContent = greetings.length + " / 30";
    }
    async function save(data, clearEditor = false) {
        if (locked()) return;
        busy = true;controls();feedback("Saving…");
        requestController = new AbortController();
        const timeout = setTimeout(() => requestController?.abort(), 8000);
        try {
            const response = await fetch(config.endpoint, {
                method:"POST", credentials:"same-origin", signal:requestController.signal,
                headers:{"Content-Type":"application/json", "X-CSRF-Token":config.csrf},
                body:JSON.stringify(data)
            });
            let result;
            try { result = await response.json(); }
            catch (_) { uncertain = response.ok || response.status >= 500; throw Error("Save could not be confirmed. Reload Profile to check saved values before retrying."); }
            if (!response.ok) {
                uncertain = response.status >= 500;
                throw Error(result.error || "Settings could not be saved. Reload Profile, then try again.");
            }
            const saved = result?.saved;
            const expectsGreetings = data.action !== "tone";
            const expectsTone = data.action !== "greetings";
            if (!saved || (expectsGreetings && (!Array.isArray(saved.welcome_messages) || saved.welcome_messages.some(value => typeof value !== "string"))) ||
                (expectsTone && !Object.hasOwn(samples, saved.response_tone))) {
                uncertain = true;
                throw Error("Save could not be confirmed. Reload Profile to check saved values before retrying.");
            }
            if (departed) return;
            if (expectsGreetings) {
                greetings = saved.welcome_messages.slice();revision++;
                if (clearEditor) choose(null, true);
                else if (editing !== null && !greetings.includes(editing)) choose(null);
                render();
            }
            if (expectsTone) savedTone = saved.response_tone;
            tone.value = savedTone;
            preview();feedback("Saved", "success");
        } catch (error) {
            if (departed) return;
            // Network/abort failures may follow a committed update. Do not replay it.
            if (error.name === "AbortError" || error instanceof TypeError) uncertain = true;
            tone.value = savedTone;preview();
            feedback(uncertain ? "Save could not be confirmed. Reload Profile to check saved values before retrying." : error.message, "error");
        } finally {
            clearTimeout(timeout);requestController = null;busy = false;controls();
        }
    }
    document.getElementById("welcome-form").addEventListener("submit", event => {
        event.preventDefault();
        if (locked()) return;
        const value = editor.value.trim();
        const length = Array.from(value).length;
        if (!length || length > 100) { feedback("Use 1–100 characters for each message.", "error"); return; }
        if (greetings.some(text => text !== editing && text.normalize("NFC") === value.normalize("NFC"))) { feedback("Remove duplicate welcome messages before saving.", "error"); return; }
        if (editing === null && greetings.length >= 30) { feedback("Save up to 30 welcome messages.", "error"); return; }
        const next = editing === null ? [...greetings, value] : greetings.map(text => text === editing ? value : text);
        save({action:"greetings", greetings:next}, true);
    });
    editor.addEventListener("input", preview);
    editor.addEventListener("keydown", event => {
        if (event.key === "Escape" && editing !== null && !locked()) { event.preventDefault(); choose(null, true); }
    });
    cancel.addEventListener("click", () => { if (!locked()) { choose(null, true);editor.focus(); } });
    tone.addEventListener("change", async () => {
        if (locked()) { tone.value = savedTone;return; }
        if (tone.value === savedTone) return;
        const trigger = tonePicker?.trigger || tone;
        const hadFocus = document.activeElement === trigger;
        preview();
        await save({action:"tone", tone:tone.value});
        if (hadFocus && !departed && document.activeElement === document.body) {
            if (uncertain) reload.focus({preventScroll:true});
            else if (!locked()) trigger.focus({preventScroll:true});
        }
    });
    restore.addEventListener("click", async () => {
        if (!await confirm({title:"Restore personalization defaults?", message:"Remove all custom welcome messages and set AI response tone to Balanced?", confirmLabel:"Restore defaults", danger:true, invoker:restore})) return;
        await save({action:"restore_defaults"});
        if (!departed) (restore.disabled ? editor : restore).focus({preventScroll:true});
    });
    reload.addEventListener("click", () => location.reload());
    window.addEventListener("beforeunload", event => {
        if (dirtyEditor() || busy) { event.preventDefault();event.returnValue = true; }
    });
    window.addEventListener("pagehide", () => { departed = true;requestController?.abort();clearTimeout(timer); });
    window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
    function enhanceToneSelect() {
        const picker = document.getElementById("response-tone-picker");
        const trigger = document.getElementById("response-tone-trigger");
        const label = document.getElementById("response-tone-label");
        const value = document.getElementById("response-tone-value");
        const choices = document.getElementById("response-tone-options");
        const options = [...(choices?.querySelectorAll("[role=option]") || [])];
        if (!picker || !trigger || !label || !value || !options.length ||
            options.length !== tone.options.length ||
            options.some((option, index) => option.dataset.tone !== tone.options[index].value)) return;

        let active = -1;
        function close() {
            choices.hidden = true;
            trigger.setAttribute("aria-expanded", "false");
            trigger.removeAttribute("aria-activedescendant");
            options[active]?.classList.remove("is-active");
            active = -1;
        }
        function fitOptions() {
            if (choices.hidden) return;
            const bounds = trigger.getBoundingClientRect();
            const above = Math.max(0, bounds.top - 10);
            const below = Math.max(0, window.innerHeight - bounds.bottom - 10);
            const showAbove = below < choices.scrollHeight && above > below;
            picker.classList.toggle("opens-above", showAbove);
            choices.style.setProperty("--tone-options-height", (showAbove ? above : below) + "px");
        }
        function highlight(index) {
            options[active]?.classList.remove("is-active");
            active = Math.max(0, Math.min(index, options.length - 1));
            const option = options[active];
            option.classList.add("is-active");
            trigger.setAttribute("aria-activedescendant", option.id);
            const listBox = choices.getBoundingClientRect(), box = option.getBoundingClientRect();
            if (box.top < listBox.top) choices.scrollTop -= listBox.top - box.top;
            else if (box.bottom > listBox.bottom) choices.scrollTop += box.bottom - listBox.bottom;
        }
        function open() {
            choices.hidden = false;
            trigger.setAttribute("aria-expanded", "true");
            fitOptions();
            highlight(tone.selectedIndex);
        }
        function select(option) {
            if (locked() || choices.hidden) return;
            close();
            trigger.focus({preventScroll:true});
            if (option?.dataset.tone === tone.value || !option) return;
            tone.value = option.dataset.tone;
            tone.dispatchEvent(new Event("change", {bubbles:true}));
        }
        trigger.addEventListener("click", () => {
            if (locked()) return;
            if (choices.hidden) open(); else close();
        });
        trigger.addEventListener("keydown", event => {
            if (locked()) return;
            if (event.key === "Tab") { close(); return; }
            if (event.key === "Escape" && !choices.hidden) {
                event.preventDefault();event.stopPropagation();close();return;
            }
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                if (choices.hidden) open(); else select(options[active]);
                return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const wasClosed = choices.hidden;
            if (wasClosed) open();
            if (event.key === "Home") highlight(0);
            else if (event.key === "End") highlight(options.length - 1);
            else if (!wasClosed) highlight(active + (event.key === "ArrowDown" ? 1 : -1));
        });
        choices.addEventListener("click", event => {
            const option = event.target.closest("[role=option]");
            if (options.includes(option)) select(option);
        });
        document.addEventListener("pointerdown", event => { if (!picker.contains(event.target)) close(); });
        document.addEventListener("focusin", event => { if (!picker.contains(event.target)) close(); });
        window.addEventListener("resize", fitOptions);
        window.addEventListener("scroll", fitOptions, {passive:true});

        const update = () => {
            value.textContent = tone.selectedOptions[0]?.textContent || "";
            options.forEach(option => option.setAttribute("aria-selected", String(option.dataset.tone === tone.value)));
            trigger.disabled = locked();
            if (trigger.disabled) close();
        };
        update();
        label.htmlFor = trigger.id;
        tone.hidden = true;
        picker.hidden = false;
        return {update, trigger};
    }
    render();choose(null);controls();
    tonePicker = enhanceToneSelect();
})();
