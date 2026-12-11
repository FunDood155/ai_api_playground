// Shared renderer, loaded before the saved conversation can paint raw Markdown.
const MARKDOWN_COPY_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/></svg>';
const originalAiMarkdown = new WeakMap();

function renderAiMarkdown(container, markdown) {
    const source = String(markdown ?? "");
    originalAiMarkdown.set(container, source);

    // Convert Markdown to HTML and sanitize it
    const rendered = document.createElement("div");
    try {
        const html = marked.parse(source);
        if (typeof html !== "string" || DOMPurify.isSupported === false) throw new Error("Markdown unavailable");
        rendered.innerHTML = DOMPurify.sanitize(html, {
            FORBID_TAGS: ["form", "button", "textarea", "select", "style", "iframe", "object", "embed"],
            FORBID_ATTR: ["style"]
        });

        // Enhance every code block
        rendered.querySelectorAll("pre").forEach(function (pre) {

            const code = pre.querySelector("code");

            if (!code) {
                return;
            }

            // Detect language, e.g. language-python
            const languageClass = Array.from(code.classList).find(
                className => className.startsWith("language-")
            );

            const language = languageClass
                ? languageClass.slice(9)
                : "Plain text";

            // Create the code-block container
            const wrapper = document.createElement("div");
            wrapper.className = "code-block";

            // Create header
            const header = document.createElement("div");
            header.className = "code-header";

            const languageLabel = document.createElement("span");
            languageLabel.className = "code-language";
            languageLabel.textContent = language;

            const copyButton = document.createElement("button");
            copyButton.type = "button";
            copyButton.className = "copy-code-button";
            copyButton.innerHTML = MARKDOWN_COPY_ICON;
            copyButton.title = "Copy code";
            copyButton.setAttribute("aria-label", "Copy code");

            header.append(languageLabel, copyButton);

            // Wrap the existing pre element
            pre.parentNode.insertBefore(wrapper, pre);
            wrapper.append(header, pre);
        });
        container.replaceChildren(...rendered.childNodes);
        container.classList.remove("markdown-fallback");
    } catch (_) {
        // Never insert unsanitized HTML; keep the exact Markdown readable.
        container.textContent = source;
        container.classList.add("markdown-fallback");
    }
}

function renderSavedAiMarkdown() {
    document.querySelectorAll(".ai-response > template.markdown-source").forEach(template => {
        renderAiMarkdown(template.parentElement, template.content.textContent);
    });
}
