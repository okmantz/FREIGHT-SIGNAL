import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgerFromEventLines } from '../../js/core/bridge.js';
import { processIncomingEmail } from '../../js/core/inbound.js';

const stamp = '2026-12-17 10:00:00';
const ev = ['c1', stamp, 'a@x.test', 'RE: Chicago to Atlanta', 'p1', '2', 'INQUIRY_REPLY_SENT', '', '1200', 'Inquiry reply', '', '1', 'none', '', '', '', 'draft', '', 'rate?', 'short'].join('\t');
const mail = (standalone, mode, body, reply) => ['c1', stamp, 'a@x.test', 'RE: Chicago to Atlanta', mode, 'why', '', standalone, body, reply].join('\t');

test('the e-mail text and full reply are attached to the logged event', () => {
  const [e] = ledgerFromEventLines(ev, mail('0', 'draft', 'line one\\nline two', 'full reply'));
  assert.equal(e.body, 'line one\nline two');
  assert.equal(e.draftText, 'full reply');
  assert.equal(e.status, 'drafted');
});

test('skipped and unmatched e-mails show up; half-written lines are ignored', () => {
  const list = ledgerFromEventLines('', [mail('1', 'ignored', 'no thanks', ''), mail('1', 'review', 'hi', '').replace('10:00:00', '10:01:00'), 'c9\t2026'].join('\n'));
  assert.deepEqual(list.map(e => [e.status, e.resolved, e.body]), [['ignored', true, 'no thanks'], ['review', false, 'hi']]);
});

const posting = { id: 'p1', originCity: 'Chicago', originState: 'IL', destCity: 'Atlanta', destState: 'GA', targetRate: '1500', details: 'Pickup: Chicago, IL\r\nDelivery: Atlanta, GA' };
const run = (subject, body) => processIncomingEmail({ mail: { from: 'd@x.test', subject, body }, postings: [posting], inquiries: [] });

test('a first e-mail that already quotes a rate is not asked for a rate', () => {
  const r = run('Chicago IL to Atlanta GA', 'I can do $1,400');
  assert.ok(r.draft);
  assert.doesNotMatch(r.draft.body.split('From:')[0], /best all-in rate/);
  assert.equal(r.newInquiry.lastCarrierRate, 1400);
});

test('a reply to a message sent by hand does not get the first message again', () => {
  const r = run('RE: Chicago IL to Atlanta GA', 'sounds interesting, let me check\n\nFrom: Me <me@t.test>\nSent: today\nTo: d@x.test\nSubject: Chicago IL to Atlanta GA\n\nWhat is your best all-in rate? ETA to pickup?');
  assert.equal(r.draft, undefined);
});
