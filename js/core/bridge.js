// Outlook bridge file formats. Pure functions (no DOM / no File System Access) so they can be unit-tested in Node.
//
// WHY A BRIDGE: Freight Signal keeps its data in the browser (IndexedDB), which Outlook VBA cannot see. The app therefore
// writes small, plain-text, tab-separated files into ONE folder you choose (default suggestion: Documents\FreightSignal),
// and the Outlook macro reads / appends to the same folder with ordinary VBA file I/O (no Excel, no ADODB, no COM add-ins).
//
//   freight-signal-postings.tsv        app  -> Outlook   every posting Outlook may match a carrier e-mail against
//   freight-signal-config.tsv          app  -> Outlook   rate window, rate proximity, blocklist (never committed to the repo)
//   freight-signal-inquiries.tsv       Outlook -> app    append-only event log (one line per Outlook action)
//   freight-signal-outlook-status.txt  Outlook -> app    heartbeat so the app can show "Outlook connected"
//
// All files are ASCII only (VBA's native file I/O is ANSI, so anything else would be corrupted).
// Tabs / newlines inside a field are escaped as \t and \n, backslash as \\ (the macro reverses this).

import { templatesOf } from './ladder.js';
import { RULES } from './carrierreply.js';
import { sendModeOf } from './sendpolicy.js';

export const BRIDGE_VERSION = 'v1';
export const FILES = {
  postings: 'freight-signal-postings.tsv',
  config: 'freight-signal-config.tsv',
  inquiries: 'freight-signal-inquiries.tsv',
  status: 'freight-signal-outlook-status.txt',
  outbox: 'freight-signal-outbox.tsv',            // app -> Outlook: drafts to create in the Outlook Drafts folder
  draftsDone: 'freight-signal-drafts-done.tsv',    // Outlook -> app: which of those drafts were created (or failed)
  emails: 'freight-signal-emails.tsv',             // Outlook -> app (v8): the e-mail text and the reply, for Cover Desk
};
export const POSTING_COLS = ['PostingId', 'Row', 'GroupId', 'Variant', 'OriginCity', 'OriginState', 'OriginZip', 'DestCity', 'DestState', 'DestZip',
  'Equipment', 'PickupDate', 'Weight', 'DatRate', 'TargetRate', 'Priority', 'Status', 'Outreach', 'InquiryCount', 'Details', 'Notes', 'Broker', 'Contact', 'TargetConfirmed'];
export const INQUIRY_COLS = ['ConversationId', 'Timestamp', 'SenderEmail', 'Subject', 'PostingId', 'PostingRow', 'Stage', 'CarrierRate', 'TargetRate', 'Action', 'Flag', 'EventCount'];
/** v6 macro appends these after the 12 core columns. Older (12-column) lines still parse. */
export const INQUIRY_EXTRA_COLS = ['Intent', 'OurRate', 'LadderStage', 'Sent', 'Mode', 'Why', 'Fresh', 'Reply'];   // v7 macro adds Mode (auto|draft|shadow|review), Why (held reasons), Fresh (carrier words), Reply (the reply text)

/** ASCII-safe single field: accents folded, other non-ASCII dropped, control chars escaped. */
export function encodeField(v) {
  let s = String(v ?? '');
  s = s.normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/ /g, ' ');
  s = s.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\r\n|\r|\n/g, '\\n');
  return s.replace(/[^\x20-\x7e]/g, '');
}

export function decodeField(s) {
  let out = ''; const t = String(s ?? '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '\\' && i + 1 < t.length) { const n = t[++i]; out += n === 't' ? '\t' : n === 'n' ? '\n' : n; } else out += c;
  }
  return out;
}

const line = (cells) => cells.map(encodeField).join('\t');

