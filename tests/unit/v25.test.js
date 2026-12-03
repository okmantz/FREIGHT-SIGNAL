import test from 'node:test';
import assert from 'node:assert/strict';
import { planMatrix, applyMatrix, learnPinsFromEdit, buildPreviewMessage, layoutOf, layoutCount } from '../../js/core/matrix.js';
import { blankPosting, gridLabel, groupMembers } from '../../js/core/model.js';
import { DEFAULT_SETTINGS } from '../../js/core/defaults.js';
import { detectCoverPosting } from '../../js/core/coverlog.js';
import { TILE_LAYERS, defaultLayerFor, nextLayer, layerById } from '../../js/core/maplayers.js';
import { realZipMap } from './helpers.js';

const load = (over = {}) => blankPosting({ originCity: 'Aiken', originState: 'SC', originZip: '29801', destCity: 'Fletcher', destState: 'OK', details: 'Pickup: Aiken, SC 29801\nDelivery: Fletcher, OK 73541', ...over });
const build = (settings = DEFAULT_SETTINGS, src = load(), zm = realZipMap()) => {
  const plan = planMatrix({ source: src, zipMap: zm, inquiries: [], settings });
  assert.equal(plan.ok, true, plan.error);
  return { plan, rows: applyMatrix({ source: src, plan, inquiries: [], settings }) };
};

// ---------------------------------------------------------------- map layers
test('map: only Streets, Satellite and Terrain remain; Streets is the default (a saved Light/Dark falls back to Streets)', () => {
  assert.deepEqual(TILE_LAYERS.map(l => l.id), ['streets', 'satellite', 'terrain']);
  for (const theme of ['dark', 'light']) { assert.equal(defaultLayerFor(theme, undefined), 'streets'); assert.equal(defaultLayerFor(theme, 'dark'), 'streets'); assert.equal(defaultLayerFor(theme, 'light'), 'streets'); }
  assert.equal(defaultLayerFor('dark', 'satellite'), 'satellite');
  assert.equal(layerById('dark'), null);
  assert.equal(nextLayer(['streets']), 'satellite'); assert.equal(nextLayer(['streets', 'satellite', 'terrain']), '');
});

// ---------------------------------------------------------------- three-posting layout
test('layout: default is the nine-posting grid', () => {
  assert.equal(layoutOf(DEFAULT_SETTINGS), 'grid9'); assert.equal(layoutCount(DEFAULT_SETTINGS), 9);
  assert.equal(build().rows.length, 9);
});
test('layout diag3: a load becomes exactly three postings, A-A, B-B and C-C', () => {
  const s = { ...DEFAULT_SETTINGS, matrixLayout: 'diag3' };
  const { plan, rows } = build(s);
  assert.equal(rows.length, 3); assert.equal(layoutCount(s), 3);
  assert.deepEqual(rows.map(r => gridLabel(r.variant)), ['A-A', 'B-B', 'C-C']);
  assert.deepEqual([rows[0], rows[1], rows[2]].map(r => [r.originCity, r.destCity]), [[plan.origins[0].city, plan.dests[0].city], [plan.origins[1].city, plan.dests[1].city], [plan.origins[2].city, plan.dests[2].city]]);
  assert.equal(new Set(rows.map(r => r.groupId)).size, 1);
  assert.equal(new Set(rows.map(r => r.id)).size, 3);
  assert.equal(rows[0].originCity, 'Aiken'); assert.equal(rows[0].destCity, 'Fletcher');
});
test('layout diag3 uses the same alternate cities as the grid (only fewer pairings)', () => {
  const g = build().rows, d = build({ ...DEFAULT_SETTINGS, matrixLayout: 'diag3' }).rows;
  const key = (r) => r.originCity + '>' + r.destCity;
  const gridKeys = new Set(g.map(key));
  for (const r of d) assert.ok(gridKeys.has(key(r)), key(r));
});
test('layout preview text names the three postings', () => {
  const { plan } = build();
  assert.match(buildPreviewMessage(plan.origins, plan.dests, 'diag3'), /3 postings \(A-A, B-B and C-C\)/);
  assert.match(buildPreviewMessage(plan.origins, plan.dests), /all 9 combinations/);
});

