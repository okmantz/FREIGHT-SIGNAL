// The line JARVIS uses to work Freight Signal by voice. It is a BroadcastChannel, so only pages on this same site can reach it
// (those pages can already read this data), and nothing goes over the network. JARVIS sends a named operation; this file runs it
// through the same actions the buttons use, so the board, the Outlook feed and cloud sync behave exactly as if you had clicked.
import { state, actions, reloadStores } from '../store/state.js';
import { parseTqlLoad, splitLoads } from '../core/parser.js';
import { parseQuickLoads, looksLikeLabelledLoad, buildStandardLoadDetails } from '../core/quickload.js';
import { datCsv, datRows, datProblems, datPostings, datFileName } from '../core/dat.js';
import { layoutCount } from '../core/matrix.js';
import { DAT_COLUMNS } from '../core/defaults.js';
import { gridLabel } from '../core/model.js';
import { equipFromText } from '../core/equipment.js';
import { originalLoadDetails } from '../core/loaddetails.js';
import { rankCarriers } from '../core/ranking.js';
import { activeTrucks, matchTrucksToLoad } from '../core/truckbook.js';
import { findTruckInfo, rateViewUrl } from '../core/links.js';
import { mapsCarriersNearUrl, mapsRouteUrl } from '../core/resources.js';
import { paceStats } from '../core/coverlog.js';

// 4: controls (list a menu), choose (dropdowns), click inside one load.
// 3: per-posting rates, settings, and the on-screen helpers (view, scroll, click, fill, typeLoad, appearance).
const BRIDGE_VERSION = 4;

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

/* ---------- undo: the last changes JARVIS made, newest last (this tab only) ---------- */
const undoStack = [];
const copy = v => JSON.parse(JSON.stringify(v));
function remember(label, l) {
  undoStack.push({ label, rows: copy(l.members), groupId: l.head.groupId || '', headId: l.head.id, at: state.postings.findIndex(p => p.id === l.members[0].id) });
  if (undoStack.length > 30) undoStack.shift();
}

/** Rewrite the "Pickup Date/Time:" or "Delivery Date/Time:" line carriers read. A part you leave out stays as it was. */
export function retime(details, kind, { date, time } = {}) {
  const text = String(details ?? '');
  if (!text.trim() || (!date && !time)) return text;
  const line = new RegExp(`^([ \\t]*${kind} Date/Time:)[ \\t]*([^\\n]*)$`, 'im');
  const build = old => {
    const d = /\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/.exec(old)?.[0] || '';
    const rest = old.replace(d, '').trim();
    return [date || d, time || rest].filter(Boolean).join(' ');
  };
  if (line.test(text)) return text.replace(line, (m, label, old) => `${label} ${build(old)}`);
  const after = new RegExp(`^([ \\t]*)${kind}:[^\\n]*$`, 'im');
  return after.test(text) ? text.replace(after, (m, pad) => `${m}\n${pad}${kind} Date/Time: ${build('')}`) : `${text}\n${kind} Date/Time: ${build('')}`;
}
const timeLine = (details, kind) => new RegExp(`^[ \\t]*${kind} Date/Time:[ \\t]*([^\\n]*)$`, 'im').exec(String(details ?? ''))?.[1].trim() || '';

