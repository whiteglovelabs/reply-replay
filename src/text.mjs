// Only what the sender wrote in this mail. A quoted reply left in would hand the judge the answer of an older mail.
import { Parser } from 'htmlparser2';

const DROP = new Set(['style', 'script', 'head', 'title']);
const LINES = new Set(['br', 'p', 'div', 'tr', 'li', 'hr', 'blockquote', 'table']);
const ASIDE = /gmail_attr|moz-cite-prefix|yahoo_quoted|gmail_signature|ms-outlook-mobile-signature|(^|[\s_])Signature\b/;
const OUTLOOK = /divRplyFwdMsg|appendonsend|OLK_SRC_BODY_SECTION/;
const OUTLOOK_LINE = /border-top:\s*solid\s*#(e1e1e1|b5c4df)/i;
const WROTE = /^\W*(On|Le|Am|El|Il|Op|Em)\b.*\d.*(wrote|écrit|schrieb|escribió|scritto|schreef|escreveu)(?!\p{L}).*:\W*$/iu;
const FROM = /^\W*(From|De|Von|Da|Van)\W{0,3}:/i;
const SENT = /^\W*(Sent|Date|Envoyé|Gesendet|Enviad[oa]|Inviato|Verzonden)(?!\p{L}).{0,8}?:/iu;
const DIVIDER = /^\W*-{2,}\s*(Original|Forwarded|Message d'origine|Ursprüngliche)|^\s*_{10,}\s*$/i;
const NOTES = /\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}:\d{2}(:\d{2})?\s*[AP]M/i; // Lotus Notes: name, date, To:
const PHONE = /^\s*(Sent from my |Envoyé de mon |Von meinem .* gesendet|Get Outlook for )/i;

function flat(html) {
  let out = '', depth = 0, skip = 0, end = false;
  const parser = new Parser({
    onopentag(tag, a) {
      depth++;
      if (end || skip) return;
      const mark = `${a.class ?? ''} ${a.id ?? ''}`;
      if (OUTLOOK.test(mark) || (tag === 'div' && OUTLOOK_LINE.test(a.style ?? ''))) { end = true; return; }
      if (LINES.has(tag)) out += '\n';
      if (DROP.has(tag) || ASIDE.test(mark)) skip = depth;
      // Gmail also makes a plain blockquote for indented text, which is the sender's own.
      else if (tag === 'blockquote' && (a.type === 'cite' || /quote/.test(mark) || attribution(out.trimEnd().split('\n')))) { out += '>\n'; skip = depth; }
    },
    onclosetag(tag) {
      if (skip === depth) skip = 0;
      else if (!skip && !end && LINES.has(tag) && tag !== 'br') out += '\n';
      depth--;
    },
    ontext(t) { if (!skip && !end) out += t.replace(/\s+/g, ' '); },
  }, { decodeEntities: true });
  parser.end(html);
  return out;
}

/** How many of the last lines are "On ... wrote:", which mail programs wrap; 0 when they are not. */
function attribution(lines) {
  for (let n = 1; n <= Math.min(4, lines.length); n++) if (WROTE.test(lines.slice(-n).join(' '))) return n;
  return 0;
}

function cut(text) {
  const kept = [];
  const lines = text.replace(/\r/g, '').replace(/[ \t\u00a0\u200b\ufeff]+/g, ' ').split('\n');
  const near = (i, re) => lines.slice(i + 1, i + 5).some((l) => re.test(l));
  const dropAttribution = () => {
    while (kept.length && !kept.at(-1).trim()) kept.pop();
    const n = attribution(kept);
    if (n) kept.length -= n;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*>/.test(line)) { dropAttribution(); continue; }
    if (/^-- ?$/.test(line) || DIVIDER.test(line) || (FROM.test(line) && near(i, SENT))) break;
    if (NOTES.test(line) && near(i, /^\W*To:/i)) { if (!/[a-z]{2}/i.test(line.replace(NOTES, ''))) kept.pop(); break; }
    if (PHONE.test(line)) continue;
    kept.push(line);
    const n = attribution(kept);
    if (n && !lines.slice(i + 1).find((l) => l.trim())?.trim().startsWith('>')) { kept.length -= n; break; }
  }
  return kept.map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function own({ text, html }) {
  const stub = !text?.trim() || (html && text.length < 300 && /\bHTML\b/.test(text));
  return cut(stub && html ? flat(html) : text ?? '');
}
