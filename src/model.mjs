// One question to a model, one JSON object back. Plain fetch, or the reader's own Claude Code; the only address mail goes to stands here.
import { claude as program } from './claude.mjs';

const DEFAULT = { anthropic: 'claude-sonnet-5-6', openai: 'gpt-6.2-sol', openrouter: 'anthropic/claude-sonnet-5.6', second: 'openai/gpt-6.2-sol' }; // row: replay
const PROVIDERS = {
  anthropic: { url: 'https://api.anthropic.com/v1', key: 'ANTHROPIC_API_KEY' },
  openai: { url: 'https://api.openai.com/v1', key: 'OPENAI_API_KEY', limit: 'max_completion_tokens' },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai', key: 'GEMINI_API_KEY', maker: 'google' },
  openrouter: { url: 'https://openrouter.ai/api/v1', key: 'OPENROUTER_API_KEY' },
  local: { url: 'http://localhost:11434/v1' },
  'claude-code': { url: 'https://api.anthropic.com/v1', maker: 'anthropic', program: true },
};
export const CLAUDE_CODE = `claude-code:${DEFAULT.anthropic}`;
export const KEYS = Object.values(PROVIDERS).map((p) => p.key).filter(Boolean);
const LIMIT = 4000, TURNS = 8, QUIET = 600_000, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Which models draft and judge when nobody says: the first key found drafts, and a second maker judges beside it. */
export function defaults(env, model) {
  const held = Object.keys(PROVIDERS).filter((p) => DEFAULT[p] && env[PROVIDERS[p].key]);
  const first = model ?? (held[0] && `${held[0]}:${DEFAULT[held[0]]}`);
  if (!first) return {};
  const { maker, provider } = make(first);
  if (provider === 'local') return { model: first, judges: [first] }; // what stays on this computer is judged on it
  const second = [...held.map((p) => `${p}:${DEFAULT[p]}`), ...(env.OPENROUTER_API_KEY ? [`openrouter:${DEFAULT.second}`] : [])].find((s) => make(s).maker !== maker);
  return { model: first, judges: [first, second].filter(Boolean) };
}

function make(spec) {
  const [provider, ...rest] = spec.split(':'), name = rest.join(':'), p = PROVIDERS[provider];
  if (!p || !name) throw new Error(`"${spec}" is not a model. Write it as provider:model, with one of ${Object.keys(PROVIDERS).join(', ')}.`);
  return { provider, name, p, maker: p.maker ?? (provider === 'openrouter' ? name.split('/')[0] : provider) };
}

/** Each model answers one question without mail before any mail goes out. A second judge nobody asked for is left out when its key does not open it. */
export async function ready(drafter, judges, asked) {
  const tried = new Map([drafter, ...judges].map((m) => [m, null]));
  await Promise.all([...tried.keys()].map(async (m) => { try { await m.ask('Answer with one JSON object: {"ok": true}', 'Are you there?', ['ok']); } catch (e) { tried.set(m, e); } }));
  for (const [m, trouble] of tried) {
    if (!trouble) continue;
    if (asked || m === drafter || m === judges[0]) throw trouble;
    return { judges: [judges[0]], said: `${trouble.message} ${judges[0].name} judges alone.` };
  }
  return { judges };
}

export function json(text, keys) {
  const at = text.indexOf('{'), to = text.lastIndexOf('}');
  const value = JSON.parse(text.slice(at, to + 1));
  if (keys.some((k) => !(k in value))) throw new Error('a key is missing');
  return value;
}

