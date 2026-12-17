// The line JARVIS uses to work Freight Signal by voice. It is a BroadcastChannel, so only pages on this same site can reach it
// (those pages can already read this data), and nothing goes over the network. JARVIS sends a named operation; this file runs it
// through the same actions the buttons use, so the board, the Outlook feed and cloud sync behave exactly as if you had clicked.
import { state, actions, reloadStores } from '../store/state.js';
import { parseTqlLoad, splitLoads } from '../core/parser.js';
import { parseQuickLoads, looksLikeLabelledLoad, buildStandardLoadDetails } from '../core/quickload.js';
import { datCsv, datRows, datProblems, datPostings, datFileName } from '../core/dat.js';
import { layoutCount } from '../core/matrix.js';
import { DAT_COLUMNS } from '../core/defaults.js';

const CHANNEL = 'freight-signal-jarvis';
const RATE_COL = DAT_COLUMNS.findIndex(c => c.key === 'datRate');
const lower = v => String(v ?? '').trim().toLowerCase();
const day = v => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(String(v ?? '').trim()); return m ? `${+m[1]}/${+m[2]}/${m[3].length === 2 ? '20' + m[3] : m[3]}` : String(v ?? '').trim(); };
const titleOf = p => `${p.originCity}, ${p.originState} to ${p.destCity}, ${p.destState}`;
const membersOf = p => (p.groupId ? state.postings.filter(x => lower(x.groupId) === lower(p.groupId)) : [p]);

/** One entry per load: the Original posting stands for its whole matrix. */
export function boardLoads() {
  const seen = new Set(), out = [];
  for (const p of state.postings) {
    if (lower(p.status) === 'covered') continue;
    const key = lower(p.groupId) || p.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const members = membersOf(p), head = members.find(m => m.variant === 'Original') || members[0];
    out.push({ head, members });
  }
  return out;
}
const summary = ({ head, members }) => ({
  id: head.id, title: titleOf(head), originCity: head.originCity, originState: head.originState, destCity: head.destCity, destState: head.destState,
  pickup: head.pickupEarliest, postings: members.length, targetRate: Number(head.targetRate) || '', posted: (head.ops || []).some(o => o.type === 'posted'),
});
const load = id => boardLoads().find(l => l.members.some(m => m.id === id)) || null;
const GONE = { ok: false, error: 'That load is no longer on the board.' };

/** Keep the "Weight:" line carriers read in step with a changed weight. */
export const reweigh = (details, weight) => String(details ?? '').replace(/^([ \t]*Weight:)[^\n]*$/im, `$1 ${Number(weight).toLocaleString('en-US')} lbs`);