// ---------------------------------------------------------------- learn a hand edit (city OR state)
test('a hand-edited alternate (Lawton OK -> Denton TX) is remembered and used by the next build', () => {
  const zm = realZipMap();
  // find a load whose matrix contains a nearby pickup, then change that nearby origin to a market in ANOTHER state
  const src = load({ originCity: 'Wichita Falls', originState: 'TX', originZip: zm.bestZipForCityState('Wichita Falls', 'TX'), destCity: 'Atlanta', destState: 'GA', details: '' });
  const { rows } = build(DEFAULT_SETTINGS, src, zm);
  const members = groupMembers(rows, rows[0].groupId);
  const edited = members.find(m => m.variant === 'Nearby 3');                 // B-A: origin slot B
  const hadCity = edited.originCity;
  edited.originCity = 'Lawton'; edited.originState = 'OK';
  let learn = learnPinsFromEdit({ edited, touched: ['originCity', 'originState'], members, zipMap: zm, pins: {} });
  assert.ok(learn, 'learned');
  const key = 'wichita falls|tx';
  assert.ok(learn.pins[key], 'pinned for the original pickup market');
  assert.equal(learn.pins[key][0].city, 'Lawton'); assert.equal(learn.pins[key][0].state, 'OK');
  // now change the state of that alternate: Lawton OK -> Denton TX
  edited.originCity = 'Denton'; edited.originState = 'TX';
  learn = learnPinsFromEdit({ edited, touched: ['originCity', 'originState'], members, zipMap: zm, pins: learn.pins });
  assert.equal(learn.pins[key][0].city, 'Denton'); assert.equal(learn.pins[key][0].state, 'TX');
  assert.notEqual(hadCity, 'Denton');
  // the NEXT build of the same load uses Denton, TX as alternate B and keeps the second alternate
  const s2 = { ...DEFAULT_SETTINGS, matrixPins: learn.pins };
  const plan2 = planMatrix({ source: load({ originCity: 'Wichita Falls', originState: 'TX', originZip: zm.bestZipForCityState('Wichita Falls', 'TX'), destCity: 'Atlanta', destState: 'GA', details: '' }), zipMap: zm, inquiries: [], settings: s2 });
  assert.equal(plan2.ok, true);
  assert.equal(plan2.origins[1].city, 'Denton'); assert.equal(plan2.origins[1].state, 'TX');
  assert.equal(plan2.origins.length, 3);
});
test('editing only the state works too: the typed combination just has to exist in the ZIP Map', () => {
  const zm = realZipMap();
  const { rows } = build(DEFAULT_SETTINGS, load(), zm);
  const members = groupMembers(rows, rows[0].groupId);
  const edited = members.find(m => m.variant === 'Nearby 6');                 // C-A: origin slot C
  edited.originCity = 'Denton'; edited.originState = 'OK';                    // no Denton, OK: nothing to learn yet
  assert.equal(learnPinsFromEdit({ edited, touched: ['originState'], members, zipMap: zm, pins: {} }), null);
  edited.originState = 'TX';
  const learn = learnPinsFromEdit({ edited, touched: ['originState'], members, zipMap: zm, pins: {} });
  assert.ok(learn); const list = learn.pins['aiken|sc'];
  assert.equal(list[list.length - 1].city, 'Denton'); assert.equal(list[list.length - 1].state, 'TX');
});
test('learning ignores the Original posting, the A slots and unchanged edits; it also works in the three-posting layout', () => {
  const zm = realZipMap();
  const { rows } = build({ ...DEFAULT_SETTINGS, matrixLayout: 'diag3' }, load(), zm);
  const members = groupMembers(rows, rows[0].groupId);
  assert.equal(learnPinsFromEdit({ edited: members[0], touched: ['originCity'], members, zipMap: zm, pins: {} }), null);
  const bb = members.find(m => m.variant === 'Nearby 4');
  bb.destCity = 'Denton'; bb.destState = 'TX';
  const l = learnPinsFromEdit({ edited: bb, touched: ['destCity', 'destState'], members, zipMap: zm, pins: {} });
  assert.ok(l && l.pins['fletcher|ok'], 'pinned for the original drop market');
  assert.equal(l.pins['fletcher|ok'][0].city, 'Denton');
  assert.equal(learnPinsFromEdit({ edited: bb, touched: ['destCity'], members, zipMap: zm, pins: l.pins }), null, 'same picks: nothing new');
  assert.equal(learnPinsFromEdit({ edited: bb, touched: ['weight'], members, zipMap: zm, pins: {} }), null);
});
test('a single remembered pick still pins its slot and the ranking fills the other', () => {
  const zm = realZipMap();
  const s = { ...DEFAULT_SETTINGS, matrixPins: { 'aiken|sc': [{ city: 'Denton', state: 'TX' }] } };
  const plan = planMatrix({ source: load(), zipMap: zm, inquiries: [], settings: s });
  assert.equal(plan.ok, true);
  assert.equal(plan.origins[1].city, 'Denton');
  assert.ok(plan.origins[2] && plan.origins[2].city !== 'Denton');
});