export function model(spec, { env = process.env, url, pause = wait } = {}) {
  const { provider, name, p, maker } = make(spec);
  if (p.key && !env[p.key]) throw new Error(`${spec} needs ${p.key} in the environment.`);
  const base = provider === 'local' && url ? url.replace(/\/$/, '') : p.url;
  const used = { calls: 0, in: 0, out: 0 };
  const claude = provider === 'anthropic', signed = p.program && program(name, used, { env });
  const headers = { 'content-type': 'application/json', ...(claude ? { 'x-api-key': env[p.key], 'anthropic-version': '2023-06-01' } : p.key && { authorization: `Bearer ${env[p.key]}` }), ...(provider === 'openrouter' && { 'x-session-id': 'reply-replay.trial:-' }) };
  const request = (system, user) => JSON.stringify(claude
    ? { model: name, max_tokens: LIMIT, system, messages: [{ role: 'user', content: user }] }
    : { model: name, [p.limit ?? 'max_tokens']: LIMIT, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] });

  // A busy host slows every call to it, not one alone: half as many at once, and none before the pause is over.
  let wide = 48, going = 0, until = 0, heard = Date.now();
  const turn = async () => { while (going >= wide || Date.now() < until) await pause(Math.max(50, until - Date.now())); going++; };
  const stop = (message) => Object.assign(new Error(message), { stop: true });

  async function send(system, user) {
    if (signed) return signed(system, user);
    for (let failed = 0; ;) {
      let r, trouble, said = '';
      await turn();
      try {
        r = await fetch(`${base}/${claude ? 'messages' : 'chat/completions'}`, { method: 'POST', headers, body: request(system, user), signal: AbortSignal.timeout(provider === 'local' ? 900_000 : 120_000) });
        said = await r.text();
      } catch (e) { r = null; trouble = e.cause?.code ?? e.name; } finally { going--; }
      if (r?.ok) {
        let a; try { a = JSON.parse(said); } catch { return ''; }
        const u = a.usage ?? {};
        heard = Date.now();
        used.calls++; used.in += u.input_tokens ?? u.prompt_tokens ?? 0; used.out += u.output_tokens ?? u.completion_tokens ?? 0;
        return (claude ? a.content?.filter((c) => c.type === 'text').map((c) => c.text).join('') : a.choices?.[0]?.message?.content) ?? '';
      }
      let why = '', kind = ''; try { const e = JSON.parse(said).error; why = String(e?.message ?? '').split(/\n|(?<=\.) /)[0].slice(0, 200).replace(/\.$/, ''); kind = `${e?.code} ${e?.type}`; } catch { /* no reason given */ } // never the raw answer: it can repeat the mail
      if (r?.status === 401) throw stop(`${p.key ?? 'The server'} was refused.`);
      if (r?.status === 402 || (r && r.status < 500 && (/insufficient_quota|billing/.test(kind) || /^Your credit balance/.test(why)))) throw stop('The account has no credit left.');
      if (r && r.status !== 429 && r.status < 500) {
        if (used.calls && [400, 403, 413, 422].includes(r.status)) throw Object.assign(new Error(why), { skip: true }); // this mail alone
        throw stop(`${base} does not give ${name} (${r.status})${why && `: ${why}`}.`);
      }
      if (trouble === 'ECONNREFUSED' && !used.calls) throw stop(`Nothing answers at ${base}.`);
      const pace = 1000 * Math.min(90, Number(r?.headers.get('retry-after')) || 2 ** (failed + 1));
      if (r?.status === 429) {
        if (Date.now() - heard > QUIET) throw stop(`${new URL(base).host} was too busy for ten minutes.`);
        if (Date.now() >= until) { wide = Math.max(1, Math.floor(Math.min(wide, going + 1) / 2)); until = Date.now() + pace; }
        continue;
      }
      if (++failed === TURNS) throw stop(`${new URL(base).host} did not answer after ${TURNS} tries (${r?.status ?? trouble}).`);
      await pause(pace);
    }
  }
  return {
    spec, name, maker, used, local: provider === 'local', signed: !!signed, host: new URL(base).host, here: /^(localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(base).hostname),
    /** The answer as an object, or null when it cannot be read twice or the host turns this mail down. */
    async ask(system, user, keys) {
      for (let turn = 0; turn < 2; turn++) try { return json(await send(system, user), keys); } catch (e) { if (e.stop) throw e; if (e.skip) return null; }
      return null;
    },
  };
}
