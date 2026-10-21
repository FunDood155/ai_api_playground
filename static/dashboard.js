"use strict";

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
        const custom = modeSelect.value === "custom";
        if (backups) backups.hidden = !custom;
        selects.forEach(function (select) {
            select.disabled = !custom;
        });
    }
    modeSelect.addEventListener("change", syncBackups);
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
    svg.setAttribute("viewBox", "0 0 700 190");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label + " over time (UTC)");

    const points = rows.map(function (row, index) {
        const number = Number(row[key]);
        return {
            index: index, date: row.date,
            value: row[key] === null || row[key] === undefined || !Number.isFinite(number) ? null : number
        };
    }).filter(function (p) { return p.value !== null; });

    if (!points.length) {
        const labelNode = svgElement("text", {x: 350, y: 95, "text-anchor": "middle", fill: "currentColor", opacity: ".6", "font-size": 15});
        labelNode.textContent = "No tracked data for this period";
        svg.appendChild(labelNode);
        return;
    }

    const left = 14, right = 686, top = 12, bottom = 167;
    const max = Math.max(1, ...points.map(function (p) { return p.value; }));
    const x = function (i) { return left + ((right - left) * i / Math.max(1, rows.length - 1)); };
    const y = function (n) { return bottom - ((bottom - top) * n / max); };

    for (let i = 0; i <= 4; i += 1) {
        svg.appendChild(svgElement("line", {
            x1: left, x2: right, y1: top + i * (bottom - top) / 4,
            y2: top + i * (bottom - top) / 4, class: "chart-grid-line"
        }));
    }
    // Unknown dates are gaps, not invented zeros.
    const groups = [];
    let group = [];
    rows.forEach(function (row, index) {
        const n = Number(row[key]);
        if (row[key] !== null && row[key] !== undefined && Number.isFinite(n)) {
            group.push({index: index, date: row.date, value: n});
        } else if (group.length) {
            groups.push(group); group = [];
        }
    });
    if (group.length) groups.push(group);
    groups.forEach(function (part) {
        let d = "";
        part.forEach(function (p, index) {
            d += (index ? " L" : "M") + x(p.index).toFixed(1) + " " + y(p.value).toFixed(1);
        });
        svg.appendChild(svgElement("path", {d: d, class: "chart-line"}));
    });
    points.forEach(function (p) {
        const dot = svgElement("circle", {cx: x(p.index), cy: y(p.value), r: 3.1, fill: "var(--accent)"});
        const tooltip = svgElement("title");
        tooltip.textContent = p.date + ": " + (asSeconds ? (p.value / 1000).toFixed(2) + "s" : p.value.toLocaleString());
        dot.appendChild(tooltip);
        svg.appendChild(dot);
    });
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
