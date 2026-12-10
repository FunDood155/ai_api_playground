/* Read-only viewport navigation. Observers never initiate a scroll. */
(() => {
    "use strict";
    const navigation = document.getElementById('user-prompt-navigation');
    const previous = document.getElementById('previous-user-prompt');
    const next = document.getElementById('next-user-prompt');
    const counter = document.getElementById('user-prompt-position');
    const chat = document.querySelector('.chat');
    const composer = document.getElementById('prompt-form');
    const conversation = document.getElementById('conversation-id');
    const latest = document.getElementById('jump-to-latest');
    let frame = null, stopped = false, marked = null, highlightTimer = null, selected = null;
    function viewport() {
        return {top:visualViewport?.offsetTop || 0, height:visualViewport?.height || innerHeight,
            right:Math.min(document.documentElement.clientWidth, (visualViewport?.offsetLeft || 0) + (visualViewport?.width || innerWidth))};
    }
    function readingInset() { const view = viewport();return Math.max(view.top,chat.getBoundingClientRect().top)+Math.min(100,chat.clientHeight*.25); }
    function visible(node) {
        return node && node.isConnected && !node.closest('[hidden], [inert], [aria-hidden="true"]') &&
            node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
    }
    function prompts() { return [...chat.querySelectorAll(':scope > .user-message')].filter(visible); }
    function nearest(nodes) {
        const anchor = readingInset();let best = 0, distance = Infinity;
        nodes.forEach((node, index) => {
            const rect = node.getBoundingClientRect();
            const delta = anchor < rect.top ? rect.top-anchor : anchor > rect.bottom ? anchor-rect.bottom : 0;
            if (delta < distance) { best = index;distance = delta; }
        });
        return best;
    }
    function current(nodes) {
        if (selected && !nodes.includes(selected.node)) selected = null;
        if (selected && Math.abs(chat.scrollTop-selected.goal) <= 2) {
            selected.settled = true;return nodes.indexOf(selected.node);
        }
        if (selected?.settled) selected = null;
        else if (selected) return nodes.indexOf(selected.node);
        return nearest(nodes);
    }
    function resetSelection() { selected = null;schedule(); }
    function overlaps(a, b) { return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; }
    function blocked() {
        return document.body.classList.contains('tools-open') || document.body.classList.contains('workspace-open') || window.tarvxTourActive || document.querySelector('dialog[open], details.export-menu[open], #conversation-action-menu:not([hidden]), #prompt-suggestions-menu:not([hidden])') ||
            (matchMedia('(max-width: 700px)').matches && document.body.classList.contains('sidebar-open'));
    }
    function obscuresContent(box) {
        // Suspend in occupied space instead of shifting the existing interface.
        if (visible(composer) && overlaps(box, composer.getBoundingClientRect())) return true;
        if (visible(latest) && overlaps(box, latest.getBoundingClientRect())) return true;
        const chatBox = chat.getBoundingClientRect();
        const toolbar = document.querySelector(".chat-toolbar");
        if (visible(toolbar) && overlaps(box, toolbar.getBoundingClientRect())) return true;
        if (box.left >= chatBox.right+4 || box.right <= chatBox.left-4) return false;
        for (const message of chat.querySelectorAll(':scope > .message')) {
            if (!visible(message)) continue;
            const messageBox = message.getBoundingClientRect();
            const actions = message.querySelector('.user-message-actions, .ai-message-actions, :scope > .copy-message-button');
            if (!overlaps(box, messageBox) && !(visible(actions) && overlaps(box, actions.getBoundingClientRect()))) continue;
            for (const action of message.querySelectorAll('button, a, input, textarea, select')) {
                if (visible(action) && overlaps(box, action.getBoundingClientRect())) return true;
            }
            // Range rectangles describe painted text, not the full-width block's
            // unused right margin. Bound inspection to the local collision area.
            if (!overlaps(box, messageBox)) continue;
            const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
            let node, inspected = 0;
            while ((node = walker.nextNode())) {
                if (!node.textContent.trim() || !visible(node.parentElement)) continue;
                if (++inspected > 128) return true;
                const range = document.createRange();range.selectNodeContents(node);
                if ([...range.getClientRects()].some(rect => overlaps(box, rect))) return true;
            }
        }
        return false;
    }
    function update() {
        frame = null;if (stopped) return;
        const nodes = prompts(), index = current(nodes);
        const label = nodes.length ? (index+1) + ' / ' + nodes.length : '0 / 0';
        if (counter.textContent !== label) counter.textContent = label;
        previous.disabled = index <= 0;
        next.disabled = !nodes.length || index >= nodes.length-1;
        if (!conversation.value || nodes.length < 2 || blocked()) { navigation.hidden = true;return; }
        const view = viewport();
        navigation.hidden = false;
        const width = navigation.offsetWidth, height = navigation.offsetHeight;
        const history = chat.getBoundingClientRect();
        const start = Math.max(view.top, history.top), end = Math.min(view.top+view.height, history.bottom);
        const inset = matchMedia('(max-width: 700px)').matches ? 2 : 8;
        const right = Math.min(view.right,history.right) - Math.max(inset+7, parseFloat(getComputedStyle(navigation).getPropertyValue('--prompt-nav-safe-right')) || 0);
        const top = start + (end-start-height)/2;
        Object.assign(navigation.style, {left:Math.max(0, right-width)+'px', top:Math.max(start+4, top)+'px'});
        navigation.hidden = height > end-start-8 || obscuresContent(navigation.getBoundingClientRect());
    }
    function schedule() { if (!stopped && frame === null) frame = requestAnimationFrame(update); }
    function clearHighlight() {
        clearTimeout(highlightTimer);marked?.classList.remove('prompt-navigation-target');marked = null;
    }
    function jump(direction) {
        if (blocked()) return;
        const nodes = prompts(), target = nodes[current(nodes)+direction];
        if (!conversation.value || nodes.length < 2 || !visible(target)) { schedule();return; }
        clearHighlight();marked = target;target.classList.add('prompt-navigation-target');
        highlightTimer = setTimeout(clearHighlight, 1600);
        const desired = chat.scrollTop+target.getBoundingClientRect().top-readingInset();
        const maximum = Math.max(0,chat.scrollHeight-chat.clientHeight);
        const goal = Math.max(0, Math.min(maximum, desired));
        // A clamped page edge can leave several prompts visible. Remember the
        // explicit target there, but discard it on fresh manual interaction.
        selected = {node:target,goal,settled:false};
        chat.scrollTo({top:goal,
            behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
        schedule();
    }
    previous.addEventListener('click', () => jump(-1));next.addEventListener('click', () => jump(1));
    window.addEventListener('scroll', schedule, {passive:true});chat.addEventListener('scroll',schedule,{passive:true});
    window.addEventListener('resize', resetSelection);
    window.addEventListener('wheel', resetSelection, {passive:true});
    window.addEventListener('touchstart', event => { if (!navigation.contains(event.target)) resetSelection(); }, {passive:true});
    window.addEventListener('keydown', event => {
        if (!navigation.contains(event.target) && ['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)) resetSelection();
    }, {passive:true});
    document.addEventListener('click', event => { if (!navigation.contains(event.target)) resetSelection(); }, true);
    document.addEventListener('pointerdown', event => { if (!navigation.contains(event.target)) resetSelection(); }, {passive:true});
    window.addEventListener('load', schedule);
    visualViewport?.addEventListener('resize', resetSelection);visualViewport?.addEventListener('scroll', schedule);
    for (const name of ['tarvx-chat-updated','tarvx-effective-history-changed','sidebar-state-changed']) document.addEventListener(name, schedule);
    new MutationObserver(records => {
        if (records.some(record => record.type !== 'attributes' || ['hidden','style'].includes(record.attributeName))) selected = null;
        schedule();
    }).observe(chat, {subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','class','style','aria-hidden']});
    new MutationObserver(records => {
        if (records.some(record => !navigation.contains(record.target))) schedule();
    }).observe(document.body, {subtree:true,attributes:true,attributeFilter:['open','hidden','class','inert','aria-busy']});
    const sizes = new ResizeObserver(schedule);[chat, composer, document.documentElement].forEach(node => sizes.observe(node));
    window.addEventListener('pagehide', () => { stopped = true;selected = null;if (frame !== null) cancelAnimationFrame(frame);frame = null;clearHighlight();navigation.hidden = true; });
    window.addEventListener('pageshow', event => { if (event.persisted) { stopped = false;schedule(); } });
    schedule();
})();
