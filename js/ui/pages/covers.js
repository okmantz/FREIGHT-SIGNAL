import { h, toast, modal, confirmDialog, download, field } from '../dom.js';
import { pageHead, statTiles, emptyState } from '../chrome.js';
import { state, actions } from '../../store/state.js';
import { attributionFromLog, cityPerformance, paceStats, topCarriersByCovers } from '../../core/coverlog.js';
import { toDelimited } from '../../core/csv.js';
import { fmtDate } from '../dom.js';
import { money } from '../board/util.js';
import { safeNumeric } from '../../core/util.js';
import { icon } from '../icons.js';
import { summarize, compare, describe } from '../../core/performance.js';
import { avatar, statusPill, segmented, searchBox, expandRows, groupRow, groupBy, detailCard, relDate } from './../directory.js';

let outcome = 'All', cq = '';
const openRows = new Set();
const rerender = () => import('../../main.js').then(m => m.render());
const pct = (a, b) => (b ? Math.round(a / b * 100) + '%' : '-');

function manualDialog() {
  const mk = (ph, w) => h('input', { placeholder: ph, size: w || 14, 'data-live': '' });
  const f = { originCity: mk('Origin city'), originState: mk('ST', 3), destCity: mk('Destination city'), destState: mk('ST', 3), name: mk('Carrier name'), email: mk('Carrier e-mail'), rate: mk('$ rate', 8), when: h('input', { type: 'date', 'data-live': '' }) };
  const brokers = state.settings.brokers || [];
  const brokerSel = brokers.length ? h('select', { 'data-live': '' }, h('option', { value: '' }, 'Unassigned'), brokers.map(b => h('option', { value: b }, b))) : null;
  modal({
    title: 'Log a cover by hand', wide: true,
    body: h('div', null, h('p', { class: 'muted' }, 'For loads covered by phone or before you used the app. It counts toward the pace tracker, lane memory and carrier ranking.'),
      h('div', { class: 'grid2' }, field('Origin city', f.originCity), field('Origin state', f.originState), field('Destination city', f.destCity), field('Destination state', f.destState), field('Carrier', f.name), field('Carrier e-mail', f.email), field('Rate paid', f.rate), field('Date covered', f.when), brokerSel ? field('Broker', brokerSel) : null)),
    actions: [{ label: 'Cancel' }, { label: 'Log cover', kind: 'primary', onClick: async () => {
      if (!f.originCity.value.trim() || !f.destCity.value.trim()) { toast('Enter the origin and destination city.', 'warn'); return false; }
      await actions.addManualCover({ originCity: f.originCity.value.trim(), originState: f.originState.value.trim(), destCity: f.destCity.value.trim(), destState: f.destState.value.trim(), carrier: { name: f.name.value.trim(), email: f.email.value.trim() }, rate: safeNumeric(f.rate.value) || '', closedAt: f.when.value ? new Date(f.when.value + 'T12:00:00').toISOString() : undefined, broker: brokerSel ? brokerSel.value : '', counts: true });
      toast('Cover logged.', 'ok');
    } }],
  });
}

const gridTable = (a) => h('table', { class: 'lanetable gridtable' }, h('thead', null, h('tr', null, h('th', null, 'Posting'), ['A', 'B', 'C'].map(x => h('th', null, 'Dest ' + x)))),
  h('tbody', null, ['A', 'B', 'C'].map(o => h('tr', null, h('th', null, 'Origin ' + o), ['A', 'B', 'C'].map(d => { const g = a.grid[o + '-' + d]; return h('td', { class: g.wins ? 'win' : '' }, h('b', null, g.wins), h('small', { class: 'muted' }, ` of ${g.appear} · ${pct(g.wins, g.appear)}`)); })))));

