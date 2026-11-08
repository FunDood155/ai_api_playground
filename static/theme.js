"use strict";
// Preview lives only in this document: no shared local/session storage.
const themeForm = document.getElementById("theme-form");
if (themeForm) {
    const radios = Array.from(themeForm.querySelectorAll('input[name="appearance"]'));
    const status = document.getElementById("theme-preview-status");
    function preview() {
        const selected = radios.find(function (radio) { return radio.checked; });
        if (!selected) return;
        document.documentElement.dataset.theme = selected.value;
        const saved = selected.value === themeForm.dataset.savedTheme;
        status.textContent = saved
            ? "Your saved theme is selected."
            : "Unsaved preview. Save Theme to apply; leaving discards it.";
        status.classList.toggle("profile-visually-hidden", saved);
    }
    radios.forEach(function (radio) { radio.addEventListener("change", preview); });
    document.getElementById("restore-theme").addEventListener("click", function () {
        radios.find(function (radio) { return radio.value === themeForm.dataset.defaultTheme; }).checked = true;
        preview();
    });
    // Browsers may restore form state independently of the server-rendered page.
    radios.forEach(function (radio) { radio.checked = radio.value === themeForm.dataset.savedTheme; });
    preview();
}
// Revalidate the session and saved theme when navigating back from another account.
window.addEventListener("pageshow", function (event) {
    if (event.persisted) window.location.reload();
});
