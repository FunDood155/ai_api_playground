(() => {
    'use strict';
    const $=id=>document.getElementById(id), config=JSON.parse($('support-config').textContent);
    const form=$('support-form'), context=config.context, button=$('support-submit');
    const success=$('support-success-dialog');
    const closeSuccess=$('support-success-close'), doneSuccess=$('support-success-done');
    let kind='error', busy=false, saved=false, refreshing=false;
    // A fresh authenticated GET creates a new server-signed nonce. Never reset
    // locally while retaining the submitted token or replay a context POST.
    success.addEventListener('close',()=>{
        if(!saved||refreshing) return;
        refreshing=true;
        window.location.replace(form.dataset.freshUrl);
    });
    doneSuccess.addEventListener('click',()=>success.close());
    closeSuccess.addEventListener('click',()=>success.close());
    success.addEventListener('keydown',event=>{
        if(event.key!=='Tab') return;
        const first=closeSuccess, last=doneSuccess;
        if(document.activeElement===(event.shiftKey?first:last)) {
            event.preventDefault();
            (event.shiftKey?last:first).focus();
        }
    });
    function body() {
        return {kind,title:$('support-title').value.trim(),details:$('support-details').value.trim(),
            feature:kind==='error'?$('support-feature').value:null,
            rating:kind==='review'?Number(form.querySelector('[name=rating]:checked')?.value)||null:null,
            include_diagnostics:kind==='error'&&$('include-diagnostics').checked,
            include_conversation:kind==='error'&&$('include-diagnostics').checked&&$('include-conversation').checked&&Boolean(context.conversation_id),
            submission_token:config.token};
    }
    function syncConsent() {
        $('include-conversation').disabled=!$('include-diagnostics').checked||busy||saved;
    }
    function setKind(next, focus=false) {
        if(busy||saved) return;
        kind=next;
        $('report-error').setAttribute('aria-pressed',String(kind==='error'));
        $('share-feedback').setAttribute('aria-pressed',String(kind!=='error'));
        $('feedback-category').hidden=kind==='error';$('error-feature').hidden=kind!=='error';
        $('support-feature').required=kind==='error';$('support-feature').disabled=kind!=='error';
        $('support-diagnostics').hidden=kind!=='error';$('review-rating').hidden=kind!=='review';
        form.querySelectorAll('[name=rating]').forEach(n=>{n.required=kind==='review';n.disabled=kind!=='review';});
        $('support-title-label').textContent=kind==='error'?'What went wrong?':kind==='suggestion'?'Feature idea':kind==='review'?'Review title':'Feedback title';
        $('support-title').placeholder=kind==='error'?'A short description of the problem':kind==='suggestion'?'What would you like to add?':kind==='review'?'Sum up your experience':'What would you like to share?';
        $('support-details').placeholder=kind==='error'?'Add steps or context, if helpful.':kind==='suggestion'?'How would this help you?':kind==='review'?'Tell us more about your experience.':'Add anything else you would like us to know.';
        button.textContent=kind==='error'?'Submit report':'Submit feedback';syncConsent();
        if(focus) $('support-title').focus({preventScroll:true});
    }
    $('report-error').addEventListener('click',()=>setKind('error',true));
    $('share-feedback').addEventListener('click',()=>setKind($('support-kind').value,true));
    $('support-kind').addEventListener('change',()=>setKind($('support-kind').value));
    $('include-diagnostics').addEventListener('change',syncConsent);
    $('support-feature').value=context.feature||'';
    $('conversation-consent').hidden=!context.conversation_id;
    form.addEventListener('submit',async event=>{
        event.preventDefault();if(busy||saved||!form.reportValidity()) return;
        const data=body();
        if(!data.title) {$('support-error').textContent='Enter a title.';$('support-error').hidden=false;return;}
        busy=true;$('support-error').hidden=true;
        const controls=[...form.querySelectorAll('button, input, textarea, select'),$('report-error'),$('share-feedback')];
        const disabled=controls.map(n=>n.disabled);controls.forEach(n=>{n.disabled=true;});button.textContent='Submitting…';
        const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),20000);
        try {
            const response=await fetch('/support/submissions',{method:'POST',redirect:'error',signal:controller.signal,
                headers:{'Content-Type':'application/json','X-CSRF-Token':$('support-csrf').value},body:JSON.stringify(data)});
            const result=await response.json();
            if(!response.ok) throw Object.assign(new Error(),{publicMessage:typeof result.error==='string'&&result.error.length<=512?result.error:'Submission could not be confirmed.'});
            if(typeof result.reference!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(result.reference)) throw new Error('Submission could not be confirmed.');
            saved=true;$('support-success').textContent='Saved. Reference: '+result.reference+'.';
            success.showModal();doneSuccess.focus();
        } catch(error) {
            $('support-error').textContent=error.name==='AbortError'?'Saving could not be confirmed. Your text is kept. Retrying this unchanged form uses the same submission reference if it already saved.':
                error instanceof TypeError?'Connection interrupted. Saving could not be confirmed. Your text is kept; retrying this unchanged form will not create a duplicate.':error.publicMessage||'Saving could not be confirmed. Your text is kept; retry this unchanged form to verify without duplicating it.';
            $('support-error').hidden=false;$('support-error').scrollIntoView({block:'nearest'});
        } finally {
            clearTimeout(timer);busy=false;
            if(!saved) {controls.forEach((n,i)=>{n.disabled=disabled[i];});setKind(kind);}
            else button.textContent='Submitted';
        }
    });
    setKind('error');
})();