/** Postings feed. `now` only goes in the header line. */
export function postingsFile(postings, now = new Date()) {
  const rows = postings
    .filter(p => String(p.status ?? 'Active').toLowerCase() !== 'covered')
    .map((p) => line([p.id, postings.indexOf(p) + 2, p.groupId, p.variant, p.originCity, p.originState, p.originZip, p.destCity, p.destState, p.destZip,
      p.equip, p.pickupEarliest, p.weight, p.datRate, p.targetRate, p.priority, p.status || 'Active', p.outreach, p.inquiryCount, p.details, p.notes, p.broker || '', p.contact || '', p.targetSource === 'suggested' ? 0 : 1]));
  return ['#FREIGHT-SIGNAL-BRIDGE', BRIDGE_VERSION, now.toISOString(), rows.length].join('\t') + '\r\n'
    + POSTING_COLS.join('\t') + '\r\n' + rows.join('\r\n') + (rows.length ? '\r\n' : '');
}

/** Same content as postingsFile but without the timestamp: used to decide whether anything actually changed. */
export const postingsFingerprint = (postings) => postingsFile(postings, new Date(0));

export function configFile(settings) {
  const t = templatesOf(settings);
  const out = [
    ['rateProximity', settings.rateProximity], ['minRate', settings.minReasonableRate], ['maxRate', settings.maxReasonableRate],
    ['recogniseCommaRates', settings.recogniseCommaRates ? 1 : 0],
    // v5: percent ladder + the wording for each rung ({rate} {target} {split} {pct} are filled in by the macro)
    ['bookPct', settings.ladderBookPct], ['splitPct', settings.ladderSplitPct], ['ladderRound', settings.ladderRound],
    ['tplBook', t.book], ['tplSplit', t.split], ['tplTarget', t.target],
    // v6: wording for the non-ladder replies + the two send switches (default 0 = drafts only) + the safety cap
    ['tplAskRate', t.askRate], ['tplAvailable', t.available], ['tplAvailableLead', t.availableLead], ['tplNeedRate', t.needRate], ['tplNeedRateEta', t.needRateEta], ['tplAgreed', t.agreed],
    // v16: safe-send policy (the macro applies the same gates as js/core/sendpolicy.js) + wording for the new replies
    ['sendMode', sendModeOf(settings)], ['sendMaxPerConversation', settings.sendMaxPerConversation ?? 3], ['sendMaxPerDay', settings.sendMaxPerDay ?? 60], ['sendDelayMinutes', settings.sendDelayMinutes ?? 3],
    ['sendMinLaneScore', settings.sendMinLaneScore ?? 220], ['sendWorkHoursOnly', settings.sendWorkHoursOnly ? 1 : 0], ['sendWorkStart', settings.sendWorkStart ?? 7], ['sendWorkEnd', settings.sendWorkEnd ?? 19],
    ['sendMaxChars', settings.sendMaxChars ?? 600], ['sendDuplicateMinutes', settings.sendDuplicateMinutes ?? 120],
    ['tplDetails', t.details], ['tplPushback', t.pushback], ['tplWantsCall', t.wantsCall], ['tplConfirmRate', t.confirmRate], ['tplHolding', t.holding], ['tplOtherLoads', t.otherLoads], ['tplGeneric', t.generic],
    ['autoSendInbound', settings.autoSendInbound ? 1 : 0], ['autoSendOutbound', settings.autoSendOutbound ? 1 : 0], ['maxAutoSendsPerHour', settings.maxAutoSendsPerHour || 20],
  ];
  // the carrier-reply rules are shared with the app (js/core/carrierreply.js) so the macro reads e-mail exactly as the app does
  for (const [name, v] of Object.entries(RULES)) (Array.isArray(v) ? v : [v]).forEach((src, i) => out.push(['rule', name, i, src]));
  for (const b of settings.inboundBlocklist || []) out.push(['inboundBlock', b]);
  return ['#FREIGHT-SIGNAL-CONFIG', BRIDGE_VERSION].join('\t') + '\r\n' + out.map(line).join('\r\n') + '\r\n';
}

