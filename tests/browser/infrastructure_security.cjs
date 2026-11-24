/* Browser enforcement and pinned Markdown dependencies, with offline services. */
'use strict';
const assert = require('node:assert/strict');

require('./groq_provider.cjs')({run: async ({scenario, login, base}) => {
  await scenario('CSP preserves pinned Markdown, blocks unapproved scripts and keeps chat usable', async page => {
    await login(page, true);
    await page.evaluate(() => {
      renderAiMarkdown(document.querySelector('#message-2 .ai-response'),
        '**Allowed Markdown** <script>window.fixtureMarkdownScript = true</script>');
      window.enforcedScriptViolations = [];
      window.addEventListener('securitypolicyviolation', event => {
        if (event.disposition === 'enforce' && event.effectiveDirective.startsWith('script-src')) {
          window.enforcedScriptViolations.push(event.blockedURI);
        }
      });
      const inline = document.createElement('script');
      inline.textContent = 'window.fixtureInlineScript = true';
      document.body.append(inline);
      const foreign = document.createElement('script');
      foreign.src = 'https://cdn.jsdelivr.net/npm/tarvx-fixture/unapproved.js';
      document.body.append(foreign);
    });
    await page.waitForFunction(() => window.enforcedScriptViolations.length >= 2);
    assert.equal(await page.locator('#message-2 .ai-response strong').textContent(), 'Allowed Markdown');
    assert.equal(await page.locator('#message-2 .ai-response script').count(), 0);
    assert.deepEqual(await page.evaluate(() => [window.fixtureInlineScript, window.fixtureMarkdownScript]), [undefined, undefined]);

    const headers = (await page.request.get(base + '/?conversation_id=1')).headers();
    assert.match(headers['content-security-policy'], /script-src .*nonce-/);
    assert.match(headers['content-security-policy-report-only'], /media-src 'self' blob:/);
    assert.match(headers['permissions-policy'], /microphone=\(self\)/);
    assert.equal(headers['cache-control'], 'private, no-store');
    assert.equal(await page.locator('#prompt-input').isEditable(), true);
  });
}}).then(code => { process.exitCode = code; })
  .catch(error => { console.error(error); process.exitCode = 1; });