const cityTable = (rows, title) => h('div', { class: 'panel' }, h('h4', null, title), rows.length ? h('table', { class: 'lanetable' }, h('thead', null, h('tr', null, ['City', 'Covers', 'Posted', 'Hit rate'].map(x => h('th', null, x)))),
  h('tbody', null, rows.slice(0, 8).map(r => h('tr', null, h('td', null, r.label), h('td', null, r.wins), h('td', null, r.appear), h('td', null, pct(r.wins, r.appear)))))) : h('p', { class: 'muted' }, 'Appears after loads are covered from a 3 × 3 matrix.'));

export function render() {
  const now = new Date();
  const log = state.coverLog;
  const covered = log.filter(e => e.outcome === 'Covered');
  const pace = paceStats(log, state.settings, now, null);
  const rated = covered.filter(e => safeNumeric(e.rate) > 0);
  const avg = rated.length ? Math.round(rated.reduce((n, e) => n + safeNumeric(e.rate), 0) / rated.length) : 0;
  const a = attributionFromLog(log);
  const top = topCarriersByCovers(log, 5);
  const shown = log.filter(e => (outcome === 'All' || e.outcome === outcome) && (!cq || JSON.stringify([e.carrier, e.covered || e.lane, e.broker]).toLowerCase().includes(cq.toLowerCase())));
  const csv = () => toDelimited([['Closed', 'Outcome', 'Broker', 'Origin', 'Destination', 'Grid', 'Carrier', 'Carrier e-mail', 'Rate', 'DAT rate', 'Target', 'Inquiries', 'Age hours', 'Note'],
    ...log.map(e => [e.closedAt, e.outcome, e.broker || '', `${(e.covered || e.lane || {}).originCity || ''}, ${(e.covered || e.lane || {}).originState || ''}`, `${(e.covered || e.lane || {}).destCity || ''}, ${(e.covered || e.lane || {}).destState || ''}`, e.covered && e.covered.grid || '', e.carrier && e.carrier.name || '', e.carrier && e.carrier.email || '', e.rate, e.datRate, e.targetRate, e.inquiries, e.ageHours === '' ? '' : Math.round(e.ageHours * 10) / 10, e.note || ''])], ',');
  return h('div', null,
    pageHead({ icon: 'covers', title: 'Cover Log', sub: 'Every load that leaves the board is recorded here first: which posting covered it, which carrier, at what rate. It feeds lane memory, carrier ranking, the matrix and the pace tracker.',
      actions: [h('button', { class: 'btn primary', type: 'button', onclick: manualDialog }, 'Log a cover by hand'), h('button', { class: 'btn', type: 'button', disabled: !log.length, onclick: () => download('cover-log.csv', '﻿' + csv(), 'text/csv;charset=utf-8') }, 'Export CSV')] }),
    statTiles([[pace.today, 'Covers today'], [`${pace.week} / ${pace.floor}`, 'This week'], [pace.projection === null ? '-' : pace.projection, 'Projected for the week', pace.status === 'on' ? 'ok' : pace.status === 'short' ? 'urgent' : 'act'], [avg ? money(avg) : '-', 'Average rate']]),
    h('p', { class: 'muted pacetext' }, pace.text + (pace.status !== 'on' && pace.status !== 'early' ? ` You need about ${pace.perDay} a day for the rest of the week.` : '')),
    perfPanel(log),
    covered.length ? h('details', { class: 'insights' }, h('summary', null, icon('activity', 15), 'Performance insights: which postings, carriers and cities cover loads'), h('div', { class: 'grid2 insightgrid' },
      h('div', { class: 'panel' }, h('h4', null, 'Which of the 9 postings covers loads'), gridTable(a), h('p', { class: 'muted small' }, 'Rows are origin A (original) to C, columns destination A to C. Each box: covers of postings in that position.')),
      h('div', { class: 'panel' }, h('h4', null, 'Top carriers'), top.length ? h('table', { class: 'lanetable' }, h('thead', null, h('tr', null, ['Carrier', 'Covers', 'Avg rate'].map(x => h('th', null, x)))),
        h('tbody', null, top.map(t => { const c = state.carriers.find(x => String(x.email || '').toLowerCase() === t.email); return h('tr', null, h('td', null, (c && c.carrierName) || t.email), h('td', null, t.covers), h('td', null, t.avgRate ? money(t.avgRate) : '-')); }))) : h('p', { class: 'muted' }, 'No carriers credited yet.')),
      cityTable(cityPerformance(log, 'origin'), 'Origin cities that produce covers'), cityTable(cityPerformance(log, 'dest'), 'Destination cities that produce covers'))) : null,
    h('div', { class: 'dir-bar' }, searchBox(cq, 'Search carrier, city, broker…', (v) => { cq = v; }, rerender),
      segmented([['All', 'All', log.length], ['Covered', 'Covered', covered.length], ['Expired', 'Expired', log.filter(e => e.outcome === 'Expired').length], ['Manual', 'Closed without cover', log.filter(e => e.outcome === 'Manual').length]], outcome, (v) => { outcome = v; rerender(); }, 'Show')),
    h('div', { class: 'dir-count' }, h('span', null, `${shown.length} of ${log.length}`)),
    shown.length ? h('div', { class: 'dirwrap tablewrap' }, h('table', { class: 'lanetable dirtable' }, h('thead', null, h('tr', null, ['Result', 'Lane', 'Carrier', 'Rate', 'Posting', 'Broker', ''].map(x => h('th', null, x)))),
      h('tbody', null, groupBy(shown.slice(0, 400), (e) => dayLabel(e.closedAt)).sort((x, y) => 0).flatMap(([day, list]) => [groupRow(day, list.length, 7), ...expandRows(list.map(logRow), openRows, 7)])))) :
      emptyState({ icon: 'covers', title: log.length ? 'No entries match' : 'Nothing logged yet', text: log.length ? 'Try another view or clear the search.' : 'Use "Mark covered" on a load (or Log a cover by hand). Expired loads are logged here too, and can be restored.' }));
}