/** Header + (no events yet). Outlook appends below this. */
export const inquiriesHeader = () => INQUIRY_COLS.join('\t') + '\r\n';

const num = (v) => { const n = Number(String(v ?? '').replace(/[$,]/g, '')); return Number.isFinite(n) ? n : 0; };

/**
 * Fold the append-only Outlook event log into one record per conversation: first line gives dateCounted,
 * the LAST line wins for everything else. Malformed / partial lines (e.g. Outlook mid-write) are skipped.
 */
export function foldInquiryEvents(text) {
  const byId = new Map();
  const lines = String(text ?? '').split(/\r?\n/);
  for (const ln of lines) {
    if (!ln || ln.startsWith('ConversationId') || ln.startsWith('#')) continue;
    const c = ln.split('\t');
    if (c.length < INQUIRY_COLS.length || !c[0].trim()) continue;
    const r = Object.fromEntries([...INQUIRY_COLS, ...INQUIRY_EXTRA_COLS].map((k, i) => [k, decodeField(c[i] ?? '')]));
    const prev = byId.get(r.ConversationId);
    byId.set(r.ConversationId, { ...r, firstTimestamp: prev ? prev.firstTimestamp : r.Timestamp });
  }
  return [...byId.values()].map(r => ({
    conversationId: r.ConversationId, dateCounted: toIso(r.firstTimestamp), lastEventAt: toIso(r.Timestamp), senderEmail: r.SenderEmail, subject: r.Subject,
    postingId: r.PostingId, postingRow: num(r.PostingRow), stage: String(r.Stage).toUpperCase(), lastCarrierRate: r.CarrierRate === '' ? '' : num(r.CarrierRate),
    targetRate: num(r.TargetRate), lastAction: r.Action, flag: r.Flag, eventCount: num(r.EventCount) || 1,
    intent: r.Intent || '', ourRate: r.OurRate === '' || r.OurRate == null ? '' : num(r.OurRate), ladderStage: r.LadderStage || '', sent: String(r.Sent || '').toUpperCase() === 'SENT', mode: r.Mode || '', why: r.Why || '', fresh: r.Fresh || '', reply: r.Reply || '',
  }));
}

/**
 * EVERY line of the event log (not folded) as processing-ledger entries, so what the Outlook macro did while the app was closed is visible
 * in the Cover Desk: which replies it sent by itself, which it only drafted, and which it held for you (with its reasons).
 */
const EMAIL_COLS = ['ConversationId', 'Timestamp', 'SenderEmail', 'Subject', 'Mode', 'Why', 'Intent', 'Standalone', 'Body', 'Reply'];

/** v8 macro: one line per judged e-mail. "Standalone" lines (ignored / not matched / failed) have no line in the event log. */
export function parseEmailLines(text) {
  const out = [];
  for (const ln of String(text ?? '').split(/\r?\n/)) {
    if (!ln || ln.startsWith('ConversationId') || ln.startsWith('#')) continue;
    const c = ln.split('\t'); if (c.length < EMAIL_COLS.length || !c[0].trim()) continue;   // a half-written line is read next time
    out.push(Object.fromEntries(EMAIL_COLS.map((k, i) => [k, decodeField(c[i] ?? '')])));
  }
  return out;
}

