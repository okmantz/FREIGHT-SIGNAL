// Smoke test of the single-file build opened from disk (file://), with no server.
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mockMapNetwork } from './mapmock.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const file = path.join(root, 'dist/freight-signal.html');
const res = []; const check = (n, ok, d = '') => { res.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' -> ' + d)); };
const b = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
const pg = await b.newPage({ viewport: { width: 1400, height: 850 } });
const errs = []; const ext = [];
pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); pg.on('pageerror', (e) => errs.push(e.message));
pg.on('request', (r) => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:') && !r.url().startsWith('blob:') && !r.url().startsWith('https://api.weather.gov')) ext.push(r.url()); });
try {
  await pg.goto('file://' + file); await pg.waitForSelector('.authgate, .metrics', { state: 'attached', timeout: 30000 });
  check('first launch shows the create-account screen', (await pg.locator('.authgate').count()) === 1);
  await pg.fill('.authgate input[type=email]', 'single@example.com'); await pg.fill('.authgate input[name=password]', 'single password 1'); await pg.fill('.authgate input[name=confirm]', 'single password 1'); await pg.click('.authgate button[type=submit]'); await pg.waitForSelector('.metrics', { timeout: 30000 });
  check('single file boots from file://', true);
  check('the first-login tour opens on a fresh install', await pg.waitForSelector('.tour-card', { timeout: 5000 }).then(() => true).catch(() => false));
  await pg.click('.tour-skip'); await pg.waitForSelector('.tour-layer', { state: 'detached' });
  check('single file boots; no ZIP row-count pill (v18)', (await pg.$('#zipstat')) === null);
  await pg.goto('file://' + file + '#/board');
  await pg.fill('textarea.pastebox', fs.readFileSync(path.join(root, 'tests/fixtures/tql-synthetic-1.txt'), 'utf8').replace(/11\/16\/2026/g, '11/16/' + (new Date().getFullYear() + 2)));
  await pg.waitForSelector('.pastetable'); await pg.locator('.pastetable input[aria-label="originCity"]').press('Enter');
  await pg.waitForFunction(() => document.querySelectorAll('.lanebox tbody tr').length === 9, null, { timeout: 20000 });
  check('parse + matrix work in the single-file build', true);
  await pg.reload(); await pg.waitForSelector('.lanebox tbody tr');
  check('IndexedDB persists on file:// across reload', (await pg.locator('.lanebox tbody tr').count()) === 9);
  check('logo embedded', await pg.evaluate(() => document.querySelector('header img').naturalWidth > 0));
  // v24: the lane map works from the single file too (Leaflet is bundled, the state borders are embedded, the CSP names the map hosts)
  await mockMapNetwork(pg.context());
  await pg.locator('summary:has-text("Find trucks")').first().click().catch(() => {});
  await pg.locator('[data-act="tools-map"]').first().click();
  await pg.waitForSelector('[data-test=map-states] li', { timeout: 25000 }).catch(() => {});
  check('lane map opens from the single file with route, miles and states', (await pg.locator('.fm-map.leaflet-container').count()) === 1 && (await pg.locator('[data-test=map-miles] .fm-src').count()) === 1 && (await pg.locator('[data-test=map-states] li').count()) >= 2);
  check('no console errors / CSP violations', errs.length === 0, errs.join(' | '));
  check('no network requests except the map hosts', ext.every(u => /^https:\/\/(tile\.openstreetmap\.org|[a-d]\.basemaps\.cartocdn\.com|server\.arcgisonline\.com|[a-c]\.tile\.opentopomap\.org|valhalla1\.openstreetmap\.de|router\.project-osrm\.org)\//.test(u)), ext.join(' | '));
} catch (e) { check('aborted', false, e.message.split('\n')[0]); }
await b.close();
process.exit(res.every(Boolean) ? 0 : 1);
