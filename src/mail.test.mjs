import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { answered, me, pick } from './pairs.mjs';
import { decode, once, open, parts } from './read.mjs';

const dir = mkdtempSync(join(tmpdir(), 'reply-replay-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const mail = (h, body) => `${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${body}\n`;
const day = (d, hour = 10) => new Date(Date.UTC(2025, 2, d, hour)).toUTCString();
const mbox = (mails) => mails.map((m) => `From x@y ${day(1)}\n${m}\n`).join('');
const put = (name, data) => { writeFileSync(join(dir, name), data); return join(dir, name); };

test('an mbox: odd names, folds, >From, CRLF, a duplicate, a body line that begins with From', async () => {
  const one = mail({ 'Message-ID': '<1@x>', From: '"Example, \\"Bo\\" <x>" <BO@example.com>', To: 'Ana <ana@example.com>,\n cy@example.com', Subject: '=?utf-8?Q?Caf=C3=A9?=', Date: day(3) }, 'Hi\n\n>From here on\n\nFrom my side it is fine.');
  const file = put('a.mbox', mbox([one, one, mail({ 'Message-ID': '<2@x>', From: 'ana@example.com', 'X-Gmail-Labels': 'Chat', Date: day(4) }, 'x')]).replaceAll('\n', '\r\n'));
  const all = once(await open([file]));
  assert.equal(all.length, 1);
  assert.deepEqual([all[0].from, all[0].to, all[0].subject], ['bo@example.com', ['ana@example.com', 'cy@example.com'], 'Café']);
  const { text } = await all[0].load();
  assert.match(text, /^From here on/m);
  assert.match(text, /From my side/);
});

test('a big mbox is read across its chunks', async () => {
  const pad = 'word '.repeat(40_000), n = 60;
  const file = put('big.mbox', mbox(Array.from({ length: n }, (_, i) => mail({ 'Message-ID': `<${i}@x>`, From: 'bo@example.com', Date: day(3) }, `${pad.slice(i)}\nend ${i}`))));
  const all = await open([file]);
  assert.equal(all.length, n);
  for (const i of [0, 25, 59]) assert.match((await all[i].load()).text, new RegExp(`end ${i}\\s*$`));
});

test('an Apple Mail folder, and a folder of single mails', async () => {
  const m = (i) => mail({ 'Message-ID': `<${i}@x>`, From: 'bo@example.com', Date: day(3) }, 'x');
  mkdirSync(join(dir, 'Sent.mbox')); put('Sent.mbox/mbox', mbox([m(1), m(2)])); put('Sent.mbox/table_of_contents', 'no mail');
  mkdirSync(join(dir, 'maildir/sent'), { recursive: true }); put('maildir/sent/1.', m(3)); put('maildir/2', m(4)); put('maildir/3.eml', m(5)); put('maildir/x.jpg', 'no');
  assert.equal((await open([join(dir, 'Sent.mbox')])).length, 2);
  assert.equal((await open([join(dir, 'maildir')])).length, 3);
});

const ana = 'Ana <ana@example.com>', bo = 'Bo <bo@example.com>';
const talk = (i, more = {}) => [
  mail({ 'Message-ID': `<q${i}@x>`, From: bo, To: ana, Subject: `Plan ${i}`, Date: day(3, 1), ...more }, `Question ${i}?`),
  mail({ 'Message-ID': `<a${i}@x>`, From: ana, To: bo, 'In-Reply-To': `<q${i}@x>`, References: `<q${i}@x>`, Subject: `Re: Plan ${i}`, Date: day(3, 2) }, `Here is answer ${i}.`),
  mail({ 'Message-ID': `<r${i}@x>`, From: bo, To: ana, 'In-Reply-To': `<a${i}@x>`, References: `<q${i}@x> <a${i}@x>`, Subject: `Re: Plan ${i}`, Date: day(3, 3) }, `And then ${i}?`),
  mail({ 'Message-ID': `<b${i}@x>`, From: ana, To: bo, 'In-Reply-To': `<r${i}@x>`, References: `<q${i}@x> <a${i}@x> <r${i}@x>`, Subject: `Re: Plan ${i}`, Date: day(3, 4) }, `Here is more ${i}.`),
];

test('one reply a conversation, the same ones whatever the order of the file', async () => {
  const mails = [...Array.from({ length: 12 }, (_, i) => talk(i)).flat(), ...talk(20).map((m) => m.replaceAll('bo@example.com', 'cy@example.com')).slice(0, 2)];
  const read = async (name, list) => once(await open([put(name, mbox(list))]));
  const a = await read('o1.mbox', mails), b = await read('o2.mbox', mails.toReversed());
  assert.equal(me(a), 'ana@example.com');
  const choose = async (all) => (await pick(answered(all, ['ana@example.com'], '1'), 5, ['ana@example.com'])).map((c) => c.sent);
  assert.equal(answered(a, ['ana@example.com'], '1').length, 13);
  assert.deepEqual(await choose(a), await choose(b));
  const later = (await pick(answered(a, ['ana@example.com'], '1'), 13, ['ana@example.com'])).find((c) => c.sent.includes('more'));
  assert.deepEqual(later.before.map((x) => x.mine), [false, true]);
});

test('a newsletter gives no pair', async () => {
  const all = once(await open([put('n.mbox', mbox(talk(1, { 'List-Unsubscribe': '<x>' }).slice(0, 2)))]));
  assert.equal(answered(all, ['ana@example.com'], '1').length, 0);
});

test('an old archive without thread headers is paired by subject, person and time', async () => {
  const q = (d, from, to, subject) => mail({ 'Message-ID': `<${d}@x>`, From: from, To: to, Subject: subject, Date: day(d) }, `Text of ${d}`);
  const all = once(await open([put('old.mbox', mbox([q(1, bo, ana, 'Plan'), q(2, bo, ana, 'FW: Plan'), q(3, ana, bo, 'RE: Plan'), q(4, ana, bo, 'Plan'), q(5, ana, 'cy@example.com', 'RE: Plan')]))]));
  const pairs = answered(all, ['ana@example.com'], '1');
  assert.deepEqual(pairs.map((p) => [new Date(p.mail.date).getUTCDate(), new Date(p.sent.date).getUTCDate()]), [[2, 3]]);
});

test('of a Gmail message only its text parts are fetched', () => {
  const text = { type: 'text/plain', part: '1.1', parameters: { charset: 'iso-8859-1' } }, html = { type: 'text/html', part: '1.2' };
  const tree = { type: 'multipart/mixed', childNodes: [{ type: 'multipart/alternative', part: '1', childNodes: [text, html] }, { type: 'text/plain', part: '2', disposition: 'attachment' }, { type: 'text/plain', part: '3', disposition: 'inline', dispositionParameters: { filename: 'log.txt' } }, { type: 'message/rfc822', part: '4', childNodes: [{ type: 'text/plain', part: '4.1' }] }] };
  assert.deepEqual(parts(tree), [{ id: '1.1', html: false, charset: 'iso-8859-1' }, { id: '1.2', html: true, charset: undefined }]);
  assert.equal(parts({ type: 'text/plain' })[0].id, '1');
  assert.equal(decode(Buffer.from([0x63, 0xe9]), 'iso-8859-1'), 'cé');
  assert.equal(decode(Buffer.from('cé'), 'no-such-charset'), 'cé');
});
