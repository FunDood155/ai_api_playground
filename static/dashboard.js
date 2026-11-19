"use strict";

// The server renders the complete calendar; JS adds one tab stop and hover details.
function enhanceActivityCalendar() {
    const calendar = document.querySelector(".activity-calendar");
    if (!calendar) return;
    const days = Array.from(calendar.querySelectorAll(".heatmap .day[data-date]"));
    const tooltip = calendar.querySelector(".heatmap-tooltip");
    if (!tooltip || !days.length) return;
    const scroller = calendar.querySelector(".heatmap-scroller");
    const heading = tooltip.querySelector("strong");
    const detail = tooltip.querySelector("span");
    let activeDay = null, focusedDay = null, tabStop = days[0];
    let dismissedDay = null, hideTimer = null;

    function hide() {
        if (activeDay) activeDay.removeAttribute("aria-describedby");
        activeDay = null;
        tooltip.hidden = true;
    }
    function position() {
        if (!activeDay) return;
        const box = activeDay.getBoundingClientRect();
        const visible = scroller.getBoundingClientRect();
        const width = document.documentElement.clientWidth, height = window.innerHeight;
        if (box.right <= visible.left || box.left >= visible.right || box.bottom <= 0 || box.top >= height) {
            hide();
            return;
        }
        const tip = tooltip.getBoundingClientRect();
        const left = Math.max(8, Math.min(width - tip.width - 8, box.left + box.width / 2 - tip.width / 2));
        const above = box.top - tip.height - 10;
        const top = Math.max(8, Math.min(height - tip.height - 8, above >= 8 ? above : box.bottom + 10));
        tooltip.style.left = left + "px";
        tooltip.style.top = top + "px";
    }
    function show(day) {
        window.clearTimeout(hideTimer);
        hide();
        activeDay = day;
        heading.textContent = day.dataset.dateLabel;
        detail.textContent = day.dataset.detail;
        day.setAttribute("aria-describedby", tooltip.id);
        tooltip.hidden = false;
        position();
    }
    function leave() {
        window.clearTimeout(hideTimer);
        // Allow the pointer to cross the gap into the tooltip without dismissing it.
        hideTimer = window.setTimeout(function () {
            if (focusedDay && focusedDay !== dismissedDay) show(focusedDay);
            else hide();
        }, 140);
    }
    days.forEach(function (day, index) {
        day.tabIndex = index === 0 ? 0 : -1;
        // Native title remains available when JavaScript is absent.
        day.removeAttribute("title");
        day.addEventListener("mouseenter", function () { dismissedDay = null; show(day); });
        day.addEventListener("mouseleave", leave);
        day.addEventListener("focus", function () {
            tabStop.tabIndex = -1;
            tabStop = day;
            day.tabIndex = 0;
            focusedDay = day;
            dismissedDay = null;
            show(day);
        });
        day.addEventListener("blur", function () { focusedDay = null; leave(); });
        day.addEventListener("click", function () { day.focus(); dismissedDay = null; show(day); });
        day.addEventListener("keydown", function (event) {
            let target = index;
            switch (event.key) {
                case "ArrowUp": target -= 1; break;
                case "ArrowDown": target += 1; break;
                case "ArrowLeft": target -= 7; break;
                case "ArrowRight": target += 7; break;
                case "Home": target = 0; break;
                case "End": target = days.length - 1; break;
                default: return;
            }
            event.preventDefault();
            const next = days[Math.max(0, Math.min(days.length - 1, target))];
            next.scrollIntoView({block: "nearest", inline: "nearest"});
            next.focus({preventScroll: true});
        });
    });
    tooltip.addEventListener("mouseenter", function () { window.clearTimeout(hideTimer); });
    tooltip.addEventListener("mouseleave", leave);
    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && activeDay) {
            dismissedDay = activeDay;
            window.clearTimeout(hideTimer);
            hide();
        }
    });
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    calendar.querySelector("#heatmap-keyboard-help").hidden = false;
    calendar.querySelector(".heatmap").setAttribute("aria-describedby", "heatmap-description heatmap-keyboard-help");
}
enhanceActivityCalendar();