// ---------------------------------------------------------------- which posting got the cover
const mem = (ids) => ids.map((id, i) => ({ id, variant: i === 0 ? 'Original' : 'Nearby ' + i }));
const inq = (postingId, email, o = {}) => ({ postingId, senderEmail: email, lastCarrierRate: '', eventCount: 1, dateCounted: '2026-12-01T10:00:00Z', ...o });
test('cover detection: the posting the carrier wrote about is picked', () => {
  const m = mem(['a', 'b', 'c', 'd']);
  const r = detectCoverPosting({ members: m, inquiries: [inq('c', 'Dispatch <ops@fast.com>')], emails: ['ops@fast.com'] });
  assert.equal(r.postingId, 'c');
});
test('cover detection: no evidence returns null so the first posting stays the default', () => {
  const m = mem(['a', 'b']);
  assert.equal(detectCoverPosting({ members: m, inquiries: [inq('b', 'other@x.com')], emails: ['ops@fast.com'] }), null);
  assert.equal(detectCoverPosting({ members: m, inquiries: [inq('b', 'ops@fast.com')], emails: [] }), null);
  assert.equal(detectCoverPosting({ members: m, inquiries: [inq('zzz', 'ops@fast.com')], emails: ['ops@fast.com'] }), null);
});
test('cover detection: the posting where they quoted the rate being logged beats a later reply elsewhere', () => {
  const m = mem(['a', 'b', 'c']);
  const qs = [inq('b', 'ops@fast.com', { lastCarrierRate: 1850, dateCounted: '2026-12-01T09:00:00Z' }), inq('c', 'ops@fast.com', { dateCounted: '2026-12-01T12:00:00Z', eventCount: 3 })];
  assert.equal(detectCoverPosting({ members: m, inquiries: qs, emails: ['ops@fast.com'], rate: 1850 }).postingId, 'b');
  assert.equal(detectCoverPosting({ members: m, inquiries: qs, emails: ['ops@fast.com'], rate: 1850 }).sure, true);
  assert.equal(detectCoverPosting({ members: m, inquiries: qs, emails: ['ops@fast.com'] }).postingId, 'b', 'a quote still outranks a plain reply');
});
test('cover detection: with several replies and no quotes the busiest, then newest, posting wins; other carriers never count', () => {
  const m = mem(['a', 'b', 'c']);
  const qs = [inq('b', 'ops@fast.com', { eventCount: 2 }), inq('c', 'ops@fast.com', { eventCount: 2, dateCounted: '2026-12-02T10:00:00Z' }), inq('a', 'rival@x.com', { eventCount: 9 })];
  assert.equal(detectCoverPosting({ members: m, inquiries: qs, emails: ['OPS@fast.com'] }).postingId, 'c');
});