function dayLabel(iso) { const t = new Date(iso); if (Number.isNaN(t.getTime())) return 'Undated'; const d = Math.floor((Date.now() - t.getTime()) / 86400000); return d <= 0 ? 'Today' : d === 1 ? 'Yesterday' : t.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: t.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); }

function logRow(e) {
  const l = e.covered || e.lane || {}; const car = (e.carrier && (e.carrier.name || e.carrier.email)) || '';
  const cells = [
    h('td', null, statusPill(e.outcome === 'Manual' ? 'Closed' : e.outcome, e.outcome === 'Covered' ? 'good' : e.outcome === 'Expired' ? 'warn' : 'muted'), e.imported ? h('small', { class: 'muted', title: 'Read from your old e-mails by Import historical emails' }, ' from e-mail') : null),
    h('td', { class: 'c-lane' }, h('span', { class: 'dir-lane' }, `${l.originCity || '?'}, ${l.originState || ''}`, icon('chevright', 12), `${l.destCity || '?'}, ${l.destState || ''}`)),
    h('td', null, car ? h('div', { class: 'dir-id' }, avatar(car), h('div', { class: 't' }, h('b', null, e.carrier.name || e.carrier.email), e.carrier.name && e.carrier.email ? h('small', null, e.carrier.email) : null)) : h('span', { class: 'dir-none' }, '—')),
    h('td', { class: 'c-num' }, e.rate ? h('b', null, money(e.rate)) : h('span', { class: 'dir-none' }, '—')),
    h('td', null, e.covered && e.covered.grid ? h('span', { class: 'dir-chip ok' }, e.covered.grid) : h('span', { class: 'dir-none' }, '—')),
    h('td', null, e.broker || h('span', { class: 'dir-none' }, '—')),
    h('td', { class: 'c-act' }, h('div', { class: 'rowact' },
      e.rows && e.rows.length ? h('button', { class: 'btn small', type: 'button', title: 'Put this load back on the board', onclick: async () => { const n = await actions.restoreFromLog(e.id); toast(n ? `Restored ${n} posting(s) to the board.` : 'Nothing to restore.', n ? 'ok' : 'warn'); } }, 'Restore') : null,
      h('button', { class: 'btn small danger', type: 'button', 'aria-label': 'Delete entry', onclick: async () => { if (await confirmDialog('Delete log entry', 'Remove this record? Lane memory and statistics forget it.', 'Delete')) actions.deleteLogEntry(e.id); } }, '✕'))),
  ];
  return { id: e.id, cells, cls: 'o-' + String(e.outcome).toLowerCase(), detail: detailCard({ fields: [['Closed', fmtDate(e.closedAt) + ' (' + relDate(e.closedAt) + ')'], ['Carrier', car], ['Carrier e-mail', (e.carrier && e.carrier.email) || ''], ['MC / DOT', (e.carrier && e.carrier.mc) || ''], ['Phone', (e.carrier && e.carrier.phone) || ''], ['Pickup date', e.pickup || ''], ['Equipment', e.equip || ''], ['DAT rate', e.datRate ? money(e.datRate) : ''], ['Your target', e.targetRate ? money(e.targetRate) : ''], ['Inquiries', e.inquiries || ''], ['Time on the board', e.ageHours === '' || e.ageHours === undefined ? '' : Math.round(e.ageHours * 10) / 10 + ' h']], notes: e.note }) };
}

