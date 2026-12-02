import test from 'node:test';
import assert from 'node:assert/strict';
import { planMatrix } from '../../js/core/matrix.js';
import { roadFactorFor, roadMilesFromStraight } from '../../js/core/lanes.js';
import { haversineMiles, greatCirclePath, encodePolyline, decodePolyline, transitEstimate } from '../../js/core/geo.js';
import { TILE_LAYERS, MAP_IMG_HOSTS, MAP_CONNECT_HOSTS } from '../../js/core/maplayers.js';
import fs from 'node:fs';

test('polyline6 round trip', () => {
  const pts = [[41.8781, -87.6298], [41.9, -87.7], [42.0123, -87.8456]];
  const back = decodePolyline(encodePolyline(pts, 6), 6);
  back.forEach((p, i) => { assert.ok(Math.abs(p[0] - pts[i][0]) < 1e-5 && Math.abs(p[1] - pts[i][1]) < 1e-5); });
});
test('great circle path length matches haversine', () => {
  const a = [41.88, -87.63], b = [29.76, -95.37]; const path = greatCirclePath(a, b, 100);
  let m = 0; for (let i = 1; i < path.length; i++) m += haversineMiles(path[i - 1], path[i]);
  assert.ok(Math.abs(m - haversineMiles(a, b)) < 2);
});
test('road factor: shorter hauls wind more, long hauls approach the base', () => {
  assert.ok(roadFactorFor(50) > roadFactorFor(500));
  assert.ok(roadMilesFromStraight(700) > 700);
});
test('a 700 mile haul needs 2 days for one driver', () => {
  const t = transitEstimate({ miles: 700 }); assert.equal(t.days, 2); assert.ok(t.driveHours > 11);
});
test('map tile and route hosts are all allowed by the page CSP', () => {
  const csp = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  for (const h of MAP_IMG_HOSTS) assert.ok(csp.includes(h), 'img-src missing ' + h);
  for (const h of MAP_CONNECT_HOSTS) assert.ok(csp.includes(h), 'connect-src missing ' + h);
  assert.ok(TILE_LAYERS.length >= 3);
});

import { realZipMap } from './helpers.js';
import { normalizeText } from '../../js/core/util.js';
import { reshuffleDecision } from '../../js/core/autorescue.js';

test('reshuffle rounds keep changing cities and bring in new states when the lane has them', () => {
  const zm = realZipMap(); let tried = []; const states = new Set(); const cities = new Set();
  for (let level = 0; level < 8; level++) {
    const src = { originCity: 'Allentown', originState: 'PA', originZip: zm.bestZipForCityState('Allentown', 'PA'), destCity: 'Richmond', destState: 'VA', details: '' };
    const plan = planMatrix({ source: src, zipMap: zm, inquiries: [], coverLog: [], exclude: tried, reach: Math.min(2.4, 1 + level * 0.3), crossState: true, usedStates: [...new Set(tried.map(k => k.split('|')[1].toUpperCase()))] });
    assert.ok(plan.ok, 'round ' + level);
    const picks = plan.origins.slice(1).concat(plan.dests.slice(1));
    for (const l of picks) { assert.ok(!cities.has(l.city + l.state), l.city + ' repeated'); cities.add(l.city + l.state); states.add(l.state); }
    tried = [...new Set([...tried, ...picks.map(l => normalizeText(l.city) + '|' + normalizeText(l.state))])];
  }
  assert.ok(states.has('NJ') && states.has('MD'), 'crossed into NJ and MD: ' + [...states]);
});

test('reshuffleDecision keeps going for 40 rounds and the reach cycles instead of stopping', () => {
  const r = { reshuffles: 0, startedAt: 0, pace: 1 }; const l = { id: 'x' }; let now = 1e12; const reaches = [];
  for (let i = 0; i < 40; i++) { const d = reshuffleDecision('cycle', r, l, { now, settings: {}, inquiries: [] }); assert.ok(d, 'round ' + i); reaches.push(d.reach); r.reshuffles = d.level; r.lastReshuffleAt = now; r.repliesAtReshuffle = d.replies; now += 30 * 60000; }
  assert.equal(reaches[0], 1); assert.ok(reaches[5] > 2); assert.equal(reaches[6], 1);
});

test('reshuffleDecision waits while new replies are arriving', () => {
  const r = { reshuffles: 2, lastReshuffleAt: 0, repliesAtReshuffle: 1 }; const l = { id: 'a' };
  assert.equal(reshuffleDecision('cycle', r, l, { now: 1e12, settings: {}, inquiries: [{ postingId: 'a' }, { postingId: 'a' }] }), null);
});
