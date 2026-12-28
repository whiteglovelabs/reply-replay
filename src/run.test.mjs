import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaults, model, ready } from './model.mjs';
import { ANSWER, DRAFT, JUDGE, QUESTION } from './prompts.mjs';

const dir = mkdtempSync(join(tmpdir(), 'reply-replay-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A model that knows its part by the prompt: odd mails get a question, its answer is known for every fourth. */
async function fake(t, status = 200) {
  const seen = [];
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const x of req) raw += x;
    const [system, user] = JSON.parse(raw).messages.map((m) => m.content), i = Number(/(?:Question|secret) (\d+)/.exec(user)?.[1]);
    seen.push({ system, user, i });
    const told = user.includes('[just now you asked me');
    const reply = { [DRAFT]: { draft: told ? 'good' : 'bad' }, [QUESTION]: { question: i % 2 ? 'Which day?' : '', options: ['Mon', 'Tue'] }, [ANSWER]: { answer: i % 4 === 1 ? 'Tuesday' : 'Unknown.' },
      [JUDGE]: { verdict: user.includes('[the draft]\ngood') ? 'small' : 'wrong', cause: 'decision' } }[system];
    const broken = system === DRAFT && i === 2 && seen.filter((s) => s.system === DRAFT && s.i === 2).length === 1;
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: broken ? 'Sorry {' : `Here:\n\`\`\`json\n${JSON.stringify(reply)}\n\`\`\`` } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
  });
  t.after(() => server.close());
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { seen, url: `http://127.0.0.1:${server.address().port}/v1` };
}

const box = () => {
  const day = (h) => new Date(Date.UTC(2025, 2, 3, h)).toUTCString(), one = (h, body) => `From x@y ${day(1)}\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${body}\n\n`;
  const file = join(dir, 'box.mbox'), who = (i) => `bo${i % 3}@example.com`;
  writeFileSync(file, Array.from({ length: 12 }, (_, i) => one({ 'Message-ID': `<q${i}@x>`, From: `Bo Example <${who(i)}>`, To: 'ana@example.com', Subject: `Plan ${i}`, Date: day(2) }, `Question ${i}?`)
    + one({ 'Message-ID': `<a${i}@x>`, From: 'Ana Example <ana@example.com>', To: who(i), 'In-Reply-To': `<q${i}@x>`, Subject: `Re: Plan ${i}`, Date: day(3) }, `The secret ${i} is Tuesday.`)).join(''));
  return file;
};
const cli = (...args) => new Promise((ok) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/_API_KEY$/.test(k)));
  const c = spawn(process.execPath, [fileURLToPath(new URL('../reply-replay.mjs', import.meta.url)), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
  let out = '', err = ''; c.stdout.on('data', (x) => { out += x; }); c.stderr.on('data', (x) => { err += x; }); c.on('close', (code) => ok({ out, err, code }));
});

test('the whole command: counts, no leak, no mail on the card', async (t) => {
  const { seen, url } = await fake(t), out = join(dir, 'out');
  const r = await cli(box(), '--model', 'local:m', '--url', url, '--out', out, '--tries', '2', '--yes');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /You are ana@example\.com/);
  assert.match(r.out, /nothing leaves it/);
  const form = r.out.match(/issues\/new\?template=(\S+)/)?.[1];
  assert.match(readFileSync(new URL(`../.github/ISSUE_TEMPLATE/${form}`, import.meta.url), 'utf8'), /labels: \[card\]/, 'the end of a run leads to a form that is there');
  const counts = JSON.parse(readFileSync(join(out, 'counts.json'), 'utf8'));
  assert.deepEqual([counts.n, counts.blind, counts.asked, counts.questions, counts.settled, counts.tries, counts.unread], [12, 0, 3, 6, 3, 2, 0]);
  for (const s of seen) if (s.system === DRAFT || s.system === QUESTION) assert.doesNotMatch(s.user, /secret/, 'a draft saw the real reply');
  assert.equal(seen.filter((s) => s.system === JUDGE).length, 30, 'an unsettled question drafts and judges nothing again');
  const shown = readFileSync(join(out, 'card.txt'), 'utf8') + JSON.stringify(counts);
  assert.doesNotMatch(shown, /example|Plan|secret|Ana|Bo /);
  assert.match(shown, / 3 of 12 {2}after one short question/);
  assert.equal(readFileSync(join(out, 'card.png')).subarray(1, 4).toString(), 'PNG');
  assert.match(readFileSync(join(out, 'drafts.html'), 'utf8'), /The secret 1 is Tuesday/);
});

test('without --yes and without a keyboard nothing is sent', async (t) => {
  const { seen, url } = await fake(t), r = await cli(box(), '--model', 'local:m', '--url', url);
  assert.equal(r.code, 1);
  assert.match(r.err, /Nothing was sent/);
  assert.equal(seen.length, 0);
});