/* ------------------------------------------------------------------------------------------------ Performance: is FREIGHT SIGNAL actually helping? */
let perfDays = 30;
const DELTA = { minutes: 'avgMinutes', calls: 'avgCalls', contacted: 'avgContacted', margin: 'marginVsPrior' };
function perfPanel(log) {
  if (!log.length) return null;
  const now = Date.now();
  const s = summarize(log, { now, days: perfDays }); const c = perfDays ? compare(log, { now, days: perfDays }) : null;
  const rows = describe(s);
  const tile = (r) => {
    const d = c && DELTA[r.key] && c.delta[DELTA[r.key]] !== null ? c.delta[DELTA[r.key]] : null;
    const better = d === null || d === 0 ? '' : (r.good === 'down' ? d < 0 : d > 0) ? 'better' : 'worse';
    return h('div', { class: 'perf-tile', 'data-metric': r.key },
      h('span', { class: 'perf-l' }, r.label), h('b', { class: 'perf-v' }, r.value || '\u2014'),
      r.sub ? h('small', { class: 'muted' }, r.sub) : null,
      d !== null ? h('small', { class: 'perf-d ' + better }, (d > 0 ? '+' : '') + d + ' vs the previous ' + perfDays + ' days') : null,
      h('small', { class: 'muted perf-n' }, r.n ? 'from ' + r.n + ' load' + (r.n === 1 ? '' : 's') : 'no data yet'));
  };
  return h('details', { class: 'insights perf', open: true, 'data-test': 'perf-panel' },
    h('summary', null, icon('activity', 15), 'Is Freight Signal making you faster? Your own measurements'),
    h('div', { class: 'perf-body' },
      h('div', { class: 'dir-bar' }, segmented([['30', 'Last 30 days'], ['90', 'Last 90 days'], ['0', 'All time']], String(perfDays), (v) => { perfDays = Number(v); rerender(); }, 'Period'),
        h('span', { class: 'muted small' }, s.covered + ' covered, ' + s.expired + ' expired' + (s.coverRate !== null ? ' (' + s.coverRate + '% cover rate)' : ''))),
      h('div', { class: 'perf-grid' }, rows.map(tile)),
      h('p', { class: 'muted small' }, s.enough ? 'Each number shows how many loads it comes from. Compare periods before and after you start using a feature: if the time to cover and the calls per cover do not drop, the feature is not helping you.' : 'Still collecting: these numbers become meaningful after about 8 loads closed with the plan visible (' + s.measured + ' so far). Loads imported from e-mail history have no stopwatch and are left out of the timing numbers.')));
}