const full = l => {
  const h = l.head, rescue = state.autoRescues.find(r => r.id === h.id);
  const ids = new Set(l.members.map(m => m.id));
  return {
    ...summary(l), weight: Number(String(h.weight).replace(/[^0-9.]/g, '')) || '', equip: h.equip, broker: h.broker || '', priority: h.priority || 'Low', contact: h.contact || 'Email',
    pickupTime: timeLine(h.details, 'Pickup'), delivery: timeLine(h.details, 'Delivery'),
    rescue: rescue?.status === 'active', replies: state.inquiries.filter(q => ids.has(q.postingId)).length,
    rows: l.members.map(m => ({ id: m.id, label: gridLabel(m.variant) || 'Single', from: `${m.originCity}, ${m.originState}`, to: `${m.destCity}, ${m.destState}`, datRate: Number(m.datRate) || '' })),
  };
};
const carrierCtx = () => ({ zip: state.zip, settings: state.settings, coverLog: state.coverLog, inquiries: state.inquiries, assignments: state.assignments });
const need = id => { const l = load(id); if (!l) throw new Error(GONE.error); return l; };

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

  async add({ fields, weight, rate, noRate, force, rebuildDetails, broker }) {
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

    const known = (state.settings.brokers || []).find(b => lower(b) === lower(broker));
    if (broker && !known) return { ok: false, error: `${broker} is not one of your broker tabs. Say “add a broker ${broker}” first.` };
    const p = await actions.addParsedLoad(f, { targetRate: rate ? String(rate) : '', broker: known || '' });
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

  export({ ids, broker, posting } = {}) {
    let chosen = ids?.length ? boardLoads().filter(l => l.members.some(m => ids.includes(m.id))) : boardLoads();
    if (broker !== undefined && broker !== null) chosen = chosen.filter(l => lower(l.head.broker) === lower(broker));
    let members = chosen.flatMap(l => l.members);
    if (posting) members = members.filter(m => lower(gridLabel(m.variant)) === lower(posting));
    const rows = datPostings(members);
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

  /** Everything on the board, so JARVIS can work out which load you mean. */
  board() {
    const p = paceStats(state.coverLog, state.settings, new Date(), null);
    return { version: BRIDGE_VERSION, loads: boardLoads().map(full), brokers: state.settings.brokers || [], stats: { today: p.today, week: p.week, floor: p.floor }, drafts: state.drafts.length };
  },
  async cover({ id, rate, carrier }) {
    const l = load(id); if (!l) return GONE;
    const title = titleOf(l.head);
    const entry = await actions.coverGroup(l.head.id, { rate: rate || '', carrier: carrier ? { name: carrier } : undefined, note: 'Marked covered by voice (JARVIS).' });
    if (entry) undoStack.push({ label: `covering ${title}`, entryId: entry.id });
    return { ok: true, title };
  },
  async delete({ id, all }) {
    if (all) {
      const loads = boardLoads(); if (!loads.length) return { ok: false, error: 'The board is already empty.' };
      undoStack.push({ label: 'deleting the whole board', rows: copy(loads.flatMap(l => l.members)), at: 0 });
      await actions.deletePostings(loads.flatMap(l => l.members.map(m => m.id)));
      return { ok: true, title: `${loads.length} load${loads.length === 1 ? '' : 's'}`, count: loads.length };
    }
    const l = load(id); if (!l) return GONE;
    const title = titleOf(l.head);
    remember(`deleting ${title}`, l);
    await actions.deletePostings(l.members.map(m => m.id));
    return { ok: true, title };
  },
  /** One row of the matrix, by its grid label ("B-C"). */
  async deletePosting({ id, label }) {
    const l = need(id), row = l.members.find(m => lower(gridLabel(m.variant)) === lower(label));
    if (!row) return { ok: false, error: `${titleOf(l.head)} has no posting ${label}.` };
    if (row.variant === 'Original' && l.members.length > 1) return { ok: false, error: 'A-A is the load itself. Say “delete this load” to remove all of it.' };
    remember(`deleting posting ${label}`, l);
    await actions.deletePostings([row.id]);
    return { ok: true, title: `${label} (${row.originCity}, ${row.originState} to ${row.destCity}, ${row.destState})`, lane: [{ city: row.originCity, state: row.originState }, { city: row.destCity, state: row.destState }] };
  },
  async undo() {
    const u = undoStack.pop(); if (!u) return { ok: false, error: 'There is nothing to undo on Freight Signal.' };
    if (u.entryId) {
      const n = await actions.restoreFromLog(u.entryId);
      return n ? { ok: true, title: u.label } : { ok: false, error: 'That cover is no longer in the Cover Log.' };
    }
    const current = u.groupId ? state.postings.filter(p => lower(p.groupId) === lower(u.groupId) || lower(p.id) === lower(u.headId)) : [];
    await actions.restorePostings(u.rows, current.map(p => p.id), u.at);
    return { ok: true, title: u.label, id: u.headId || u.rows[0]?.id };
  },
  async update({ id, rate, clearRate, weight, pickup, pickupTime, delivery, deliveryTime, equip, equipText, priority, contact, broker, note }) {
    const l = load(id); if (!l) return GONE;
    remember(`the change to ${titleOf(l.head)}`, l);
    const ids = l.members.map(m => m.id);
    if (clearRate) { await actions.setTargetRate(ids, ''); await actions.clearDatRates(l.head.id); }
    else if (rate) {
      await actions.setTargetRate(ids, rate);
      const own = l.members.filter(m => Number(m.datRate) > 0).map(m => m.id);   // their own DAT rate would otherwise hide the new one
      if (own.length) await actions.setDatRate(own, rate);
    }
    if (weight) {
      await actions.updateGroup(l.head.id, { weight: String(weight) });
      await actions.setLoadText(l.head.id, { details: reweigh(need(id).head.details, weight) });
    }
    if (pickup) await actions.updateGroup(l.head.id, { pickupEarliest: pickup, pickupLatest: pickup });
    if (pickup || pickupTime || delivery || deliveryTime) {
      const before = originalLoadDetails(need(id).members);
      if (before.source !== 'none') {
        const next = retime(retime(before.text, 'Pickup', { date: pickup, time: pickupTime }), 'Delivery', { date: delivery, time: deliveryTime });
        if (next !== before.text) await actions.setLoadText(l.head.id, { details: next });
      }
    }
    if (equip || equipText) await actions.updateGroup(l.head.id, { equip: equip || equipFromText(equipText) });
    if (priority) await actions.setPriority(l.head.id, priority);
    if (contact) await actions.setContact(l.head.id, contact);
    if (broker !== undefined && broker !== null) await actions.setBroker(l.head.id, broker);
    if (note !== undefined && note !== null) await actions.setLoadText(l.head.id, { notes: note });
    return { ok: true, title: titleOf(l.head), load: full(need(id)) };
  },
  /**
   * Rates on individual postings of one load ("add 2600 to A-C and C-A"). Only the postings you name carry that DAT rate; with a DAT rate on
   * some postings, the others post without one (Freight Signal's own rule). `all` puts one rate on every posting; `clear` removes the rate.
   */
  async rates({ id, labels, rate, clear, all }) {
    const l = need(id); remember(`the rates on ${titleOf(l.head)}`, l);
    const want = (labels || []).map(x => String(x).toUpperCase());
    const label = m => gridLabel(m.variant) || 'Single';
    const rows = all || !want.length ? l.members : l.members.filter(m => want.includes(label(m)));
    const missing = all ? [] : want.filter(w => !l.members.some(m => label(m) === w));
    if (!rows.length) return { ok: false, error: `${titleOf(l.head)} has no posting ${want.join(' or ')}. Its postings are ${l.members.map(label).join(', ')}.` };
    if (clear) await actions.setDatRate(rows.map(m => m.id), '');
    else if (all) { await actions.setTargetRate(l.members.map(m => m.id), rate); await actions.clearDatRates(l.head.id); }
    else await actions.setDatRate(rows.map(m => m.id), rate);
    const after = need(id), withRate = after.members.filter(m => Number(m.datRate) > 0).length;
    const note = !clear && !all && after.members.length > rows.length && state.settings.postTargetOnDat !== false
      ? `Only ${withRate} of ${after.members.length} postings carry a rate on DAT now; the others post without one.` : '';
    return { ok: true, title: titleOf(l.head), set: rows.map(label), missing, withRate, total: after.members.length, note, load: full(after) };
  },
  /** A few board switches (System page), by name. */
  async setting({ key, value }) {
    const OK = { postTargetOnDat: v => typeof v === 'boolean', postBroadEquip: v => typeof v === 'boolean', postExtended: v => typeof v === 'boolean',
      matrixLayout: v => v === 'grid9' || v === 'diag3', matrixMode: v => v === 'auto' || v === 'ask' };
    if (!Object.hasOwn(OK, key) || !OK[key](value)) return { ok: false, error: 'I can’t change that setting by voice.' };
    await actions.savePrefs({ [key]: value });
    return { ok: true, key, value };
  },
  async reprice({ id, step }) {
    const l = need(id); remember(`the rate change on ${titleOf(l.head)}`, l);
    const n = await actions.repriceGroup(l.head.id, step);
    return n ? { ok: true, title: titleOf(l.head), load: full(need(id)) } : { ok: false, error: `${titleOf(l.head)} has no rate yet. Say “set the rate to …” first.` };
  },
  async confirmTarget({ id }) { const l = need(id); await actions.confirmTarget(l.members.map(m => m.id)); return { ok: true, title: titleOf(l.head), load: full(need(id)) }; },
  async datAvg({ id, rate }) { const l = need(id); await actions.setDatAvg(l.head.id, rate); return { ok: true, title: titleOf(l.head) }; },
  async addBroker({ name }) { return (await actions.addBroker(name)) ? { ok: true } : { ok: false, error: `${name} is already a broker tab.` }; },
  async matrix({ id }) {
    const l = need(id);
    const plan = actions.previewMatrix(l.head.id);
    if (!plan.ok) return { ok: false, error: plan.error };
    remember(`building the matrix for ${titleOf(l.head)}`, l);
    await actions.createMatrix(l.head.id, plan);
    return { ok: true, title: titleOf(l.head), count: need(id).members.length };
  },
  async reshuffle({ id, wider }) {
    const l = need(id);
    if (l.members.length < 2) return { ok: false, error: 'That load has one posting. Say “build the matrix” first.' };
    remember(`the reshuffle of ${titleOf(l.head)}`, l);
    const res = await actions.reshuffleMatrix(l.head.id, wider ? { reach: 1.6, crossState: true } : {});
    if (!res.ok) return res;
    return { ok: true, title: titleOf(l.head), load: full(need(id)) };
  },
  async outreach({ id, wave2 }) {
    const l = need(id);
    const res = await actions.runOutreach(l.head.id, { wave2: !!wave2 });
    if (!res) return GONE;
    return { ok: true, title: titleOf(l.head), created: res.created, detail: res.error || res.detail, to: res.drafts.slice(0, 10).map(d => d.to) };
  },
  async truckCheck({ id }) {
    const l = need(id); const res = await actions.truckCheckForLoad(l.head.id);
    return { ok: true, title: titleOf(l.head), created: res.created, detail: res.detail };
  },
  async laneScan() { const r = await actions.runOutlookScan(); return { ok: true, created: r.drafts.length }; },
  async rescue({ id, on, maxRate, fast }) {
    const l = need(id), title = titleOf(l.head);
    if (on === false) { await actions.stopAutoRescue(l.head.id, 'stopped'); return { ok: true, title }; }
    const opts = { maxRate: maxRate || '', includeTeam: state.settings.rescueAskTeam !== false, pace: fast ? 2 : 1 };
    const running = actions.autoRescueFor(l.head.id);
    if (running?.status === 'active') {
      if (maxRate || fast) await actions.updateAutoRescue(l.head.id, { ...(maxRate ? { maxRate } : {}), ...(fast ? { pace: 2 } : {}) });
      return { ok: true, title, already: true };
    }
    return (await actions.startAutoRescue(l.head.id, opts)) ? { ok: true, title } : GONE;
  },
  /** Carriers and open trucks that fit a load, best first. */
  carriers({ id, phones }) {
    const l = need(id), head = l.head;
    const pool = phones ? state.carriers.filter(c => String(c.phone || '').trim()) : state.carriers;
    const ranked = rankCarriers(head, pool, { ...carrierCtx(), requireEmail: false }).slice(0, 10);
    const trucks = matchTrucksToLoad(head, activeTrucks(state.trucks), { zipMap: state.zip, now: Date.now() }).slice(0, 5);
    const near = mapsCarriersNearUrl(head), dat = findTruckInfo(head);
    return {
      ok: true, title: titleOf(head),
      carriers: ranked.map(r => ({ name: r.carrier.carrierName || r.carrier.email || r.carrier.mc, phone: r.carrier.phone || '', email: r.carrier.email || '', why: (r.reasons || []).slice(0, 2).join('; ') })),
      trucks: trucks.map(m => ({ name: m.truck.carrierName || m.truck.email || m.truck.mc || 'Carrier', phone: m.truck.phone || '', where: `${m.truck.oCity || ''}, ${m.truck.oState || ''}` })),
      mapsUrl: near || '', datUrl: dat.ok ? dat.url : '',
    };
  },
  links({ id }) {
    const head = need(id).head, dat = findTruckInfo(head), rv = rateViewUrl(head);
    return { ok: true, title: titleOf(head), findTrucks: dat.ok ? dat.url : '', rateView: rv.ok ? rv.url : '', maps: mapsCarriersNearUrl(head) || '', route: mapsRouteUrl(head) || '' };
  },
  details({ id }) { const l = need(id); return { ok: true, title: titleOf(l.head), text: originalLoadDetails(l.members).text }; },
  replies({ id }) {
    const l = id ? need(id) : null, ids = l && new Set(l.members.map(m => m.id));
    const list = state.inquiries.filter(q => !ids || ids.has(q.postingId)).slice(-10).reverse();
    return { ok: true, title: l ? titleOf(l.head) : '', replies: list.map(q => ({ from: q.senderEmail, lane: `${q.originCity}, ${q.originState} to ${q.destCity}, ${q.destState}`, rate: q.lastCarrierRate || '' })) };
  },
  async saveSpare({ id }) { const l = need(id); await actions.saveSpareFromGroup(l.head.id); return { ok: true, title: titleOf(l.head) }; },
  async posted({ ids }) {
    await actions.markPosted(ids || [], 'Uploaded to DAT (confirmed to JARVIS)');
    return { ok: true };
  },
};
const CHANGES = new Set(['rates', 'setting', 'add', 'cover', 'delete', 'deletePosting', 'undo', 'update', 'reprice', 'confirmTarget', 'datAvg', 'addBroker', 'matrix', 'reshuffle', 'outreach', 'truckCheck', 'laneScan', 'rescue', 'saveSpare', 'posted']);

/** Run one operation by name. Exported for the tests. */
export async function runOp(op, args = {}) {
  if (!Object.hasOwn(OPS, op)) throw new Error('Freight Signal does not know that command. Update both apps.');
  return OPS[op](args);
}

/** headless = the hidden working copy JARVIS loads when no Freight Signal tab is open. */
// After these, the visible tab brings the load up so you can watch it happen.
const FOLLOW = new Set(['rates', 'add', 'update', 'reprice', 'reshuffle', 'matrix', 'outreach', 'rescue', 'undo', 'deletePosting', 'confirmTarget']);
const NOTICE = { rates: 'posting rates set', add: 'load added', cover: 'marked covered', delete: 'deleted', deletePosting: 'posting deleted', undo: 'undone', update: 'load updated', reprice: 'rate changed', reshuffle: 'postings reshuffled', matrix: 'matrix built', outreach: 'outreach drafted', truckCheck: 'truck check drafted', rescue: 'Auto Rescue updated', posted: 'marked posted' };

// These need the real screen (a visible tab). The hidden working copy answers them with a polite error.
const UI_OPS = new Set(['view', 'scroll', 'click', 'fill', 'choose', 'controls', 'typeLoad', 'appearance']);

export function startJarvisBridge({ headless = false, ui = null } = {}) {
  if (!('BroadcastChannel' in globalThis)) return;
  const bus = new BroadcastChannel(CHANNEL);
  const me = `fs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  let focusedAt = document.hasFocus() ? Date.now() : 0, queue = Promise.resolve();
  window.addEventListener('focus', () => { focusedAt = Date.now(); });
  // Two open copies share one database. Re-read it before writing and when the other copy changed it, so neither overwrites the other.
  const serial = fn => (queue = queue.then(fn, fn));
  bus.onmessage = ({ data: m }) => {
    if (m?.type === 'ping') bus.postMessage({ type: 'pong', ping: m.ping, from: me, ready: state.ready, headless, focusedAt, version: BRIDGE_VERSION });
    else if (m?.type === 'changed' && m.from !== me) serial(() => reloadStores()).catch(e => console.error(e));
    else if (m?.type === 'call' && m.to === me) {
      serial(async () => {
        try {
          await reloadStores();
          let result;
          if (m.op === 'show') result = ui ? (await ui.show(m.args), { ok: true }) : { ok: false, error: 'Open Freight Signal in a tab so I can show you.' };
          else if (UI_OPS.has(m.op)) result = ui ? await ui[m.op](m.args || {}) : { ok: false, error: 'Open Freight Signal in a tab so I can do that on screen.' };
          else result = await runOp(m.op, m.args);
          if (m.op === 'board' && result && ui?.page) result = { ...result, page: ui.page() };
          if (ui && result?.ok !== false) {
            const id = m.args?.id || result?.load?.id || result?.id;
            if (FOLLOW.has(m.op) && id) await ui.show({ page: 'board', id });
            if (NOTICE[m.op]) ui.notice(NOTICE[m.op]);
          }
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