document.querySelectorAll(".period-form").forEach(function (form) {
    const selector = form.querySelector('select[name="range"]');
    const dates = form.querySelectorAll('input[type="date"]');
    function sync() {
        dates.forEach(function (input) {
            input.disabled = selector.value !== "custom";
            input.required = selector.value === "custom";
        });
    }
    selector.addEventListener("change", sync);
    sync();
});

const modeSelect = document.getElementById("default-fallback-mode");
if (modeSelect) {
    const backups = document.getElementById("backup-fields");
    const selects = backups ? backups.querySelectorAll("select") : [];
    function syncBackups() {
        const model = document.getElementById("default-model")?.value || "";
        const nonGemini = /^(groq|openrouter):/.test(model);
        const custom = modeSelect.value === "custom";
        const note = document.getElementById("default-provider-note");
        if (note) { note.hidden=false; note.textContent='Automatic uses the provisional priority, filtering unavailable sources. A cross-provider send shares owned chat context with the displayed recipients. Custom retains your explicit order; all modes use at most three attempts.'; }
        const automatic = modeSelect.querySelector('[value="auto"]');
        automatic.disabled=false;automatic.textContent="Automatic";
        modeSelect.disabled=false;
        if (backups) backups.hidden=!custom;
        const plan=document.getElementById("default-fallback-order");
        const chosen=[model,...(custom?[...selects].map(select=>select.value).filter(Boolean):modeSelect.value==="auto"?JSON.parse(document.getElementById("api-keys-priority").textContent).filter(id=>id!==model).slice(0,2):[])];
        if(plan)plan.textContent="Attempt order: " + chosen.map(id=>document.querySelector('#default-model option[value="'+CSS.escape(id)+'"]')?.textContent || id).join(" → ") + " (maximum 3)";
        selects.forEach(function (select) {
            select.disabled=!custom;
            const other=[...selects].find(s=>s!==select)?.value;
            [...select.options].forEach(option=>{option.disabled=Boolean(option.value && (!JSON.parse(document.getElementById("api-keys-priority").textContent).includes(option.value) || option.value===model || option.value===other));});
        });
    }
    selects.forEach(select=>select.addEventListener("change",syncBackups));
    modeSelect.addEventListener("change", syncBackups);
    document.getElementById("default-model")?.addEventListener("change", () => {
        const model=document.getElementById("default-model").value;
        const kept=[...selects].map(select=>select.value).filter(id=>id && id!==model);
        selects.forEach((select,i)=>{select.value=kept[i] || "";});syncBackups();
    });
    syncBackups();
}

function svgElement(name, attrs) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attrs || {}).forEach(function (entry) {
        el.setAttribute(entry[0], String(entry[1]));
    });
    return el;
}