export function ledgerFromEventLines(text, emailsText = '') {
  const out = [];
  const emails = parseEmailLines(emailsText);
  const keyOf = (r) => r.ConversationId + '|' + r.Timestamp;
  const textFor = new Map(emails.filter(m => m.Standalone !== '1').map(m => [keyOf(m), m]));
  for (const m of emails) {
    if (m.Standalone !== '1') continue;
    const status = m.Mode === 'ignored' ? 'ignored' : 'review';
    out.push({
      id: 'em:' + keyOf(m) + '|' + m.SenderEmail, at: Date.parse(toIso(m.Timestamp)) || Date.now(), from: m.SenderEmail, subject: m.Subject, convId: m.ConversationId, inquiryId: '',
      intent: m.Intent || '', action: m.Why, kind: '', flag: m.Mode === 'failed' ? 'DRAFT FAILED' : '', reason: m.Why, fresh: '', body: m.Body, rate: 0, rateConfidence: '',
      draftText: '', suggestText: '', draftTo: m.SenderEmail, draftSubject: 'RE: ' + m.Subject, status, would: false,
      holdReasons: [], verdict: '', resolved: status !== 'review', truckLead: false, mc: '', fromOutlook: true,
    });
  }
  for (const ln of String(text ?? '').split(/\r?\n/)) {
    if (!ln || ln.startsWith('ConversationId') || ln.startsWith('#')) continue;
    const c = ln.split('\t'); if (c.length < INQUIRY_COLS.length || !c[0].trim()) continue;
    const r = Object.fromEntries([...INQUIRY_COLS, ...INQUIRY_EXTRA_COLS].map((k, i) => [k, decodeField(c[i] ?? '')]));
    const mode = String(r.Mode || '').toLowerCase();
    const status = mode === 'auto' ? 'auto' : mode === 'shadow' ? 'shadow' : mode === 'draft' ? 'drafted' : mode === 'ignored' ? 'ignored' : 'review';
    out.push({
      id: 'ev:' + r.ConversationId + '|' + r.Timestamp, at: Date.parse(toIso(r.Timestamp)) || Date.now(), from: r.SenderEmail, subject: r.Subject, convId: r.ConversationId, inquiryId: '',
      intent: r.Intent || '', action: r.Action, kind: '', flag: r.Flag, reason: r.Action, fresh: r.Fresh || '', rate: num(r.CarrierRate) || 0, rateConfidence: '',
      body: textFor.get(keyOf(r))?.Body || '', draftText: textFor.get(keyOf(r))?.Reply || r.Reply || '', suggestText: '', draftTo: r.SenderEmail, draftSubject: 'RE: ' + r.Subject, status, would: status === 'shadow' || status === 'auto',
      holdReasons: r.Why ? String(r.Why).split(' | ') : [], verdict: '', resolved: status !== 'review', truckLead: false, mc: '', fromOutlook: true,
    });
  }
  return out;
}

/** Outlook writes "yyyy-mm-dd hh:nn:ss" local time; accept ISO as well. */
function toIso(s) {
  const t = String(s ?? '').trim(); if (!t) return '';
  const d = new Date(/^\d{4}-\d{2}-\d{2} \d/.test(t) ? t.replace(' ', 'T') : t);
  return isNaN(d) ? t : d.toISOString();
}

/** Parse freight-signal-outlook-status.txt (key=value lines). */
export function parseStatus(text) {
  const o = {};
  for (const ln of String(text ?? '').split(/\r?\n/)) { const i = ln.indexOf('='); if (i > 0) o[ln.slice(0, i).trim()] = ln.slice(i + 1).trim(); }
  return { lastSeen: toIso(o.lastSeen), postingsRead: num(o.postingsRead), lastEvent: o.lastEvent || '', macroVersion: o.macroVersion || '', folder: o.folder || '' };
}

/**
 * Turn folded Outlook records into app changes.
 * Returns { creates:[inquiry], patches:[{id, patch}], postingBumps:[{id, count}] } without touching anything.
 */
