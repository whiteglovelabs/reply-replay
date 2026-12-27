// The reader's own Claude Code answers in place of a key. It gets no tools, no settings, no memory of this computer, and keeps no transcript.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const AT_ONCE = 6, MINUTES = 5;
const FLAGS = ['-p', '--tools', '""', '--setting-sources', '""', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--output-format', 'json'];
const stop = (message) => Object.assign(new Error(message), { stop: true });

/** The keys are taken out of its environment, so it runs on the sign-in and never on a bill by the call. */
const signedIn = (env) => ({ ...Object.fromEntries(Object.entries(env).filter(([k]) => !/^(ANTHROPIC_(API_KEY|AUTH_TOKEN)|CLAUDECODE)$/i.test(k))), CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' });

// A shell, because npm installs `claude` on Windows as a .cmd. The line holds only fixed words, a checked name and our own file names; mail goes by stdin.
const start = (line, options) => spawn(line, { shell: true, windowsHide: true, ...options });

export const installed = (env = process.env, program = 'claude') => new Promise((ok) => {
  const c = start(`${program} --version`, { env, stdio: 'ignore', timeout: 20_000 });
  c.on('error', () => ok(false)); c.on('close', (code) => ok(code === 0));
});

export function claude(name, used, { env = process.env, program = 'claude' } = {}) {
  if (!/^[\w.-]+$/.test(name)) throw new Error(`"${name}" is not a model of Claude Code. Try claude-code:sonnet.`);
  const dir = mkdtempSync(join(tmpdir(), 'reply-replay-')), files = new Map(), waiting = [];
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  const file = (system) => {
    if (!files.has(system)) { files.set(system, `system-${files.size}.txt`); writeFileSync(join(dir, files.get(system)), system); }
    return files.get(system);
  };
  let going = 0;
  const once = (system, user) => new Promise((ok, no) => {
    const c = start([program, ...FLAGS, '--model', name, '--system-prompt-file', file(system)].join(' '), { cwd: dir, env: signedIn(env), stdio: ['pipe', 'pipe', 'ignore'], timeout: MINUTES * 60_000 });
    let out = ''; c.stdout.setEncoding('utf8').on('data', (x) => { out += x; });
    c.stdin.on('error', () => {}); c.stdin.end(user);
    c.on('error', no); c.on('close', () => ok(out));
  });
  return async (system, user) => {
    if (going >= AT_ONCE) await new Promise((ok) => waiting.push(ok)); else going++;
    try {
      let a; try { a = JSON.parse(await once(system, user)); } catch { a = null; }
      if (a && !a.is_error) {
        used.calls++; used.in += (a.usage?.input_tokens ?? 0) + (a.usage?.cache_creation_input_tokens ?? 0) + (a.usage?.cache_read_input_tokens ?? 0); used.out += a.usage?.output_tokens ?? 0;
        return a.result ?? '';
      }
      // Its own words can repeat the mail, so only what they are about is said.
      const said = String(a?.result ?? '');
      if (a?.api_error_status === 429 || /\blimit\b/i.test(said)) throw stop('Your Claude plan has reached its limit for now.');
      if ([401, 403].includes(a?.api_error_status) || /log ?in|sign ?in/i.test(said)) throw stop('Claude Code is not signed in. Run `claude` once and sign in.');
      if (!used.calls) throw stop(`Claude Code gave no answer with the model ${name}. Try \`claude -p hello --model ${name}\`.`);
      return '';
    } finally { const next = waiting.shift(); if (next) next(); else going--; }
  };
}
