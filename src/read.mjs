// Mail from an export or from Gmail. A Takeout file can hold 20 GB, so only headers stay in memory.
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import PostalMime from 'postal-mime';

const ROBOT = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?|calendar-notification)([+._-]|$)/;
const people = (list) => (list ?? []).flatMap((a) => a.group ?? [a]).filter((a) => a.address).map((a) => a.address.toLowerCase());
/** An order that hangs on the seed alone, not on where a mail stands in a file. */
export const hash = (seed, id) => createHash('sha256').update(`${seed} ${id}`).digest('hex');
const ids = (value) => value?.match(/<[^<>\s]+>/g) ?? [];

async function header(raw, load, fallback) {
  const m = await PostalMime.parse(raw);
  const get = (key) => m.headers.find((h) => h.key === key)?.value ?? '';
  const from = people([m.from ?? {}])[0] ?? '';
  return {
    id: ids(m.messageId)[0] ?? fallback, inReplyTo: ids(m.inReplyTo)[0], references: ids(m.references),
    from, name: m.from?.name || from, to: people(m.to), cc: people(m.cc), date: Date.parse(m.date ?? '') || 0, subject: m.subject ?? '',
    auto: ROBOT.test(from) || !!get('list-id') || !!get('list-unsubscribe') || /^(bulk|list|junk)/i.test(get('precedence'))
      || /^(?!no\b)\S/i.test(get('auto-submitted')) || /^text\/calendar/i.test(get('content-type')),
    chat: /(^|,)"?chats?"?(,|$)/i.test(get('x-gmail-labels')), load,
  };
}

async function body(raw) {
  const { text, html } = await PostalMime.parse(raw);
  return { text, html };
}

/** The header block, with the empty line that ends it. */
function head(buffer) {
  const ends = ['\r\n\r\n', '\n\n'].map((s) => [buffer.indexOf(s), s.length]).filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0])[0];
  return ends && buffer.subarray(0, ends[0] + ends[1]);
}

async function starts(file) {
  const at = [], KEEP = 1100;
  let carry = Buffer.from('\n\n'), base = -2;
  const scan = (all, last) => {
    for (let i = all.indexOf('\nFrom '); i >= 0; i = all.indexOf('\nFrom ', i + 1)) {
      if (!last && i > all.length - KEEP) break;
      const blank = all[i - 1] === 10 || (all[i - 1] === 13 && all[i - 2] === 10);
      // A body line can begin with "From " too; a real one is followed by a header.
      const next = all.indexOf('\n', i + 1);
      if (blank && next > 0 && /^>?[!-9;-~]+:/.test(all.toString('latin1', next + 1, next + 200)) && at.at(-1)?.from !== base + i + 1) at.push({ from: base + i + 1, body: base + next + 1 });
    }
  };
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 22 })) {
    const all = Buffer.concat([carry, chunk]);
    scan(all, false);
    const drop = Math.max(0, all.length - KEEP - 2);
    carry = all.subarray(drop); base += drop;
  }
  scan(carry, true);
  return at;
}

async function mbox(file, tell) {
  const found = await starts(file), size = statSync(file).size, fd = openSync(file, 'r'), out = [];
  const slice = (h, from, to) => { const b = Buffer.alloc(to - from); readSync(h, b, 0, b.length, from); return b; };
  try {
    for (const [i, { body: from }] of found.entries()) {
      const to = found[i + 1]?.from ?? size;
      const block = head(slice(fd, from, Math.min(to, from + 16_384))) ?? head(slice(fd, from, Math.min(to, from + 1_048_576))) ?? slice(fd, from, Math.min(to, from + 16_384));
      out.push(await header(block, () => {
        const h = openSync(file, 'r');
        try { return body(Buffer.from(slice(h, from, to).toString('latin1').replace(/^>(>*From )/gm, '$1'), 'latin1')); } finally { closeSync(h); }
      }, `<${i}@${basename(file)}>`));
      if (i % 500 === 0) tell(`reading ${basename(file)}: ${i} of ${found.length} mails`);
    }
  } finally { closeSync(fd); }
  return out;
}

