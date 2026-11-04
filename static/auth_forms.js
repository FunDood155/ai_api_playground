/* Keep login/register inputs in place when the server rejects a submission.
 * Passwords stay in the live form only: never echo or persist them in page HTML.
 */
(function () {
    "use strict";

    const form = document.querySelector(".auth-form");
    if (!form) return;

    const passwordToggle = form.querySelector(".auth-password-toggle");
    const passwordInput = form.querySelector('input[name="password"]');
    if (passwordToggle && passwordInput) {
        passwordToggle.hidden = false;
        passwordToggle.addEventListener("click", function () {
            const visible = passwordInput.type === "password";
            passwordInput.type = visible ? "text" : "password";
            passwordToggle.setAttribute("aria-pressed", String(visible));
            passwordToggle.setAttribute("aria-label", visible ? "Hide password" : "Show password");
        });
    }
    if (typeof window.fetch !== "function") return;

    const submitButton = form.querySelector('button[type="submit"]');
    const submitLabel = submitButton && submitButton.querySelector(".auth-submit-label");
    const idleLabel = submitLabel && submitLabel.textContent;
    let submitting = false;

    function setLoading(loading) {
        form.setAttribute("aria-busy", String(loading));
        if (submitButton) {
            submitButton.disabled = loading;
            submitButton.classList.toggle("is-loading", loading);
        }
        if (submitLabel) submitLabel.textContent = loading
            ? form.dataset.pendingLabel || idleLabel : idleLabel;
    }

    function showError(message) {
        let error = document.querySelector(".auth-error");
        if (!error) {
            error = document.createElement("p");
            error.className = "auth-error";
            error.setAttribute("role", "alert");
            form.parentNode.insertBefore(error, form);
        }
        error.textContent = message;
    }

    form.addEventListener("submit", async function (event) {
        event.preventDefault();
        if (submitting) return;
        submitting = true;
        setLoading(true);

        try {
            const response = await fetch(form.action || window.location.href, {
                method: "POST",
                body: new FormData(form),
                credentials: "same-origin"
            });

            if (response.redirected) {
                const target = new URL(response.url, window.location.href);
                if (target.origin === window.location.origin) {
                    window.location.replace(target.href);
                    return;
                }
            }

            const page = new DOMParser().parseFromString(await response.text(), "text/html");
            // Recover a lost cookie session without replacing the live inputs.
            if (response.status === 403) {
                const fresh = page.querySelector('.auth-form input[name="csrf_token"]');
                const current = form.querySelector('input[name="csrf_token"]');
                if (fresh && current && fresh.value) current.value = fresh.value;
            }
            const serverError = page.querySelector(".auth-error");
            showError(serverError && serverError.textContent.trim()
                ? serverError.textContent.trim()
                : "Unable to continue. Please try again.");
        } catch (error) {
            showError("Unable to connect. Please try again.");
        } finally {
            submitting = false;
            setLoading(false);
        }
    });
})();
