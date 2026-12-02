/* ADMIN_01 / ADMIN_02 / ADMIN_03: disposable, read-only synthetic server; no real credentials/data. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawn} = require('node:child_process');
const fixture = `
import json,sys
from pathlib import Path
sys.path[:0]=[str(Path.cwd()),str(Path.cwd()/'tests')]
from test_admin_dashboard import AdminDatabase,ADMIN_ID
from support import load_test_app
from werkzeug.serving import make_server,WSGIRequestHandler
module=load_test_app({'TARVX_ADMIN_USER_ID':str(ADMIN_ID)})
module.supabase=AdminDatabase()
module.supabase.records['users'] += [dict(id=8000+n,username='Synthetic '+str(n)) for n in range(25)]
for category,kind in enumerate(('feedback','review'),1):
    sample=next(r for r in module.supabase.records['support_submissions'] if r['kind']==kind)
    module.supabase.records['support_submissions'] += [dict(sample,id=f'{category:08d}-0000-0000-0000-{n:012d}') for n in range(21)]
from copy import deepcopy
from flask import request
initial_support=deepcopy(module.supabase.records['support_submissions'])
@module.app.before_request
def synthetic_support_fixture():
    if request.endpoint=='dashboard':
        module.supabase.records['support_submissions']=deepcopy(initial_support)
        count=request.args.get('__support_count')
        if count in ('0','1','4','5','20','24'):
            sample=next(r for r in initial_support if r['kind']=='feedback')
            module.supabase.records['support_submissions']=[dict(sample,id=f'10000000-0000-0000-0000-{n:012d}') for n in range(int(count))]
class Quiet(WSGIRequestHandler):
    def log(self,*args,**kwargs):pass
server=make_server('127.0.0.1',0,module.app,threaded=True,request_handler=Quiet)
serializer=module.app.session_interface.get_signing_serializer(module.app)
print(json.dumps(dict(url='http://127.0.0.1:'+str(server.server_port),admin=serializer.dumps(dict(user_id=ADMIN_ID,username='forged')),other=serializer.dumps(dict(user_id=7202,username='dk')))),flush=True)
try:server.serve_forever()
finally:server.server_close()
`;
async function main() {
  let chromium;
  try { ({chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')); }
  catch (_) { console.error('NOT RUN: Playwright unavailable.'); return 2; }
  const server = spawn(process.env.TEST_PYTHON || 'python3', ['-u','-c',fixture],
    {cwd:path.resolve(__dirname,'../..'),stdio:['ignore','pipe','pipe']});
  let browser, timer, stderr = '', passed = 0;
  server.stderr.on('data', b => {stderr += b;});
  try {
    const config = await new Promise((resolve,reject) => {
      let out = '';
      timer = setTimeout(() => reject(Error('Synthetic server timeout')),15000);
      server.once('error',reject);
      server.once('exit',() => reject(Error('Synthetic server exited: '+stderr)));
      server.stdout.on('data',b => {out += b; const line = out.split('\n').find(s => s.startsWith('{"url":'));
        if (line) {clearTimeout(timer); resolve(JSON.parse(line));}});
    });
    assert.equal(new URL(config.url).hostname,'127.0.0.1');
    try {browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE || undefined,
      args:process.env.CHROMIUM_ARGS_JSON ? JSON.parse(process.env.CHROMIUM_ARGS_JSON) : []});}
    catch (error) {console.error('NOT RUN: Chromium launch failed: '+error.message.split('\n')[0]); return 2;}
    async function scenario(name, run, width=1366, role='admin', options={}) {
      const context = await browser.newContext({viewport:{width,height:900},...options});
      try {
        await context.addCookies([{name:'session',value:config[role],url:config.url}]);
        await context.route('**/*',r => new URL(r.request().url()).origin === config.url ? r.continue() : r.abort());
        const page = await context.newPage(), errors = [];
        page.on('pageerror',e => errors.push(e.message));
        await run(page,context); assert.deepEqual(errors,[]); passed++; console.log('PASS '+name);
      } finally {await context.close();}
    }
    await scenario('nonadmin hidden tab, forged username and direct 403',async page => {
      await page.goto(config.url+'/dashboard?tab=profile');
      assert.equal(await page.locator('.tab').count(),4);
      assert.equal(await page.locator('.admin-panel').count(),0);
      assert.equal(await page.locator('#admin-chart-data').count(),0);
      const response = await page.goto(config.url+'/dashboard?tab=AdMiN&user_id=7101');
      assert.equal(response.status(),403); assert.equal(await page.locator('.admin-panel').count(),0);
    },390,'other');
    await scenario('admin metadata, escaping, GET-only filters, details and paging',async page => {
      const response = await page.goto(config.url+'/dashboard?tab=admin');
      assert.equal(response.status(),200); assert.match(response.headers()['cache-control'],/private, no-store/);
      assert.equal(await page.locator('.tab').count(),0);
      assert.equal(await page.getByRole('heading',{name:'Admin Control Panel',exact:true}).count(),1);
      assert.equal(await page.getByRole('heading',{name:'Dashboard',exact:true}).count(),0);
      assert.equal(await page.getByRole('link',{name:'← Back to chat',exact:true}).count(),1);
      assert.equal(await page.locator('#admin-users tbody tr').count(),20);
      assert.equal(await page.locator('.admin-panel form:not([method=GET])').count(),0);
      assert.equal(await page.locator('.admin-panel script').count(),1);
      assert.equal(await page.locator('.admin-panel script:not([type="application/json"])').count(),0);
      assert.equal(await page.locator('#admin-support .admin-submission:visible').count(),4);
      assert.equal(await page.locator('#admin-support-more').getAttribute('open'),null);
      assert.equal(await page.locator('#admin-support .admin-submission').count(),20);
      assert.ok(!(await page.locator('.admin-panel').innerText()).includes('PRIVATE_'));
      assert.equal(await page.locator('.admin-jump a').count(),5);
      assert.deepEqual(await page.locator('.admin-jump a').evaluateAll(es=>es.map(e=>e.getAttribute('href'))),
        ['#admin-overview','#admin-users','#admin-activity','#admin-support','#admin-reviews']);
      assert.equal(await page.locator('.admin-summary > div').count(),6);
      assert.equal(await page.locator('#admin-users thead th').count(),7);
      assert.equal(await page.locator('#admin-support > p.admin-meta').count(),1,'only the section privacy note stays outside records');
      for(const record of await page.locator('.admin-submission').all()) {
        assert.equal(await record.locator('.admin-kind').count(),1);
        assert.equal(await record.locator('.admin-status').count(),1);
        assert.equal(await record.locator('details').getAttribute('open'),null);
      }
      assert.equal(await page.locator('.admin-rating-distribution > div').count(),5);
      assert.match(await page.locator('#admin-reviews .admin-record-rating').first().innerText(),/4\/5 stars/);
      const summary = page.locator('#admin-support summary').first();
      await summary.focus(); await page.keyboard.press('Enter');
      assert.equal(await summary.evaluate(e => e.parentElement.open),true);
      assert.match(await page.locator('#admin-support .admin-submitted-text').first().innerText(),/Second line/);
      await page.getByRole('link',{name:'Next users',exact:true}).click();
      assert.equal(await page.locator('#admin-users tbody tr').count(),7);
      await page.locator('#admin-support-kind').selectOption('error');
      await page.getByRole('button',{name:'Filter support',exact:true}).click();
      assert.equal(await page.locator('#admin-support .admin-submission').count(),1);
      await page.locator('#admin-support summary').first().click();
      assert.match(await page.locator('#admin-support').innerText(),/consent-limited, unverified/);
      // Each existing page link keeps the same GET query keys and section fragment.
      for(const section of ['support','reviews']) {
        await page.goto(config.url+'/dashboard?tab=admin');
        const link=page.getByRole('link',{name:'Next '+section,exact:true});
        const target=new URL(await link.getAttribute('href'),config.url);
        assert.equal(target.searchParams.get('tab'),'admin');
        assert.equal(target.searchParams.get(section+'_page'),'2');
        assert.equal(target.hash,'#admin-'+section);
        await link.click();
        assert.equal(await page.locator('#admin-'+section+' .admin-submission').count(),section==='support'?4:2);
      }
      await page.locator('#admin-range').selectOption('7');
      await page.getByRole('button',{name:'Apply window',exact:true}).click();
      assert.equal(await page.locator('#admin-activity-details table').first().locator('tbody tr').count(),7);
    });
    for (const theme of ['graphite','porcelain','dark','espresso','forest','plum']) {
      for (const width of [1648,1366,390,320]) await scenario(theme+' '+width+' responsive tables and native disclosures',async page => {
        await page.goto(config.url+'/dashboard?tab=admin');
        await page.evaluate(t => {document.documentElement.dataset.theme=t;},theme);
        assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1));
        const detailed=page.locator('#admin-activity-details');
        assert.equal(await detailed.getAttribute('open'),null);
        await detailed.locator('summary').focus(); await page.keyboard.press('Space');
        assert.equal(await detailed.getAttribute('open'),'');
        for(const graph of await page.locator('.admin-chart').all()) {
          assert.equal(await graph.getAttribute('hidden'),null);
          const box=await graph.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+1);
        }
        const point=page.locator('#admin-daily-chart .admin-chart-hit').first();
        await point.focus(); assert.match(await page.locator('#admin-daily-readout').innerText(),/UTC:.*prompts/);
        const cardGeometry=await page.locator('.admin-summary > div').evaluateAll(es=>es.map(e=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,height:b.height};}));
        assert.equal(new Set(cardGeometry.map(b=>Math.round(b.x))).size,width<=360?1:width<=700?2:3);
        assert.ok(Math.max(...cardGeometry.map(b=>b.height))-Math.min(...cardGeometry.map(b=>b.height))<2);
        for (const table of await page.locator('.admin-table-scroll').all()) {
          const box=await table.boundingBox(); assert.ok(box.x>=0 && box.x+box.width<=width+1);
          await table.focus(); assert.equal(await table.evaluate(e => e===document.activeElement),true);
        }
        const colors=await page.locator('.admin-submission').first().evaluate(e => ({text:getComputedStyle(e).color,bg:getComputedStyle(document.body).backgroundColor}));
        assert.notEqual(colors.text,colors.bg);
        await page.locator('#admin-support summary').first().focus(); await page.keyboard.press('Enter');
        assert.equal(await page.locator('#admin-support .admin-submission > details').first().getAttribute('open'),'');
        await page.locator('#admin-support .admin-submission h4').first().evaluate(e=>{e.textContent='LongUnbrokenTitle'.repeat(60);});
        await page.locator('#admin-support .admin-record-author span').first().evaluate(e=>{e.textContent='LongUsername'.repeat(60);});
        const body=page.locator('#admin-support .admin-submitted-text').first();
        await body.evaluate(e=>{e.textContent='LongMultilineDetail'.repeat(160)+'\nLast detail line';});
        assert.equal(await body.evaluate(e=>getComputedStyle(e).whiteSpace),'pre-wrap');
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        for(const link of await page.locator('.admin-jump a').all()) {
          await link.focus(); assert.equal(await link.evaluate(e=>e===document.activeElement),true);
          assert.ok((await link.boundingBox()).width>0);
        }
        if(width<600)for(const b of await page.locator('.admin-filter .button').all())assert.ok((await b.boundingBox()).height>=44);
        await page.goto(config.url+'/dashboard?tab=admin&admin_range=all');
        await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);
        assert.match(await page.locator('#admin-daily-chart').getAttribute('aria-label'),/Monthly/);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));

      },width);
    }
    await scenario('read-only anchors, filters and disclosures work with scripts disabled',async page=>{
      await page.goto(config.url+'/dashboard?tab=admin');
      assert.equal(await page.locator('#admin-daily-chart').getAttribute('hidden'),'');
      await page.locator('#admin-activity-details > summary').click();
      assert.equal(await page.locator('#admin-activity-details table:visible').count(),2);
      await page.locator('.admin-jump a[href="#admin-support"]').click();
      assert.equal(new URL(page.url()).hash,'#admin-support');
      await page.locator('#admin-support-kind').selectOption('error');
      await page.getByRole('button',{name:'Filter support',exact:true}).click();
      assert.equal(new URL(page.url()).searchParams.get('support_kind'),'error');
      await page.locator('#admin-support summary').first().click();
      assert.equal(await page.locator('#admin-support details').getAttribute('open'),'');
      assert.match(await page.locator('#admin-support .admin-submitted-text').innerText(),/Second line/);
    },390,'admin',{javaScriptEnabled:false});
    for(const days of [7,30])await scenario('exact '+days+' day and weekly chart tuples',async page=>{
      await page.goto(config.url+'/dashboard?tab=admin&admin_range='+days);
      const payload=await page.locator('#admin-chart-data').evaluate(e=>JSON.parse(e.textContent));
      assert.deepEqual(Object.keys(payload).sort(),['daily','weekly']);
      assert.equal(payload.daily.length,days);assert.equal(payload.weekly.length,8);
      const observed=async id=>page.locator(id+' .admin-chart-hit').evaluateAll(es=>es.map(e=>({date:e.dataset.date,key:e.dataset.series,value:Number(e.dataset.value)})));
      const daily=payload.daily.slice().sort((a,b)=>a.date.localeCompare(b.date));
      const weekly=payload.weekly.slice().sort((a,b)=>a.date.localeCompare(b.date));
      assert.deepEqual(await observed('#admin-daily-chart'),['prompts','responses'].flatMap(key=>daily.map(r=>({date:r.date,key,value:r[key]}))));
      assert.deepEqual(await observed('#admin-weekly-chart'),weekly.map(r=>({date:r.date,key:'active',value:r.active})));
      await page.locator('#admin-activity-details > summary').click();
      assert.equal(await page.locator('#admin-activity-details table').first().locator('tbody tr').count(),days);
      assert.equal(await page.locator('#admin-activity-details table').nth(1).locator('tbody tr').count(),8);
      const regular=await page.request.get(config.url+'/dashboard?tab=profile');
      assert.ok((await regular.text()).includes('aria-label="Dashboard sections"'));
      assert.ok(!(await regular.text()).includes('admin-chart-data'));
    });
    await scenario('Lifetime monthly graph and range retention through filtering and pages',async page=>{
      await page.goto(config.url+'/dashboard?tab=admin');
      await page.locator('#admin-range').selectOption('all');await page.getByRole('button',{name:'Apply window',exact:true}).click();
      assert.equal(new URL(page.url()).searchParams.get('admin_range'),'all');
      assert.equal(await page.locator('#admin-range').inputValue(),'all');
      assert.equal(await page.locator('#admin-daily-chart-title').innerText(),'Monthly prompts and AI responses');
      const payload=await page.locator('#admin-chart-data').evaluate(e=>JSON.parse(e.textContent));
      assert.equal(payload.period,'monthly');assert.equal(payload.weekly.length,8);
      const expected=payload.daily.slice().sort((a,b)=>a.date.localeCompare(b.date));
      assert.deepEqual(await page.locator('#admin-daily-chart .admin-chart-hit').evaluateAll(es=>es.map(e=>[e.dataset.date,e.dataset.series,Number(e.dataset.value)])),
        ['prompts','responses'].flatMap(key=>expected.map(r=>[r.date,key,r[key]])));
      for(const section of ['users','support','reviews']){
        await page.goto(config.url+'/dashboard?tab=admin&admin_range=all');
        await page.getByRole('link',{name:'Next '+section,exact:true}).click();
        assert.equal(new URL(page.url()).searchParams.get('admin_range'),'all');
        assert.equal(await page.locator('#admin-range').inputValue(),'all');
      }
      await page.locator('#admin-support-kind').selectOption('error');await page.getByRole('button',{name:'Filter support',exact:true}).click();
      assert.equal(new URL(page.url()).searchParams.get('admin_range'),'all');
      await page.locator('#admin-activity-details > summary').click();
      assert.match(await page.locator('#admin-activity-details h4').first().innerText(),/Monthly/);
    });
    await scenario('all-zero, empty and malformed chart fallbacks retain detail access',async page=>{
      await page.goto(config.url+'/dashboard?tab=admin');
      const payload=await page.locator('#admin-chart-data').evaluate(e=>JSON.parse(e.textContent));
      payload.daily.forEach(r=>{r.prompts=0;r.responses=0;});payload.weekly.forEach(r=>{r.active=0;});
      await page.evaluate(data=>{document.getElementById('admin-chart-data').textContent=JSON.stringify(data);renderAdminCharts();},payload);
      assert.match(await page.locator('#admin-daily-readout').innerText(),/All recorded values are zero/);
      assert.ok(!/NaN|Infinity/.test(await page.locator('#admin-daily-chart').innerHTML()));
      await page.evaluate(()=>{document.getElementById('admin-chart-data').textContent='{"daily":[],"weekly":[]}';renderAdminCharts();});
      assert.match(await page.locator('#admin-daily-readout').innerText(),/No recorded activity data/);
      assert.equal(await page.locator('#admin-daily-chart').getAttribute('hidden'),'');
      await page.evaluate(()=>{document.getElementById('admin-chart-data').textContent='{invalid';renderAdminCharts();});
      assert.match(await page.locator('#admin-weekly-readout').innerText(),/Chart temporarily unavailable/);
      await page.locator('#admin-activity-details > summary').click();
      assert.equal(await page.locator('#admin-activity-details table:visible').count(),2);
    });
    for(const [count,pageNumber] of [[0,1],[1,1],[4,1],[5,1],[20,1],[24,2]])await scenario('support '+count+' records, page '+pageNumber,async page=>{
      await page.goto(config.url+'/dashboard?tab=admin&__support_count='+count+'&support_page='+pageNumber);
      const perPage=Math.min(20,Math.max(0,count-(pageNumber-1)*20));
      assert.equal(await page.locator('#admin-support .admin-submission').count(),perPage);
      assert.equal(await page.locator('#admin-support .admin-submission:visible').count(),Math.min(4,perPage));
      assert.equal(await page.locator('#admin-support-more').count(),perPage>4?1:0);
      if(perPage>4){
        assert.equal(await page.locator('#admin-support-more').getAttribute('open'),null);
        await page.locator('#admin-support-more > summary').focus();await page.keyboard.press('Enter');
        assert.equal(await page.locator('#admin-support .admin-submission:visible').count(),perPage);
        const last=page.locator('#admin-support .admin-submission').last();
        await last.locator('summary').click();assert.match(await last.locator('.admin-submitted-text').innerText(),/Second line/);
      }
      assert.ok(await page.locator('#admin-support .admin-pagination').isVisible());
    });
    console.log(passed+' admin browser scenarios passed.'); return 0;
  } finally {clearTimeout(timer); if(browser)await browser.close(); server.kill();}
}
main().then(c => {process.exitCode=c;}).catch(e => {console.error(e);process.exitCode=1;});
