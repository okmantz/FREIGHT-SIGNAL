// v27: full e-mail on Cover Desk, tables keep their scroll position, cover history on the carrier.
import { chromium } from 'playwright';
import { startServer } from './server.mjs';
const { srv, url } = await startServer();
const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
let bad = 0; const check = (n, ok, d = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' -> ' + JSON.stringify(d))); };
await page.goto(url + '#/home'); await page.waitForSelector('.authgate');
await page.fill('.authgate input[type=email]', 't@example.com'); await page.fill('.authgate input[name=password]', 'test password 1'); await page.fill('.authgate input[name=confirm]', 'test password 1');
await page.click('.authgate button[type=submit]'); await page.waitForSelector('#nav a', { state: 'attached' });
if (await page.locator('.tour-layer').waitFor({ timeout: 2000 }).then(() => true).catch(() => false)) await page.click('.tour-skip');
const rerender = () => page.evaluate(async () => (await import('/js/main.js')).render());

await page.evaluate(async () => {
  const db = await import('/js/store/db.js'); const { state, actions } = await import('/js/store/state.js');
  for (let i = 0; i < 120; i++) state.carriers.push({ id: 'c' + i, carrierName: 'Carrier ' + String(i).padStart(3, '0'), email: `c${i}@x.test`, mc: String(1000 + i), phone: '312-555-0100', status: 'Active', equipment: 'Van', coverCount: i === 60 ? '1' : '' });
  state.carrierRev++;
  state.coverLog.push({ id: 'k1', closedAt: new Date().toISOString(), outcome: 'Covered', broker: '', lane: { originCity: 'Chicago', originState: 'IL', destCity: 'Atlanta', destState: 'GA' }, carrier: { id: 'c60', name: 'Carrier 060', email: 'c60@x.test', mc: '1060' }, rate: 1650, rows: [], postings: [], note: 'driver Sam' });
  const { ledgerFromEventLines } = await import('/js/core/bridge.js');
  const t = '2026-12-17 10:00:00';
  const line = (c, mode, standalone) => [c, t, c + '@x.test', 'Chicago to Atlanta ' + c, mode, 'why', '', standalone, 'Hello, what does it pay?\\nThanks, Bob', 'Pickup: Chicago'].join('\t');
  const events = ['a', t, 'a@x.test', 'Chicago to Atlanta a', 'p', '2', 'INQUIRY_REPLY_SENT', '', '', 'Inquiry reply', '', '1', '', '', '', '', 'draft', '', 'what does it pay', ''].join('\t');
  await actions.addLedgerEntries(ledgerFromEventLines(events, [line('a', 'draft', '0'), line('b', 'review', '1')].join('\n')));
});

await page.goto(url + '#/coverdesk'); await page.waitForSelector('[data-test="cdesk-mail"]');
check('held message shows the e-mail body', /what does it pay\?\s+Thanks, Bob/.test(await page.locator('[data-test="cdesk-item"] .cdesk-text').first().textContent()));
const det = page.locator('[data-test="cdesk-handled"]');
await det.locator('summary').click();
check('handled message shows their e-mail and our reply', (await det.locator('.cdesk-text').count()) === 2);
await rerender(); await page.waitForTimeout(200);
check('opened message stays open across a redraw', await det.evaluate((e) => e.open));
await det.locator('[data-act="handled-bad"]').click(); await page.waitForSelector('text=You: misread');
check('verdict is recorded', true);
await page.screenshot({ path: '/home/claude/fs/coverdesk.png' });

await page.goto(url + '#/carriers'); await page.waitForSelector('.dirwrap tbody tr.dir-row');
const pos = () => page.evaluate(() => ({ w: document.querySelector('.dirwrap').scrollTop, v: document.getElementById('view').scrollTop }));
await page.evaluate(() => { document.querySelector('.dirwrap').scrollTop = 1500; });
const before = await pos();
await rerender(); await page.waitForTimeout(300);
check('table keeps its place after a redraw', before.w > 500 && (await pos()).w === before.w, [before, await pos()]);
const row = page.locator('tr.dir-row[data-id="c60"]'); await row.scrollIntoViewIfNeeded(); await row.locator('td').nth(3).click();
check('cover history is listed on the carrier', /Chicago, IL to Atlanta, GA · \$1,650 · driver Sam/.test(await page.locator('[data-test="cover-history"]').first().textContent()));
const at = await pos();
await row.locator('.c-name b').selectText();
await rerender(); await page.waitForTimeout(300);
check('highlighted text survives a redraw', (await page.evaluate(() => String(getSelection()))).includes('Carrier 060'));
await page.evaluate(() => getSelection().removeAllRanges()); await page.waitForTimeout(900);
check('table still in place after the delayed redraw, row still open', Math.abs((await pos()).w - at.w) < 3 && await row.evaluate((e) => e.classList.contains('open')), [at, await pos()]);
await page.screenshot({ path: '/home/claude/fs/carriers.png' });

// name-only cover is saved and credited to the carrier
const got = await page.evaluate(async () => {
  const { state, actions } = await import('/js/store/state.js');
  state.postings.push({ id: 'z1', originCity: 'Joliet', originState: 'IL', destCity: 'Macon', destState: 'GA', status: 'Active', variant: '' });
  await actions.coverGroup('z1', { carrier: { name: 'Carrier 007' }, rate: 900 });
  return state.carriers.find((c) => c.id === 'c7').coverCount;
});
check('name-only cover credits the carrier', got === '1', got);
await page.reload(); await page.waitForSelector('#nav a', { state: 'attached' }); await page.waitForTimeout(600);
check('cover is still there after a reload', await page.evaluate(async () => (await import('/js/store/state.js')).state.coverLog.some((e) => e.carrier.name === 'Carrier 007' && e.rate === 900)));
check('no console errors', !errors.length, errors);
await browser.close(); srv.close(); process.exit(bad ? 1 : 0);
