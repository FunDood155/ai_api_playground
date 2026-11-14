/* Optional manual support link. Never reads message text, logs, URL or secrets. */
(() => {
    'use strict';
    let queued=false;const actions=new Map();
    function addLinks() {
        queued=false;
        for(const [notice,container] of actions) {
            if(!notice.isConnected||!notice.getClientRects().length||getComputedStyle(notice).visibility==='hidden') {actions.delete(notice);container.remove();}
        }
        for(const notice of document.querySelectorAll('.chat .error-message, .chat .recovery-notice')) {
            if(!notice.getClientRects().length||getComputedStyle(notice).visibility==='hidden'||actions.has(notice)) continue;
            const action=document.createElement('button');action.type='button';action.className='report-support-issue';action.textContent='Report this issue';
            action.addEventListener('click',async()=>{
                if(action.disabled) return;action.disabled=true;
                const cid=document.getElementById('conversation-id').value;
                const model=document.getElementById('model-selector').value;
                // Native POST renders this tab's Support form directly. No
                // shared session context slot, query string or storage transfer.
                const form=document.createElement('form');form.method='POST';form.action='/support/context';form.hidden=true;
                const fields={csrf_token:chatPageConfig.csrfToken,feature:'chat',
                    error_code:notice.classList.contains('recovery-notice')?'outcome_unknown':'chat_error',
                    conversation_id:cid||'',model_id:model||''};
                for(const [name,value] of Object.entries(fields)) {
                    const input=document.createElement('input');input.type='hidden';input.name=name;input.value=value;form.append(input);
                }
                document.body.append(form);HTMLFormElement.prototype.submit.call(form);
            });
            // Keep existing error wording and recovery controls untouched.
            const container=document.createElement('div');container.className='support-report-action';container.append(action);
            actions.set(notice,container);notice.after(container);
        }
    }
    function schedule() {if(!queued){queued=true;requestAnimationFrame(addLinks);}}
    new MutationObserver(schedule).observe(document.querySelector('.chat'),{subtree:true,childList:true});
    document.addEventListener('tarvx-chat-updated',schedule);schedule();
})();
