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
// `exec` and taskkill: what outlives its time ends with the shell that holds it.
function start(line, minutes, options) {
  const windows = process.platform === 'win32', c = spawn(windows ? line : `exec ${line}`, { shell: true, windowsHide: true, ...options });
  const late = setTimeout(() => (windows ? spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10_000 }) : c.kill('SIGKILL')), minutes * 60_000);
  c.on('close', () => clearTimeout(late));
  return c;
}

/** Why there is no answer. Its own words can repeat the mail, so only what they are about is said; null is this mail alone. */
function trouble(a, name, answered) {
  const said = String(a?.result ?? '');
  if (a?.api_error_status === 429 || /\blimit\b/i.test(said)) return stop('Your Claude plan has reached its limit for now.');
  if ([401, 403].includes(a?.api_error_status) || /log ?in|sign ?in/i.test(said)) return stop('Claude Code is not signed in. Run `claude` once and sign in.');
  return answered ? null : stop(`Claude Code gave no answer with the model ${name}. Try \`claude -p hello --model ${name}\`.`);
}

const tokens = (u = {}) => (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);

export const installed = (env = process.env, program = 'claude') => new Promise((ok) => {
  const c = start(`${program} --version`, 0.3, { env, stdio: 'ignore' });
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
    const c = start([program, ...FLAGS, '--model', name, '--system-prompt-file', file(system)].join(' '), MINUTES, { cwd: dir, env: signedIn(env), stdio: ['pipe', 'pipe', 'ignore'] });
    let out = ''; c.stdout.setEncoding('utf8').on('data', (x) => { out += x; });
    c.stdin.on('error', () => {}); c.stdin.end(user);
    c.on('error', no); c.on('close', () => ok(out));
  });
  return async (system, user) => {
    if (going >= AT_ONCE) await new Promise((ok) => waiting.push(ok)); else going++;
    try {
      const out = await once(system, user);
      let a = null; try { a = JSON.parse(out); } catch { /* no-silent-fallback: no answer at all is told by trouble() below */ }
      if (!a || a.is_error) {
        const why = trouble(a, name, used.calls);
        if (why) throw why;
        return '';
      }
      used.calls++; used.in += tokens(a.usage); used.out += a.usage?.output_tokens ?? 0;
      return a.result ?? '';
    } finally { const next = waiting.shift(); if (next) next(); else going--; }
  };
}
