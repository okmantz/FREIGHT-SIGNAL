import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runOp, reweigh, boardLoads } from '../../js/ui/jarvisbridge.js';
import { state } from '../../js/store/state.js';
import { openDb } from '../../js/store/db.js';

// A tiny in-memory IndexedDB, so the real actions (which save to it) run in these tests.
openDb({ open() {
  const stores = new Map(), mk = n => stores.get(n) || stores.set(n, new Map()).get(n);
  const db = { objectStoreNames: { contains: () => true }, transaction(name) {
    const m = mk(name), t = {}, res = v => ({ readyState: 'done', result: v });
    t.objectStore = () => ({ getAll: () => res([...m.values()]), get: k => res(m.get(k)), put: o => { m.set(o.id ?? o.key, o); }, delete: k => { m.delete(k); }, clear: () => m.clear() });
    setTimeout(() => t.oncomplete?.(), 0);
    return t;
  } };
  const req = { result: db };
  setTimeout(() => req.onsuccess?.(), 0);
  return req;
} });

const row = (over) => ({ id: 'a', groupId: 'g1', variant: 'Original', originCity: 'Dallas', originState: 'TX', destCity: 'Fresno', destState: 'CA', pickupEarliest: '12/17/2026', status: 'Active', ...over });

test('a matrix counts as one load, found by lane and date', async () => {
  state.postings = [row({}), row({ id: 'b', variant: 'B-B', originCity: 'Plano' }), row({ id: 'c', groupId: '', originCity: 'Waco', destCity: 'Reno', destState: 'NV' })];
  assert.equal(boardLoads().length, 2);
  const { loads } = await runOp('find', { from: { state: 'TX', city: '' }, to: { state: 'CA' }, pickup: '12/17/2026' });
  assert.deepEqual([loads.length, loads[0].postings, loads[0].title], [1, 2, 'Dallas, TX to Fresno, CA']);
  assert.equal((await runOp('find', { from: { state: 'TX' }, pickup: '12/18/2026' })).loads.length, 0);
  state.postings = [];
});

test('pasted load details and a typed lane are both read', async () => {
  const pasted = await runOp('read', { text: 'Pickup: Dallas, TX 75201\nPickup Date/Time: 12/17/2026 08:00\nDelivery: Fresno, CA 93721\nWeight: 38,000 lbs\nTrailer Type: Van' });
  assert.deepEqual([pasted.quick, pasted.loads.length, pasted.loads[0].fields.originState, String(pasted.loads[0].fields.weight)], [false, 1, 'TX', '38000']);
  const typed = await runOp('read', { text: 'Dallas TX to Fresno CA 12/17/2026' });
  assert.equal(typed.quick, true);
  assert.equal(typed.loads[0].fields.destState, 'CA');
});

test('a changed weight is changed in the details carriers see', () => {
  assert.equal(reweigh('Pickup: x\n Weight: 38,000 lbs\nMiles: 5', 42000), 'Pickup: x\n Weight: 42,000 lbs\nMiles: 5');
});

test('unknown commands are refused', async () => { await assert.rejects(runOp('wipe'), /does not know/); });

const matrix = () => [
  row({ id: 'm0', groupId: 'g9', variant: 'Original', originCity: 'Madera', originState: 'CA', destCity: 'Reno', destState: 'NV', targetRate: '775' }),
  ...['nearby 1', 'nearby 2', 'nearby 3', 'nearby 4', 'nearby 5', 'nearby 6', 'nearby 7', 'nearby 8'].map((variant, i) => row({ id: `m${i + 1}`, groupId: 'g9', variant, originCity: 'Fresno', originState: 'CA', destCity: 'Sparks', destState: 'NV', targetRate: '775' })),
];

test('a rate goes on only the postings you name, and the bridge says what that did to the rest', async () => {
  state.postings = matrix();
  const r = await runOp('rates', { id: 'm0', labels: ['a-c', 'C-A'], rate: 2600 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.set.sort(), ['A-C', 'C-A']);
  assert.equal(r.withRate, 2);
  assert.match(r.note, /Only 2 of 9/);
  assert.equal(state.postings.filter(p => Number(p.datRate) === 2600).length, 2);
  const bad = await runOp('rates', { id: 'm0', labels: ['Z-Z'], rate: 100 });
  assert.equal(bad.ok, false);
  const cleared = await runOp('rates', { id: 'm0', labels: ['A-C'], clear: true });
  assert.equal(cleared.withRate, 1);
  const everyone = await runOp('rates', { id: 'm0', all: true, rate: 2900 });
  assert.equal(everyone.withRate, 0, 'one rate for all uses the target rate, so no posting keeps its own');
  assert.equal(state.postings.every(p => String(p.targetRate) === '2900'), true);
  state.postings = [];
});

test('equipment can be said in words, and a load can be posted to a broker tab', async () => {
  state.postings = [row({ id: 'e1', groupId: '', equip: 'V' })];
  await runOp('update', { id: 'e1', equipText: 'sprinter van' });
  assert.equal(state.postings[0].equip, 'SV');
  await runOp('update', { id: 'e1', equipText: 'reefer' });
  assert.equal(state.postings[0].equip, 'R');
  state.settings = { ...state.settings, brokers: ['Paul Dotolo'] };
  const nope = await runOp('add', { fields: { originCity: 'Waco', originState: 'TX', destCity: 'Reno', destState: 'NV', pickupEarliest: '12/20/2026', weight: '40000', equip: 'V', details: '' }, broker: 'Nobody' });
  assert.equal(nope.ok, false);
  assert.match(nope.error, /not one of your broker tabs/);
  state.postings = [];
});

test('only named switches can be changed', async () => {
  assert.equal((await runOp('setting', { key: 'postTargetOnDat', value: false })).ok, true);
  assert.equal(state.settings.postTargetOnDat, false);
  assert.equal((await runOp('setting', { key: 'ui', value: {} })).ok, false);
  assert.equal((await runOp('setting', { key: 'matrixLayout', value: 'nope' })).ok, false);
  await runOp('setting', { key: 'postTargetOnDat', value: true });
});
