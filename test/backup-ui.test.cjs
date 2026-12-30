const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
let chromium;
try { ({ chromium } = require('playwright')); } catch {}

test('Backup validates passwords, clears secrets and restores only reviewed categories', { skip: !chromium }, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 650, height: 510 } });
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.calls = [];
    window.promeftp = new Proxy({}, { get(_, key) {
      if (key === 'settings-backup') return async (action, input) => {
        calls.push({ action, input });
        if (action === 'preview') return {
          token: 'review', createdAt: Date.now(),
          counts: { bookmarks: { add: 1, update: 2 }, auth: { add: 1, update: 0 } },
        };
        return { count: 3 };
      };
      if (key === 'preferences-data') return async () => ({ language: 'en', locale: 'en', page: 'general' });
      if (key === 'application-info') return async () => ({ fonts: [] });
      return async () => [];
    } });
  });
  await page.goto(pathToFileURL(path.resolve(__dirname, '../src/renderer/preferences.html')).href);
  await page.click('#settings-tab-backup');
  const password = 'backup-test-password';
  const fields = page.locator('#backup-export input');
  await fields.first().fill(password);
  await fields.last().fill('wrong');
  await page.click('#backup-export button');
  assert.match(await page.textContent('#backup-error'), /match/);
  assert.deepEqual(await page.evaluate(() => calls), []);
  await fields.last().fill(password);
  await page.click('#backup-export button');
  assert.equal(await fields.first().inputValue(), '');
  assert.equal(await fields.last().inputValue(), '');
  assert.deepEqual(await page.evaluate(() => calls[0].input.selected), ['bookmarks', 'workspace', 'files', 'preferences', 'commands']);
  for (const button of ['cancel', 'restore']) {
    await page.fill('#backup-preview input', password);
    await page.click('#backup-preview button');
    assert.equal(await page.inputValue('#backup-preview input'), '');
    assert.match(await page.textContent('#backup-items'), /Add 1 · Replace 2/);
    assert.equal(await page.isChecked('#backup-items [value=auth]'), false);
    await page.click('#backup-' + button);
    assert.equal(await page.evaluate(() => calls.at(-1).action), button);
  }
  assert.deepEqual(await page.evaluate(() => calls.at(-1).input), { token: 'review', selected: ['bookmarks'] });
  assert.equal(await page.textContent('#backup-status'), 'Items restored: 3');
  for (const language of ['en', 'ko', 'ja', 'zh-Hans']) {
    await page.evaluate(language => setLocale(language), language);
    assert.equal(await page.locator('#settings-content').evaluate(el => el.scrollWidth <= el.clientWidth), true, language);
    assert.equal(await page.locator('.settings-nav').evaluate(el => el.scrollWidth <= el.clientWidth), true, language);
  }
  assert.deepEqual(errors, []);
});
