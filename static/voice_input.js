/* Explicit microphone capture -> editable draft. Never calls chat Send. */
(() => {
    'use strict';
    const start=document.getElementById('voice-start'), mode=document.getElementById('voice-mode');
    const stop=document.getElementById('voice-stop'), cancel=document.getElementById('voice-cancel');
    const status=document.getElementById('voice-status'), duration=document.getElementById('voice-duration');
    const preview=document.getElementById('voice-preview'), transcript=document.getElementById('voice-transcript');
    const insert=document.getElementById('voice-insert'), discard=document.getElementById('voice-discard');
    const input=document.getElementById('prompt-input');
    const panel=document.getElementById('voice-panel'),dismiss=document.getElementById('voice-dismiss');
    const settings=document.getElementById('settings-dialog'),settingsOpen=document.getElementById('settings-launcher');
    const settingsClose=document.getElementById('settings-close');
    const root=document.querySelector('.voice-input');
    if (!start || !input) return;
    const LIMIT=8*1024*1024;
    let active=null, serial=0, edits=0, departed=false, queued=false;
    function reason() {
        if (departed || loggingOut || !input.isConnected) return 'This composer is no longer active.';
        if (window.tarvxTourActive || document.querySelector('dialog[open]')) return 'Finish the open guide or dialog first.';
        const state=window.tarvxChat?.state();
        if (!state || state.busy || state.unknown || state.blocked || window.tarvxAutomationActive ||
            document.querySelector('.exchange-editor, .recovery-notice, .regeneration-status:not([hidden])'))
            return 'Finish or resolve the current chat before using voice input.';
        return '';
    }
    function renderPanel() {
        const visible=Boolean(active || !preview.hidden || status.textContent);
        property(panel,'hidden',!visible);
        root.classList.toggle('is-idle',!visible);
        root.dataset.phase=active?.phase || (!preview.hidden?'preview':'idle');
        property(dismiss,'hidden',Boolean(active || !preview.hidden));
    }
    function say(text) { if(status.textContent!==text)status.textContent=text;renderPanel(); }
    function supported() { return globalThis.isSecureContext && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder!=='undefined'; }
    function format() {
        const choices=[['audio/webm;codecs=opus','webm'],['audio/ogg;codecs=opus','ogg'],['audio/mp4','mp4'],['audio/webm','webm'],['audio/ogg','ogg'],['audio/wav','wav']];
        return choices.find(([type])=>MediaRecorder.isTypeSupported?.(type));
    }
    function current(run) { return active===run && run.id===serial && !departed; }
    function release(run) {
        clearInterval(run.timer);run.timer=null;
        run.stream?.getTracks().forEach(track=>track.stop());run.stream=null;
        window.tarvxVoiceRecording=false;
    }
    function discardCapture(message='Voice input canceled. Recording discarded.') {
        const run=active;if(!run)return;
        active=null;serial++;run.canceled=true;release(run);run.controller?.abort();
        if(run.recorder && run.recorder.state!=='inactive') { try{run.recorder.stop();}catch(_){} }
        run.chunks=[];say(message);sync();
    }
    function append(text) {
        const addition=(input.value && !/\s$/.test(input.value)?'\n':'')+text;
        if(input.value.length+addition.length>input.maxLength) {
            say('The transcript will not fit the 32,000-character prompt limit. Shorten the draft or record a shorter phrase.');return false;
        }
        input.setRangeText(addition,input.value.length,input.value.length,'end');
        input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:addition}));
        input.focus({preventScroll:true});return true;
    }
    async function upload(run) {
        if(!current(run)||run.phase==='transcribing')return;
        release(run);run.phase='transcribing';sync();say('Transcribing… Cancel stops this browser request, not an upload already sent upstream.');
        try {
            const type=(run.recorder.mimeType || run.format[0]).split(';')[0];
            const extension={'audio/webm':'webm','audio/ogg':'ogg','audio/mp4':'mp4','audio/wav':'wav'}[type];
            const blob=new Blob(run.chunks,{type});run.chunks=[];
            if(!extension || !blob.size || blob.size>LIMIT)throw Error('Recording is empty, unsupported or larger than 8 MiB. Record again.');
            const body=new FormData();body.append('file',blob,'recording.'+extension);body.append('mode',run.mode);
            run.controller=new AbortController();
            let response=await fetch('/audio/transcribe',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body,signal:run.controller.signal,cache:'no-store'});
            if(!current(run))return;
            let data;try{data=await response.json();}catch(_){throw Error('Transcription could not be confirmed. No automatic retry; quota may have been used.');}
            if(response.status===403 && typeof data?.audio_fallback==='string' && current(run) && !run.canceled){
                body.append('fallback_token',data.audio_fallback);
                response=await fetch('/audio/transcribe',{method:'POST',headers:{'X-CSRF-Token':chatPageConfig.csrfToken},body,signal:run.controller.signal,cache:'no-store'});
                if(!current(run))return;
                try{data=await response.json();}catch(_){throw Error('Audio fallback outcome is unknown. No retry.');}
            }
            if(!response.ok)throw Error(data?.error || 'Transcription failed. No automatic retry.');
            if(typeof data?.text!=='string' || !data.text.trim() || data.text.length>32000 ||
                data.model_used!==(run.mode==='accuracy'?'whisper-large-v3':'whisper-large-v3-turbo'))
                throw Error('Invalid transcription response. No automatic retry; quota may have been used.');
            if(!current(run))return;
            const unchanged=!run.changed && run.cid===conversationIdInput.value && run.edits===edits && run.before===input.value && !reason();
            active=null;
            if(unchanged && append(data.text))say('Transcript added to your editable prompt. Review it, then send manually.');
            else {
                transcript.value=data.text;preview.hidden=false;renderPanel();
                say('Transcript ready in preview. Your current draft was kept; insert only when ready.');
            }
            sync();
        } catch(error) {
            if(current(run)) {active=null;release(run);say(error?.message || 'Transcription failed. No automatic retry.');sync();}
        }
    }
    function finish() {
        const run=active;if(!run || run.phase!=='recording')return;
        run.phase='stopping';clearInterval(run.timer);say('Finishing recording…');sync();cancel.focus({preventScroll:true});
        try{run.recorder.stop();release(run);}catch(_){discardCapture('Recording could not be stopped safely; nothing was uploaded.');}
    }
    async function begin() {
        if(active || !preview.hidden || reason())return;
        renderPanel();
        if(!supported()) {say('Microphone recording requires a supported browser on HTTPS or localhost.');return;}
        const choice=format();if(!choice){say('This browser cannot record a supported audio format. Try Chrome or another supported browser.');return;}
        preview.hidden=true;transcript.value='';
        const run={id:++serial,phase:'permission',cid:conversationIdInput.value,edits,before:input.value,mode:mode.value,format:choice,chunks:[],bytes:0,changed:false};
        active=run;window.tarvxVoiceRecording=true;
        document.dispatchEvent(new Event('tarvx-voice-start'));say('Waiting for microphone permission…');sync();cancel.focus({preventScroll:true});
        try {
            const stream=await navigator.mediaDevices.getUserMedia({audio:true});
            if(!current(run)){stream.getTracks().forEach(track=>track.stop());return;}
            if(reason()){stream.getTracks().forEach(track=>track.stop());discardCapture('Recording canceled because the composer is busy.');return;}
            run.stream=stream;run.recorder=new MediaRecorder(stream,{mimeType:choice[0]});
            run.recorder.ondataavailable=event=>{
                if(!current(run)||run.canceled||!['recording','stopping'].includes(run.phase))return;
                if(event.data?.size){run.bytes+=event.data.size;if(run.bytes>LIMIT){discardCapture('Recording exceeded 8 MiB and was discarded without upload.');return;}run.chunks.push(event.data);}
            };
            run.recorder.onerror=()=>{if(current(run))discardCapture('The microphone recording failed. Nothing was uploaded.');};
            run.recorder.onstop=()=>{if(current(run)&&!run.canceled)void upload(run);};
            run.recorder.start(1000);run.phase='recording';run.started=performance.now();
            duration.textContent='0 / 60s';say('Recording… Stop transcribes; Cancel discards. Maximum 60 seconds.');sync();
            if(document.activeElement===cancel || document.activeElement===document.body)stop.focus({preventScroll:true});
            run.timer=setInterval(()=>{
                if(!current(run))return;
                const seconds=Math.floor((performance.now()-run.started)/1000);duration.textContent=Math.min(60,seconds)+' / 60s';
                if(seconds>=60)finish();
            },250);
        } catch(error) {
            if(!current(run))return;
            const text=error?.name==='NotAllowedError'?'Microphone permission was denied. Allow it in browser settings, then try again.':
                error?.name==='NotFoundError'?'No microphone was found. Connect one and try again.':'The microphone could not start. Check browser support and device access.';
            discardCapture(text);
        }
    }
    function property(node,key,value){if(node[key]!==value)node[key]=value;}
    function sync() {
        queued=false;
        const blocked=reason();
        if(active && (active.cid!==conversationIdInput.value || active.edits!==edits || active.before!==input.value || blocked))active.changed=true;
        if(active && blocked && ['permission','recording'].includes(active.phase)) {discardCapture('Recording canceled because the composer entered a conflicting state.');return;}
        property(start,'disabled',Boolean(active||blocked||!preview.hidden));property(mode,'disabled',Boolean(active));
        property(start,'hidden',Boolean(active));property(settingsOpen,'disabled',Boolean(active));
        property(stop,'hidden',active?.phase!=='recording');property(stop,'disabled',active?.phase!=='recording');
        property(cancel,'hidden',!active);property(duration,'hidden',active?.phase!=='recording');
        const addition=(input.value&&!/\s$/.test(input.value)?'\n':'')+transcript.value;
        property(insert,'disabled',Boolean(active||blocked||!transcript.value||input.value.length+addition.length>input.maxLength));
        if(!preview.hidden){
            insert.title=blocked || (insert.disabled?'Shorten the draft to fit this transcript.':'Append the preview to your current draft; Send remains manual.');
            if(blocked)say('Transcript kept in preview. Finish or resolve the current chat before inserting.');
            else if(insert.disabled)say('Transcript kept in preview: it will not fit the 32,000-character prompt limit. Shorten the draft before inserting.');
            else say('Transcript ready in preview. Your current draft was kept; insert only when ready.');
        }
        renderPanel();
    }
    function schedule(){if(!queued){queued=true;queueMicrotask(sync);}}
    settingsOpen.addEventListener('click',()=>{
        if(active || document.querySelector('dialog[open]'))return;
        if(typeof settings.showModal!=='function'){say('Settings requires a browser with dialog support.');return;}
        document.getElementById('account-menu').hidden=true;
        document.getElementById('account-trigger').setAttribute('aria-expanded','false');
        settings.showModal();mode.focus({preventScroll:true});schedule();
    });
    settingsClose.addEventListener('click',()=>settings.close());
    settings.addEventListener('close',()=>{document.getElementById('account-trigger').focus({preventScroll:true});schedule();});
    dismiss.addEventListener('click',()=>{if(!active && preview.hidden){say('');(start.disabled?input:start).focus({preventScroll:true});}});
    root.addEventListener('keydown',event=>{
        if(event.key!=='Escape')return;
        event.preventDefault();
        if(active){discardCapture();(start.disabled?input:start).focus({preventScroll:true});}
        else if(preview.hidden){say('');(start.disabled?input:start).focus({preventScroll:true});}
        else input.focus({preventScroll:true}); // Keep the transcript until Insert or Discard.
    });
    start.addEventListener('click',()=>void begin());stop.addEventListener('click',finish);
    cancel.addEventListener('click',()=>{discardCapture('Voice input canceled. A transcription already submitted may still consume quota. No retry was made.');(start.disabled?input:start).focus({preventScroll:true});});
    insert.addEventListener('click',()=>{if(!insert.disabled&&!reason()&&append(transcript.value)){preview.hidden=true;transcript.value='';say('Transcript inserted. Review the prompt and send manually.');sync();}});
    discard.addEventListener('click',()=>{preview.hidden=true;transcript.value='';say('Transcript discarded.');sync();});
    input.addEventListener('input',()=>{edits++;if(active)active.changed=true;schedule();});
    for(const event of ['tarvx-chat-updated','tarvx-conversation-send-state','tarvx-chat-request-state','tarvx-chat-request-complete','tarvx-provider-changed'])document.addEventListener(event,schedule);
    new MutationObserver(schedule).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','hidden','open']});
    function leave(){departed=true;discardCapture('Voice input canceled on navigation. An upstream upload may still consume quota.');transcript.value='';}
    document.addEventListener('submit',event=>{
        if(!active)return;
        if(event.target===form) {
            active.changed=true;
            if(['permission','recording'].includes(active.phase))discardCapture('Recording canceled for the manual chat send. Nothing was uploaded.');
        } else discardCapture('Voice input canceled on navigation. An upstream upload may still consume quota.');
    },true);
    window.addEventListener('pagehide',leave);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)discardCapture('Voice input canceled when leaving this page.');});
    document.addEventListener('click',event=>{
        const anchor=event.target instanceof Element?event.target.closest('a[href]'):null;
        if(anchor&&anchor.origin===location.origin&&anchor.href!==location.href)discardCapture('Voice input canceled on navigation. An upstream upload may still consume quota.');
    },true);
    sync();
})();