function plotSeries(svg, rows, key, label, asSeconds) {
    if (!svg) return;
    svg.textContent = "";
    svg.setAttribute("viewBox", "0 0 700 218");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label + " over time (UTC)");

    const left = 53, right = 679, bottom = 172;
    const points = rows.map(function (row, index) {
        const raw = row[key];
        const number = raw === null || raw === undefined ? NaN : Number(raw);
        return {index: index, date: row.date, value: Number.isFinite(number) ? (asSeconds ? number / 1000 : number) : null};
    }).filter(function (point) { return point.value !== null; });
    const sparse = asSeconds && points.length > 0 && (points.length / Math.max(1, rows.length) < .5 ||
        !points.some((point, i) => i > 0 && point.index === points[i - 1].index + 1));
    const top = sparse ? 34 : 16;
    svg.dataset.presentation = sparse ? "observed-days" : "trend";
    if (sparse) {
        const context = svgElement("text", {x: left, y: 16, class: "chart-axis-label"});
        context.textContent = "Only days with recorded data (UTC)";
        svg.appendChild(context);
    }

    if (!points.length) {
        const empty = svgElement("text", {x: 350, y: 104, "text-anchor": "middle", fill: "currentColor", opacity: ".65", "font-size": 15});
        empty.textContent = "No tracked data for this period";
        svg.appendChild(empty);
        return;
    }
    const max = Math.max(0, ...points.map(function (p) { return p.value; }));
    const rough = Math.max(max / 4, asSeconds ? 0.05 : 1);
    const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
    const step = [1, 2, 5, 10].find(function (n) { return n * magnitude >= rough; }) * magnitude;
    const limit = step * 4;
    const x = function (index) { return left + (right - left) * index / Math.max(1, rows.length - 1); };
    const y = function (value) { return bottom - (bottom - top) * value / limit; };
    function axisValue(v) {
        if (asSeconds) return Number(v.toFixed(2)) + "s";
        if (v >= 1000000) return Number((v / 1000000).toFixed(1)) + "m";
        if (v >= 1000) return Number((v / 1000).toFixed(1)) + "k";
        return Number(v.toPrecision(8)).toLocaleString();
    }
    function tooltipValue(v) { return asSeconds ? v.toFixed(2) + "s" : v.toLocaleString() + " tokens"; }

    for (let i = 0; i <= 4; i += 1) {
        const yy = top + (bottom - top) * i / 4;
        svg.appendChild(svgElement("line", {x1: left, x2: right, y1: yy, y2: yy, class: "chart-grid-line"}));
        const tick = svgElement("text", {x: 45, y: yy + 4, "text-anchor": "end", class: "chart-axis-label"});
        tick.textContent = axisValue(limit - i * step);
        svg.appendChild(tick);
    }
    const labels = Math.min(sparse ? 3 : 5, rows.length);
    for (let i = 0; i < labels; i += 1) {
        const index = Math.round(i * (rows.length - 1) / Math.max(1, labels - 1));
        const tick = svgElement("text", {x: x(index), y: 205,
            "text-anchor": i === 0 ? "start" : i === labels - 1 ? "end" : "middle", class: "chart-axis-label"});
        tick.textContent = rows[index].date || "";
        svg.appendChild(tick);
    }

    // Missing values form gaps, not invented zeros; isolated points remain visible.
    const groups = [];
    let group = [];
    rows.forEach(function (row, index) {
        const raw = row[key];
        const number = raw === null || raw === undefined ? NaN : Number(raw);
        if (Number.isFinite(number)) group.push({index: index, value: asSeconds ? number / 1000 : number});
        else if (group.length) { groups.push(group); group = []; }
    });
    if (group.length) groups.push(group);
    if (sparse) points.forEach(function (p) {
        const width = Math.max(6, Math.min(18, (right - left) / Math.max(1, rows.length) * .7));
        svg.appendChild(svgElement("rect", {x: x(p.index) - width / 2, y: y(p.value),
            width, height: bottom - y(p.value), fill: "currentColor", opacity: ".65", class: "chart-observed-bar"}));
    });
    if (!sparse) groups.forEach(function (part) {
        let d = "";
        part.forEach(function (p, index) {
            d += (index ? " L" : "M") + x(p.index).toFixed(1) + " " + y(p.value).toFixed(1);
        });
        if (part.length > 1) {
            const first = part[0], last = part[part.length - 1];
            svg.appendChild(svgElement("path", {
                d: d + " L" + x(last.index).toFixed(1) + " " + bottom +
                    " L" + x(first.index).toFixed(1) + " " + bottom + " Z", class: "chart-fill"
            }));
        }
        svg.appendChild(svgElement("path", {d: d, class: "chart-line"}));
    });

    const tooltip = svgElement("g", {class: "chart-tooltip", visibility: "hidden"});
    tooltip.appendChild(svgElement("rect", {x: 0, y: 0, width: 150, height: 48, rx: 8, class: "chart-tooltip-bg"}));
    const dateText = svgElement("text", {x: 11, y: 18, class: "chart-tooltip-date"});
    const valueText = svgElement("text", {x: 11, y: 37, class: "chart-tooltip-value"});
    tooltip.appendChild(dateText);
    tooltip.appendChild(valueText);
    function show(p) {
        const tx = Math.max(0, Math.min(550, x(p.index) - 75));
        const ty = Math.max(0, y(p.value) - 58);
        tooltip.setAttribute("transform", "translate(" + tx.toFixed(1) + " " + ty.toFixed(1) + ")");
        dateText.textContent = p.date;
        valueText.textContent = tooltipValue(p.value);
        tooltip.setAttribute("visibility", "visible");
    }
    function hide() { tooltip.setAttribute("visibility", "hidden"); }

    points.forEach(function (p) {
        svg.appendChild(svgElement("circle", {cx: x(p.index), cy: y(p.value), r: 3.5, class: "chart-dot"}));
        const hit = svgElement("circle", {cx: x(p.index), cy: y(p.value), r: 11, class: "chart-hit", tabindex: 0, role: "img"});
        hit.setAttribute("aria-label", p.date + ": " + tooltipValue(p.value));
        hit.addEventListener("mouseenter", function () { show(p); });
        hit.addEventListener("mouseleave", hide);
        hit.addEventListener("focus", function () { show(p); });
        hit.addEventListener("blur", hide);
        svg.appendChild(hit);
    });
    svg.appendChild(tooltip);
}

