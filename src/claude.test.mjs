import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { claude, installed } from './claude.mjs';
import { CLAUDE_CODE, defaults, model } from './model.mjs';

const dir = mkdtempSync(join(tmpdir(), 'reply replay '));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A program in the place of `claude` that writes down how it was called and gives this answer. */
function stand(answer) {
  const file = join(dir, `${Math.random().toString(36).slice(2)}.mjs`), heard = `${file}.json`;
  writeFileSync(file, `import { readFileSync, writeFileSync } from 'node:fs';
const a = process.argv.slice(2), user = readFileSync(0, 'utf8');
writeFileSync(${JSON.stringify(heard)}, JSON.stringify({ a, user, system: readFileSync(a[a.indexOf('--system-prompt-file') + 1], 'utf8'), keys: Object.keys(process.env) }));
console.log(${JSON.stringify(JSON.stringify(answer))});`);
  return { program: `"${process.execPath}" "${file}"`, heard: () => JSON.parse(readFileSync(heard, 'utf8')) };
}
const used = () => ({ calls: 0, in: 0, out: 0 });

test('mail reaches Claude Code by stdin, whole; it gets no tools, no settings and no key', async () => {
  const s = stand({ is_error: false, result: '{"draft":"x"}', usage: { input_tokens: 2, cache_creation_input_tokens: 700, output_tokens: 5 } }), u = used();
  const mail = 'Écris "now" & echo %PATH% $HOME `id`\n> more | less';
  assert.equal(await claude('sonnet', u, { program: s.program, env: { ...process.env, ANTHROPIC_API_KEY: 'k' } })('Be "brief".\nTwo lines.', mail), '{"draft":"x"}');
  const { a, user, system, keys } = s.heard();
  assert.equal(user, mail);
  assert.equal(system, 'Be "brief".\nTwo lines.');
  for (const flag of ['--tools', '--setting-sources']) assert.equal(a[a.indexOf(flag) + 1], '', `${flag} is not empty`);
  for (const flag of ['--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands']) assert.ok(a.includes(flag));
  assert.ok(!keys.includes('ANTHROPIC_API_KEY'), 'a key would be billed by the call');
  assert.deepEqual(u, { calls: 1, in: 702, out: 5 });
});

test('a plan at its limit and a missing sign-in end the run in one sentence, without its words', async () => {
  const ask = (answer) => claude('sonnet', used(), stand(answer))('s', 'u');
  await assert.rejects(ask({ is_error: true, result: "You've hit your limit SECRET" }), (/** @type {any} */ e) => e.stop && /reached its limit/.test(e.message) && !/SECRET/.test(e.message));
  await assert.rejects(ask({ is_error: true, api_error_status: 429, result: '' }), /reached its limit/);
  await assert.rejects(ask({ is_error: true, result: 'Not logged in · Please run /login' }), /not signed in/);
  await assert.rejects(ask({ is_error: true, result: 'SECRET' }), (/** @type {any} */ e) => e.stop && /no answer/.test(e.message) && !/SECRET/.test(e.message));
});

test('one lost answer after a good one leaves that mail out and goes on', async () => {
  assert.equal(await claude('sonnet', { calls: 3, in: 0, out: 0 }, stand({ is_error: true, result: 'overloaded' }))('s', 'u'), '');
});

test('a model name cannot carry a command', () => {
  assert.throws(() => model('claude-code:sonnet & calc'), /not a model of Claude Code/);
});

test('a program that is not there is seen, and Claude Code judges alone unless a key brings another maker', async () => {
  assert.equal(await installed(process.env, 'no-such-program-here'), false);
  assert.deepEqual(defaults({}, CLAUDE_CODE).judges, [CLAUDE_CODE]);
  assert.deepEqual(defaults({ OPENAI_API_KEY: 'x' }, CLAUDE_CODE).judges, [CLAUDE_CODE, 'openai:gpt-6.2-sol']);
});