async function pst(file, tell) {
  let lib;
  try { lib = await import('pst-extractor'); } catch {
    throw new Error(`An Outlook .pst needs one more package. Run: npx -y -p pst-extractor -p github:whiteglovelabs/reply-replay reply-replay "${file}"`);
  }
  const { PSTFile } = lib.default ?? lib, out = [];
  // Exchange writes its own people, and the owner of the file, without an address: the name leads to it.
  const named = new Map(), plain = (name) => (name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const address = (a, name = a) => (a.includes('@') ? a : named.get(plain(name)) ?? a.toLowerCase());
  const walk = (folder) => {
    for (const f of folder.hasSubfolders ? folder.getSubFolders() : []) walk(f);
    if (!folder.contentCount) return;
    for (let m = folder.getNextChild(); m; m = folder.getNextChild()) {
      if (!/^IPM\.Note/i.test(m.messageClass)) continue;
      const to = { 1: [], 2: [] };
      for (let i = 0; i < m.numberOfRecipients; i++) {
        const r = m.getRecipient(i), address = (r.smtpAddress || r.emailAddress || '').toLowerCase();
        if (address.includes('@')) named.set(plain(r.displayName), address);
        to[r.recipientType]?.push(address.includes('@') ? address : r.displayName ?? '');
      }
      const from = (m.senderEmailAddress || '').toLowerCase(), headers = m.transportMessageHeaders ?? '';
      out.push({
        id: m.internetMessageId || `<${m.descriptorNodeId}@${basename(file)}>`, inReplyTo: ids(m.inReplyToId)[0], references: ids(headers.match(/^References:((?:.*\r?\n[ \t])*.*)/im)?.[1]),
        from, name: m.senderName || from, to: to[1].filter(Boolean), cc: to[2].filter(Boolean), date: +(m.clientSubmitTime ?? m.messageDeliveryTime ?? 0), subject: m.subject ?? '',
        auto: ROBOT.test(from) || /^(List-(Id|Unsubscribe)|Precedence: *(bulk|list|junk)|Auto-Submitted: *(?!no))/im.test(headers), chat: false,
        load: async () => ({ text: m.body, html: m.bodyHTML }),
      });
      if (out.length % 500 === 0) tell(`reading ${basename(file)}: ${out.length} mails`);
    }
  };
  walk(new PSTFile(file).getRootFolder());
  return out.map((m) => ({ ...m, from: address(m.from, m.name), to: m.to.map((a) => address(a)), cc: m.cc.map((a) => address(a)) }));
}

async function path(p, tell) {
  if (!existsSync(p)) throw new Error(`There is no ${p}.`);
  if (!statSync(p).isDirectory()) return /\.pst$/i.test(p) ? pst(p, tell) : /\.eml$/i.test(p) ? [await single(p)] : mbox(p, tell);
  if (existsSync(join(p, 'mbox'))) return mbox(join(p, 'mbox'), tell);
  const out = [];
  for (const e of readdirSync(p, { withFileTypes: true, recursive: true })) {
    const file = join(e.parentPath, e.name);
    if (!e.isFile() || e.name.startsWith('.')) continue;
    if (e.name === 'mbox' || extname(e.name).toLowerCase() === '.mbox') for (const m of await mbox(file, tell)) out.push(m);
    else if (/^(\.eml|\.\d*|)$/i.test(extname(e.name)) || /:2,/.test(e.name)) out.push(await single(file));
    if (out.length % 500 === 0) tell(`reading ${basename(p)}: ${out.length} mails`);
  }
  return out;
}

async function single(file) {
  const raw = readFileSync(file);
  return header(head(raw) ?? raw, () => body(readFileSync(file)), `<${basename(file)}>`);
}

/** The parts of a mail that hold its text: an attachment is never fetched. */
export const parts = (node) => (node.childNodes ?? [node]).flatMap((n) => (n.childNodes && n.type !== 'message/rfc822' ? parts(n)
  : /^text\/(plain|html)$/.test(n.type) && n.disposition !== 'attachment' && !n.dispositionParameters?.filename ? [{ id: n.part ?? '1', html: n.type === 'text/html', charset: n.parameters?.charset }] : []));

export function decode(bytes, charset) {
  try { return new TextDecoder(charset || 'utf-8').decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

async function written(client, m) {
  const wanted = parts(m.bodyStructure);
  if (!wanted.length) return { text: '' };
  const got = await client.downloadMany(String(m.uid), wanted.map((p) => p.id), { uid: true, maxBytes: 1 << 20 });
  const join = (html) => wanted.filter((p) => p.html === html && got[p.id]?.content).map((p) => decode(got[p.id].content, p.charset)).join('\n');
  return { text: join(false), html: join(true) };
}

/** Starts from Sent, since robots can flood a mailbox: some of the conversations this person wrote in, each whole. */
export async function gmail(user, env, { talks, seed }, tell) {
  if (!env.GMAIL_APP_PASSWORD && !env.GMAIL_ACCESS_TOKEN) throw new Error('Set GMAIL_APP_PASSWORD first: make one at https://myaccount.google.com/apppasswords.');
  const { ImapFlow } = await import('imapflow');
  const auth = env.GMAIL_ACCESS_TOKEN ? { user, accessToken: env.GMAIL_ACCESS_TOKEN } : { user, pass: env.GMAIL_APP_PASSWORD };
  const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, logger: false, auth });
  client.on('error', () => {}); // a dropped line rejects the call that waits on it
  try { await client.connect(); } catch { throw new Error('Gmail refused the sign-in. An app password needs 2-step verification, and is not your usual password.'); }
  const all = (await client.list()).find((b) => b.specialUse === '\\All');
  if (!all) throw new Error('Gmail does not show All Mail. Turn on "Show in IMAP" for it under Settings, Labels.');
  await client.mailboxOpen(all.path, { readOnly: true });
  tell('reading Gmail: what you sent in the last year');
  const sent = await client.search({ gmraw: 'in:sent newer_than:1y -in:chats' }, { uid: true }) || [], replies = [];
  if (sent.length) for (const m of await client.fetchAll(sent.join(','), { uid: true, threadId: true, envelope: true }, { uid: true })) if (m.envelope.inReplyTo) replies.push(m.threadId);
  const chosen = [...new Set(replies)].map((t) => [hash(seed, t), t]).sort((x, y) => (x[0] < y[0] ? -1 : 1)).slice(0, talks), uids = new Set();
  for (let i = 0; i < chosen.length; i += 20) {
    tell(`reading Gmail: ${i} of ${chosen.length} conversations`);
    for (const uid of await client.search({ or: chosen.slice(i, i + 20).map(([, threadId]) => ({ threadId })) }, { uid: true }) || []) uids.add(uid);
  }
  const wanted = ['message-id', 'in-reply-to', 'references', 'from', 'to', 'cc', 'date', 'subject', 'list-id', 'list-unsubscribe', 'precedence', 'auto-submitted', 'content-type'], mails = [];
  if (uids.size) for (const m of await client.fetchAll([...uids].join(','), { uid: true, headers: wanted, bodyStructure: true }, { uid: true })) {
    mails.push(await header(m.headers, () => written(client, m), `<${m.uid}@gmail>`));
  }
  return { mails, close: () => client.logout() };
}

/** Every mail once, without chats. */
export const once = (mails) => [...new Map(mails.filter((m) => m.from && !m.chat).map((m) => [m.id, m])).values()];

export async function open(paths, tell = () => {}) {
  const out = [];
  for (const p of paths) for (const m of await path(p, tell)) out.push(m);
  return out;
}
