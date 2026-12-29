# Sortwise

Sortwise is a small application review tool I built for an internship assessment. I wanted the first pass to be easier to follow: paste an application, check the extracted details, compare role requirements with quoted evidence, and let a person choose what happens next.

The sample information is made up. The tool never rejects an applicant.

## What it does

- Saves the original application text through an Express API.
- Extracts a name, email, skills, links, availability and a short summary.
- Compares requirements with local rules, and lets a reviewer ask Groq for a second evidence pass.
- Flags repeated applications by email and marks missing email as unknown.
- Lets a reviewer choose **Take forward**, **Ask first** or **Hold**, then reset that choice.
- Keeps the application when analysis fails and asks for manual review.

## Tech I used

- **Frontend:** React 19 and Vite 8
- **API:** Node.js and Express 5
- **Storage:** JSON file in `data/`, written through a temporary file and rename
- **AI:** Groq Chat Completions API, optional and called only by the server
- **Tests:** Node's built-in test runner

## Run it locally

You need **Node.js 22.12 or newer**.

```bash
npm ci
npm run dev
```

Open <http://127.0.0.1:5173>. Vite forwards API requests to the Express server on port `3001`. The inbox starts empty; choose **Load sample** to try the made-up example.

To run the built version through Express:

```bash
npm run build
npm start
```

Then open <http://127.0.0.1:3001>.

Set `PORT` and `VITE_PORT` in `.env` to change the API and page ports. `.env.example` lists the optional settings.

## How I handled the AI call

Without a Groq key, the app uses a small local demo parser. To enable Groq, copy `.env.example` to `.env`, set `GROQ_API_KEY`, and restart the API. Keep `.env` local; it is ignored by Git. The key stays on the server and is never sent to the browser. With Groq configured, the application text is sent to Groq's OpenAI-compatible Chat Completions API using `GROQ_MODEL` (default: `openai/gpt-oss-20b`). Use made-up text for this demo.

I ask the model for a fixed JSON shape. The app checks extracted names, skills, availability and links against the source text. It chooses the email from the original text instead of trusting the model. The summary can use different wording, so I label it **AI summary, verify**. The model extracts information; it does not make a hiring decision.

Requirement matching first runs locally. In the **Compare** section, enter one role requirement per line, then click **Check with Groq** to request a semantic comparison for the selected application and those requirements. The button calls the app's Express API; the Groq key stays on the server. Results are labeled **AI suggested · verify** and include a quote that the server checks against the application text. The server also removes text caught by the pattern-based instruction filter before sending the application to Groq, and checks returned quotes for common negation wording. Read the original application before treating any result as evidence.

The page labels retained results **AI suggested · verify**. This is a screening aid, not proof: semantic mistakes and prompt-injection bypasses are still possible, so inspect the original application. If Groq is unavailable, the local matcher remains visible.

The first real comparison request with a longer requirements list returned Groq's **400 Failed to validate JSON** response. I changed comparison output to JSON mode and kept response validation on the server. A made-up nine-requirement profile now returns source quotes for DSA, OOP, DBMS and AI/ML, while unsupported age and availability requirements stay **Not found**.

I tested the live Groq path with made-up applications: a normal application, one containing an instruction aimed at the AI, and one with no email. All three returned **AI analyzed**; the instruction case showed a warning and did not add the requested Kubernetes skill, and the no-email case stayed without an email. I also submitted a made-up 50-line application from the browser. The summary described project work from across the profile, and the availability field kept the complete source phrase.

## What I caught and fixed while testing

I added regression tests for issues I found as I tried realistic wording:

- The local parser once read **“I am interested in building useful software”** as a person's name. I tightened the name check and added a test so an ordinary sentence stays a sentence.
- Experience years could be associated with the wrong skill. I kept each year count with its skill clause; **“5 years of Java and 1 year of React”** must not satisfy **“2+ years React”**. I added a test for this case.
- Instruction-like text could be mistaken for evidence, while ordinary wording could trigger a false warning. I refined the pattern checks and added tests for both instruction and normal-language examples.
- The first AI summary could focus on the opening line, and the availability card repeated wording such as “I can join from”. I changed the prompt to cover the full application and aim for a compact summary that fits about two phone lines. The card now shows the availability value (for example, **10 January**) while the original sentence stays available for review. I also fixed sentence splitting so a period in **Node.js** does not cut the summary in half.
- A written date like **10 January** did not match the default **Can start in two weeks** requirement. I added a date-aware check for upcoming dates near a relative availability window and a test that confirms the result quotes the original availability sentence.
- A model could mistake an unrelated date, such as a date of birth, for availability. I now accept availability only from a clear availability label or sentence and format calendar dates as **DD/MM/YYYY**. The matcher also recognizes common verb forms such as **Dance** and **Dancing**.
- Abbreviations such as **DSA** and **OOP** did not match their expanded role requirements. I added those equivalences and checks that use an education date range for graduation-year and current-enrollment requirements.
- **DBMS** and **LLMs** were missing their expanded requirement wording. I added local aliases and a Groq comparison action; its response is accepted only when the quoted evidence is present in the source and is not a detected instruction or common negation.
- **“Immediate joiner”** was missed when it appeared at the end of a long achievements line. Availability extraction now recognizes it and shows today's date in **DD/MM/YYYY** using India time, while filtering common negated and recruiter-side wording.
- I checked that a failed AI analysis still saves the application for manual review, malformed or damaged storage is reported and preserved, and repeated email addresses are flagged across the group.

One earlier Groq key was rejected with `401 Invalid API Key`. I replaced it in my local `.env` and reran the live checks successfully. The key itself is not included here.

## Checks I ran

On Node.js 24.24.0, I ran:

```bash
npm ci
npm test
npm run build
npm run lint
npm run format:check
```

The test suite passed **60/60** with no cancelled tests. `npm ci` reported **0 vulnerabilities**. I also checked the browser flow at desktop and phone-sized viewports. A phone-sized browser check is not the same as testing on a physical phone.

The automated Groq tests use mocked responses. The live Groq checks above were separate and used made-up application text.

## Prompt-injection handling and limits

I treat application text as untrusted. The app detects some instructions aimed at the AI or reviewer, excludes detected instruction text from evidence, and shows a warning. This check is pattern-based and can be bypassed by other wording. A warning does not prove that every instruction was found, and no warning does not prove that text is safe. Review the original application and every quoted match yourself.

This is an assessment prototype, not a production hiring system. It has no login or access control. Its local English-language matcher uses heuristics; Hindi and some mixed-language requirements may not match reliably. Groq suggestions can also be wrong even when the quoted text is real. Check the full application whenever a detail matters. Search and application deletion are not included.

For a short phone demo on a trusted private Wi-Fi network, run `npm run dev:lan` and open the computer's local network address on port `5173`. The app has no login, so do not use public Wi-Fi or real application data.

## Project map

```text
client/src/main.jsx          React page and review actions
client/src/matcher.js        Requirement matching and evidence selection
client/src/styles.css        Responsive layout
server/index.js              API routes and JSON-file storage
server/sorter.js             Local parser and optional Groq call
shared/promptSafety.js       Pattern-based instruction detection
*.test.js                    Automated checks
```

## Tools used

I used **OpenAI Codex and Claude** to help with implementation, debugging and test-writing. I reviewed the changes and ran the checks described above. **Groq** is the optional runtime AI provider; it is separate from those coding tools.
