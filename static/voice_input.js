/* Explicit microphone capture -> editable draft. Never calls chat Send. */
(() => {
    'use strict';
    const start=document.getElementById('voice-start'), mode=document.getElementById('voice-mode');
    const stop=document.getElementById('voice-stop'), cancel=document.getElementById('voice-cancel');
    const status=document.getElementById('voice-status'), duration=document.getElementById('voice-duration');
    const preview=document.getElementById('voice-preview'), transcript=document.getElementById('voice-transcript');
    const insert=document.getElementById('voice-insert'), discard=document.getElementById('voice-discard');
    const input=document.getElementById('prompt-input'),form=document.getElementById('prompt-form');
    const panel=document.getElementById('voice-panel'),dismiss=document.getElementById('voice-dismiss');
    const errorOutput=document.getElementById('voice-error'),progress=document.getElementById('voice-progress');
    const previewStatus=document.getElementById('voice-preview-status');
    const settings=document.getElementById('settings-dialog'),settingsOpen=document.getElementById('settings-launcher');
    const root=document.querySelector('.voice-input');
    if (!start || !input) return;
    const LIMIT=8*1024*1024;
    const localTypes={wav:'audio/wav',ogg:'audio/ogg',webm:'audio/webm',mp4:'audio/mp4',m4a:'audio/mp4'};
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
        root.dataset.phase=active?.phase || (!preview.hidden?'preview':'idle');
        root.classList.toggle('is-idle',!active && preview.hidden);
        property(progress,'hidden',!active || active.phase==='recording');
        property(panel,'hidden',!errorOutput.textContent || !preview.hidden);
    }
    function say(text,exceptional=false) {
        // Routine state remains available to assistive technology, never as a
        // visible composer row or success/cancellation notification.
        if(status.textContent!==text)status.textContent=text;
        const error=exceptional?text:'';
        if(errorOutput.textContent!==error)errorOutput.textContent=error;
        renderPanel();
    }
    function fail(text){say(text,true);}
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
    function discardPendingUpload(run) {
        if (!run.uploadId || run.transcriptionSubmitted) return;
        fetch('/audio/discard',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},
            body:JSON.stringify({id:run.uploadId}),keepalive:true,cache:'no-store'}).catch(()=>{});
    }
    function discardCapture(message='Voice input canceled. Recording discarded.',exceptional=false) {
        const run=active;if(!run)return;
        active=null;serial++;run.canceled=true;release(run);run.controller?.abort();discardPendingUpload(run);
        if(run.recorder && run.recorder.state!=='inactive') { try{run.recorder.stop();}catch(_){} }
        run.chunks=[];run.file=null;say(message,exceptional);sync();
    }
    function append(text) {
        const addition=(input.value && !/\s$/.test(input.value)?'\n':'')+text;
        if(input.value.length+addition.length>input.maxLength) {
            fail('The transcript will not fit the 32,000-character prompt limit. Shorten the draft or record a shorter phrase.');return false;
        }
        input.setRangeText(addition,input.value.length,input.value.length,'end');
        input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:addition}));
        input.focus({preventScroll:true});return true;
    }
    async function upload(run) {
        if(!current(run)||run.phase==='transcribing')return;
        release(run);run.phase='transcribing';sync();say('Transcribing… Cancel stops this browser request, not an upload already sent upstream.');
        let deadline;
        try {
            const type=run.file ? localTypes[run.file.name.split('.').pop().toLowerCase()] :
                (run.recorder.mimeType || run.format[0]).split(';')[0];
            const extension={'audio/webm':'webm','audio/ogg':'ogg','audio/mp4':'mp4','audio/wav':'wav'}[type];
            const blob=run.file || new Blob(run.chunks,{type});run.chunks=[];run.file=null;
            if(!extension || !blob.size || blob.size>LIMIT)throw Error('Recording is empty, unsupported or larger than 8 MiB. Record again.');
            run.controller=new AbortController();
            if(run.local)deadline=setTimeout(()=>run.controller.abort(),120000);
            const init=await fetch('/audio/upload-url',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken},body:JSON.stringify({mode:run.mode,...(run.local?{expected_source:run.source}:{})}),signal:run.controller.signal,cache:'no-store'});
            let plan;try{plan=await init.json();}catch(_){throw Error('Secure voice upload could not be prepared.');}
            if(!init.ok)throw Error(plan?.error||'Secure voice upload could not be prepared.');
            run.uploadId=plan.id;
            if(!current(run)){discardPendingUpload(run);return;}
            if(run.local&&typeof plan.audio_revision!=='string')throw Error('Audio key selection could not be verified.');
            const uploaded=await fetch(plan.upload_url,{method:'PUT',headers:{'Content-Type':type,'apikey':plan.publishable_key},body:blob,signal:run.controller.signal,cache:'no-store'});
            if(!uploaded.ok)throw Error('Supabase Storage rejected the recording. No transcription was started.');
            if(!current(run))return;
            const transcribe=async fallbackToken=>{
                run.transcriptionSubmitted=true;
                const payload={id:run.uploadId,mode:run.mode,...(run.local?{audio_revision:plan.audio_revision}:{}),...(fallbackToken?{fallback_token:fallbackToken}:{})};
                return fetch('/audio/transcribe',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':chatPageConfig.csrfToken,'X-Recording-Mime':type},body:JSON.stringify(payload),signal:run.controller.signal,cache:'no-store'});
            };
            let response=await transcribe();
            if(!current(run))return;
            let data;try{data=await response.json();}catch(_){throw Error('Transcription could not be confirmed. No automatic retry; quota may have been used.');}
            if(response.status===403 && typeof data?.audio_fallback==='string' && current(run) && !run.canceled){
                if(run.local){
                    run.transcriptionSubmitted=false; // The server retained the temporary file for this choice.
                    const agreed=await window.tarvxConfirm({title:'Transcribe with TARVX Key?',
                        message:'Groq denied transcription with My Key. Use the shared TARVX Key once? The same audio will go to Groq and shared usage limits apply.',
                        confirmLabel:'Use TARVX Key',invoker:cancel});
                    if(!current(run))return;
                    if(!agreed||run.cid!==conversationIdInput.value||reason()){
                        discardCapture('TARVX-key transcription canceled.');return;
                    }
                }
                response=await transcribe(data.audio_fallback);
                if(!current(run))return;
                try{data=await response.json();}catch(_){throw Error('Audio fallback outcome is unknown. No retry.');}
            }
            if(!current(run))return;
            if(!response.ok)throw Error(data?.error || 'Transcription failed. No automatic retry.');
            if(typeof data?.text!=='string' || !data.text.trim() || data.text.length>32000 ||
                data.model_used!==(run.mode==='accuracy'?'whisper-large-v3':'whisper-large-v3-turbo'))
                throw Error('Invalid transcription response. No automatic retry; quota may have been used.');
            if(!current(run))return;
            if(run.local&&run.cid!==conversationIdInput.value){discardCapture();return;}
            const unchanged=!run.changed && run.cid===conversationIdInput.value && run.edits===edits && run.before===input.value && !reason();
            active=null;
            if(!run.local && unchanged && append(data.text))say('Transcript added to your editable prompt. Review it, then send manually.');
            else {
                transcript.readOnly=!run.local;
                transcript.value=data.text;preview.hidden=false;renderPanel();
                say('Transcript ready in preview. Your current draft was kept; insert only when ready.');
                if(run.local)preview.focus({preventScroll:true});
            }
            sync();
        } catch(error) {
            if(current(run)) {active=null;release(run);discardPendingUpload(run);fail(error?.name==='AbortError' ?
                'Transcription timed out. No automatic retry; quota may have been used.' :
                error?.message || 'Transcription failed. No automatic retry.');sync();}
        } finally {
            clearTimeout(deadline);
        }
    }
    function finish() {
        const run=active;if(!run || run.phase!=='recording')return;
        run.phase='stopping';clearInterval(run.timer);say('Finishing recording…');sync();cancel.focus({preventScroll:true});
        try{run.recorder.stop();release(run);}catch(_){discardCapture('Recording could not be stopped safely; nothing was uploaded.',true);}
    }
    function preferenceBlocked() { return mode.dataset.preferenceBlocked === 'true'; }
    window.tarvxLocalAudio = async (file, invoker) => {
        if(active || !preview.hidden || preferenceBlocked() || reason())
            throw Error('Finish or resolve the current chat or voice input first.');
        if(!/\.(wav|ogg|webm|mp4|m4a)$/i.test(file.name)||!file.size||file.size>LIMIT)
            throw Error('Select nonempty WAV, OGG, WebM, MP4 or M4A audio up to 8 MiB.');
        const cid=conversationIdInput.value, selectedMode=mode.value, source=chatPageConfig.providerSources.groq;
        const accepted=await window.tarvxConfirm({title:'Transcribe local audio?',
            message:`${file.name} will be uploaded to private temporary storage and sent to Groq for transcription using ${source==='personal'?'My Key':'the TARVX Key'}. Provider limits or charges may apply. If Groq denies audio permission for My Key, you can separately approve one TARVX-key fallback. You can review or discard the transcript before inserting it.`,
            confirmLabel:'Transcribe audio',invoker});
        if(!accepted)return;
        if(active||!preview.hidden||preferenceBlocked()||reason()||cid!==conversationIdInput.value||
            selectedMode!==mode.value||source!==chatPageConfig.providerSources.groq)
            throw Error('The chat or voice settings changed. Select the audio again to review.');
        const run={id:++serial,phase:'selected',local:true,file,mode:selectedMode,cid,edits,before:input.value,
            source:source==='personal'?'personal':'app'};
        active=run;
        await upload(run);
    };
    async function begin() {
        if(active || !preview.hidden || reason() || preferenceBlocked())return;
        renderPanel();
        if(!supported()) {fail('Microphone recording requires a supported browser on HTTPS or localhost.');return;}
        const choice=format();if(!choice){fail('This browser cannot record a supported audio format. Try Chrome or another supported browser.');return;}
        preview.hidden=true;transcript.value='';
        const run={id:++serial,phase:'permission',cid:conversationIdInput.value,edits,before:input.value,mode:mode.value,format:choice,chunks:[],bytes:0,changed:false};
        active=run;window.tarvxVoiceRecording=true;
        document.dispatchEvent(new Event('tarvx-voice-start'));say('Waiting for microphone permission…');sync();cancel.focus({preventScroll:true});
        try {
            const stream=await navigator.mediaDevices.getUserMedia({audio:true});
            if(!current(run)){stream.getTracks().forEach(track=>track.stop());return;}
            if(reason()){stream.getTracks().forEach(track=>track.stop());discardCapture('Recording canceled because the composer is busy.',true);return;}
            run.stream=stream;run.recorder=new MediaRecorder(stream,{mimeType:choice[0]});
            run.recorder.ondataavailable=event=>{
                if(!current(run)||run.canceled||!['recording','stopping'].includes(run.phase))return;
                if(event.data?.size){run.bytes+=event.data.size;if(run.bytes>LIMIT){discardCapture('Recording exceeded 8 MiB and was discarded without upload.',true);return;}run.chunks.push(event.data);}
            };
            run.recorder.onerror=()=>{if(current(run))discardCapture('The microphone recording failed. Nothing was uploaded.',true);};
            run.recorder.onstop=()=>{if(current(run)&&!run.canceled)void upload(run);};
            run.recorder.start(1000);run.phase='recording';run.started=performance.now();
            duration.textContent='0:00 / 1:00';say('Recording… Stop transcribes; Cancel discards. Maximum 60 seconds.');sync();
            if(document.activeElement===cancel || document.activeElement===document.body)stop.focus({preventScroll:true});
            run.timer=setInterval(()=>{
                if(!current(run))return;
                const seconds=Math.floor((performance.now()-run.started)/1000);duration.textContent=(seconds >= 60 ? '1:00' : '0:'+String(seconds).padStart(2,'0'))+' / 1:00';
                if(seconds>=60)finish();
            },250);
        } catch(error) {
            if(!current(run))return;
            const text=error?.name==='NotAllowedError'?'Microphone permission was denied. Allow it in browser settings, then try again.':
                error?.name==='NotFoundError'?'No microphone was found. Connect one and try again.':'The microphone could not start. Check browser support and device access.';
            discardCapture(text,true);
        }
    }
    function property(node,key,value){if(node[key]!==value)node[key]=value;}
    function sync() {
        queued=false;
        const blocked=reason();
        if(active && (active.cid!==conversationIdInput.value || active.edits!==edits || active.before!==input.value || blocked))active.changed=true;
        if(active && blocked && ['permission','recording'].includes(active.phase)) {discardCapture('Recording canceled because the composer entered a conflicting state.',true);return;}
        property(start,'disabled',Boolean(active||blocked||!preview.hidden||preferenceBlocked()));
        property(mode,'disabled',Boolean(active||mode.dataset.preferenceReadonly==='true'||mode.dataset.preferenceBlocked==='true'));
        property(start,'hidden',Boolean(active));property(settingsOpen,'disabled',Boolean(active));
        property(duration,'hidden',active?.phase!=='recording');
        property(stop,'hidden',active?.phase!=='recording');property(stop,'disabled',active?.phase!=='recording');
        property(cancel,'hidden',!active);
        const addition=(input.value&&!/\s$/.test(input.value)?'\n':'')+transcript.value;
        property(insert,'disabled',Boolean(active||blocked||!transcript.value||input.value.length+addition.length>input.maxLength));
        if(!preview.hidden){
            insert.title=blocked || (insert.disabled?'Shorten the draft to fit this transcript.':'Append the preview to your current draft; Send remains manual.');
            const text=blocked?'Transcript kept in preview. Finish or resolve the current chat before inserting.':
                insert.disabled?'Transcript kept in preview: it will not fit the 32,000-character prompt limit. Shorten the draft before inserting.':
                'Transcript ready in preview. Your current draft was kept; insert only when ready.';
            if(previewStatus.textContent!==text)previewStatus.textContent=text;
        }
        renderPanel();
    }
    function schedule(){if(!queued){queued=true;queueMicrotask(sync);}}
    settingsOpen.addEventListener('click',()=>{
        if(active || reason())return;
        if(typeof settings.showModal!=='function'){fail('Settings requires a browser with dialog support.');return;}
        document.getElementById('account-menu').hidden=true;
        document.getElementById('account-trigger').setAttribute('aria-expanded','false');
        settings.showModal();settings.querySelector('[aria-selected=true]').focus({preventScroll:true});schedule();
    });
    settings.addEventListener('close',()=>{document.getElementById('account-trigger').focus({preventScroll:true});schedule();});
    dismiss.addEventListener('click',()=>{if(!active && preview.hidden){say('');(start.disabled?input:start).focus({preventScroll:true});}});
    function escapeVoice(event) {
        if(event.defaultPrevented || event.key!=='Escape' || (!active && preview.hidden && panel.hidden))return;
        event.preventDefault();
        if(active){discardCapture();(start.disabled?input:start).focus({preventScroll:true});}
        else if(!preview.hidden)input.focus({preventScroll:true}); // Keep until Insert or Discard.
        else{say('');(start.disabled?input:start).focus({preventScroll:true});}
    }
    form.addEventListener('keydown',escapeVoice);
    preview.addEventListener('keydown',escapeVoice);
    panel.addEventListener('keydown',escapeVoice);
    start.addEventListener('click',()=>void begin());stop.addEventListener('click',finish);
    cancel.addEventListener('click',()=>{discardCapture('Voice input canceled. A transcription already submitted may still consume quota. No retry was made.');(start.disabled?input:start).focus({preventScroll:true});});
    insert.addEventListener('click',()=>{if(!insert.disabled&&!reason()&&append(transcript.value)){preview.hidden=true;transcript.value='';say('Transcript inserted. Review the prompt and send manually.');sync();}});
    discard.addEventListener('click',()=>{preview.hidden=true;transcript.value='';say('Transcript discarded.');sync();input.focus({preventScroll:true});});
    input.addEventListener('input',()=>{edits++;if(active)active.changed=true;schedule();});
    transcript.addEventListener('input',schedule);
    for(const event of ['tarvx-chat-updated','tarvx-conversation-send-state','tarvx-chat-request-state','tarvx-chat-request-complete','tarvx-provider-changed','tarvx-voice-preference'])document.addEventListener(event,schedule);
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
    window.addEventListener('pageshow',event=>{
        if(event.persisted){departed=false;preview.hidden=true;sync();}
    });
    document.addEventListener('visibilitychange',()=>{if(document.hidden)discardCapture('Voice input canceled when leaving this page.');});
    document.addEventListener('click',event=>{
        const anchor=event.target instanceof Element?event.target.closest('a[href]'):null;
        if(anchor&&anchor.origin===location.origin&&anchor.href!==location.href)discardCapture('Voice input canceled on navigation. An upstream upload may still consume quota.');
    },true);
    sync();
})();