/* Expanded axes and hover details only for Overview; Analytics charts are unchanged. */
function plotOverviewRequests(svg, rows) {
    if (!svg) return;
    svg.textContent = "";
    svg.setAttribute("viewBox", "0 0 700 218");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Daily user prompts over time (UTC)");
    const left=43, right=682, top=16, bottom=172;
    const points=rows.map(function(row,index) {
        const value=row.requests===null||row.requests===undefined ? NaN : Number(row.requests);
        return {index:index,date:row.date,value:value};
    }).filter(function(p){return Number.isFinite(p.value);});
    if (!points.length) {
        const label=svgElement("text",{x:350,y:100,"text-anchor":"middle",fill:"currentColor",opacity:".6","font-size":15});
        label.textContent="No tracked data for this period";
        svg.appendChild(label);
        return;
    }
    const max=Math.max(1,...points.map(function(p){return p.value;}));
    const rough=max/4, mag=Math.pow(10,Math.floor(Math.log10(rough)));
    const step=[1,2,5,10].find(function(n){return n*mag>=rough;})*mag;
    const limit=step*4;
    const x=function(i){return left+(right-left)*i/Math.max(1,rows.length-1);};
    const y=function(n){return bottom-(bottom-top)*n/limit;};
    for(let i=0;i<=4;i+=1){
        const yy=top+(bottom-top)*i/4;
        svg.appendChild(svgElement("line",{x1:left,x2:right,y1:yy,y2:yy,class:"chart-grid-line"}));
        const tick=svgElement("text",{x:32,y:yy+4,"text-anchor":"end",class:"chart-axis-label"});
        tick.textContent=Number((limit-i*step).toPrecision(8)).toLocaleString();
        svg.appendChild(tick);
    }
    const labels=Math.min(5,rows.length);
    for(let i=0;i<labels;i+=1){
        const index=Math.round(i*(rows.length-1)/Math.max(1,labels-1));
        const label=svgElement("text",{x:x(index),y:204,"text-anchor":i===0?"start":i===labels-1?"end":"middle",class:"chart-axis-label"});
        label.textContent=rows[index].date||"";
        svg.appendChild(label);
    }
    // Known contiguous dates only: preserve null gaps, never invent zeros.
    const groups=[];let group=[];
    rows.forEach(function(row,index){
        const val=row.requests===null||row.requests===undefined ? NaN : Number(row.requests);
        if(Number.isFinite(val)) group.push({index:index,value:val});
        else if(group.length){groups.push(group);group=[];}
    });
    if(group.length)groups.push(group);
    groups.forEach(function(part){
        let d="";
        part.forEach(function(p,i){d+=(i?" L":"M")+x(p.index).toFixed(1)+" "+y(p.value).toFixed(1);});
        if(part.length>1){
            const last=part[part.length-1],first=part[0];
            const fill=d+" L"+x(last.index).toFixed(1)+" "+bottom+" L"+x(first.index).toFixed(1)+" "+bottom+" Z";
            svg.appendChild(svgElement("path",{d:fill,class:"chart-fill"}));
        }
        svg.appendChild(svgElement("path",{d:d,class:"chart-line"}));
    });
    const tooltip=svgElement("g",{class:"chart-tooltip",visibility:"hidden"});
    tooltip.appendChild(svgElement("rect",{x:0,y:0,width:146,height:48,rx:8,class:"chart-tooltip-bg"}));
    const date=svgElement("text",{x:11,y:18,class:"chart-tooltip-date"});
    const value=svgElement("text",{x:11,y:37,class:"chart-tooltip-value"});
    tooltip.appendChild(date);tooltip.appendChild(value);
    function show(p){
        const tx=Math.max(0,Math.min(554,x(p.index)-73)),ty=Math.max(0,y(p.value)-57);
        tooltip.setAttribute("transform","translate("+tx.toFixed(1)+" "+ty.toFixed(1)+")");
        date.textContent=p.date;
        value.textContent=p.value.toLocaleString()+" request"+(p.value===1?"":"s");
        tooltip.setAttribute("visibility","visible");
    }
    function hide(){tooltip.setAttribute("visibility","hidden");}
    points.forEach(function(p){
        svg.appendChild(svgElement("circle",{cx:x(p.index),cy:y(p.value),r:3.5,class:"chart-dot"}));
        const hit=svgElement("circle",{cx:x(p.index),cy:y(p.value),r:11,class:"chart-hit",tabindex:0,role:"img"});
        hit.setAttribute("aria-label",p.date+": "+p.value.toLocaleString()+" requests");
        hit.addEventListener("mouseenter",function(){show(p);});
        hit.addEventListener("mouseleave",hide);
        hit.addEventListener("focus",function(){show(p);});
        hit.addEventListener("blur",hide);
        svg.appendChild(hit);
    });
    svg.appendChild(tooltip);
}

