// The trial. One mail a call: in a batch, a later mail of a conversation can hold the answer to an earlier one.
import { ANSWER, DRAFT, JUDGE, QUESTION } from './prompts.mjs';

const day = (t) => new Date(t).toISOString().slice(0, 10);
export const SHORT = 50;

async function each(items, wide, work) {
  const out = [], left = items.entries();
  await Promise.all(Array.from({ length: wide }, async () => { for (const [i, x] of left) out[i] = await work(x, i); }));
  return out;
}

const mails = (c) => [
  ...c.before.map((m) => `[${m.mine ? 'I wrote' : `from ${m.from}`}, ${day(m.date)}, earlier in this conversation]\n${m.body}`),
  `[the mail to answer, ${day(c.mail.date)}]\nFrom: ${c.mail.from}\nSubject: ${c.mail.subject}\n\n${c.mail.body}`,
].join('\n\n');

/** Every mail is tried several times: one draw of a model moves the count by up to 10 points, the mean of five by about 3. */
export async function run(cases, drafter, judges, { tries = 5, wide = 24, tell = () => {} } = {}) {
  let done = 0;
  const step = (name, n) => { done = 0; return () => tell(`${name}: ${++done} of ${n}`); };
  const began = Date.now(), text = cases.map((c) => `me: ${c.me}\n\n${mails(c)}`);
  const turns = Array.from({ length: tries }, () => cases.map((c, i) => ({ c, i }))).flat();

  let tick = step('drafting, and asking one question first', turns.length);
  const rows = await each(turns, wide, async ({ c, i }) => {
    const [blind, q] = await Promise.all([drafter.ask(DRAFT, text[i], ['draft']), drafter.ask(QUESTION, text[i], ['question'])]);
    const question = String(q?.question ?? '').trim(), options = Array.isArray(q?.options) ? q.options.map(String) : [];
    const said = question && await drafter.ask(ANSWER, JSON.stringify({ question, options, reply: c.sent }), ['answer']);
    const answer = String(said?.answer ?? '').split(/\s+/).slice(0, 12).join(' ');
    const settled = !!answer && !/^\W*unknown\b/i.test(answer);
    const told = settled && await drafter.ask(DRAFT, `${text[i]}\n\n[just now you asked me: ${question}]\n${answer}`, ['draft']);
    tick();
    return { ...c, at: i, question, answer: settled ? answer : '', settled, blind: { draft: blind?.draft }, asked: settled ? { draft: told?.draft } : null, lost: !blind || !q || (question && !said) || (settled && !told) };
  });

  // Shuffled, and never told which kind a draft is.
  const drafts = rows.filter((r) => !r.lost).flatMap((r) => [{ r, d: r.blind }, ...(r.asked ? [{ r, d: r.asked }] : [])]).sort(() => Math.random() - 0.5);
  tick = step('judging', drafts.length);
  let halted;
  await each(drafts, wide, async ({ r, d }) => {
    if (halted) { r.lost = true; return; }
    const pair = `[the mail they received]\n${r.mail.body.slice(0, 2500)}\n\n[the draft]\n${d.draft}\n\n[the reply they really sent]\n${r.sent}`;
    try { d.verdicts = await Promise.all(judges.map((j) => j.ask(JUDGE, pair, ['verdict', 'cause']))); } catch (e) { if (!e.stop) throw e; halted = e; r.lost = true; return; }
    if (d.verdicts.some((v) => !['asis', 'small', 'wrong'].includes(v?.verdict))) r.lost = true;
    else d.fit = d.verdicts.every((v) => v.verdict !== 'wrong');
    tick();
  });
  if (rows.every((r) => r.lost)) throw halted ?? new Error('No answer of the model could be read, so there is nothing to count.');
  for (const r of rows) r.asked ??= r.blind; // no answer, so the draft stays what it was
  return { rows, halted, counts: count(rows, cases, tries, [drafter, ...judges], (Date.now() - began) / 1000) };
}

/** Each mail weighs one, as the share of its tries; a try that could not be read is left out. */
function count(all, cases, tries, models, seconds) {
  const held = Map.groupBy(all.filter((r) => !r.lost), (r) => r.at), mails = [...held.values()];
  const sum = (xs, f) => Math.round(xs.reduce((n, turns) => n + turns.filter(f).length / turns.length, 0));
  const part = (xs) => ({ n: xs.length, blind: sum(xs, (r) => r.blind.fit), asked: sum(xs, (r) => r.asked.fit) });
  const whole = part(mails), short = part(mails.filter(([r]) => r.words <= SHORT));
  const long = Object.fromEntries(Object.keys(whole).map((k) => [k, whole[k] - short[k]])); // so that the two add up
  const wrong = (r) => r.blind.verdicts.find((v) => v.verdict === 'wrong');
  const causes = Object.fromEntries(['decision', 'fact', 'more', 'tone', 'length'].map((k) => [k, sum(mails, (r) => !r.blind.fit && wrong(r).cause === k)]).filter(([, n]) => n));
  const drafts = mails.flat().flatMap((r) => (r.settled ? [r.blind, r.asked] : [r.blind])), same = drafts.filter((d) => new Set(d.verdicts.map((v) => v.verdict === 'wrong')).size === 1);
  return {
    ...whole, tries, questions: sum(mails, (r) => r.question), settled: sum(mails, (r) => r.settled), unread: cases.length - mails.length, short, long, causes,
    agree: drafts[0]?.verdicts.length === 2 ? Math.round((100 * same.length) / drafts.length) / 100 : null,
    tokens: Object.fromEntries([...new Set(models)].map((m) => [m.spec, m.used])), seconds: Math.round(seconds),
  };
}