const OPS = {
  read({ text }) {
    const raw = String(text || '');
    if (!looksLikeLabelledLoad(raw)) {
      const quick = parseQuickLoads(raw, state.zip);
      if (quick.loads.length) {
        return { quick: true, warnings: quick.loads.flatMap(q => q.warnings), loads: quick.loads.map(q => {
          const parsed = parseTqlLoad(buildStandardLoadDetails(q.fields, state.zip));
          return { fields: parsed.fields, missing: parsed.missing };
        }) };
      }
    }
    const parsed = splitLoads(raw, state.settings.loadSeparatorRegex).map(b => parseTqlLoad(b)).filter(p => p.fields.originCity || p.fields.destCity);
    return { quick: false, warnings: parsed.flatMap(p => p.warnings), loads: parsed.map(p => ({ fields: p.fields, missing: p.missing })) };
  },

  async add({ fields, weight, rate, noRate, force, rebuildDetails }) {
    const f = { ...fields };
    for (const k of Object.keys(f)) if (typeof f[k] === 'string' && k !== 'details') f[k] = f[k].trim();
    f.originState = String(f.originState || '').toUpperCase(); f.destState = String(f.destState || '').toUpperCase();
    if (weight) {
      f.weight = String(weight);
      f.details = rebuildDetails ? buildStandardLoadDetails(f, state.zip) : reweigh(f.details, weight);
    }
    const dup = boardLoads().find(({ head }) => lower(head.originCity) === lower(f.originCity) && lower(head.originState) === lower(f.originState)
      && lower(head.destCity) === lower(f.destCity) && lower(head.destState) === lower(f.destState) && day(head.pickupEarliest) === day(f.pickupEarliest));
    if (dup && !force) return { ok: false, duplicate: true, error: `${titleOf(dup.head)} for ${f.pickupEarliest} is already on the board.` };

    const p = await actions.addParsedLoad(f, { targetRate: rate ? String(rate) : '' });
    if (noRate) await actions.setTargetRate([p.id], '');
    let note = '';
    const plan = actions.previewMatrix(p.id);
    if (!plan.ok) note = `Only one posting was built: ${plan.error}`;
    else if (state.settings.matrixMode === 'ask' || plan.quality.weird) note = `Only one posting was built: press Build 3x3 on the load card to check the nearby cities (${layoutCount(state.settings)} postings).`;
    else await actions.createMatrix(p.id, plan);
    if (rate && state.settings.postTargetOnDat === false) note = `${note} “Post target rate on DAT” is off in Freight Signal, so the file has no rate.`.trim();
    const added = load(p.id);
    return { ok: true, load: summary(added), matrix: added.members.length, note };
  },

  export({ ids } = {}) {
    const chosen = ids?.length ? boardLoads().filter(l => l.members.some(m => ids.includes(m.id))) : boardLoads();
    const rows = datPostings(chosen.flatMap(l => l.members));
    if (!rows.length) return { ok: false, error: 'There is nothing on the board to export.' };
    const opts = { targetAsRate: state.settings.postTargetOnDat !== false, all: state.postings, broadEquip: state.settings.postBroadEquip === true, extended: state.settings.postExtended === true };
    return {
      ok: true,
      filename: datFileName(chosen.length === 1 ? 'group' : 'all', rows),
      content: datCsv(rows, opts),
      count: rows.length,
      withRate: datRows(rows, opts).filter(r => String(r[RATE_COL] ?? '').trim()).length,
      ids: rows.map(r => r.id),
      problems: datProblems(rows).map(x => `${x.label}: missing ${x.missing.join(', ')}`),
    };
  },

  find({ from, to, pickup } = {}) {
    const at = (p, state_, city) => !p || (lower(state_) === lower(p.state) && (!p.city || lower(city) === lower(p.city)));
    return { loads: boardLoads().filter(({ head }) => at(from, head.originState, head.originCity) && at(to, head.destState, head.destCity)
      && (!pickup || day(head.pickupEarliest) === day(pickup))).map(summary) };
  },

  async cover({ id, rate }) {
    const l = load(id); if (!l) return GONE;
    const title = titleOf(l.head);
    await actions.coverGroup(l.head.id, { rate: rate || '', note: 'Marked covered by voice (JARVIS).' });
    return { ok: true, title };
  },
  async delete({ id }) {
    const l = load(id); if (!l) return GONE;
    const title = titleOf(l.head);
    await actions.deletePostings(l.members.map(m => m.id));
    return { ok: true, title };
  },
  async update({ id, rate, weight }) {
    const l = load(id); if (!l) return GONE;
    if (rate) {
      await actions.setTargetRate(l.members.map(m => m.id), rate);
      const own = l.members.filter(m => Number(m.datRate) > 0).map(m => m.id);   // their own DAT rate would otherwise hide the new one
      if (own.length) await actions.setDatRate(own, rate);
    }
    if (weight) {
      await actions.updateGroup(l.head.id, { weight: String(weight) });
      await actions.setLoadText(l.head.id, { details: reweigh(l.head.details, weight) });
    }
    return { ok: true, title: titleOf(l.head) };
  },
  async posted({ ids }) {
    await actions.markPosted(ids || [], 'Uploaded to DAT (confirmed to JARVIS)');
    return { ok: true };
  },
};
const CHANGES = new Set(['add', 'cover', 'delete', 'update', 'posted']);

/** Run one operation by name. Exported for the tests. */
export async function runOp(op, args = {}) {
  if (!Object.hasOwn(OPS, op)) throw new Error('Freight Signal does not know that command. Update both apps.');
  return OPS[op](args);
}

/** headless = the hidden working copy JARVIS loads when no Freight Signal tab is open. */
export function startJarvisBridge({ headless = false } = {}) {
  if (!('BroadcastChannel' in globalThis)) return;
  const bus = new BroadcastChannel(CHANNEL);
  const me = `fs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  let focusedAt = document.hasFocus() ? Date.now() : 0, queue = Promise.resolve();
  window.addEventListener('focus', () => { focusedAt = Date.now(); });
  // Two open copies share one database. Re-read it before writing and when the other copy changed it, so neither overwrites the other.
  const serial = fn => (queue = queue.then(fn, fn));
  bus.onmessage = ({ data: m }) => {
    if (m?.type === 'ping') bus.postMessage({ type: 'pong', ping: m.ping, from: me, ready: state.ready, headless, focusedAt });
    else if (m?.type === 'changed' && m.from !== me) serial(() => reloadStores()).catch(e => console.error(e));
    else if (m?.type === 'call' && m.to === me) {
      serial(async () => {
        try {
          await reloadStores();
          const result = await runOp(m.op, m.args);
          bus.postMessage({ type: 'result', id: m.id, result });
          if (CHANGES.has(m.op)) bus.postMessage({ type: 'changed', from: me });
        } catch (e) { console.error(e); bus.postMessage({ type: 'result', id: m.id, error: e.message || String(e) }); }
      });
    }
  };
  // Tell other copies about your own edits too, so the hidden one never works from an old board.
  let last = null;
  const fingerprint = () => JSON.stringify(state.postings);
  setInterval(() => {
    if (headless || !state.ready || document.hidden) return;
    const now = fingerprint();
    if (last !== null && now !== last) bus.postMessage({ type: 'changed', from: me });
    last = now;
  }, 2000);
}