export function planInquirySync(records, inquiries, postings) {
  const creates = [], patches = [], postingBumps = [];
  const byConv = new Map(inquiries.map(q => [String(q.conversationId).toLowerCase(), q]));
  const bumped = new Map();
  for (const r of records) {
    const q = byConv.get(r.conversationId.toLowerCase());
    const posting = postings.find(p => p.id === r.postingId) || null;
    if (!q) {
      const base = posting ? safeInt(posting.inquiryCount) + (bumped.get(posting.id) || 0) : 0;
      const count = posting ? base + 1 : '';
      if (posting) bumped.set(posting.id, (bumped.get(posting.id) || 0) + 1);
      creates.push({
        conversationId: r.conversationId, dateCounted: r.dateCounted, senderEmail: r.senderEmail, subject: r.subject,
        postingId: r.postingId, postingRow: r.postingRow,
        originCity: posting ? posting.originCity : '', originState: posting ? posting.originState : '',
        destCity: posting ? posting.destCity : '', destState: posting ? posting.destState : '',
        countAfterInquiry: count, targetRate: r.targetRate, status: 'INQUIRY', stage: r.stage,
        rateResponseSent: r.stage === 'RATE_RESPONSE_SENT' ? 'YES' : 'NO', lastCarrierRate: r.lastCarrierRate, lastAction: r.lastAction,
        flag: r.flag, eventCount: r.eventCount, approved: 'No', dateAdded: '', source: 'outlook',
        intent: r.intent, ourRate: r.ourRate, ladderStage: r.ladderStage, sent: r.sent,
      });
      continue;
    }
    if (safeInt(q.eventCount) >= r.eventCount && q.stage === r.stage && q.lastAction === r.lastAction) continue; // already applied
    patches.push({
      id: q.id,
      patch: { stage: r.stage, lastAction: r.lastAction, flag: r.flag, eventCount: r.eventCount, lastCarrierRate: r.lastCarrierRate, intent: r.intent, ourRate: r.ourRate, ladderStage: r.ladderStage, sent: r.sent,
        rateResponseSent: r.stage === 'RATE_RESPONSE_SENT' ? 'YES' : q.rateResponseSent },
    });
  }
  for (const [id, n] of bumped) { const p = postings.find(x => x.id === id); postingBumps.push({ id, count: safeInt(p.inquiryCount) + n }); }
  return { creates, patches, postingBumps };
}
const safeInt = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };


// ------------------------------------------------------------------------------------------------ outbox (drafts -> Outlook Drafts folder)

export const OUTBOX_COLS = ['DraftId', 'To', 'Cc', 'Subject', 'Body', 'Kind', 'Created', 'Send'];
export const DRAFTS_DONE_COLS = ['DraftId', 'Timestamp', 'Result', 'Detail'];

/**
 * The outbox the Outlook macro (v5) turns into real Outlook drafts. Only drafts still waiting are listed. The last line is
 * "#END<TAB>count": the macro ignores the file until it sees it, so a half-written file is never processed.
 * Each draft needs `outboxId`, `to`, `subject`, `body`.
 */
export function outboxFile(drafts, now = new Date()) {
  const rows = drafts.filter(d => d && d.outboxId && d.to).map(d => line([d.outboxId, d.to, d.cc || '', d.subject, d.body, d.kind || '', d.createdAt || now.toISOString(), d.send ? 'SEND' : '']));
  return ['#FREIGHT-SIGNAL-OUTBOX', BRIDGE_VERSION, now.toISOString(), rows.length].join('\t') + '\r\n' + OUTBOX_COLS.join('\t') + '\r\n'
    + rows.map(r => r + '\r\n').join('') + ['#END', rows.length].join('\t') + '\r\n';
}

/** freight-signal-drafts-done.tsv -> Map(draftId -> { ok, at, detail }) (last line per id wins). */
export function parseDraftsDone(text) {
  const out = new Map();
  for (const ln of String(text ?? '').split(/\r?\n/)) {
    if (!ln || ln.startsWith('DraftId') || ln.startsWith('#')) continue;
    const c = ln.split('\t'); if (c.length < 3 || !c[0].trim()) continue;
    const res = String(c[2]).trim().toUpperCase();
    out.set(decodeField(c[0]).trim(), { ok: res === 'OK' || res === 'SENT', sent: res === 'SENT', at: toIso(c[1]), detail: decodeField(c[3] || '') });
  }
  return out;
}
