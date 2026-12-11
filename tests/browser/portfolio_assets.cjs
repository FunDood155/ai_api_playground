/* Validate README image references and the portfolio card text bounds in Chromium. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
(async () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const references = [...readme.matchAll(/(?:src|srcset)="([^"]+\.svg)"/g)].map(m => m[1]);
  assert.equal(references.length, new Set(references).size);
  const cards = /\/(?:assistant|tasks|memory|knowledge|bounded-agent|retrieval|projects|database-storage)(?:-dark)?\.svg$/;
  const browser = await chromium.launch({headless: true});
  try {
    const page = await browser.newPage();
    let checked = 0;
    for (const reference of references) {
      const svg = fs.readFileSync(path.join(root, reference), 'utf8');
      await page.setContent(svg);
      assert.equal(await page.locator('svg').count(), 1, reference);
      assert.equal(await page.locator('parsererror').count(), 0, reference);
      if (!cards.test(reference)) continue;
      const bounds = await page.locator('svg > text').evaluateAll(nodes => nodes.map(node => {
        const box = node.getBBox();
        return {text: node.textContent, right: box.x + box.width, bottom: box.y + box.height,
          maxY: node.ownerSVGElement.viewBox.baseVal.height - 4};
      }));
      assert(bounds.length >= 2, reference);
      for (const box of bounds) {
        assert(box.right <= 350 && box.bottom <= box.maxY, reference + ': ' + JSON.stringify(box));
      }
      checked++;
    }
    assert.equal(checked, 16);
    console.log('PASS ' + references.length + ' README SVG references; ' + checked + ' updated card text bounds');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
