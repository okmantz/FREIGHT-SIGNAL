import { h, clear, toast, confirmDialog } from './ui/dom.js';
import { state, subscribe, loadAll, reloadStores, actions } from './store/state.js';
import * as home from './ui/pages/home.js';
import * as board from './ui/pages/board.js';
import * as coverdesk from './ui/pages/coverdesk.js';
import { exceptionQueue } from './core/ledger.js';
import * as spare from './ui/pages/spare.js';
import * as carriers from './ui/pages/carriers.js';
import * as customers from './ui/pages/customers.js';
import * as covers from './ui/pages/covers.js';
import * as inquiry from './ui/pages/inquiry.js';
import * as zipmap from './ui/pages/zipmap.js';
import * as drafts from './ui/pages/drafts.js';
import * as manual from './ui/pages/manual.js';
import * as system from './ui/pages/system.js';
import * as account from './ui/pages/account.js';
import * as team from './ui/pages/team.js';
import * as trucks from './ui/pages/trucks.js';
import * as rescue from './ui/pages/rescue.js';
import * as lanes from './ui/pages/lanes.js';
import * as channels from './ui/pages/channels.js';
import * as net from './store/net.js';
import { marketKey } from './core/netcommon.js';
import { mountOwen } from './ui/owen.js';
import { openPublish } from './ui/pages/trucks.js';
import { initBridge, onBridge } from './store/bridge.js';
import { startJarvisBridge } from './ui/jarvisbridge.js';
import { startWeather } from './store/weather.js';
import { paceStats, nextWeekStart, weekRangeText } from './core/coverlog.js';
import { icon } from './ui/icons.js';
import { initials } from './ui/chrome.js';
import { fillAvatar } from './ui/avatar.js';
import { cleanPic } from './core/profilepics.js';
import * as cloud from './store/cloud.js';
import * as local from './store/localacct.js';
import './ui/install.js';
import { showCloudGate } from './ui/cloudgate.js';
import { maybeStartTour } from './ui/tour.js';
import { celebrate } from './ui/celebrate.js';
import { initShortcuts, showShortcuts } from './ui/shortcuts.js';
import { initAppearance, syncFromStore, readMirror, getAppearance, resolvedMode, toggleMode, onAppearance, setAppearance, SKINS, ACCENTS, BACKGROUNDS, FONTS, SIZES } from './ui/appearance.js';
import { PIECES } from './core/profilepics.js';

// group = heading in the sidebar. `icon` = ui/icons.js name.
export const TABS = [
  { id: 'home', label: 'Home', icon: 'home', group: 'Workspace', page: home },
  { id: 'board', label: 'Load Board', icon: 'board', group: 'Workspace', page: board },
  { id: 'coverdesk', label: 'Cover Desk', icon: 'sparkle', group: 'Workspace', page: coverdesk },
  { id: 'covers', label: 'Cover Log', icon: 'covers', group: 'Workspace', page: covers },
  { id: 'spare', label: 'Spare Load Details', icon: 'spare', group: 'Workspace', page: spare },
  { id: 'carriers', label: 'Carrier Database', icon: 'carriers', group: 'Network', page: carriers },
  { id: 'customers', label: 'Customer Database', icon: 'customers', group: 'Network', page: customers },
  { id: 'inquiry', label: 'Inquiry Log', icon: 'inquiry', group: 'Network', page: inquiry },
  { id: 'drafts', label: 'Drafts', icon: 'drafts', group: 'Network', page: drafts },
  { id: 'team', label: 'Team', icon: 'customers', group: 'Team', page: team },
  { id: 'trucks', label: 'Truck Board', icon: 'truck', group: 'Team', page: trucks, badge: 'trucks' },
  { id: 'rescue', label: 'Load Rescue', icon: 'sparkle', group: 'Team', page: rescue, badge: 'rescue' },
  { id: 'lanes', label: 'Lane Intel', icon: 'trendup', group: 'Team', page: lanes },
  { id: 'channels', label: 'Channels', icon: 'mail', group: 'Team', page: channels, badge: 'chat' },
  { id: 'zipmap', label: 'ZIP Map', icon: 'zipmap', group: 'Tools', page: zipmap },
  { id: 'manual', label: 'User Manual', icon: 'manual', group: 'Tools', page: manual },
  { id: 'system', label: 'System', icon: 'system', group: 'Settings', page: system },
  { id: 'account', label: 'Account Settings', icon: 'palette', group: 'Settings', page: account },
];

const view = document.getElementById('view');
const nav = document.getElementById('nav');
let current = null;
let editing = false;

