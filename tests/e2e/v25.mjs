// v25: lane map defaults to Streets (no Light/Dark), the three-posting layout (System > 3 x 3 matrix), hand-edited alternates are remembered, and the Mark covered
// dialog picks the posting for you and offers "mark as primary". Real Chromium; tile and route servers are mocked.
// Run: npm run test:v25   (PW_CHROME=/path/to/chrome if Playwright's Chromium is not installed)
import { chromium } from 'playwright';
import { startServer } from './server.mjs';
import { mockMapNetwork } from './mapmock.mjs';

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + detail)); };
const { srv, url } = await startServer();
const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME, args: ['--no-sandbox'] } : {});
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
await ctx.route('https://api.weather.gov/**', (r) => r.fulfill({ status: 200, contentType: 'application/geo+json', body: '{"features":[]}' }));
const net = await mockMapNetwork(ctx);
const page = await ctx.newPage(); const errors = [];
page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const ev = (fn, arg) => page.evaluate(fn, arg);
const when = () => { const d = new Date(Date.now() + 3 * 86400000); return (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear(); };

/** add one load and build its matrix with the current settings (what pasting a load does) */
const addLoad = (f) => ev(async (f) => {
  const m = await import('/js/store/state.js'); const A = m.actions;
  const l = await A.addParsedLoad({ ...f, pickupEarliest: f.when, pickupLatest: f.when, weight: '38000', equip: 'V', details: `Pickup: ${f.originCity}, ${f.originState} ${f.originZip}\nDelivery: ${f.destCity}, ${f.destState} ${f.destZip}` }, { targetRate: '1500' });
  const plan = A.previewMatrix(l.id); if (!plan.ok) return { error: plan.error };
  await A.createMatrix(l.id, plan);
  const head = m.state.postings.find(p => p.id === l.id);
  const mem = m.state.postings.filter(p => p.groupId && p.groupId === head.groupId);
  return { id: l.id, groupId: head.groupId, members: mem.map(p => ({ id: p.id, variant: p.variant, o: p.originCity + ', ' + p.originState, d: p.destCity + ', ' + p.destState })) };
}, { ...f, when: when() });
const clearBoard = () => ev(async () => { const m = await import('/js/store/state.js'); await m.actions.deletePostings(m.state.postings.map(p => p.id)); });

try {
  await page.goto(url + '#/board');
  await page.waitForSelector('#nav a, .authgate', { state: 'attached', timeout: 30000 });
  if (await page.locator('.authgate').count()) {
    await page.fill('.authgate input[type=email]', 't@example.com'); await page.fill('.authgate input[name=password]', 'test password 1'); await page.fill('.authgate input[name=confirm]', 'test password 1').catch(() => {});
    await page.click('.authgate button[type=submit]');
  }
  await page.waitForSelector('#nav a', { state: 'attached', timeout: 30000 });
  if (await page.locator('.tour-layer').waitFor({ timeout: 1500 }).then(() => true).catch(() => false)) await page.click('.tour-skip');

  // ================================================================= 1. map: Streets first, no Light / Dark
  const map1 = await addLoad({ originCity: 'Allentown', originState: 'PA', originZip: '18101', destCity: 'Richmond', destState: 'VA', destZip: '23219' });
  await ev(async (id) => { const m = await import('/js/store/state.js'); const p = m.state.postings.find(x => x.id === id); const mod = await import('/js/ui/maplane.js'); window.__openMap = () => mod.openLaneMap(p, m.state.postings.filter(x => x.groupId === p.groupId)); }, map1.id);
  // an older version saved Dark as the choice: it must not bring back a blank map
  await ev(async () => { const m = await import('/js/store/state.js'); await m.actions.savePrefs({ ui: { ...(m.state.settings.ui || {}), mapLayer: 'dark' } }); });
  await ev(() => window.__openMap());
  await page.waitForSelector('[data-test=lane-map] .leaflet-container', { timeout: 15000 });
  await page.waitForSelector('[data-test=map-miles] strong', { timeout: 15000 });
  const ids = await page.locator('.fm-bar [data-layer]').evaluateAll(els => els.map(e => e.dataset.layer));
  check('the map style buttons are Streets, Satellite and Terrain only', JSON.stringify(ids) === '["streets","satellite","terrain"]', JSON.stringify(ids));
  check('Streets is selected when the map first opens (even if Dark was saved)', await page.locator('.fm-bar [data-layer=streets][aria-pressed=true]').count() === 1);
  await page.waitForTimeout(600);
  check('the first tiles come from OpenStreetMap, not Carto', (net.seen.tiles['tile.openstreetmap.org'] || 0) > 0 && !Object.keys(net.seen.tiles).some(h => /carto/.test(h)), JSON.stringify(net.seen.tiles));
  check('the route and both pins are on the map at once', await page.locator('.fm-pin.p').count() === 1 && await page.locator('.fm-pin.d').count() === 1 && await ev(() => { let n = 0; document.querySelector('.fm-map').fsMap.eachLayer(l => { if (l.getLatLngs) n++; }); return n; }) >= 2);
  await page.click('.fm-bar [data-layer=satellite]'); await page.waitForTimeout(500);
  check('Satellite and Terrain still switch', await page.locator('.fm-bar [data-layer=satellite][aria-pressed=true]').count() === 1);
  await page.click('.mapwin button:has-text("Close")');
  await clearBoard();

  // ================================================================= 2. System: three postings per load
  await page.goto(url + '#/system'); await page.waitForSelector('[data-sect=matrix]', { timeout: 15000 });
  if (!(await page.locator('[data-sect=matrix][open]').count())) await page.click('[data-sect=matrix] summary');
  const sel = page.locator('[data-sect=matrix] select:has(option[value=diag3])');
  check('System > 3 x 3 matrix has the "postings built per load" choice', await sel.count() === 1);
  check('the default is nine postings', (await sel.inputValue()) === 'grid9');
  await sel.selectOption('diag3'); await page.waitForTimeout(300);
  check('choosing three postings is saved', await ev(async () => (await import('/js/store/state.js')).state.settings.matrixLayout) === 'diag3');
  const three = await addLoad({ originCity: 'Aiken', originState: 'SC', originZip: '29801', destCity: 'Fletcher', destState: 'OK', destZip: '73541' });
  check('a load becomes exactly three postings', three.members && three.members.length === 3, JSON.stringify(three));
  check('they are A-A, B-B and C-C (original, Nearby 4, Nearby 8)', JSON.stringify(three.members.map(x => x.variant)) === '["Original","Nearby 4","Nearby 8"]', JSON.stringify(three.members.map(x => x.variant)));
  check('the original is Aiken SC to Fletcher OK and the other two are different cities', three.members[0].o === 'Aiken, SC' && three.members[0].d === 'Fletcher, OK' && new Set(three.members.map(x => x.o + '>' + x.d)).size === 3, JSON.stringify(three.members));
  await page.goto(url + '#/board'); await page.waitForSelector('tr.lrow', { timeout: 15000 });
  check('the board shows three rows for the load', await page.locator('tr.lrow').count() === 3, String(await page.locator('tr.lrow').count()));
  await clearBoard();
  await page.goto(url + '#/system'); await page.waitForSelector('[data-sect=matrix] select', { timeout: 15000 });
  await page.locator('[data-sect=matrix] select:has(option[value=diag3])').selectOption('grid9'); await page.waitForTimeout(300);
  const nine = await addLoad({ originCity: 'Aiken', originState: 'SC', originZip: '29801', destCity: 'Fletcher', destState: 'OK', destZip: '73541' });
  check('switching back builds nine postings again', nine.members && nine.members.length === 9, String(nine.members && nine.members.length));
  await clearBoard();

  // ================================================================= 3. a hand edit (city or state) is remembered for the next build
  const base = { originCity: 'Wichita Falls', originState: 'TX', originZip: '76301', destCity: 'Atlanta', destState: 'GA', destZip: '30303' };
  const g1 = await addLoad(base);
  const nb3 = g1.members.find(x => x.variant === 'Nearby 3');                    // B-A: alternate pickup B
  await page.goto(url + '#/board'); await page.waitForSelector(`[data-fk="${nb3.id}:originCity"]`, { timeout: 15000 });
  const cell = (k) => page.locator(`[data-fk="${nb3.id}:${k}"]`);
  const was = await cell('originCity').inputValue() + ', ' + await cell('originState').inputValue();
  check('the engine had put an Oklahoma city there (the Lawton, OK case)', /, OK$/.test(was), was);
  await cell('originCity').fill('Denton'); await cell('originCity').press('Tab'); await page.waitForTimeout(250);
  let pins = await ev(async () => (await import('/js/store/state.js')).state.settings.matrixPins);
  check('typing the city first (Denton, OK does not exist) remembers nothing yet', !pins['wichita falls|tx'], JSON.stringify(pins));
  await cell('originState').fill('TX'); await cell('originState').press('Tab'); await page.waitForTimeout(300);
  pins = await ev(async () => (await import('/js/store/state.js')).state.settings.matrixPins);
  check('changing the state to TX (Lawton, OK to Denton, TX) is remembered, TX (a different state) replaces the memory', pins['wichita falls|tx'] && pins['wichita falls|tx'][0].city === 'Denton' && pins['wichita falls|tx'][0].state === 'TX', JSON.stringify(pins));
  check('the posting itself shows Denton, TX with a matching ZIP', await cell('originCity').inputValue() === 'Denton' && await cell('originState').inputValue() === 'TX' && /^76\d{3}$/.test(await page.locator(`[data-fk="${nb3.id}:originZip"]`).inputValue()));
  await clearBoard();
  const g2 = await addLoad(base);
  check('the next time the same load is built, the alternate pickups are Denton, TX and one other', g2.members.some(x => x.variant === 'Nearby 3' && x.o === 'Denton, TX') && g2.members.filter(x => x.o === 'Denton, TX').length === 3, JSON.stringify(g2.members.map(x => x.o)));
  await page.goto(url + '#/system'); await page.waitForSelector('[data-sect=matrix]', { timeout: 15000 });
  if (!(await page.locator('[data-sect=matrix][open]').count())) await page.click('[data-sect=matrix] summary');
  check('System lists it under "Cities it remembers" and can forget it', await page.locator('[data-sect=matrix] table.lanetable tbody tr').count() === 1 && /Denton, TX/.test(await page.locator('[data-sect=matrix] table.lanetable').innerText()));
  await clearBoard();

  // ================================================================= 4. Mark covered: the posting is picked for you; primary is a checkbox (off by default)
  const cv = await addLoad({ originCity: 'Chicago', originState: 'IL', originZip: '60601', destCity: 'Dallas', destState: 'TX', destZip: '75201' });
  const nb5 = cv.members.find(x => x.variant === 'Nearby 5');                    // B-C
  await ev(async ({ gid, pid }) => { const m = await import('/js/store/state.js'); m.state.inquiries.push({ id: 'q-e2e-1', conversationId: 'c1', senderEmail: 'Dispatch <dispatch@swiftfreight.test>', postingId: pid, eventCount: 2, lastCarrierRate: 1800, dateCounted: new Date().toISOString(), stage: 'RATE_RESPONSE_SENT', status: 'INQUIRY' }); }, { gid: cv.groupId, pid: nb5.id });
  await page.goto(url + '#/board'); await page.waitForSelector('[data-act=mark-covered]', { timeout: 15000 });
  await page.locator('[data-act=mark-covered]').first().click();
  await page.waitForSelector('.modal [aria-label="Which posting covered it"]', { timeout: 10000 });
  const postSel = page.locator('.modal [aria-label="Which posting covered it"]');
  const optLabel = async () => (await postSel.evaluate(s => s.options[s.selectedIndex].textContent));
  check('with no carrier yet, the first posting (A-A) is selected', /^A-A/.test(await optLabel()), await optLabel());
  const prim = page.locator('.modal [data-test=cover-primary]');
  check('the primary checkbox is there and unchecked by default', await prim.count() === 1 && !(await prim.isChecked()));
  await page.fill('.modal input[placeholder="Carrier e-mail"]', 'dispatch@swiftfreight.test'); await page.waitForTimeout(150);
  check('typing the carrier that replied picks the posting they answered (B-C)', /^B-C/.test(await optLabel()), await optLabel());
  check('and says why', /Picked for you/.test(await page.locator('[data-test=cover-posting-hint]').innerText()));
  await page.fill('.modal input[placeholder="Carrier e-mail"]', 'stranger@nowhere.test'); await page.waitForTimeout(150);
  check('a carrier with no replies falls back to the first posting', /^A-A/.test(await optLabel()), await optLabel());
  await page.fill('.modal input[placeholder="Carrier e-mail"]', 'dispatch@swiftfreight.test'); await page.waitForTimeout(150);
  await postSel.selectOption({ index: 2 }); await page.waitForTimeout(100);
  await page.fill('.modal input[placeholder="Carrier e-mail"]', ''); await page.fill('.modal input[placeholder="Carrier e-mail"]', 'dispatch@swiftfreight.test');
  check('once you choose a posting yourself, the carrier no longer moves it', await postSel.evaluate(s => s.selectedIndex) === 2);
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await page.locator('[data-act=mark-covered]').first().click();                    // a fresh dialog: nothing chosen by hand
  await page.waitForSelector('.modal [aria-label="Which posting covered it"]', { timeout: 10000 });
  await page.fill('.modal input[placeholder="Carrier e-mail"]', 'dispatch@swiftfreight.test'); await page.waitForTimeout(150);
  await page.fill('.modal input[placeholder="Carrier name"]', 'Swift Freight'); await page.fill('.modal input[placeholder="$ paid / agreed"]', '1800');
  await page.locator('.modal [data-test=cover-primary]').check();
  const before = await ev(async () => (await import('/js/store/state.js')).state.assignments.length);
  await page.click('.modal button:has-text("Log cover and remove")'); await page.waitForTimeout(500);
  const out = await ev(async () => { const m = await import('/js/store/state.js'); const e = m.state.coverLog[0]; const { primaryMap } = await import('/js/core/assignments.js'); const pm = primaryMap(m.state.assignments, m.state.carriers); const c = m.state.carriers.find(x => x.email === 'dispatch@swiftfreight.test'); return { grid: e.covered && e.covered.grid, rate: e.rate, assigns: m.state.assignments.map(a => ({ n: a.carrierName, p: a.priority, l: [a.originCity, a.originState, a.destCity, a.destState].join(','), rate: a.rate })), star: c ? (pm.get(c.id) || {}).level : null }; });
  check('the cover was credited to the posting the carrier answered (B-C)', out.grid === 'B-C' && out.rate === 1800, JSON.stringify(out));
  check('ticking primary made the carrier a primary for the load\'s lane', out.assigns.length === before + 1 && out.assigns.some(a => a.p === 'primary' && a.l === 'Chicago,IL,Dallas,TX' && a.rate === 1800) && out.star === 'primary', JSON.stringify(out));
  // second load, checkbox left alone: no primary is created
  const cv2 = await addLoad({ originCity: 'Chicago', originState: 'IL', originZip: '60601', destCity: 'Dallas', destState: 'TX', destZip: '75201' });
  await page.goto(url + '#/board'); await page.waitForSelector('[data-act=mark-covered]', { timeout: 15000 });
  await page.locator('[data-act=mark-covered]').first().click(); await page.waitForSelector('.modal [data-test=cover-primary]');
  await page.fill('.modal input[placeholder="Carrier e-mail"]', 'other@carrier.test'); await page.fill('.modal input[placeholder="Carrier name"]', 'Other Carrier');
  await page.click('.modal button:has-text("Log cover and remove")'); await page.waitForTimeout(500);
  const after = await ev(async () => (await import('/js/store/state.js')).state.assignments.length);
  check('with the box unticked nobody becomes primary', after === before + 1, after + ' vs ' + (before + 1));
  // a third cover for the same carrier + lane with the box ticked updates their entry instead of adding a duplicate
  const cv3 = await addLoad({ originCity: 'Chicago', originState: 'IL', originZip: '60601', destCity: 'Dallas', destState: 'TX', destZip: '75201' });
  await page.goto(url + '#/board'); await page.waitForSelector('[data-act=mark-covered]', { timeout: 15000 });
  await page.locator('[data-act=mark-covered]').first().click(); await page.waitForSelector('.modal [data-test=cover-primary]');
  await page.fill('.modal input[placeholder="Carrier e-mail"]', 'dispatch@swiftfreight.test'); await page.fill('.modal input[placeholder="$ paid / agreed"]', '1900'); await page.locator('.modal [data-test=cover-primary]').check();
  await page.click('.modal button:has-text("Log cover and remove")'); await page.waitForTimeout(500);
  const dup = await ev(async () => { const m = await import('/js/store/state.js'); const a = m.state.assignments.filter(x => x.email === 'dispatch@swiftfreight.test'); return { n: a.length, rate: a[0] && a[0].rate, wins: a[0] && a[0].wins }; });
  check('ticking it again for the same carrier and lane updates their entry (no duplicate)', dup.n === 1 && dup.rate === 1900 && dup.wins === 2, JSON.stringify(dup));

  check('no CSP / page errors', !errors.some(e => /Content Security Policy|Refused to/i.test(e)), errors.filter(e => /Content Security|Refused/i.test(e)).join(' | '));
  check('no uncaught page errors', !errors.some(e => !/Failed to load resource|status of 403|ERR_/i.test(e)), errors.join(' | '));
} catch (e) { check('test crashed', false, e.stack || String(e)); }
await browser.close(); srv.close();
console.log(results.every(Boolean) ? '\nALL PASS (' + results.length + ')' : '\nFAILURES: ' + results.filter(x => !x).length + ' of ' + results.length);
process.exit(results.every(Boolean) ? 0 : 1);