const chartPayload = document.getElementById("dashboard-chart-data");
if (chartPayload) {
    try {
        const rows = JSON.parse(chartPayload.textContent);
        plotOverviewRequests(document.getElementById("chart-requests"), rows);
        plotSeries(document.getElementById("chart-tokens"), rows, "tokens", "Total tokens", false);
        plotSeries(document.getElementById("chart-latency"), rows, "avg_ms", "Average model-attempt time", true);
        const weeklyNode = document.getElementById("dashboard-weekly-data");
        if (weeklyNode) {
            const weeks = JSON.parse(weeklyNode.textContent);
            plotSeries(document.getElementById("chart-weekly-tokens"), weeks, "tokens", "Weekly total tokens", false);
        }
    } catch (error) {
        document.querySelectorAll(".line-chart").forEach(function (svg) {
            svg.textContent = "Charts unavailable.";
        });
    }
}


/* Preserve the exact Profile scroll location across one successful or failed form save. */
const profileAccountPanel = document.getElementById("profile-account");
let profileRestoringScroll = false;
const profileScrollKey = "ai-playground:profile-save-scroll";
const rememberProfileScroll = function () {
    try {
        sessionStorage.setItem(profileScrollKey, JSON.stringify({
            y: window.scrollY,
            avatarOpen: !!document.querySelector(".profile-identity-details")?.open,
            passwordOpen: !!document.querySelector(".profile-password-details")?.open,
            at: Date.now()
        }));
    } catch (_) {
        // Browser may disable session storage. Saving still works normally.
    }
};

if (profileAccountPanel) {
    document.querySelectorAll('.dashboard form[method="POST"]').forEach(function (form) {
        form.addEventListener("submit", rememberProfileScroll);
    });

    let saved = null;
    try {
        const raw = sessionStorage.getItem(profileScrollKey);
        sessionStorage.removeItem(profileScrollKey); // Only apply to the immediate return.
        if (raw) saved = JSON.parse(raw);
    } catch (_) {
        saved = null;
    }
    if (saved && Number.isFinite(saved.y) && saved.y >= 0 &&
        typeof saved.at === "number" && Date.now() - saved.at < 30000) {
        profileRestoringScroll = true;
        const avatar = document.querySelector(".profile-identity-details");
        const password = document.querySelector(".profile-password-details");
        if (avatar) avatar.open = !!saved.avatarOpen;
        if (password) password.open = !!saved.passwordOpen;

        function restoreProfileScroll() {
            window.scrollTo({left:0, top:saved.y, behavior:"instant"});
        }
        restoreProfileScroll();
        requestAnimationFrame(restoreProfileScroll);
        window.addEventListener("load", function () {
            restoreProfileScroll();
            requestAnimationFrame(function () {
                restoreProfileScroll();
                profileRestoringScroll = false;
            });
        }, {once:true});
    }
}

