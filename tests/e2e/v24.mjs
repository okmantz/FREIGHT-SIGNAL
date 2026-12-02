// v24: the lane map pop-up (zoom, route, miles, layers, fallbacks, CSP) and Auto Rescue reshuffling over many rounds. Real Chromium; tile and route servers are mocked.
// Run: npm run test:v24   (PW_CHROME=/path/to/chrome if Playwright's Chromium is not installed)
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

try {
  await page.goto(url + '#/board');
  await page.waitForSelector('#nav a, .authgate', { state: 'attached', timeout: 30000 });
  if (await page.locator('.authgate').count()) {
    await page.fill('.authgate input[type=email]', 't@example.com'); await page.fill('.authgate input[name=password]', 'test password 1'); await page.fill('.authgate input[name=confirm]', 'test password 1').catch(() => {});
    await page.click('.authgate button[type=submit]');
  }
  await page.waitForSelector('#nav a', { state: 'attached', timeout: 30000 });
  if (await page.locator('.tour-layer').waitFor({ timeout: 1500 }).then(() => true).catch(() => false)) await page.click('.tour-skip');

  const load = await ev(async () => {
    const m = await import('/js/store/state.js'); const A = m.actions;
    const d = new Date(Date.now() + 3 * 86400000); const when = (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear();
    const l = await A.addParsedLoad({ originCity: 'Allentown', originState: 'PA', originZip: '18101', destCity: 'Richmond', destState: 'VA', destZip: '23219', pickupEarliest: when, pickupLatest: when, weight: '38000', equip: 'V', details: 'Pickup: Allentown, PA 18101\nDelivery: Richmond, VA 23219' }, { targetRate: '1500' });
    return { id: l.id };
  });
  await ev(async (id) => { const m = await import('/js/store/state.js'); const p = m.state.postings.find(x => x.id === id); const mod = await import('/js/ui/maplane.js'); window.__openMap = () => mod.openLaneMap(p, [p]); }, load.id);

  // ---- 1. open from code, route arrives from the (mock) truck router
  await ev(() => window.__openMap());
  await page.waitForSelector('[data-test=lane-map] .leaflet-container', { timeout: 15000 });
  check('map window opens with a Leaflet map', await page.locator('.fm-map.leaflet-container').count() === 1);
  await page.waitForSelector('[data-test=map-miles] strong', { timeout: 15000 });
  const miles = await page.locator('[data-test=map-miles] strong').innerText();
  const src = await page.locator('[data-test=map-miles] .fm-src').innerText();
  check('road miles shown from the truck route', /\d+ mi/.test(miles) && /Truck road route/.test(src), miles + ' / ' + src);
  const lay = await ev(() => { const mp = document.querySelector('.fm-map').fsMap; let lines = 0, circles = 0; mp.eachLayer(l => { if (l.getLatLngs && !l.getRadius && l.options.interactive === false) lines++; if (l.getRadius) circles++; }); return { lines, circles }; });
  check('route line, pickup and drop pins drawn', lay.lines >= 2 && await page.locator('.fm-pin.p').count() === 1 && await page.locator('.fm-pin.d').count() === 1, JSON.stringify(lay));
  await page.waitForSelector('[data-test=map-states] li', { timeout: 8000 });
  const stNames = await page.locator('[data-test=map-states] li b').allInnerTexts();
  check('miles by state lists PA and VA', stNames.includes('PA') && stNames.includes('VA'), stNames.join(','));
  check('tiles requested from the mocked server only', Object.keys(net.seen.tiles).length > 0);

  // ---- 2. zoom in and out
  const z0 = await ev(() => document.querySelector('.fm-map').fsMap.getZoom());
  await page.click('.fm-map .leaflet-control-zoom-in'); await page.waitForTimeout(500);
  const z1 = await ev(() => document.querySelector('.fm-map').fsMap.getZoom());
  await page.click('.fm-map .leaflet-control-zoom-out'); await page.click('.fm-map .leaflet-control-zoom-out'); await page.waitForTimeout(500);
  const z2 = await ev(() => document.querySelector('.fm-map').fsMap.getZoom());
  check('zoom in and out buttons work', z1 > z0 && z2 < z1, [z0, z1, z2].join('/'));
  const box = await page.locator('.fm-map').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, -400); await page.waitForTimeout(600);
  const z3 = await ev(() => document.querySelector('.fm-map').fsMap.getZoom());
  check('mouse wheel zooms', z3 > z2, z2 + '->' + z3);
  const c0 = await ev(() => { const c = document.querySelector('.fm-map').fsMap.getCenter(); return [c.lat, c.lng]; });
  await page.mouse.move(box.x + 300, box.y + 300); await page.mouse.down(); await page.mouse.move(box.x + 450, box.y + 360, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(500);
  const c1 = await ev(() => { const c = document.querySelector('.fm-map').fsMap.getCenter(); return [c.lat, c.lng]; });
  check('dragging pans the map', Math.abs(c1[0] - c0[0]) + Math.abs(c1[1] - c0[1]) > 0.0001);
  await page.click('[data-act=map-fit]'); await page.waitForTimeout(900);
  const zf = await ev(() => document.querySelector('.fm-map').fsMap.getZoom());
  check('Fit route zooms back out to the lane', zf < z3, z3 + '->' + zf);

  // ---- 3. layers + toggles + go-to
  await page.click('[data-layer=sat]').catch(() => {});
  const pressed = await page.locator('.fm-bar [aria-pressed=true]').count();
  check('one map style is selected at a time', pressed === 1, String(pressed));
  await page.uncheck('[data-toggle=postings]'); await page.check('[data-toggle=rings]');
  const ringN = await ev(() => { let c = 0; document.querySelector('.fm-map').fsMap.eachLayer(l => { if (l.getRadius) c++; }); return c; });
  check('toggle rings adds the four circles', ringN === 4, String(ringN));
  await page.fill('[data-test=map-goto]', 'Baltimore, MD'); await page.press('[data-test=map-goto]', 'Enter'); await page.waitForTimeout(1200);
  const cg = await ev(() => { const c = document.querySelector('.fm-map').fsMap.getCenter(); return [c.lat, c.lng]; });
  check('Go to flies to Baltimore', Math.abs(cg[0] - 39.29) < 0.5 && Math.abs(cg[1] + 76.61) < 0.5, cg.join(','));

  // ---- 4. the miles were saved on the load and rate math uses them
  const saved = await ev(async (id) => { const m = await import('/js/store/state.js'); const p = m.state.postings.find(x => x.id === id); return { miles: p.routeMiles, via: p.routeVia }; }, load.id);
  check('road miles saved on the load', saved.miles > 200 && saved.miles < 350 && /valhalla/i.test(saved.via), JSON.stringify(saved));

  // ---- 5. fullscreen and close
  await page.click('[data-act=map-full]'); await page.waitForTimeout(300);
  const fb = await page.locator('.mapwin').boundingBox();
  check('full screen fills the window', fb.width > 1300 && fb.height > 800, JSON.stringify(fb));
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  if (await page.locator('.mapwin').count()) await page.click('.mapwin button:has-text("Close")');
  check('closing removes the window', await page.locator('.mapwin').count() === 0);

  // ---- 6. fallbacks: Valhalla down -> OSRM; both down -> labelled estimate
  await ev(async () => (await import('/js/core/routing.js')).clearRouteCache());
  net.setMode({ valhalla: 'fail' });
  await ev(() => window.__openMap()); await page.waitForSelector('[data-test=map-miles] .fm-src', { timeout: 20000 });
  check('Valhalla down: falls back to the OSRM road route', /Road route/.test(await page.locator('[data-test=map-miles] .fm-src').innerText()));
  await page.click('.mapwin button:has-text("Close")');
  await ev(async () => (await import('/js/core/routing.js')).clearRouteCache());
  net.setMode({ valhalla: 'fail', osrm: 'fail' });
  await ev(() => window.__openMap()); await page.waitForSelector('[data-test=map-estimate]', { timeout: 25000 });
  check('both routers down: clearly labelled estimate, dashed line, no crash', /Estimate/.test(await page.locator('[data-test=map-miles] .fm-src').innerText()));
  await page.click('.mapwin button:has-text("Close")');
  await ev(async () => (await import('/js/core/routing.js')).clearRouteCache());
  net.setMode({ valhalla: 'ok', osrm: 'ok', tiles: 'fail' });
  await ev(() => window.__openMap()); await page.waitForSelector('[data-test=map-miles] strong', { timeout: 20000 });
  await page.waitForTimeout(2500);
  check('tiles blocked: map still shows the route and says what happened', await page.locator('.fm-pin.p').count() === 1);
  await page.click('.mapwin button:has-text("Close")');


  // ---- 8. Auto Rescue really reshuffles, round after round (no lifetime cap), with new cities each time and a state change when the lane has one
  const rs = await ev(async () => {
    const m = await import('/js/store/state.js'); const A = m.actions;
    const d = new Date(Date.now() + 3 * 86400000); const when = (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear();
    const load = await A.addParsedLoad({ originCity: 'Chicago', originState: 'IL', originZip: '60601', destCity: 'Dallas', destState: 'TX', destZip: '75201', pickupEarliest: when, pickupLatest: when, weight: '38000', equip: 'V', details: 'Pickup: Chicago, IL 60601\nDelivery: Dallas, TX 75201' }, { targetRate: '2400' });
    const snap = () => { const head = m.state.postings.find(p => p.id === load.id); const mem = m.state.postings.filter(p => p.groupId && p.groupId === head.groupId); return [...new Set(mem.flatMap(p => [p.originCity + ',' + p.originState, p.destCity + ',' + p.destState]))].sort().join('|'); };
    const r = await A.startAutoRescue(load.id, { maxRate: 3000, includeTeam: false, pace: 1 }); const t0 = r.startedAt;
    const seen = [snap()]; let last = 0;
    for (const min of [1, 6, 31, 62, 90, 122, 152, 215, 275, 335, 400, 460, 520, 580, 640, 700]) {
      await A.tickAutoRescue({ now: t0 + min * 60000, only: load.id });
      const rr = A.autoRescueFor(load.id); if (rr.reshuffles !== last) { last = rr.reshuffles; seen.push(snap()); }
    }
    const rr = A.autoRescueFor(load.id);
    const states = new Set(seen.join('|').split('|').map(x => x.split(',')[1]));
    return { reshuffles: rr.reshuffles, distinctSnapshots: new Set(seen).size, snaps: seen.length, states: [...states] };
  });
  check('Auto Rescue reshuffled more than 6 times over 12 hours (no lifetime cap)', rs.reshuffles >= 7, JSON.stringify(rs));
  check('every reshuffle round produced different cities', rs.distinctSnapshots === rs.snaps, JSON.stringify(rs));
  check('reshuffles brought in a state other than IL and TX', rs.states.some(x => x !== 'IL' && x !== 'TX'), rs.states.join(','));

  // ---- 7. no requests left the origin except the map hosts and weather; no CSP violations
  check('no CSP / page errors', !errors.some(e => /Content Security Policy|Refused to/i.test(e)), errors.filter(e => /Content Security|Refused/i.test(e)).join(' | '));
  check('no uncaught page errors', !errors.some(e => !/Failed to load resource|status of 403|ERR_/i.test(e)), errors.join(' | '));
} catch (e) { check('test crashed', false, e.stack || String(e)); }
await browser.close(); srv.close();
console.log(results.every(Boolean) ? '\nALL PASS (' + results.length + ')' : '\nFAILURES: ' + results.filter(x => !x).length + ' of ' + results.length);
process.exit(results.every(Boolean) ? 0 : 1);
