# reply-replay

**We took 200 mails we had already answered, hid our replies and had an AI write them. 39 drafts were fit to send. When it could ask us one short question first, 58 were.**

What would it be on your mail? One command tells you, on your own computer. If you use Claude Code, you need no key:

```
npx -y github:whiteglovelabs/reply-replay "All mail.mbox"
```

It takes 30 mails you already answered, hides your reply, has a model write one, and judges it against what you really sent. Then it does the same with one question asked first. You get a card with counts and no word of your mail:

![Of 30 mails, 3 AI drafts were fit to send from the mail alone, and 13 after one short question](card.png)

That card is a mailbox of the public [Enron archive](https://www.cs.cmu.edu/~enron/).

## Run it

You need [Node 22](https://nodejs.org) or later, [git](https://git-scm.com), and one of these:

- **[Claude Code](https://code.claude.com), signed in.** It is used when no key is set. A run tries each mail once, takes about three minutes and counts against your plan's limits: about 170 calls and 200,000 tokens for 30 mails.
- **A key** in `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `OPENROUTER_API_KEY`. A run tries each mail five times, takes one to two minutes once your mail is read, longer when your key allows few calls a minute, and used US$2 to 3 of Claude Sonnet 5.6. `--tries 1` costs a fifth and gives a rougher count.

Your mail comes from one of these:

- **Google Takeout, Thunderbird, Apple Mail:** the `.mbox` export. Give both Inbox and Sent if they are separate files.
- **Outlook:** the `.pst` export, with one more package:
  `npx -y -p pst-extractor -p github:whiteglovelabs/reply-replay reply-replay mail.pst`
- **A folder of `.eml` files.**
- **Gmail, without an export:** put an [app password](https://myaccount.google.com/apppasswords) in `GMAIL_APP_PASSWORD` and use `--gmail you@gmail.com`. It opens your mailbox read-only.

Useful options (`--help` has them all):

- `--model openai:gpt-6.2-sol` drafts with another model: `anthropic`, `openai`, `gemini`, `openrouter`, `local` or `claude-code`. Gemini needs its model named, and its key in `GEMINI_API_KEY`.
- `--model local:<name>` uses Ollama, LM Studio or anything else that speaks the OpenAI protocol. Nothing leaves your computer.
- `--skip bank.com,"project x"` leaves out conversations with these people, domains or words in the subject.
- `--judge` picks the judge. Give it twice for two; both must then agree.

## Show your card

Fit to send, of 30 mails each, drafted by Claude Sonnet 5.6:

| Mailbox | From the mail alone | After one question |
|---|---|---|
| Enron, the card above | 3 | 13 |
| Enron, another person | 4 | 7 |
| Our own mail, two runs | 5 and 5 | 8 and 9 |

[Add yours](https://github.com/whiteglovelabs/reply-replay/issues/new?template=card.yml): a card holds counts and no word of your mail. [See what others got](https://github.com/whiteglovelabs/reply-replay/issues?q=label%3Acard).

## Where your mail goes

The text of the chosen conversations goes to the model you picked, with your key or your Claude Code sign-in, and nowhere else. The program names that address and waits for Enter before it sends anything. It has no server and counts no users.

With Claude Code, the program starts your own `claude` for each question. It gives it no tools and none of your settings, keeps no transcript, and never reads your sign-in. The data settings of your Claude account apply.

It writes four files to `reply-replay-out`. `card.png`, `card.txt` and `counts.json` hold counts only. `drafts.html` holds your mail, with every draft beside your real reply. That one is for you: read it and see if you agree with the judge.

## How it counts

1. It finds mails from people that you answered, one per conversation, and picks 30 by a fixed draw, so a second run takes the same ones. Newsletters and robots are left out. Quoted text and signatures that are marked as such are cut, in plain and in HTML mail.
2. The model drafts a reply from the mail and the conversation before it.
3. The model may ask one closed question. A second call, which sees your real reply, answers it in a few words, as you would have on your phone. If your reply does not settle the question, the first draft stands. Otherwise the model drafts again.
4. A judge compares each draft with your real reply. Fit to send means as it is, or with a phrase changed. The judge is not told which kind of draft it reads. With keys for two of Anthropic, OpenAI and OpenRouter, or with OpenRouter alone, two judges have to agree. If your key does not open the second one, the program says so and one judges.
5. With a key, each mail is tried five times and the card shows the mean. With one try, two runs were within 5 points of each other 57% of the time; with five, 92%.

The question is answered from your real reply, so the second number is what a well-chosen question can reach. The judge is a model too: `drafts.html` is there to check it.

## Who made this

[White Glove Labs](https://www.whiteglovelabs.ai/insights/ai-email-assistant-real-mail?utm_source=github&utm_medium=repository&utm_campaign=connect-125) in Ottawa. We build Connect: it runs the rules you write in Claude or ChatGPT when mail arrives in Gmail or Outlook. It is by invitation: [write to us](mailto:info@whiteglovelabs.ai?subject=Connect%20invitation%20%28reply-replay%29) to be invited. The 200 mails at the top were our own test, judged by Claude and Codex; this tool is that test made for anyone. MIT licence.
