/* Reveal only the native sidebar scrollbar; never intercept scroll/input. */
(() => {
    'use strict';
    const sidebar = document.getElementById('conversation-sidebar');
    const list = sidebar?.querySelector('.conversation-list');
    if (!list) return;
    let idle;
    function clear() {
        clearTimeout(idle);
        sidebar.classList.remove('sidebar-is-scrolling');
    }
    function reveal() {
        clearTimeout(idle);
        sidebar.classList.add('sidebar-is-scrolling');
        idle = setTimeout(clear, 900);
    }
    // Includes touch, keyboard and programmatic/search scrolls in either view.
    list.addEventListener('scroll', reveal, {passive: true});
    list.addEventListener('pointerdown', reveal, {passive: true});
    window.addEventListener('blur', clear);
    window.addEventListener('pagehide', clear);
})();
