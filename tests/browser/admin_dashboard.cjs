/* ADMIN_01: disposable, read-only synthetic server; no real credentials/data. */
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
    async function scenario(name, run, width=1366, role='admin') {
      const context = await browser.newContext({viewport:{width,height:900}});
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
      const response = await page.goto(config.url+'/dashboard?tab=AdMiN&user_id=7101');
      assert.equal(response.status(),403); assert.equal(await page.locator('.admin-panel').count(),0);
    },390,'other');
    await scenario('admin metadata, escaping, GET-only filters, details and paging',async page => {
      const response = await page.goto(config.url+'/dashboard?tab=admin');
      assert.equal(response.status(),200); assert.match(response.headers()['cache-control'],/private, no-store/);
      assert.equal(await page.locator('.tab').count(),5);
      assert.equal(await page.locator('#admin-users tbody tr').count(),20);
      assert.equal(await page.locator('.admin-panel form:not([method=GET])').count(),0);
      assert.equal(await page.locator('.admin-panel script').count(),0);
      assert.ok(!(await page.locator('.admin-panel').innerText()).includes('PRIVATE_'));
      const summary = page.locator('#admin-support summary').first();
      await summary.focus(); await page.keyboard.press('Enter');
      assert.equal(await summary.evaluate(e => e.parentElement.open),true);
      assert.match(await page.locator('#admin-support .admin-submitted-text').first().innerText(),/Second line/);
      await page.getByRole('link',{name:'Next users',exact:true}).click();
      assert.equal(await page.locator('#admin-users tbody tr').count(),7);
      await page.locator('#admin-support-kind').selectOption('error');
      await page.getByRole('button',{name:'Filter support',exact:true}).click();
      assert.equal(await page.locator('#admin-support .admin-submission').count(),1);
      assert.match(await page.locator('#admin-support').innerText(),/consent-limited, unverified/);
      await page.locator('#admin-range').selectOption('7');
      await page.getByRole('button',{name:'Apply window',exact:true}).click();
      assert.equal(await page.locator('#admin-activity details').first().locator('tbody tr').count(),7);
    });
    for (const theme of ['tarvx','dark','light','espresso','aqua','forest','plum']) {
      for (const width of [1366,390,320]) await scenario(theme+' '+width+' responsive tables and native disclosures',async page => {
        await page.goto(config.url+'/dashboard?tab=admin');
        await page.evaluate(t => {document.documentElement.dataset.theme=t;},theme);
        assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1));
        for (const table of await page.locator('.admin-table-scroll').all()) {
          const box=await table.boundingBox(); assert.ok(box.x>=0 && box.x+box.width<=width+1);
          await table.focus(); assert.equal(await table.evaluate(e => e===document.activeElement),true);
        }
        const colors=await page.locator('.admin-submission').first().evaluate(e => ({text:getComputedStyle(e).color,bg:getComputedStyle(document.body).backgroundColor}));
        assert.notEqual(colors.text,colors.bg);
        await page.locator('#admin-support summary').first().focus(); await page.keyboard.press('Enter');
        assert.equal(await page.locator('#admin-support details').first().getAttribute('open'),'');
        if(width<600)for(const b of await page.locator('.admin-filter .button').all())assert.ok((await b.boundingBox()).height>=44);
      },width);
    }
    console.log(passed+' admin browser scenarios passed.'); return 0;
  } finally {clearTimeout(timer); if(browser)await browser.close(); server.kill();}
}
main().then(c => {process.exitCode=c;}).catch(e => {console.error(e);process.exitCode=1;});
