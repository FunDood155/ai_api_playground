/* Assistant-only presentation. The stored markdown stays in originalAiMarkdown
   for copy/export/read aloud; ordinary provider replies never enter this renderer. */
(() => {
    "use strict";
    const make=(tag,text,cls)=>{
        const el=document.createElement(tag);
        if(text!==undefined)el.textContent=text;
        if(cls)el.className=cls;
        return el;
    };
    const button=(text,fn)=>{
        const b=make("button",text,"assistant-inline-button");
        b.type="button";b.addEventListener("click",fn);return b;
    };
    const link=(text,url)=>{
        const a=make("a",text);a.href=url;return a;
    };
    const modal=make("dialog",undefined,"assistant-review-dialog");
    modal.setAttribute("aria-labelledby","assistant-review-title");
    const heading=make("h2","Review assistant actions");heading.id="assistant-review-title";
    const close=button("Close",()=>modal.close());close.setAttribute("aria-label","Dismiss approval dialog");
    const header=make("div",undefined,"assistant-review-header");header.append(heading,close);
    const items=make("div"), notice=make("p");notice.setAttribute("role","status");
    modal.append(header,items,notice);document.body.append(modal);
    let selected=null, opener=null;
    modal.addEventListener("close",()=>{const target=opener?.isConnected?opener:selected?.box.querySelector("button, a");target?.focus({preventScroll:true});selected=null;});
    const kinds={task_create:"Create task",task_update:"Update task",task_delete:"Delete task",task_conditional:"Create only if absent",memory_create:"Save memory",memory_update:"Correct memory"};
    const statusLabel={todo:"To do",in_progress:"In progress",done:"Done",pending:"Awaiting approval",applied:"Applied",rejected:"Rejected",expired:"Expired"};
    const statusText=v=>statusLabel[v]||String(v||"Unknown");
    const active=state=>state.message.isConnected && conversationIdInput.value===state.cid;
    function workspaceButton(label,view,project=null){
        return button(label,()=>{if(window.tarvxWorkspace)window.tarvxWorkspace.open(view,project);});
    }
    function endpoint(state){
        return "/assistant/chat-result/"+encodeURIComponent(state.cid)+"/"+encodeURIComponent(state.detail.prompt_id);
    }
    async function api(state,data){
        const reply=await fetch(endpoint(state),{method:data?"POST":"GET",cache:"no-store",credentials:"same-origin",redirect:"error",
            headers:{"X-CSRF-Token":csrfToken,...(data?{"Content-Type":"application/json"}:{})},
            ...(data?{body:JSON.stringify(data)}:{})});
        const result=await reply.json();
        if(!reply.ok||!Array.isArray(result.reviews)||!Array.isArray(result.tasks))throw Error(result.error||"Saved status could not be verified.");
        return result;
    }
    function reviewDescription(r){
        const box=make("div",undefined,"assistant-review-description"), fields=r.task_data||{};
        box.append(make("strong",(kinds[r.kind]||"Assistant action")+": "+String(fields.title||"Saved record")));
        const parts=[];
        if(r.kind!=="task_delete"){
            if(fields.status)parts.push("Status: "+statusText(fields.status));
            if(fields.priority)parts.push("Priority: "+fields.priority);
            if("due_date" in fields)parts.push("Deadline: "+(fields.due_date||"None"));
            if(fields.category)parts.push("Category: "+fields.category.replaceAll("_"," "));
            if(fields.description)parts.push("Description: "+fields.description);
            if(fields.content)parts.push("Memory: "+fields.content);
        }
        if(parts.length)box.append(make("p",parts.join(" · ")));
        box.append(make("small",statusText(r.state)));
        return box;
    }
    function renderDialog(state){
        if(selected!==state)return;
        items.replaceChildren();
        for(const r of state.reviews){
            const row=make("div",undefined,"assistant-review-row");
            row.append(reviewDescription(r));
            if(r.state==="pending"){
                const controls=make("div",undefined,"assistant-review-actions");
                const approve=button("Approve",()=>mutate(state,{action:"approve",id:r.id}));
                const reject=button("Reject",()=>mutate(state,{action:"reject",id:r.id}));
                approve.classList.add("assistant-primary");approve.disabled=reject.disabled=state.busy||!state.verified;
                controls.append(approve,reject);row.append(controls);
            }
            items.append(row);
        }
        if(!state.reviews.length)items.append(make("p","No current reviews are available for this response."));
        notice.textContent=state.feedback||"Each action is reviewed separately. Closing does not approve anything.";
    }
    function openReview(state,invoker){
        if(modal.open||document.querySelector("dialog[open]"))return;
        opener=invoker;selected=state;renderDialog(state);modal.showModal();close.focus();
    }
    function renderTable(state){
        const node=state.response;
        const rows=state.verified?state.tasks:state.detail.task_rows;
        if(!Array.isArray(rows))return;
        node.replaceChildren();
        const shown=rows.filter(r=>state.filter==="all"||r.status===state.filter||(state.filter==="pending"&&r.status!=="done"));
        const bar=make("div",undefined,"assistant-table-summary");
        bar.append(make("strong",shown.length+" "+(state.verified?"current":"saved")+" task(s)"));
        const filter=make("select");filter.setAttribute("aria-label","Filter displayed tasks");
        for(const [v,t] of [["all","All"],["pending","Pending"],["done","Done"]]){const o=make("option",t);o.value=v;filter.append(o);}
        filter.value=state.filter;filter.onchange=()=>{state.filter=filter.value;renderTable(state);state.response.querySelector("select")?.focus();};bar.append(filter);node.append(bar);
        if(!shown.length){node.append(make("p","No matching tasks."));return;}
        const wrap=make("div",undefined,"assistant-table-scroll"), table=make("table",undefined,"assistant-task-table"), head=make("thead"), tr=make("tr");
        for(const h of ["Task","Status","Priority","Due date","Action"]){const th=make("th",h);th.scope="col";tr.append(th);}
        head.append(tr);table.append(head);const body=make("tbody");
        for(const task of shown){
            const row=make("tr");
            for(const val of [task.title,statusText(task.status),task.priority,task.due_date||"None"])row.append(make("td",String(val||"—")));
            const action=make("td"), done=task.status==="done";
            const toggle=button(done?"Reopen":"Complete",()=>mutate(state,{action:"task_status",id:task.id,revision:task.revision,status:done?"todo":"done",operation_id:crypto.randomUUID()}));
            toggle.setAttribute("aria-label",(done?"Reopen ":"Complete ")+task.title);
            toggle.disabled=!state.verified||state.busy||!task.id||!Number.isInteger(task.revision)||!globalThis.crypto?.randomUUID;
            action.append(toggle);row.append(action);body.append(row);
        }
        table.append(body);wrap.append(table);node.append(wrap);
    }
    function presentKnowledge(state){
        const d=state.detail;if(!Array.isArray(d.sources))return; // historical text stays readable
        const node=state.response;
        const valid=d.sources.filter(s=>s&&typeof s.name==="string"&&typeof s.content==="string"&&(s.revision!==undefined||(Number.isInteger(s.line_start)&&Number.isInteger(s.line_end))));
        if(valid.length!==d.sources.length)return;
        node.replaceChildren();
        if(!valid.length){
            const subject=typeof d.query==="string"?d.query.trim().replace(/^my\s+/i,"your ").replace(/[.?!]+$/,""):"";
            node.append(make("p",subject&&subject.length<=150?"I couldn't find any saved information about "+subject+".":"I couldn't find a relevant saved source."));
            node.append(make("small","Only authorized sources within the selected scope were searched.","assistant-secondary"));return;
        }
        if(typeof d.answer==="string"&&d.answer.trim()){
            const answer=make("div");
            renderAiMarkdown(answer,d.answer);node.append(answer);
        } else if(valid.length===1){
            const source=valid[0];
            const full=source.content.trim(), prefix=source.name.trim();
            const body=full.startsWith(prefix+"\n")?full.slice(prefix.length).trim():full;
            // Only a directly stored preference sentence is restated; no inference.
            const factual=body.replace(/^My\s+/i,"Your ").replace(/^I prefer\s+(.+?)[.]?$/i,"You prefer $1.");
            node.append(make("p",factual));
        }
        const list=make("div",undefined,"assistant-sources");
        valid.forEach((source,i)=>{
            const memory=source.revision!==undefined;
            const details=make("details",undefined,"assistant-source");
            const title="[ "+(i+1)+" ] "+source.name+" · "+(memory?"Memory, revision "+source.revision:"Dropbox, lines "+source.line_start+"–"+source.line_end);
            details.append(make("summary",title));
            const excerpt=make("p",source.content);
            details.append(excerpt);
            details.append(make("small","Match: "+String(source.mode||"saved source")));
            details.append(workspaceButton(memory?"Personal Memory":"Common Dropbox",memory?"personal":"files"));
            if(d.project_context)details.append(workspaceButton(memory?"Project Memory":"Project Dropbox",memory?"memory":"files",d.project_context));
            list.append(details);
        });node.append(list);
    }
    function renderControls(state){
        const d=state.detail, box=state.box;box.replaceChildren();
        const taskAction=d.kind==="task_action",memoryAction=d.kind==="memory_action";
        if(taskAction||memoryAction){
            if(Number.isInteger(d.requested)){
                const details=make("details",undefined,"assistant-execution-details");
                details.append(make("summary","Execution details"),make("p",(d.applied||0)+" applied · "+(d.pending||0)+" awaiting approval at time of reply · "+d.requested+" requested"));
                box.append(details);
            }
            if(state.verified&&state.reviews.length){
                const pending=state.reviews.filter(r=>r.state==="pending").length;
                const labels=state.reviews.map(r=>statusText(r.state));
                box.append(make("span",pending?pending+" awaiting approval":labels.join(" · "),"assistant-current-state"));
                box.append(button(pending?"Review actions":"View activity",e=>openReview(state,e.currentTarget)));
                if(d.pending&&!pending)box.append(make("small","The saved reply above describes the original review status.","assistant-secondary"));
            }else if(d.pending){
                box.append(make("span","Saved reply reflects status at the time of the action; current review status not verified.","assistant-secondary"));
            }
            const memory=memoryAction||state.reviews.some(r=>r.kind?.startsWith("memory_"));
            const task=taskAction||state.reviews.some(r=>r.kind?.startsWith("task_"));
            if(task||d.pending)box.append(link("Tasks & reviews","/tasks"));
            if(memory){
                const project=state.reviews.find(r=>r.kind?.startsWith("memory_")&&r.task_data?.project_id)?.task_data.project_id;
                box.append(workspaceButton("Open Memory",project?"memory":"personal",project||null));
            }
        } else if(d.kind==="task_read"){
            box.append(link("Open Tasks","/tasks"));
            if(!Array.isArray(d.task_rows))box.append(make("span","Historical result · read only","assistant-secondary"));
        }else if(d.kind==="memory_read"){
            box.append(workspaceButton("Open Memory","personal"));
        }else if(d.kind==="knowledge"&&!Array.isArray(d.sources)){
            box.append(make("span","Saved source excerpts","assistant-secondary"));
            box.append(workspaceButton("Open Dropbox","files"));
        }
        if(!state.verified&&!state.busy&&!state.feedback&&d.prompt_id&&(["task_action","memory_action","task_read"].includes(d.kind))){
            box.append(button("Refresh current status",()=>refresh(state,false)));
        }
        if(state.feedback){
            const msg=make("span",state.feedback,"assistant-secondary");msg.setAttribute("role","status");box.append(msg);
            if(!state.verified)box.append(button("Check status",()=>refresh(state,false)));
        }
        if(state.busy)box.setAttribute("aria-busy","true");else box.removeAttribute("aria-busy");
        if(d.kind==="task_read")renderTable(state);
        renderDialog(state);
    }
    async function refresh(state,fresh=false){
        if(!active(state)||state.busy||!/^\d+$/.test(state.detail.prompt_id||""))return;
        state.busy=true;renderControls(state);
        try{
            const data=await api(state);
            if(!active(state))return;
            state.reviews=data.reviews;state.tasks=data.tasks;state.verified=true;state.feedback="";
        }catch(e){state.verified=false;state.feedback="Current status unavailable. Check status before taking action.";}
        finally{state.busy=false;if(active(state))renderControls(state);}
        if(fresh&&active(state)&&state.verified&&state.reviews.some(r=>r.state==="pending")){
            const invoker=state.box.querySelector("button");
            openReview(state,invoker);
        }
    }
    async function mutate(state,data){
        if(state.busy||!state.verified||!active(state))return;
        state.busy=true;state.feedback="Saving…";renderControls(state);
        try{
            const result=await api(state,data);
            if(!active(state))return;
            state.reviews=result.reviews;state.tasks=result.tasks;state.feedback=result.outcome?statusText(result.outcome):"Saved status verified.";
            state.verified=true;
        }catch(e){
            // No automatic mutation replay. Read the server before allowing an explicit retry.
            state.verified=false;state.feedback="The outcome wasn't confirmed. Checking saved status…";
            try{const result=await api(state);if(!active(state))return;state.reviews=result.reviews;state.tasks=result.tasks;state.verified=true;state.feedback="Saved status refreshed. Review the current state before retrying.";}
            catch(_){state.feedback="Outcome unconfirmed. Check status before trying again.";}
        }finally{state.busy=false;if(active(state))renderControls(state);}
    }
    function render(message,fresh=false){
        const box=message.querySelector(".assistant-result[data-assistant-detail]"),response=message.querySelector(".ai-response");
        if(!box||!response||box.dataset.hydrated)return;
        let detail;try{detail=JSON.parse(box.dataset.assistantDetail);}catch(_){return;}
        if(!detail||typeof detail!=="object")return;
        box.dataset.hydrated="true";response.after(box);
        const state={message,box,response,detail,cid:conversationIdInput.value,reviews:[],tasks:[],verified:false,busy:false,filter:"all",feedback:""};
        if(detail.kind==="knowledge")presentKnowledge(state);
        renderControls(state);
        if(["task_action","memory_action","task_read"].includes(detail.kind)&&detail.prompt_id && (fresh||message===document.querySelector(".ai-message:last-of-type")||message===Array.from(document.querySelectorAll(".ai-message")).at(-1)))void refresh(state,fresh);
    }
    window.tarvxAssistantResult={render};
    document.querySelectorAll(".ai-message").forEach(message=>render(message));
})();
