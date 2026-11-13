/* Explicit, independent saves. Preview never calls the provider. */
(() => {
    const section = document.getElementById("profile-personalization");
    if (!section) return;
    const config = JSON.parse(document.getElementById("personalization-config").textContent);
    const list = document.getElementById("greeting-list");
    const editor = document.getElementById("greeting-editor");
    const tone = document.getElementById("response-tone");
    const welcomeForm = document.getElementById("welcome-form");
    const toneForm = document.getElementById("tone-form");
    const ready = document.getElementById("personalization-controls").dataset.ready === "true";
    let greetings = config.greetings.slice();
    let savedGreetings = greetings.slice();
    let selected = -1;
    let busy = false;
    const samples = {
        balanced: "An API lets applications communicate by exchanging requests and responses.",
        friendly: "Think of an API as a helpful messenger. It carries your app's request and brings back a response.",
        professional: "An API defines how applications exchange requests and responses through an agreed interface.",
        concise: "An API lets apps exchange requests and responses."
    };
    function preview() {
        document.getElementById("greeting-length").textContent = Array.from(editor.value.trim()).length + " / 100 characters";
        document.getElementById("welcome-preview").textContent = editor.value.trim() || greetings[selected] || greetings[0] || config.defaultWelcome;
        document.getElementById("tone-preview").textContent = samples[tone.value];
        document.getElementById("tone-description").textContent = config.tones[tone.value][1];
    }
    function choose(index) {
        selected = index;
        list.selectedIndex = index;
        editor.value = greetings[index] || "";
        document.getElementById("greeting-editor-label").textContent = index < 0 ? "New message" : "Edit selected message";
        document.getElementById("greeting-apply").textContent = index < 0 ? "Add to list" : "Update in list";
        document.getElementById("greeting-remove").disabled = !ready || busy || index < 0;
        preview();
    }
    function render(index = -1) {
        list.replaceChildren(...greetings.map(text => new Option(text, text)));
        document.getElementById("greeting-count").textContent = "(" + greetings.length + " / 30)";
        choose(index);
    }
    function stage() {
        const value = editor.value.trim();
        const length = Array.from(value).length;
        // Server also rejects invisible/control-only and pathological Unicode text.
        if (!length || length > 100) throw Error("Use 1–100 characters for each message.");
        const duplicate = greetings.some((text, index) => index !== selected && text.normalize("NFC") === value.normalize("NFC"));
        if (duplicate) throw Error("Remove duplicate welcome messages before saving.");
        if (selected < 0 && greetings.length >= 30) throw Error("Save up to 30 welcome messages.");
        const index = selected < 0 ? greetings.length : selected;
        greetings[index] = value;
        render(index);
    }
    function feedback(form, message, error = false) {
        const node = form.querySelector('[role="status"]');
        node.textContent = message;
        node.classList.toggle("personalization-error", error);
    }
    list.addEventListener("change", () => choose(list.selectedIndex));
    editor.addEventListener("input", preview);
    tone.addEventListener("change", preview);
    document.getElementById("greeting-new").addEventListener("click", () => { choose(-1); editor.focus(); });
    document.getElementById("greeting-apply").addEventListener("click", () => {
        try { stage(); feedback(welcomeForm, "List updated. Save to keep these changes."); }
        catch (error) { feedback(welcomeForm, error.message, true); }
    });
    document.getElementById("greeting-remove").addEventListener("click", () => {
        if (selected < 0) return;
        greetings.splice(selected, 1);
        render();
        feedback(welcomeForm, "Message removed from this draft list. Save to keep the change.");
    });
    async function save(form, data, button) {
        if (busy || !ready) return;
        busy = true;
        section.querySelectorAll("fieldset").forEach(node => { node.disabled = true; });
        form.setAttribute("aria-busy", "true");
        const label = button.textContent;
        button.textContent = "Saving…";
        feedback(form, "Saving…");
        try {
            const response = await fetch(config.endpoint, {
                method: "POST", credentials: "same-origin",
                headers: {"Content-Type": "application/json", "X-CSRF-Token": config.csrf},
                body: JSON.stringify(data)
            });
            let result;
            try { result = await response.json(); } catch (_) { throw Error("Save could not be confirmed. Reload Profile to check saved values."); }
            if (!response.ok) throw Error(result.error || "Settings could not be saved.");
            if (Object.hasOwn(result.saved, "welcome_messages")) {
                greetings = result.saved.welcome_messages.slice();
                savedGreetings = greetings.slice();
                render();
            }
            if (Object.hasOwn(result.saved, "response_tone")) tone.value = result.saved.response_tone;
            preview();
            feedback(form, "Saved successfully.");
        } catch (error) { feedback(form, error.message, true); }
        finally {
            busy = false;
            button.textContent = label;
            form.removeAttribute("aria-busy");
            section.querySelectorAll("fieldset").forEach(node => { node.disabled = !ready; });
            document.getElementById("greeting-remove").disabled = selected < 0;
        }
    }
    welcomeForm.addEventListener("submit", event => {
        event.preventDefault();
        try {
            if (editor.value.trim() || selected >= 0) stage();
            save(welcomeForm, {action: "greetings", greetings}, event.submitter || welcomeForm.querySelector('[type="submit"]'));
        } catch (error) { feedback(welcomeForm, error.message, true); }
    });
    toneForm.addEventListener("submit", event => {
        event.preventDefault();
        save(toneForm, {action: "tone", tone: tone.value}, event.submitter || toneForm.querySelector('[type="submit"]'));
    });
    document.getElementById("greeting-restore").addEventListener("click", async event => {
        const button = event.currentTarget;
        if (savedGreetings.length || greetings.length || editor.value.trim()) {
            const confirmed = await window.tarvxConfirm?.({
                title: "Restore default welcome?", message: "This clears your custom welcome messages.",
                confirmLabel: "Restore default", danger: true, invoker: button
            });
            if (!confirmed) return;
        }
        save(welcomeForm, {action: "restore_greetings"}, button);
    });
    document.getElementById("tone-restore").addEventListener("click", event => {
        save(toneForm, {action: "restore_tone"}, event.currentTarget);
    });
    section.querySelectorAll("fieldset").forEach(node => { node.disabled = !ready; });
    render();
})();