/* The avatar and Change Photo summary are the only profile-header toggles.
   The name, account details and whitespace are not interactive. */
const photoDetails = document.getElementById("profile-avatar");
const photoTrigger = document.getElementById("profile-avatar-trigger");
if (photoDetails && photoTrigger) {
    function syncPhotoToggle() {
        photoTrigger.setAttribute("aria-expanded", String(photoDetails.open));
    }
    photoTrigger.addEventListener("click", function () {
        photoDetails.open = !photoDetails.open;
        syncPhotoToggle();
    });
    photoDetails.addEventListener("toggle", syncPhotoToggle);
    syncPhotoToggle();
}

/* Profile only: explicit avatar auto-save, password reveal and nearby feedback. */
const avatarForm = document.getElementById("profile-avatar-form");
if (avatarForm) {
    const operation = document.getElementById("profile-avatar-action");
    const upload = document.getElementById("avatar-image");
    const preset = document.getElementById("avatar-preset");
    const remove = document.getElementById("profile-avatar-remove");
    const status = document.getElementById("profile-avatar-status");
    let sending = false;

    function saveAvatar(choice) {
        if (sending) return;
        sending = true;
        operation.value = choice;
        if (status) status.textContent = "Saving avatar…";
        if (avatarForm.requestSubmit) avatarForm.requestSubmit();
        else {
            // HTMLFormElement.submit bypasses submit events; save the location here too.
            rememberProfileScroll();
            avatarForm.submit();
        }
    }

    upload.addEventListener("change", function () {
        if (!upload.files || !upload.files.length) return;
        if (upload.files[0].size > 1024 * 1024) {
            status.textContent = "Please choose a photo smaller than 1 MB.";
            upload.value = "";
            return;
        }
        saveAvatar("upload");
    });
    preset.addEventListener("change", function () {
        if (preset.value) saveAvatar("preset");
    });
    if (remove) remove.addEventListener("click", async function () {
        if (sending) return;
        const confirmed = await window.tarvxConfirm({
            title: "Remove avatar?",
            message: "Remove your current avatar and return to your initial?",
            confirmLabel: "Remove",
            danger: true,
            invoker: remove
        });
        if (confirmed && !sending && remove.isConnected) saveAvatar("remove");
    });
}