const tabFromHash = () => { const id = location.hash.replace(/^#\/?/, '').split('?')[0] || 'home'; return TABS.find(t => t.id === id) || TABS[0]; };

/** Open/folded state of each sidebar section for this page load (survives re-renders even before the saved setting lands). */
const navOpenMem = {};

function renderNav() {
  clear(nav);
  const ui = state.settings.ui || {};
  const groups = [];
  for (const t of TABS) { let g = groups.find(x => x.name === t.group); if (!g) groups.push(g = { name: t.group, tabs: [] }); g.tabs.push(t); }
  for (const g of groups) {
    const hasActive = !!current && g.tabs.some(t => t.id === current.id);
    // EVERY section is folded by default, including the one holding the current page (that one just gets a dot, see .has-active).
    // A click opens or folds a section right away (it no longer waits for a re-render) and the choice is remembered.
    const saved = g.name in navOpenMem ? navOpenMem[g.name] : (ui.navOpen && g.name in ui.navOpen ? !!ui.navOpen[g.name] : false);
    const open = saved;
    const body = h('div', { class: 'grpbody' });
    body.hidden = !open;
    for (const t of g.tabs) {
      const nb = t.badge && net.joined() ? net.badges()[t.badge] : 0;
      const badge = t.id === 'drafts' && state.drafts.length ? h('span', { class: 'badge' }, state.drafts.length) : t.id === 'coverdesk' && exceptionQueue(state.ledger).length ? h('span', { class: 'badge' }, exceptionQueue(state.ledger).length) : nb ? h('span', { class: 'badge', 'data-badge': t.badge }, nb) : null;
      body.appendChild(h('a', { href: '#/' + t.id, dataset: { tab: t.id }, title: t.label, class: current && current.id === t.id ? 'active' : '', 'aria-current': current && current.id === t.id ? 'page' : null },
        icon(t.icon, 19), h('span', { class: 'lbl' }, t.label), badge));
    }
    const chev = h('span', { class: 'chev' }, icon(open ? 'chevdown' : 'chevright', 12));
    const btn = h('button', { class: 'grp' + (hasActive ? ' has-active' : ''), type: 'button', 'aria-expanded': String(open), title: open ? 'Fold this section' : 'Open this section' }, h('span', null, g.name), chev);
    btn.addEventListener('click', () => {
      const now = body.hidden;                       // hidden => this click opens it
      body.hidden = !now;
      navOpenMem[g.name] = now;
      btn.setAttribute('aria-expanded', String(now));
      btn.title = now ? 'Fold this section' : 'Open this section';
      clear(chev); chev.appendChild(icon(now ? 'chevdown' : 'chevright', 12));
      const cur = state.settings.ui || {};
      actions.savePrefs({ ui: { ...cur, navOpen: { ...(cur.navOpen || {}), [g.name]: now } } }).catch(() => {});
    });
    nav.appendChild(btn);
    nav.appendChild(body);
  }
  nav.appendChild(h('button', { class: 'linkbtn kb-link', type: 'button', 'data-act': 'show-shortcuts', title: 'Keyboard shortcuts (press ? anywhere)', onclick: showShortcuts }, 'Keyboard shortcuts  ?'));
  nav.appendChild(h('div', { class: 'side-foot' }, icon('shield', 15), h('span', null, cloud.enabled() ? 'Your workspace is saved to your own private account. No e-mail is ever sent automatically.' : 'All data stays in this browser. Nothing is sent automatically.')));
  renderChrome();
}

/** Header pieces that depend on state: cover pace, theme button, profile chip. (v18: the "ZIP Map: N rows" pill is gone; Home and System still warn when the ZIP Map is missing.) */
export function renderChrome() {
  renderPace();
  // The browser tab says what needs you, so you see it while working in DAT or Outlook: "(2) Cover Desk · FREIGHT SIGNAL".
  { const need = exceptionQueue(state.ledger).length; document.title = (need ? `(${need}) ` : '') + (current ? current.label + ' \u00b7 ' : '') + 'FREIGHT SIGNAL by O.K. Mantz'; }
  const light = resolvedMode() === 'light';
  const tb = document.getElementById('themebtn');
  clear(tb); tb.append(icon(light ? 'moon' : 'sun', 16), h('span', null, light ? 'Dark mode' : 'Light mode'));
  const ab = document.getElementById('appearbtn'); if (!ab.firstChild) ab.appendChild(icon('palette', 17));
  const nt = document.getElementById('navtoggle'); if (!nt.firstChild) nt.appendChild(icon('menu', 18));
  const pf = state.settings.profile || {};
  const acct = cloud.enabled() ? cloud.user() : local.user();
  const chip = document.getElementById('profilechip'); clear(chip);
  const ini = initials(pf.name) || (acct ? acct.email[0].toUpperCase() : '');
  chip.append(fillAvatar(h('span', { class: 'avatar' }), { pic: cleanPic(pf.pic), text: ini }),
    h('span', { class: 'who' }, h('b', null, pf.name || (acct ? acct.email.split('@')[0] : 'Account')), h('small', null, pf.title || (acct ? acct.email : 'Settings and themes'))));
  const so = document.getElementById('signoutbtn');
  if (so) { so.hidden = !(cloud.enabled() ? cloud.user() : local.user()); if (!so.firstChild) so.appendChild(icon('logout', 17)); }
  renderSync(cloud.getStatus());
  const st = document.getElementById('sharetruck'); if (st) st.hidden = !net.joined();
}

/** Header pill showing whether the workspace is saved to the account. Hidden when cloud accounts are not set up. */
const SYNC_TEXT = { synced: ['Saved to account', ''], saving: ['Saving…', ''], offline: ['Offline: will sync', ' warn'], error: ['Sync problem', ' warn'], off: ['', ''] };
function renderSync(st) {
  const el = document.getElementById('syncstat'); if (!el) return;
  if (!cloud.enabled() || !cloud.user()) { el.hidden = true; return; }
  const [text, cls] = SYNC_TEXT[st.status] || SYNC_TEXT.off;
  el.hidden = !text; el.textContent = text; el.className = 'pill' + cls;
  el.title = st.detail || (st.status === 'synced' ? 'Everything is saved to your account.' : '');
}

/** Top-right cover pace tracker: covers today, covers this week, and where the week is heading against the floor. */
export function renderPace() {
  const el = document.getElementById('pace'); if (!el) return;
  clear(el);
  const p = paceStats(state.coverLog, state.settings, new Date(), null);
  el.className = 'pace-strip ' + p.status;
  el.title = p.text + (p.status === 'early' ? '' : ` You need about ${p.perDay} a day for the rest of the week.`) + ` Week: ${weekRangeText(new Date())}; the count resets Monday 12:00 AM.` + ' Click for the Cover Log.';
  el.append(
    h('span', { class: 'pc' }, h('b', null, p.today), h('small', null, 'today')),
    h('span', { class: 'pc' }, h('b', null, p.week), h('small', null, `week / ${p.floor}`)),
    h('span', { class: 'pc proj' }, h('b', null, p.projection === null ? '–' : p.projection), h('small', null, p.projection === null ? 'early' : (p.status === 'on' ? 'on pace' : p.status === 'close' ? 'just short' : 'short'))));
}

let renderPending = false;

/** Typing detection: an input/textarea the user has changed but not yet committed must never be wiped by a re-render. */
view.addEventListener('input', (e) => { const t = e.target; if (t && t.dataset && !('live' in t.dataset) && !('rerender' in t.dataset)) t.dataset.dirty = '1'; });
view.addEventListener('change', (e) => { const t = e.target; if (t && t.dataset) delete t.dataset.dirty; });
view.addEventListener('focusout', (e) => {
  const t = e.target;
  if (t && t.dataset && t.dataset.dirty) { delete t.dataset.dirty; }
  if (renderPending) setTimeout(() => { if (renderPending) render(); }, 0);
});

const isTextual = (el) => /^(INPUT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio|button|submit|file)$/.test(el.type || '');

/**
 * Draw the current page. Calls that arrive while a draw is running are folded into ONE more draw afterwards (v23), so a burst of
 * changes (adding ten loads, a cover, a bulk import) redraws once instead of once per change, and two draws can never overlap.
 * Always returns a promise that settles after the page is up to date.
 */
let rendering = null, renderAgain = false;
export function render() {
  if (rendering) { renderAgain = true; return rendering; }
  rendering = (async () => { try { do { renderAgain = false; await renderNow(); } while (renderAgain); } finally { rendering = null; } })();
  return rendering;
}
let renderQueued = false;
/** Store changes go through here: every change made in the same moment shares one draw. */
const scheduleRender = () => { if (renderQueued) return; renderQueued = true; queueMicrotask(() => { renderQueued = false; render(); }); };

/** A redraw rebuilds the page, so remember every scrolled box (tables scroll inside their own frame) and put it back. */
const scrollKey = (el) => el.getAttribute('data-scroll') || el.tagName + '.' + el.className;
function saveScroll() {
  const seen = new Map(), saved = [];
  for (const el of view.querySelectorAll('*')) {
    if (!el.scrollTop && !el.scrollLeft && !el.hasAttribute('data-scroll') && !el.classList.contains('dirwrap') && !el.classList.contains('tablewrap')) continue;
    const k = scrollKey(el), i = seen.get(k) || 0; seen.set(k, i + 1);
    if (el.scrollTop || el.scrollLeft) saved.push([k, i, el.scrollTop, el.scrollLeft]);
  }
  return saved;
}
function restoreScroll(saved) {
  if (!saved.length) return;
  const by = new Map();
  for (const el of view.querySelectorAll('*')) { const k = scrollKey(el); (by.get(k) || by.set(k, []).get(k)).push(el); }
  for (const [k, i, top, left] of saved) { const el = (by.get(k) || [])[i]; if (el) { el.scrollTop = top; el.scrollLeft = left; } }
}
/** Is text highlighted on the page? A redraw would wipe the highlight before you can copy it. */
const selectingText = () => { const s = window.getSelection(); return !!s && !s.isCollapsed && !!s.anchorNode && view.contains(s.anchorNode) && !!String(s).trim(); };
let selectionWait = false;
document.addEventListener('selectionchange', () => {
  if (!selectionWait || selectingText()) return;
  selectionWait = false; setTimeout(() => render(), 400);       // after the click that cleared the highlight has landed
});

async function renderNow() {
  const t = tabFromHash();
  const changed = !current || current.id !== t.id;
  current = t;
  renderNav();
  const a = document.activeElement;
  // Never wipe the page while the user is mid-typing (a cell with uncommitted text). Re-render as soon as they leave it.
  if (!changed && a && view.contains(a) && isTextual(a) && a.dataset.dirty) { renderPending = true; return; }
  renderPending = false;
  if (!changed && selectingText()) { selectionWait = true; return; }
  selectionWait = false;
  // Remember which control had focus so the re-render does not kick the user out of the cell they just edited.
  const fk = !changed && a && view.contains(a) ? a.getAttribute('data-fk') : null;
  const sel = fk && isTextual(a) ? (() => { try { return [a.selectionStart, a.selectionEnd]; } catch { return null; } })() : null;
  if (changed) {
    clear(view);
    document.getElementById('app').classList.remove('nav-open');
    view.classList.add('route-enter'); setTimeout(() => view.classList.remove('route-enter'), 520);
  }
  // Build the new page first, then swap it in, so the old one never collapses to nothing (which threw the scroll to the top).
  let next;
  try { next = await t.page.render(); }
  catch (e) { console.error(e); next = h('div', { class: 'banner err' }, 'This page failed to render: ' + (e.message || e)); }
  const scroll = changed ? 0 : view.scrollTop, inner = changed ? [] : saveScroll();
  clear(view);
  view.appendChild(next);
  if (!changed) { view.scrollTop = scroll; restoreScroll(inner); }
  if (t.page.afterRender) { try { t.page.afterRender(changed); } catch (e) { console.error(e); } }
  if (fk) {
    const el = [...view.querySelectorAll('[data-fk]')].find(x => x.getAttribute('data-fk') === fk);
    if (el) { el.focus({ preventScroll: true }); if (sel) { try { el.setSelectionRange(sel[0], sel[1]); } catch { /* number inputs */ } } }
  }
}

// Apply the last saved look immediately (from the localStorage mirror), then reconcile with IndexedDB once it has loaded.
initAppearance({ read: readMirror, write: (a) => actions.savePrefs({ appearance: a, theme: resolvedMode(a) }) });

/** First sign-in on a browser that already holds data from before accounts existed: offer to move it into the account. */
async function offerLegacyImport() {
  const c = await cloud.legacySummary();
  if (!c) { cloud.markLegacyHandled(); return; }
  const parts = [[c.postings, 'load posting'], [c.carriers, 'carrier'], [c.customers, 'customer'], [c.inquiries, 'inquiry'], [c.spares, 'spare load']].filter(([n]) => n > 0).map(([n, w]) => `${n} ${w}${n === 1 ? '' : 's'}`);
  const yes = await confirmDialog('Add your existing data to this account?', `This browser already holds Freight Signal data from before accounts existed (${parts.join(', ') || 'settings only'}). Add it to the account you just signed in with? It will then be saved to the cloud and follow you to other computers. Only say yes if this data is yours.`, 'Add it to my account');
  cloud.markLegacyHandled();
  if (yes) await cloud.importLegacy();
}

async function boot() {
  const zipFetcher = async () => {
    // Single-file build: the ZIP Map is embedded (gzip + base64) so the page works when opened straight from disk.
    if (typeof globalThis.__FS_EMBEDDED_ZIP === 'string') {
      const bin = Uint8Array.from(atob(globalThis.__FS_EMBEDDED_ZIP), (c) => c.charCodeAt(0));
      const text = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
      return { text, source: 'embedded uszips.csv' };
    }
    const r = await fetch('data/uszips.csv'); if (!r.ok) throw new Error('HTTP ' + r.status);
    return { text: await r.text(), source: 'bundled data/uszips.csv' };
  };
  const cloudOn = cloud.enabled();
  if (!cloudOn) {
    // Local accounts: several people can each have an account on this computer; each gets their own on-device database.
    if (!local.restoreSession()) await showCloudGate({ local: true });
    try { await local.activate(); }
    catch (e) { console.error(e); view.replaceChildren(h('div', { class: 'banner err' }, 'Storage could not be opened: ' + (e.message || e) + '. Freight Signal needs IndexedDB (not available in some private/guest windows). Use a normal Chrome or Edge profile.')); return; }
  }
  if (cloudOn) {
    // Cloud accounts: sign in first (the saved sign-in needs no network), then open THIS person's copy of the data.
    if (!cloud.restoreSession()) await showCloudGate();
    try {
      await cloud.activate();
      const { fresh } = await cloud.initialSync();
      if (fresh && !cloud.legacyHandled()) await offerLegacyImport();
    } catch (e) {
      console.error(e);
      if (e.code === 'auth') { await cloud.dropSession(); location.reload(); return; }
      view.replaceChildren(h('div', { class: 'banner err' }, 'Your workspace could not be loaded: ' + (e.message || e)),
        h('p', null, h('button', { class: 'btn primary', type: 'button', onclick: () => location.reload() }, 'Try again'), ' ',
          h('button', { class: 'btn', type: 'button', onclick: async () => { await cloud.dropSession(); location.reload(); } }, 'Sign out')));
      return;
    }
  }
  try { await loadAll(zipFetcher); }
  catch (e) {
    console.error(e);
    view.replaceChildren(h('div', { class: 'banner err' }, 'Storage could not be opened: ' + (e.message || e) + '. Freight Signal needs IndexedDB (not available in some private/guest windows). Use a normal Chrome or Edge profile.'));
    return;
  }
  // JARVIS loads a hidden copy (?jarvis=1) when no Freight Signal tab is open: it only answers commands, with no tour, timers or pages.
  if (window.top !== window && new URLSearchParams(location.search).has('jarvis')) {
    startJarvisBridge({ headless: true });
    if (cloudOn) cloud.start();
    return;
  }
  // The stored appearance wins over the localStorage mirror used for the flash-free first paint.
  syncFromStore(state.settings.appearance);
  // First visit: ask for an e-mail and a password. Later visits: sign in. (Skipped when the person chose "Skip for now".)
  document.getElementById('signoutbtn').addEventListener('click', async () => {
    if (!cloudOn) { local.signOut(); location.reload(); return; }
    toast('Saving your changes, then signing out…', 'info', 6000);
    try { await cloud.signOut(); } catch (e) { console.error(e); await cloud.dropSession(); }
    location.reload();
  });
  document.getElementById('themebtn').addEventListener('click', () => { toggleMode(); });
  onAppearance(() => renderChrome());
  document.getElementById('navtoggle').addEventListener('click', () => document.getElementById('app').classList.toggle('nav-open'));
  document.getElementById('navscrim').addEventListener('click', () => document.getElementById('app').classList.remove('nav-open'));
  const startPage = (state.settings.profile || {}).startPage;
  if (!location.hash && startPage && startPage !== 'home' && TABS.some(t => t.id === startPage)) location.hash = '#/' + startPage;
  window.addEventListener('hashchange', render);
  net.onNet(() => render());
  document.getElementById('sharetruck')?.addEventListener('click', () => openPublish());
  subscribe(() => { syncFromStore(state.settings.appearance); scheduleRender(); });
  initShortcuts();
  await render();
  // The weekly cover count resets at 12:00 AM Monday (the moment Sunday ends). Re-draw exactly then, even if the app was left open all weekend.
  const rollover = () => { const ms = Math.max(1000, nextWeekStart(new Date()).getTime() - Date.now() + 2000); setTimeout(() => { renderPace(); render(); rollover(); }, Math.min(ms, 2 ** 31 - 1)); };
  rollover();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { renderPace(); render(); } });   // a laptop that slept through the rollover catches up on wake
  state.hooks.onWeeklyGoal = (g) => celebrate(g);
  state.hooks.teamTrucks = () => (net.joined() ? net.resolvedTrucks() : []);
  state.hooks.askTeam = (members, o) => net.askForHelp(members, o);
  state.hooks.teamLane = (load) => {
    if (!net.joined()) return null;
    const o = marketKey(load.originCity, load.originState), d = marketKey(load.destCity, load.destState);
    const s = net.laneSummaries().find(x => x.o === o && x.d === d); if (!s) return null;
    return { n: s.coverN, median: s.lastCover ? s.lastCover.rate : 0, carriers: s.responsive || [], summary: s };
  };
  state.hooks.onMatches = (r) => { const t = r.newTrucks[0]; if (t && t.truck) toast(`New truck ${t.truck.carrierName ? t.truck.carrierName + ' ' : ''}in ${t.truck.oCity || t.truck.oState} fits ${t.loads.length} open load${t.loads.length === 1 ? '' : 's'}. See Cover Desk.`, 'ok', 8000); };
  if (cloudOn) {
    const NAMES = { postings: 'loads', carriers: 'carriers', inquiries: 'the inquiry log', outreach: 'outreach history', spares: 'spare loads', drafts: 'drafts', kv: 'settings', customers: 'customers', coverLog: 'the cover log', history: 'e-mail history', assignments: 'primary carriers', approaches: 'what worked on hard loads' };
    const list = (ss) => ss.map(s => NAMES[s] || s).join(', ');
    cloud.setHooks({
      onRemoteChange: async (stores) => { await reloadStores(); toast('Updated from your other device: ' + list(stores) + '.', 'info', 6000); },
      onConflict: (stores) => toast('Another device saved changes to ' + list(stores) + ' while you were editing here. This device\'s version was kept.', 'warn', 12000),
      onAuthLost: () => { toast('Your sign-in has expired. Please sign in again.', 'err', 6000); setTimeout(async () => { await cloud.dropSession(); location.reload(); }, 2500); },
    });
    cloud.onStatus(renderSync);
    cloud.start();
  }
  net.init().catch((e) => console.warn('Team network unavailable:', e));
  setTimeout(maybeStartTour, 350);                        // first login only: the 60-second guided tour
  onBridge(() => { if (current && (current.id === 'system' || current.id === 'drafts')) render(); });
  initBridge();
  // JARVIS shows you what it did: the right page, broker tab or load.
  startJarvisBridge({ ui: jarvisUi });
  startWeather();
  // Housekeeping: retire loads past pickup, refresh the time-based flags and the pace tracker.
  const tick = async () => { try { const n = await actions.expireDue(); if (n) toast(`${n} load${n === 1 ? '' : 's'} past pickup moved to the Cover Log (Expired). You can restore them there.`, 'info', 8000); } catch (e) { console.error(e); } };
  tick();
  // v24: a reshuffle must reach the person wherever they are in the app, not only on the board. Count the rounds before and after each tick and say so.
  const roundsNow = () => state.autoRescues.reduce((n, r) => n + (r.reshuffles || 0), 0);
  let ticking = false;
  const rescueTick = (reason = 'tick') => {
    if (ticking) return Promise.resolve(); ticking = true; const before = roundsNow();
    return actions.runMatching().then(() => actions.tickAutoRescue({ reason })).then((n) => {
      const d = roundsNow() - before;
      if (d > 0) toast('Auto Rescue reshuffled the cities and states on ' + d + ' load' + (d === 1 ? '' : 's') + '. Download the DAT CSV and upload it so the new postings go live.', 'info', 12000);
      if (n && current && ['board', 'coverdesk', 'drafts'].includes(current.id)) render();
    }).catch((e) => console.error(e)).finally(() => { ticking = false; });
  };
  mountOwen();
  setTimeout(rescueTick, 4000);
  let beat = 0;
  // browsers slow timers in background tabs and stop them while a laptop sleeps: catch up the moment the person is back
  document.addEventListener('visibilitychange', () => { if (!document.hidden) rescueTick('tab visible'); });
  window.addEventListener('focus', () => rescueTick('focus'));
  window.addEventListener('online', () => rescueTick('online'));
  setInterval(() => { renderPace(); rescueTick(); if (++beat % 5 === 0 && !document.hidden) { tick().then(() => render()); } }, 60000);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

/* ------------------------------------------------------------------------------------------------------------
 * What JARVIS can do on screen. Each function does what you would do with the mouse: open a page, scroll, press a
 * button, change the look. Destructive buttons (delete, remove, reset, sign out, send) are never pressed from here;
 * JARVIS has its own questions and Undo for those.
 * ------------------------------------------------------------------------------------------------------------ */
const jnorm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9$ ]+/g, ' ').replace(/\s+/g, ' ').trim();
const jwait = (ms) => new Promise(r => setTimeout(r, ms));
const jvisible = (el) => !!(el.offsetParent || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden';
const JBLOCK = /\b(?:delete|remove|trash|wipe|erase|reset|sign ?out|log ?out|clear all|discard|send)\b/i;
const JCLICK = 'button, a[href], summary, [role="tab"], [role="menuitem"], [data-act]';

/** "sakura" -> the one list entry it means. { ok } | { many: [...] } | { none: true } */
function jpick(list, query, label = (x) => x.label) {
  const n = jnorm(query); if (!n) return { none: true };
  const rows = list.map(x => ({ x, id: jnorm(x.id), label: jnorm(label(x)) }));
  let hit = rows.filter(r => r.id === n || r.label === n);
  if (!hit.length) hit = rows.filter(r => r.label.startsWith(n) || r.id.startsWith(n));
  if (!hit.length) hit = rows.filter(r => r.label.includes(n) || n.includes(r.label) && r.label.length > 3);
  if (hit.length === 1) return { ok: hit[0].x };
  return hit.length ? { many: hit.map(r => r.x) } : { none: true };
}

// Words people say for the things on screen -> words the screen uses.
const JSYN = [[/\bgoogle maps?\b|\bmaps near\b|\bcompanies near\b|\btruck companies\b/, 'truck companies near the pickup google maps'], [/^(?:the )?map$|\bopen (?:the )?map\b|\blane map\b/, 'open map lane pickup drop and route'],
  [/\broute\b|\bmiles\b|\bdirections\b/, 'route and miles'], [/\bweather\b/, 'weather at the pickup'], [/\bfmcsa\b|\bsafer\b|\bcheck a carrier\b/, 'check a carrier on fmcsa safer'],
  [/\bdat\b.*\btrucks?\b|\bfind trucks on dat\b/, 'dat find trucks'], [/\bask (?:the )?team\b/, 'ask the team for help'], [/\bteam trucks\b/, 'team trucks near the pickup'], [/\btruck ?smarter\b|\btrucker path\b|\bother boards?\b/, 'post to trucksmarter trucker path'],
  [/\bcall list\b|\bphone list\b/, 'call list'], [/\btruck check\b|\bwho has a truck\b/, 'truck check']];
const jsyn = (q) => { const n = jnorm(q); for (const [re, to] of JSYN) if (re.test(n)) return to; return n; };
const jtoks = (s) => jnorm(s).split(' ').filter(w => w && !['the', 'a', 'an', 'to', 'of', 'for', 'on', 'in', 'and', 'this', 'that', 'my', 'button', 'tab', 'link', 'menu', 'option'].includes(w));
const jsim = (a, b) => { // 0..1 for two words, forgiving of a letter or two
  if (a === b) return 1; if (a.length < 4 || b.length < 4) return 0;
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return 1 - d[m][n] / Math.max(m, n);
};

function jcontrols(scope, { act, text }) {
  const want = jnorm(text), wantAlt = jnorm(jsyn(text)), wt = jtoks(wantAlt), out = [];
  for (const el of scope.querySelectorAll(JCLICK)) {
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    const label = jnorm(el.getAttribute('aria-label') || el.textContent || '') || jnorm(el.title);
    const title = jnorm(el.title);
    let score = 0;
    if (act) score = el.getAttribute('data-act') === act ? 4 : 0;
    else if (want) {
      score = label === want ? 6 : label === wantAlt ? 5.5 : label.startsWith(want) || label.startsWith(wantAlt) ? 5 : (` ${label} `).includes(` ${want} `) ? 4 : (label.includes(want) || title.includes(want)) ? 3 : 0;
      if (!score && wt.length) {
        // every word you said is on the button (or sounds like a word on it): "google maps" -> "Truck companies near the pickup (Google Maps)"
        const lt = jtoks(`${label} ${title}`);
        const hits = wt.filter(w => lt.some(l => l === w || (w.length > 3 && jsim(w, l) >= .75))).length;
        if (hits === wt.length) score = 2.5; else if (wt.length > 1 && hits / wt.length >= .75) score = 1.5;
      }
    }
    if (score) out.push({ el, label, score });
  }
  const top = Math.max(0, ...out.map(o => o.score));
  return out.filter(o => o.score === top);
}
/** What a menu holds: the words on each of its items. */
const jitems = (menu) => [...menu.querySelectorAll('.menu-item, [role="menuitem"], button:not(summary)')].map(el => (el.textContent || '').trim().replace(/\s+/g, ' ')).filter(Boolean);

const jarvisUi = {
  page: () => (current && current.id) || '',
  notice: (text) => toast('JARVIS: ' + text, 'ok', 6000),

  /** Go to a page, a broker tab, or one load. */
  async show({ page = 'board', id, broker } = {}) {
    if (page === 'board') return board.showBoard({ id, broker });
    if (TABS.some(t => t.id === page)) location.hash = '#/' + page;
  },

  /** The board's search box, "Show" filter, sort order, broker tab and fold state. */
  async view(args = {}) { await board.setView(args); await jwait(120); return { ok: true }; },

  /** Scroll the page: to 'top' / 'bottom', or dir 'up' / 'down' by `pages` screens, or to the first heading or card that says `text`. */
  async scroll({ to, dir, pages = 0.8, text } = {}) {
    const box = document.getElementById('view');
    if (!box) return { ok: false, error: 'There is nothing to scroll.' };
    if (text) {
      const n = jnorm(text);
      const el = [...box.querySelectorAll('h1, h2, h3, h4, summary, .lanebox, .panel, label')].find(x => jnorm(x.textContent).includes(n));
      if (!el) return { ok: false, error: `I don't see “${text}” on this page.` };
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return { ok: true };
    }
    if (to === 'top') box.scrollTo({ top: 0, behavior: 'smooth' });
    else if (to === 'bottom') box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
    else box.scrollBy({ top: (dir === 'up' ? -1 : 1) * Math.round(box.clientHeight * pages), behavior: 'smooth' });
    return { ok: true };
  },

  /** Press a button, tab or menu item by its words (or its data-act), on the whole page or inside one load (`id` of a posting, or `key` of its card). */
  async click({ text, act, key, id } = {}) {
    if (JBLOCK.test(text || '')) return { ok: false, error: 'I never press delete, remove, reset, sign-out or send buttons myself. Say what you want and I will ask first, or press it yourself.' };
    const k = key || (id ? board.boxKeyFor(id) : '');
    let scope = (k && document.querySelector(`[data-key="${CSS.escape(k)}"]`)) || null;
    if (!scope && k) { await board.showBoard({ id }); await jwait(250); scope = document.querySelector(`[data-key="${CSS.escape(k)}"]`); }
    scope = scope || document;
    let found = jcontrols(scope, { act, text }).filter(f => !JBLOCK.test(f.label));
    let opened = null;
    const visibleOnly = (list) => list.filter(f => jvisible(f.el));
    if (!visibleOnly(found).length) {
      // Menu items live inside closed menus: open them one at a time, look, and close the ones that don't have it.
      for (const d of scope.querySelectorAll('details.menu:not([open])')) {
        d.open = true;
        const f2 = jcontrols(d, { act, text }).filter(f => !JBLOCK.test(f.label));
        if (f2.length) { found = f2; opened = d; break; }
        d.open = false;
      }
    }
    if (!opened) found = visibleOnly(found);
    if (!found.length && scope !== document) {
      // the card may be folded: open it and look once more
      scope.querySelectorAll('details:not([open]):not(.menu)').forEach(d => { d.open = true; });
      await jwait(120);
      found = visibleOnly(jcontrols(scope, { act, text }).filter(f => !JBLOCK.test(f.label)));
    }
    if (!found.length) {
      const have = [...new Set([...scope.querySelectorAll(JCLICK)].filter(jvisible).map(el => jnorm(el.getAttribute('aria-label') || el.textContent)).filter(x => x && x.length < 48))].slice(0, 16);
      return { ok: false, error: `I don't see a “${text || act}” button${scope === document ? ' on this page' : ' on that load'}.`, options: have };
    }
    const target = found[0];
    target.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    target.el.click();
    await jwait(180);
    const menu = target.el.matches('summary') ? target.el.closest('details') : null;
    const items = menu && menu.open ? jitems(menu) : [];
    return { ok: true, clicked: (target.el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60) || target.label, label: target.label, others: found.length - 1, items };
  },

  /** List what is clickable: the choices inside a named menu or dropdown, or everything on the page or load. */
  async controls({ text, id, key } = {}) {
    const k = key || (id ? board.boxKeyFor(id) : '');
    const scope = (k && document.querySelector(`[data-key="${CSS.escape(k)}"]`)) || document;
    if (text) {
      // a <select> by its label?
      const n = jnorm(text);
      const sel = [...scope.querySelectorAll('select')].find(el => jvisible(el) && jnorm([el.getAttribute('aria-label'), el.title, el.closest('label')?.textContent, el.parentElement?.querySelector('span')?.textContent].filter(Boolean).join(' ')).includes(n));
      if (sel) return { ok: true, name: text, items: [...sel.options].map(o => o.textContent.trim()).filter(Boolean) };
      // a menu by its name ("find trucks"): open it, read it, put it back
      for (const d of scope.querySelectorAll('details.menu')) {
        const sum = d.querySelector('summary'), label = jnorm((sum.getAttribute('aria-label') || '') + ' ' + sum.textContent + ' ' + (sum.title || ''));
        if (jcontrols(d, { text }).some(f => f.el === sum) || label.includes(n)) { const was = d.open; d.open = true; const items = jitems(d); d.open = was; if (items.length) return { ok: true, name: (sum.textContent || text).trim(), items }; }
      }
    }
    const items = [...new Set([...scope.querySelectorAll(JCLICK)].filter(jvisible).map(el => (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ')).filter(x => x && x.length < 60))];
    return items.length ? { ok: true, name: '', items: items.slice(0, 40) } : { ok: false, error: `I don't see “${text}” here.`, options: [] };
  },

  /** Pick a value in a dropdown found by its label ("equipment", "broker", "show"). Optionally inside one load. */
  async choose({ label, value, key, id } = {}) {
    const k = key || (id ? board.boxKeyFor(id) : '');
    const scope = (k && document.querySelector(`[data-key="${CSS.escape(k)}"]`)) || document;
    const n = jnorm(label);
    const sels = [...scope.querySelectorAll('select')].filter(el => jvisible(el) && !el.disabled);
    const tag = (el) => jnorm([el.getAttribute('aria-label'), el.title, el.closest('label')?.textContent, el.parentElement?.querySelector('span')?.textContent, el.name, el.id].filter(Boolean).join(' '));
    let list = n ? sels.filter(el => tag(el).includes(n)) : sels;
    if (!list.length) list = sels.filter(el => [...el.options].some(o => jnorm(o.textContent).includes(jnorm(value))));
    if (!list.length) return { ok: false, error: `I don't see a dropdown called “${label}”.`, options: sels.map(el => tag(el).slice(0, 40)).filter(Boolean).slice(0, 10) };
    const v = jnorm(value), wt = jtoks(v);
    for (const el of list) {
      const opts = [...el.options].map(o => ({ o, t: jnorm(o.textContent), val: jnorm(o.value) }));
      let hit = opts.filter(x => x.t === v || x.val === v);
      if (!hit.length) hit = opts.filter(x => x.t.startsWith(v) || (` ${x.t} `).includes(` ${v} `));
      if (!hit.length) hit = opts.filter(x => x.t.includes(v) || (v.length > 3 && v.includes(x.t) && x.t.length > 2));
      if (!hit.length && wt.length) hit = opts.filter(x => wt.every(w => jtoks(x.t).some(l => l === w || jsim(w, l) >= .8)));
      if (hit.length) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el.value = hit[0].o.value;
        el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
        await jwait(120);
        return { ok: true, label: tag(el).slice(0, 40) || label, chose: hit[0].o.textContent.trim() };
      }
    }
    return { ok: false, error: `“${label}” has no choice called “${value}”.`, options: [...list[0].options].map(o => o.textContent.trim()).filter(Boolean).slice(0, 14) };
  },

  /** Type into a box found by its label, placeholder or hint. Never a password box. */
  async fill({ label, value, key, id } = {}) {
    const k = key || (id ? board.boxKeyFor(id) : '');
    const scope = (k && document.querySelector(`[data-key="${CSS.escape(k)}"]`)) || document;
    const n = jnorm(label);
    const fields = [...scope.querySelectorAll('input, textarea, select')].filter(el => jvisible(el) && el.type !== 'password' && el.type !== 'hidden' && el.type !== 'file' && !el.disabled);
    const text = (el) => jnorm([el.getAttribute('aria-label'), el.placeholder, el.title, el.closest('label')?.textContent, el.parentElement?.querySelector('span')?.textContent].filter(Boolean).join(' '));
    const el = fields.find(f => text(f).includes(n));
    if (!el) return { ok: false, error: `I don't see a box called “${label}” on this page.` };
    if (el.tagName === 'SELECT') {
      const opt = [...el.options].find(o => jnorm(o.textContent).includes(jnorm(value)) || jnorm(o.value) === jnorm(value));
      if (!opt) return { ok: false, error: `“${label}” has no choice called “${value}”.` };
      el.value = opt.value;
    } else el.value = String(value ?? '');
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  },

  /** Type a lane or load into the board's paste box so you can watch it get read (nothing is added yet). */
  async typeLoad({ text = '', clear = false } = {}) {
    if (location.hash !== '#/board') { await board.showBoard(); await jwait(350); }
    const ta = document.querySelector('textarea.pastebox');
    if (!ta) return { ok: false, error: 'I can’t find the paste box.' };
    ta.value = clear ? '' : String(text);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    if (!clear) { ta.scrollIntoView({ block: 'center', behavior: 'smooth' }); ta.focus({ preventScroll: true }); }
    return { ok: true };
  },

  /** Light / dark, skin, accent, background, animation, sidebar, text size, font and the profile picture ("icon"). */
  async appearance(p = {}) {
    const patch = {}, said = [], bad = [];
    const choose = (key, list, q, name, label) => {
      const r = jpick(list, q, label);
      if (r.ok) { patch[key] = r.ok.id; said.push(`${name} ${r.ok.label || r.ok.id}`); }
      else bad.push(r.many ? `“${q}” could be ${r.many.slice(0, 4).map(x => x.label || x.id).join(', ')}` : `I don't have a ${name} called “${q}”`);
    };
    if (p.mode === 'toggle') { toggleMode(); said.push(resolvedMode() + ' mode'); }
    else if (['dark', 'light', 'auto'].includes(p.mode)) { patch.mode = p.mode; said.push(p.mode + ' mode'); }
    if (p.skin) choose('skin', SKINS, p.skin, 'theme');
    if (p.accent) { if (/^(?:auto|default|none)$/i.test(p.accent)) { patch.accent = 'auto'; said.push('the theme’s own accent'); } else choose('accent', ACCENTS, p.accent, 'accent colour'); }
    if (p.bg) { if (/^(?:none|off|clean|plain|no background|blank)$/i.test(p.bg)) { patch.bg = 'plain'; said.push('a clean background'); } else choose('bg', BACKGROUNDS.filter(b => b.id !== 'image' && b.id !== 'gradient'), p.bg, 'background'); }
    if (p.bgDim !== undefined) patch.dim = Math.max(0, Math.min(85, Number(p.bgDim) || 0));
    if (typeof p.motion === 'boolean') { patch.motion = p.motion; said.push(p.motion ? 'animation on' : 'animation off'); }
    if (p.sidebar === 'full' || p.sidebar === 'compact') { patch.sidebar = p.sidebar; said.push(p.sidebar + ' sidebar'); }
    if (p.size) choose('size', SIZES.map(([id, label]) => ({ id, label })), p.size, 'text size');
    if (p.font) choose('font', FONTS.map(([id, label]) => ({ id, label })), p.font, 'font');
    if (Object.keys(patch).length) setAppearance(patch);
    if (p.pic !== undefined) {
      const none = /^(?:none|initials?|letter|default|my initials?)$/i.test(String(p.pic).trim()) || p.pic === '';
      const r = none ? { ok: { id: '', label: 'your initials' } } : jpick(PIECES, p.pic);
      if (r.ok) { await actions.savePrefs({ profile: { ...(state.settings.profile || {}), pic: r.ok.id } }); renderChrome(); said.push('profile picture ' + (r.ok.label || r.ok.id)); }
      else bad.push(r.many ? `“${p.pic}” could be ${r.many.map(x => x.label).join(', ')}` : `I don't have a picture called “${p.pic}”. The choices are ${PIECES.map(x => x.label).join(', ')}.`);
    }
    if (!said.length && bad.length) return { ok: false, error: bad[0] + '.' };
    return { ok: true, said, note: bad.join('. ') };
  },
};

window.addEventListener('error', (e) => toast('Unexpected error: ' + e.message, 'err', 8000));
window.addEventListener('unhandledrejection', (e) => toast('Unexpected error: ' + (e.reason && e.reason.message || e.reason), 'err', 8000));
boot();
