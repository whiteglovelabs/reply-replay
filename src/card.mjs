// What a person may show: counts, and never a word of a mail.
import { SHORT } from './run.mjs';

const WHY = { decision: 'a decision only I could make', fact: 'a fact it did not have', more: 'something I added myself', tone: 'the tone', length: 'the length' };
const HOME = 'github.com/whiteglovelabs/reply-replay';
export const SHOW = `https://${HOME}/issues/new?template=card.yml`;
const missing = (c) => Object.entries(c.causes).filter(([k]) => WHY[k]).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${WHY[k]} ${n}`);
const by = (c, meta) => `Drafts: ${meta.model}. ${meta.judges.length > 1 ? 'Both judges had to agree' : 'Judge'}: ${meta.judges.join(', ')}. ${c.tries > 1 ? `Mean of ${c.tries} tries. ` : ''}${meta.when}.`;
const parts = (c) => [[`replies up to ${SHORT} words`, c.short], ['longer replies', c.long]].filter(([, p]) => p.n);

export const text = (c, meta) => [
  `${c.n} mails I had already answered. How many AI drafts could I have sent?`, '',
  `  ${String(c.blind).padStart(3)} of ${c.n}  from the mail alone`,
  `  ${String(c.asked).padStart(3)} of ${c.n}  after one short question to me`, '',
  ...parts(c).map(([name, p]) => `  ${name} (${p.n}): ${p.blind} alone, ${p.asked} after the question`),
  ...(missing(c).length ? [`  What the drafts lacked: ${missing(c).join(', ')}`] : []), '',
  by(c, meta), HOME, '',
].join('\n');

const esc = (s) => String(s).replace(/[&<>"]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[x]);

export function svg(c, meta) {
  const W = 1200, X = 72, WIDE = W - 2 * X;
  const line = (y, size, s, more = '') => `<text x="${X}" y="${y}" font-size="${size}" ${more}>${esc(s)}</text>`;
  const bar = (y, n, label, colour) => `${line(y, 29, label, 'fill="#3d4451"')}
<rect x="${X}" y="${y + 18}" width="${WIDE - 200}" height="58" rx="6" fill="#e6e3dc"/><rect x="${X}" y="${y + 18}" width="${((WIDE - 200) * n) / (c.n || 1)}" height="58" rx="6" fill="${colour}"/>
<text x="${W - X}" y="${y + 67}" font-size="58" font-weight="700" text-anchor="end">${n}<tspan font-size="29" font-weight="400" fill="#3d4451" dx="12">of ${c.n}</tspan></text>`;
  const why = missing(c).slice(0, 3);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="675" viewBox="0 0 ${W} 675" font-family="Segoe UI, Helvetica Neue, Arial, DejaVu Sans, sans-serif" fill="#14181f">
<rect width="${W}" height="675" fill="#faf8f3"/>
${line(92, 45, `${c.n} mails I had already answered.`, 'font-weight="700"')}
${line(146, 45, 'How many AI drafts could I have sent?', 'font-weight="700"')}
${bar(222, c.blind, 'From the mail alone', '#8b93a1')}
${bar(352, c.asked, 'After one short question to me', '#0b6e4f')}
${parts(c).map(([name, p], i) => line(490, 25, `${name[0].toUpperCase()}${name.slice(1)}: ${p.blind} → ${p.asked} of ${p.n}`).replace(`x="${X}"`, `x="${X + i * 480}"`)).join('\n')}
${why.length ? line(534, 25, `Lacking: ${why.join(', ')}`) : ''}
${line(604, 21, by(c, meta), 'fill="#5a6270"')}
${line(638, 21, HOME, 'fill="#0b6e4f" font-weight="700"')}
</svg>`;
}

export async function png(picture) {
  const { Resvg } = await import('@resvg/resvg-js');
  return new Resvg(picture, { fitTo: { mode: 'width', value: 2400 }, font: { loadSystemFonts: true, defaultFontFamily: 'Arial' } }).render().asPng();
}

/** For the person alone: every draft beside what they really sent, to judge for themselves. */
export function drafts(all) {
  const rows = [...Map.groupBy(all, (r) => r.at).values()].map((turns) => ({ ...turns[0], turns }));
  const fit = (r, k) => (r.turns.length > 1 ? `, fit in ${r.turns.filter((t) => t[k].fit).length} of ${r.turns.length} tries` : '');
  const said = (d) => (d.verdicts ? d.verdicts.map((v) => `${v?.verdict ?? 'unread'}${v?.verdict === 'asis' ? '' : ` (${v?.cause ?? ''})`}`).join(', ') : 'not judged');
  const block = (title, body) => `<h3>${esc(title)}</h3><pre>${esc(body ?? '')}</pre>`;
  return `<!doctype html><meta charset="utf-8"><title>Drafts beside what I sent</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;color:#14181f;background:#faf8f3}pre{white-space:pre-wrap;font:inherit;background:#fff;padding:.8rem;border-radius:6px}h2{margin-top:3rem;border-top:2px solid #ccc;padding-top:1rem}h3{margin:.8rem 0 .2rem;font-size:.9rem}</style>
<h1>Drafts beside what I sent</h1><p>This page holds your mail. It is on this computer only. It shows the first try of each mail.</p>
${rows.map((r, i) => `<h2>${i + 1}. ${esc(r.mail.subject)}</h2>${block(`From ${r.mail.from}`, r.mail.body)}${block('What I sent', r.sent)}${block(`Draft from the mail alone: ${said(r.blind)}${fit(r, 'blind')}`, r.blind.draft)}${r.question ? block('The question', `${r.question}\n${r.answer || '(my reply does not answer it)'}`) : ''}${r.settled ? block(`Draft after the question: ${said(r.asked)}${fit(r, 'asked')}`, r.asked.draft) : ''}`).join('\n')}`;
}
