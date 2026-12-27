// Which mails were answered by this person, and what they answered.
import { hash } from './read.mjs';
import { own } from './text.mjs';

const PREFIX = /^\s*((re|fwd?|aw|wg|tr|rv|sv|vs|antw)\s*(\[\d+\])?\s*:\s*)+/i;
const bare = (subject) => subject.replace(PREFIX, '').replace(/\s+/g, ' ').trim().toLowerCase();
const MONTH = 30 * 864e5;

/** The address that both writes and receives most: a newsletter only writes, a colleague does less of both. */
export function me(mails) {
  const sent = new Map(), got = new Map(), add = (map, a) => map.set(a, (map.get(a) ?? 0) + 1);
  for (const m of mails) { add(sent, m.from); for (const a of new Set([...m.to, ...m.cc])) add(got, a); }
  const both = (a) => Math.min(sent.get(a), got.get(a) ?? 0);
  return [...sent.keys()].sort((a, b) => both(b) - both(a) || sent.get(b) - sent.get(a))[0];
}

export function answered(mails, mine, seed) {
  const byId = new Map(mails.map((m) => [m.id, m])), bySubject = Map.groupBy(mails, (m) => bare(m.subject)), isMe = (a) => mine.includes(a);
  const parent = (m) => {
    const named = [m.inReplyTo, ...m.references.toReversed()].filter(Boolean);
    if (named.length) return named.map((id) => byId.get(id)).find(Boolean);
    if (!PREFIX.test(m.subject)) return; // old archives keep no thread headers
    return bySubject.get(bare(m.subject)).filter((p) => p.date < m.date && p.date > m.date - MONTH
      && (isMe(m.from) ? m.to.includes(p.from) && [...p.to, ...p.cc].some(isMe) : isMe(p.from))).sort((a, b) => b.date - a.date)[0];
  };
  const chain = (m) => { const seen = [m]; for (let p = parent(m); p && !seen.includes(p); p = parent(p)) seen.push(p); return seen.slice(1); };
  const pairs = [];
  for (const m of mails) {
    if (!isMe(m.from) || m.auto) continue;
    const to = parent(m);
    if (!to || isMe(to.from) || to.auto || to.date > m.date || ![...m.to, ...m.cc].includes(to.from)) continue;
    const [, ...older] = chain(m);
    const root = older.at(-1) ?? to, named = m.inReplyTo || m.references.length;
    pairs.push({ sent: m, mail: to, before: older.slice(0, 6).reverse(), talk: named ? m.references[0] ?? root.id : `${bare(m.subject)} ${to.from}`, order: hash(seed, m.id) });
  }
  pairs.sort((a, b) => (a.order < b.order ? -1 : 1)); // by hash, so the pick does not hang on the order of the file
  return [...new Map(pairs.toReversed().map((p) => [p.talk, p])).values()].sort((a, b) => (a.order < b.order ? -1 : 1));
}

const LEFT = /(wrote|écrit)\s*:\s*\n|Original Message/i;
export const words = (text) => text.split(/\s+/).filter(Boolean).length;

export async function pick(pairs, n, mine, tell = () => {}) {
  const cases = [], seen = new Set();
  for (const p of pairs) {
    if (cases.length === n) break;
    const sent = own(await p.sent.load()), count = words(sent), key = sent.toLowerCase();
    if (count < 3 || count > 250 || LEFT.test(sent) || seen.has(key)) continue;
    const mail = own(await p.mail.load());
    if (!mail) continue;
    seen.add(key);
    const show = async (m) => ({ mine: mine.includes(m.from), from: m.name, date: m.date, body: own(await m.load()).slice(0, 1500) });
    const before = [];
    for (const m of p.before) before.push(await show(m));
    cases.push({ me: p.sent.name, mail: { from: p.mail.name, subject: p.mail.subject, date: p.mail.date, body: mail.slice(0, 6000) }, before, sent, words: count });
    tell(`choosing: ${cases.length} of ${n}`);
  }
  return cases;
}
