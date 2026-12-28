#!/usr/bin/env node
import { accessSync, constants, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { SHOW, drafts, png, svg, text } from './src/card.mjs';
import { installed } from './src/claude.mjs';
import { CLAUDE_CODE, KEYS, defaults, model, ready } from './src/model.mjs';
import { answered, me, pick } from './src/pairs.mjs';
import { gmail, once, open } from './src/read.mjs';
import { run } from './src/run.mjs';

const HELP = `reply-replay <mail export>... | --gmail you@gmail.com

How many AI drafts of your own mail were fit to send? It takes mails you already
answered, hides your reply, has a model write one, and judges it against yours.

  <mail export>   .mbox (Google Takeout, Thunderbird, Apple Mail), .pst (Outlook), or a folder of .eml
  --gmail <you>   read Gmail instead, with GMAIL_APP_PASSWORD
  --model <m>     provider:model, one of anthropic, openai, gemini, openrouter, local, claude-code
  --judge <m>     the same; twice for two judges
  --url <u>       where the local model answers (http://localhost:11434/v1)
  --me <a,b>      your addresses, when the guess is wrong
  --skip <a,b>    leave out conversations with these addresses, domains or words
  --n <30>        how many mails
  --tries <5>     how often each mail is tried; the card holds the mean (1 with a local model or Claude Code)
  --seed <1>      another number takes other mails
  --out <dir>     where the card goes (reply-replay-out)
  --yes           do not wait for Enter

Keys are read from ${KEYS.join(', ')}.
With no key, your own Claude Code answers (${CLAUDE_CODE}), within the limits of your plan.`;

const list = (s) => (s ?? '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
const tty = process.stderr.isTTY;
const tell = (s) => { if (tty) process.stderr.write(`\r\x1b[K${s}`); };
const say = (s) => { tell(''); console.log(s); };

async function main() {
  const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
    gmail: { type: 'string' }, model: { type: 'string' }, judge: { type: 'string', multiple: true }, url: { type: 'string' }, me: { type: 'string' }, skip: { type: 'string' },
    n: { type: 'string', default: '30' }, seed: { type: 'string', default: '1' }, tries: { type: 'string' }, out: { type: 'string', default: 'reply-replay-out' }, yes: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (o.help || (!positionals.length && !o.gmail)) return say(HELP);
  const n = Number(o.n), first = defaults(process.env, o.model), chosen = !first.model && await installed() ? defaults(process.env, CLAUDE_CODE) : first;
  if (!Number.isInteger(n) || n < 10) throw new Error('--n is a number from 10.');
  if (!chosen.model) throw new Error(`No model to ask. Install Claude Code and sign in, set one of ${KEYS.join(', ')}, or give --model local:<name>. With a Gemini key, name the model: --model gemini:<name>.`);
  if (o.tries && !/^[1-9]$/.test(o.tries)) throw new Error('--tries is a number from 1 to 9.');
  if (o.judge?.length > 2) throw new Error('Two judges at most.');
  const made = new Map(), get = (spec) => made.get(spec) ?? made.set(spec, model(spec, { url: o.url })).get(spec);
  const drafter = get(chosen.model), named = (o.judge ?? chosen.judges).map(get);

  const box = o.gmail && await gmail(o.gmail, process.env, { talks: 6 * n, seed: o.seed }, tell);
  let cases;
  try {
    const skip = list(o.skip), all = once([...(box ? box.mails : []), ...await open(positionals, tell)]);
    const mine = o.me ? list(o.me) : o.gmail ? [o.gmail.toLowerCase()] : [me(all)];
    const pairs = answered(all, mine, o.seed).filter((p) => ![p.sent, p.mail, ...p.before].some((m) => skip.some((s) => [m.from, m.name.toLowerCase(), ...m.to, ...m.cc, m.subject.toLowerCase()].some((x) => x.includes(s)))));
    cases = await pick(pairs, n, mine, tell);
    say(`${all.length} mails read. You are ${mine.join(', ')}${o.me || o.gmail ? '' : ' (if not, say --me)'}. ${pairs.length} conversations you answered; ${cases.length} are replayed.`);
  } finally { await box?.close?.(); }
  if (cases.length < 10) throw new Error('That is under 10, too few to count. Give an export that holds both Sent and Inbox.');

  const hosts = [...new Set([drafter, ...named].map((m) => m.host))], local = [drafter, ...named].every((m) => m.here);
  say(local ? 'The model runs on this computer: nothing leaves it.' : `The text of these ${cases.length} conversations goes to ${hosts.join(' and ')}, with your ${[...new Set([drafter, ...named].map((m) => (m.signed ? 'Claude Code sign-in' : 'key')))].join(' and ')}, and nowhere else.`);
  const tries = Number(o.tries ?? (drafter.local || drafter.signed ? 1 : 5));
  say(`Drafts by ${drafter.name}, judged by ${named.map((j) => j.name).join(' and ')}. ${tries === 1 ? 'One try' : `${tries} tries`} a mail. The card holds counts only.`);
  const out = resolve(o.out);
  try { mkdirSync(out, { recursive: true }); accessSync(out, constants.W_OK); } catch { throw new Error(`Nothing was sent. ${out} is not a folder that can be written; give another --out.`); }
  if (!o.yes) {
    if (!process.stdin.isTTY) throw new Error('Nothing was sent. Add --yes to go on without a keyboard.');
    const ask = createInterface({ input: process.stdin, output: process.stdout });
    await ask.question('Enter to go on, Ctrl+C to stop. '); ask.close();
  }

  const { judges, said } = await ready(drafter, named, o.judge);
  if (said) say(said);
  const { rows, counts, halted } = await run(cases, drafter, judges, { tries, wide: [drafter, ...judges].some((m) => m.local) ? 2 : 24, tell });
  const meta = { model: drafter.name, judges: judges.map((j) => j.name), when: new Date().toLocaleDateString('en', { month: 'long', year: 'numeric' }) };
  writeFileSync(join(out, 'card.txt'), text(counts, meta));
  writeFileSync(join(out, 'counts.json'), JSON.stringify({ ...meta, ...counts }, null, 2));
  writeFileSync(join(out, 'drafts.html'), drafts(rows));
  let shown = 'card.png';
  try { writeFileSync(join(out, shown), await png(svg(counts, meta))); } catch (e) { shown = 'card.txt'; say(`No picture: ${e.message}`); }
  if (halted) say(`${halted.message} The card counts only what was judged before that.`);
  say(`\n${text(counts, meta)}`);
  if (counts.unread) say(`${counts.unread} mails are not counted: a model's answer could not be read.`);
  for (const [name, u] of Object.entries(counts.tokens)) say(`${name}: ${u.calls} calls, ${u.in} tokens in, ${u.out} out`);
  say(`${counts.seconds} seconds\n\nTo show: ${join(out, shown)}\nCompare it with other people's: ${SHOW}\nFor you alone, every draft beside your reply: ${join(out, 'drafts.html')}`);
}

main().catch((e) => { tell(''); console.error(e.code?.startsWith?.('ERR_PARSE_ARGS') ? `${e.message.split('. ')[0]}. See --help.` : e.message); process.exitCode = 1; });
