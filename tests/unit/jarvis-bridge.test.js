import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runOp, reweigh, boardLoads } from '../../js/ui/jarvisbridge.js';
import { state } from '../../js/store/state.js';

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