test('a conversation with a skipped address is left out', async () => {
  const r = await cli(box(), '--model', 'local:m', '--skip', 'bo1@example.com,bo2,plan', '--yes');
  assert.match(r.out, /0 conversations you answered/);
});

test('a refused key ends the run with one sentence', async (t) => {
  const { url } = await fake(t, 401), r = await cli(box(), '--model', 'local:m', '--url', url, '--out', join(dir, 'no'), '--yes');
  assert.equal(r.code, 1);
  assert.match(r.err.trim(), /^.*was refused\.$/);
});

test('a busy server is asked again', async (t) => {
  let calls = 0;
  const server = createServer((_, res) => { calls++; res.writeHead(calls < 3 ? 429 : 200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: '{"answer":"x"}' } }] })); });
  t.after(() => server.close());
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const m = model('local:m', { url: `http://127.0.0.1:${server.address().port}/v1`, pause: async () => {} });
  assert.deepEqual(await m.ask('s', 'u', ['answer']), { answer: 'x' });
});

test('the second judge is of another maker when a key allows it', () => {
  assert.deepEqual(defaults({ ANTHROPIC_API_KEY: 'x' }).judges, ['anthropic:claude-sonnet-5-6']);
  assert.deepEqual(defaults({ ANTHROPIC_API_KEY: 'x', OPENAI_API_KEY: 'y' }).judges, ['anthropic:claude-sonnet-5-6', 'openai:gpt-6.2-sol']);
  assert.deepEqual(defaults({ OPENROUTER_API_KEY: 'x' }).judges, ['openrouter:anthropic/claude-sonnet-5.6', 'openrouter:openai/gpt-6.2-sol']);
  assert.deepEqual(defaults({}), {});
  assert.deepEqual(defaults({ ANTHROPIC_API_KEY: 'x' }, 'local:m').judges, ['local:m'], 'a local run judged elsewhere');
});

test('a second judge the key does not open is left out, unless it was asked for', async () => {
  const good = { name: 'a', ask: async () => ({ ok: true }) }, shut = { name: 'b', ask: async () => { throw new Error('b is not open.'); } };
  assert.deepEqual((await ready(good, [good, good], false)).judges, [good, good]);
  assert.deepEqual(await ready(good, [good, shut], false), { judges: [good], said: 'b is not open. a judges alone.' });
  await assert.rejects(ready(good, [good, shut], true), /b is not open/);
  await assert.rejects(ready(shut, [shut, good], false), /b is not open/);
});

/** A server that answers the nth call with what `say` gives: a status, and a body when it is not the answer. */
async function answers(t, say) {
  let n = 0;
  const server = createServer(async (req, res) => { for await (const _ of req); const [status, body] = say(++n); res.writeHead(status, { 'content-type': 'application/json', 'retry-after': '1' }).end(body ?? JSON.stringify({ choices: [{ message: { content: '{"answer":"x"}' } }] })); });
  t.after(() => server.close());
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return `http://127.0.0.1:${server.address().port}/v1`;
}

test('one mail the host turns down is left out; an empty account ends the run; the terminal shows no mail', async (t) => {
  const m = model('local:m', { url: await answers(t, (n) => (n === 2 ? [422, '{"input":"SECRET"}'] : n === 3 ? [400, '{"error":{"message":"Your credit balance is too low"}}'] : [200])) });
  assert.deepEqual(await m.ask('s', 'u', ['answer']), { answer: 'x' });
  assert.equal(await m.ask('s', 'u', ['answer']), null);
  await assert.rejects(m.ask('s', 'u', ['answer']), /no credit left/);
  const first = model('local:m', { url: await answers(t, () => [422, '{"input":"SECRET"}']) });
  await assert.rejects(first.ask('s', 'u', ['answer']), (e) => e.stop && !/SECRET/.test(e.message));
});

test('a host that gives 20 answers a window loses no call of 200', async (t) => {
  let from = Date.now(), given = 0;
  const url = await answers(t, () => { if (Date.now() - from > 60) { from = Date.now(); given = 0; } return [++given > 20 ? 429 : 200]; });
  const m = model('local:m', { url, pause: (ms) => new Promise((ok) => setTimeout(ok, Math.min(ms, 20))) });
  const got = await Promise.all(Array.from({ length: 200 }, () => m.ask('s', 'u', ['answer'])));
  assert.equal(got.filter(Boolean).length, 200);
});

test('a folder that cannot be made stops the run before anything is sent', async (t) => {
  const { seen, url } = await fake(t), r = await cli(box(), '--model', 'local:m', '--url', url, '--out', join(dir, 'box.mbox'), '--yes');
  assert.match(r.err, /^Nothing was sent/);
  assert.equal(seen.length, 0);
});

test('a person is skipped by name', async () => {
  const r = await cli(box(), '--model', 'local:m', '--skip', 'bo example', '--yes');
  assert.match(r.out, /0 conversations you answered/);
});
