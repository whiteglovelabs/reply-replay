import assert from 'node:assert/strict';
import { test } from 'node:test';
import { own } from './text.mjs';

test('HTML only, from Gmail: the quote goes, the answer stays', () => {
  assert.equal(own({ html: '<style>p{}</style><div dir="ltr">Yes, Tuesday.<br>Ana</div><br><div class="gmail_quote"><div class="gmail_attr">On Mon, 3 Mar 2025 at 10:00, Bo &lt;bo@example.com&gt; wrote:<br></div><blockquote class="gmail_quote">Tuesday or Friday?</blockquote></div>' }), 'Yes, Tuesday.\nAna');
});
test('an answer below the quote stays', () => {
  assert.equal(own({ html: '<div class="gmail_quote"><div>On 3 Mar 2025, Bo wrote:</div><blockquote type="cite">Friday?</blockquote></div><div>Friday it is.</div>' }), 'Friday it is.');
  assert.equal(own({ text: 'On 3 Mar 2025, Bo wrote:\n> Friday?\n\nFriday it is.\n\n> And where?\nAt yours.' }), 'Friday it is.\nAt yours.');
});
test('Outlook HTML ends at its line and its header block', () => {
  assert.equal(own({ html: '<p>Fine with me.</p><div style="border:none;border-top:solid #E1E1E1 1.0pt"><p><b>From:</b> Bo<br><b>Sent:</b> Monday</p></div><p>Can we move it?</p>' }), 'Fine with me.');
  assert.equal(own({ html: '<div>Fine.</div><hr><div id="x_divRplyFwdMsg">From: Bo</div><div>Can we?</div>' }), 'Fine.');
  assert.equal(own({ text: 'Fine.\r\n\r\nFrom: Bo <bo@example.com>\r\nSent: Monday\r\nTo: Ana\r\n\r\nCan we?' }), 'Fine.');
  assert.equal(own({ text: 'Fine.\n\n -----Original Message-----\nFrom: Bo\n\nCan we?' }), 'Fine.');
});
test('a wrapped attribution goes, in English and in French', () => {
  assert.equal(own({ text: 'Oui.\n\nLe lun. 3 mars 2025 à 10:00, Bo Example\n<bo@example.com> a écrit :\n\n> On y va ?' }), 'Oui.');
  assert.equal(own({ text: 'Yes.\n\nOn Mon, 3 Mar 2025 at 10:00, Bo Example <\nbo@example.com> wrote:\n\nShall we?' }), 'Yes.');
});
test('Lotus Notes: name, date and To end the mail', () => {
  assert.equal(own({ text: 'Will do.\n\n\n\nBo Example\n01/23/2001 09:30 AM\nTo:\tAna Example\ncc:\nSubject:\tPlan\n\nCan you?' }), 'Will do.');
});
test('signatures go; a mail that quotes nothing stays whole', () => {
  assert.equal(own({ text: 'Yes.\n-- \nAna Example\nDirector' }), 'Yes.');
  assert.equal(own({ text: 'Yes.\n\nSent from my iPhone' }), 'Yes.');
  const whole = 'Hello Bo,\n\nFrom: here it takes an hour.\nOn Monday he wrote to me.\n\nAna';
  assert.equal(own({ text: whole }), whole);
  assert.equal(own({ html: '<blockquote style="margin:0 0 0 40px">mine</blockquote>' }), 'mine');
});
test('Spanish, Portuguese and French quotes go, and a signature Outlook marks', () => {
  assert.equal(own({ text: 'Sí.\n\nEl lun, 3 mar 2025 a las 10:00, Bo (<bo@example.com>) escribió:\n\n¿Vamos?' }), 'Sí.');
  assert.equal(own({ text: 'Sim.\n\nDe: Bo\nEnviada em: segunda-feira\nPara: Ana\n\nVamos?' }), 'Sim.');
  assert.equal(own({ text: 'Oui.\n\nDe : Bo\nEnvoyé : lundi\nÀ : Ana\n\nOn y va ?' }), 'Oui.');
  assert.equal(own({ html: '<div>Yes.</div><div id="Signature"><p>Ana</p><p>555 0100</p></div>' }), 'Yes.');
});