const passwordDetails = document.querySelector(".profile-password-details");
if (passwordDetails) {
    // Only an intentional summary activation may trigger smooth scrolling.
    // Restoring an expanded form after a save must not move the viewport.
    let userOpenedPassword = false;
    passwordDetails.querySelector("summary").addEventListener("click", function () {
        userOpenedPassword = true;
    });
    passwordDetails.addEventListener("toggle", function () {
        const userInitiated = userOpenedPassword;
        userOpenedPassword = false;
        if (!userInitiated || !passwordDetails.open || profileRestoringScroll ||
            window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        passwordDetails.scrollIntoView({behavior:"smooth",block:"nearest"});
    });
}

document.querySelectorAll(".profile-feedback").forEach(function (feedback) {
    const close = feedback.querySelector(".profile-feedback-dismiss");
    if (close) {
        close.addEventListener("click", function () { feedback.remove(); });
    }
    // Failed saves must remain visible until explicitly dismissed.
    if (feedback.dataset.feedbackKind === "success") {
        window.setTimeout(function () { feedback.remove(); }, 3000);
    }
});


/* Only the five traditional dashboard/profile submit actions get this feedback.
   Native navigation, submit data and existing scroll listeners remain in charge. */
document.querySelectorAll('.dashboard button[data-loading-label]').forEach(function (button) {
    const form = button.form;
    if (!form) return;
    const originallyDisabled = button.disabled;
    const originalLabel = button.getAttribute("aria-label");
    const originalBusy = form.getAttribute("aria-busy");
    let submitting = false;

    form.addEventListener("submit", function (event) {
        if (submitting) {
            event.preventDefault();
            return;
        }
        if (event.defaultPrevented || button.disabled) return;
        if (!form.checkValidity()) {
            event.preventDefault();
            return;
        }
        submitting = true;
        form.setAttribute("aria-busy", "true");
        button.classList.add("is-loading");
        button.setAttribute("aria-label", button.dataset.loadingLabel);
        button.disabled = true;
    });

    // A restored document must not retain a disabled/loading submit button.
    window.addEventListener("pageshow", function () {
        submitting = false;
        button.disabled = originallyDisabled;
        button.classList.remove("is-loading");
        if (originalLabel === null) button.removeAttribute("aria-label");
        else button.setAttribute("aria-label", originalLabel);
        if (originalBusy === null) form.removeAttribute("aria-busy");
        else form.setAttribute("aria-busy", originalBusy);
    });
});

document.addEventListener('tarvx-key-settings-changed',()=>{const form=document.querySelector('#profile-preferences form');if(!form)return;form.inert=true;const n=document.createElement('p');n.textContent='Key settings changed. Reload Profile to review current model preferences; existing records are unchanged.';document.getElementById('profile-preferences').append(n);});

/* ADMIN_03: display existing authorized aggregates only. No queries or storage. */
function renderAdminCharts() {
    const payload = document.getElementById('admin-chart-data');
    if (!payload) return;
    let data;
    try { data = JSON.parse(payload.textContent); } catch (_) { data = null; }
    function render(id, raw, series, weekly) {
        const svg = document.getElementById(id);
        const readout = document.getElementById(weekly ? 'admin-weekly-readout' : 'admin-daily-readout');
        if (!svg || !readout) return;
        svg.textContent='';
        svg.setAttribute('hidden','');
        try {
            const monthly = !weekly && data && data.period === 'monthly';
            if (!Array.isArray(raw) || raw.length > (weekly ? 8 : monthly ? 600 : 30)) throw Error('Unavailable series');
            const rows = raw.slice().sort((a,b) => String(a.date).localeCompare(String(b.date)));
            const seen = new Set();
            for (const row of rows) {
                if (!row || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || seen.has(row.date) ||
                    (weekly && !/^\d{4}-\d{2}-\d{2}$/.test(row.end)) ||
                    series.some(s => !Number.isSafeInteger(row[s.key]) || row[s.key] < 0)) throw Error('Unavailable point');
                seen.add(row.date);
            }
            if (!rows.length) {
                readout.textContent = 'No recorded activity data for this period. View detailed activity for the available records.';
                return;
            }
            const compact = window.matchMedia('(max-width:700px)').matches;
            const width = compact ? 320 : 600;
            const left=42, right=width-20, top=14, bottom=176;
            const maximum = Math.max(...rows.flatMap(row => series.map(s => row[s.key])));
            const rough = Math.max(1, maximum / 4);
            const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
            const step = [1,2,5,10].find(n => n * magnitude >= rough) * magnitude;
            const limit = step * 4;
            const x = i => rows.length === 1 ? (left+right)/2 : left + (right-left)*i/(rows.length-1);
            const y = value => bottom - (bottom-top)*value/limit;
            svg.textContent = '';
            svg.setAttribute('viewBox','0 0 '+width+' 220');
            svg.setAttribute('role','group');
            svg.setAttribute('aria-label',weekly ? 'Weekly distinct active users, Monday–Sunday UTC' : monthly ? 'Monthly prompts and AI responses, UTC' : 'Daily prompts and AI responses, UTC');
            for (let i=0;i<=4;i++) {
                const yy=y(i*step);
                svg.appendChild(svgElement('line',{x1:left,x2:right,y1:yy,y2:yy,class:'admin-chart-gridline'}));
                const label=svgElement('text',{x:left-9,y:yy+4,'text-anchor':'end',class:'admin-chart-label'});
                label.textContent=String(i*step); svg.appendChild(label);
            }
            const labelCount = Math.min(compact ? 3 : 4,rows.length);
            for(let i=0;i<labelCount;i++) {
                const index=Math.round(i*(rows.length-1)/Math.max(1,labelCount-1));
                const label=svgElement('text',{x:x(index),y:208,'text-anchor':i===0?'start':i===labelCount-1?'end':'middle',class:'admin-chart-label'});
                label.textContent=monthly ? rows[index].date.slice(0,7) : rows[index].date.slice(5); svg.appendChild(label);
            }
            const description = (row,s) => (weekly ? row.date+' – '+row.end : monthly ? row.date.slice(0,7) : row.date)+' UTC: '+row[s.key]+' '+s.label;
            series.forEach(s => {
                if (!weekly) {
                    const line=svgElement('path',{d:rows.map((row,i)=>(i?'L':'M')+x(i)+' '+y(row[s.key])).join(' '),class:'admin-chart-line','data-series':s.key});
                    svg.appendChild(line);
                }
                rows.forEach((row,i) => {
                    const xx=x(i), yy=y(row[s.key]);
                    // A square/dashed response series is distinct from round/solid prompts.
                    const point = weekly ? svgElement('rect',{x:xx-10,y:yy,width:20,height:bottom-yy,class:'admin-chart-bar'}) :
                        s.key==='responses' ? svgElement('rect',{x:xx-3,y:yy-3,width:6,height:6,class:'admin-chart-dot','data-series':s.key}) :
                            svgElement('circle',{cx:xx,cy:yy,r:3,class:'admin-chart-dot','data-series':s.key});
                    svg.appendChild(point);
                    const hit=svgElement('circle',{cx:xx,cy:yy,r:10,class:'admin-chart-hit',tabindex:0,role:'img',
                        'aria-label':description(row,s),'data-date':row.date,'data-value':row[s.key],'data-series':s.key});
                    const title=svgElement('title');title.textContent=description(row,s);hit.appendChild(title);
                    ['mouseenter','focus','click'].forEach(event => hit.addEventListener(event,()=>{readout.textContent=description(row,s);}));
                    svg.appendChild(hit);
                });
            });
            svg.removeAttribute('hidden');
            readout.textContent=maximum===0 ? 'All recorded values are zero for this period. Exact values remain in View detailed activity.' :
                'Focus or point to a value. Full dates and exact values remain in View detailed activity.';
        } catch (_) {
            svg.textContent='';svg.setAttribute('hidden','');
            readout.textContent='Chart temporarily unavailable. Exact values remain in View detailed activity.';
        }
    }
    render('admin-daily-chart',data && data.daily,[{key:'prompts',label:'prompts'},{key:'responses',label:'AI responses'}],false);
    render('admin-weekly-chart',data && data.weekly,[{key:'active',label:'distinct active users'}],true);
}
renderAdminCharts();
if (document.getElementById('admin-chart-data')) {
    window.matchMedia('(max-width:700px)').addEventListener('change',renderAdminCharts);
}

function enhanceRecentAttempts() {
    const controls = document.getElementById("attempt-controls");
    if (!controls) return;
    const rows = Array.from(controls.closest("section").querySelectorAll("[data-attempt]"));
    const [more, fewer] = controls.querySelectorAll("button");
    const status = controls.querySelector('[role="status"]');
    function show(limit) {
        const count = Math.min(limit, rows.length);
        rows.forEach((row, i) => { row.hidden = i >= count; });
        status.textContent = `Showing ${count} of ${rows.length} recent attempts`;
        const focus = document.activeElement;
        more.hidden = count === rows.length;
        fewer.hidden = count <= 10;
        if (focus === more && more.hidden) fewer.focus();
        if (focus === fewer && fewer.hidden) more.focus();
        more.onclick = () => show(count + 10);
    }
    fewer.onclick = () => show(10);
    show(10);
}
enhanceRecentAttempts();
