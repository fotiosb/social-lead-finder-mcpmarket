# Agent protocol: what the search prints, and the answer to each

For any AI agent running this skill, including smaller ones (a Llama-based coding agent, for
example). SKILL.md has the full workflow; this is the short list. Run commands from the user's
project folder. Run `search` and `report` **in the background** and watch their output for these
lines (with a Monitor, filter on `NEEDED|READY|SUBMITTED|LEAD GOAL|LLAMA SETUP|Done`). Answer straight away,
without asking the user, unless the line says to ask them.

Files you write are JSON. Code fences, a sentence around the JSON, curly quotes and a trailing
comma are tolerated, but plain JSON is best. Always copy the `requestId` you were given.

| The line starts with | What to do |
|---|---|
| `KEYWORD IDEAS NEEDED` | Read `leadfinder/keyword-ideas-needed.json`. Write `leadfinder/keyword-ideas.json`: `{"requestId": "<id>", "ideas": [{"keyword": "...", "why": "..."}]}`, 12 to 15 short keywords (1 to 4 words), none already chosen. Within 1 to 2 minutes. |
| `GROUP IDEAS NEEDED` | Read `leadfinder/group-ideas-needed.json`. Web-search public Facebook groups about the subject, biggest and busiest first. Write `leadfinder/group-ideas.json`: `{"requestId": "<id>", "groups": [{"url": "https://www.facebook.com/groups/...", "name": "...", "why": "..."}]}`. No web search? Write `"groups": []` at once. Within 2 minutes. |
| `LOGIN NEEDED` / `CHECK NEEDED` | The user logs in or completes the check in the Social Lead Finder window. Tell them in one line. Never type passwords or solve checks. With the form, the search goes on by itself. Exit code 3 (login) or 4 (check) without the form: run the same command again once they are done, or add `--skip <platform>`. |
| `FORM NOT SUBMITTED` (exit 5) | Nothing was chosen in the form. Ask the user whether to open it again. |
| `REVIEW NEEDED` | Above it is a list of posts (`p12`) and comment leads (`c3`) and `WHAT THE USER PROMOTES`. Keep the real leads (asking about it, looking for it, needing it, comparing, showing interest). Drop the rest: `node scripts/collect-browser.js report --drop p2,p7,c3` (or just `report` when all are fine). Correct asking marks on the same command: `--not-asking p21`, `--asking p9`. |
| `LEAD GOAL` / `KEYWORDS SO FAR` / `KEYWORDS NEEDED` | A lead goal is running. On the same `report` command as your drops add 5 to 10 new keywords (`--add-keywords "a,b"`), put the best first (`--keywords-first "a"`), and retire useless ones (`--drop-keywords "x"`). No "near me" or places unless the line says the user works locally. Never re-add a keyword. The next round starts when you run it. Pass the `Lead goal: N of M` line on to the user in one line. |
| `DRAFTS NEEDED` (exit 6) | The user wants you to write replies. Follow `leadfinder/drafts-needed.json`, then `node scripts/collect-browser.js report --drafts <your file>` in the background. |
| `LLAMA SETUP:` / `LLAMA SETUP DONE` / `LLAMA SETUP STOPPED` | The user chose the free local Llama; the tool downloads and installs it by itself (stopped: the form was closed or they went on with you; it resumes another time). Nothing to do; the form waits. |
| `LLAMA SETUP FAILED:` | Tell the user the reason in one line; the form offers Try again or their AI agent. |
| `AI: the free local Llama checks the leads` / `For the local Llama (...)` | Llama does the checks and keyword steps for this search, in the same process: those lines are its questions, not yours. Do not run `report` for them. |
| `LLAMA NOT READY` | Only with Llama as the AI: Ollama can't be reached. `node scripts/llama-setup.js status`; with the user's OK to download, `install --yes`; then `report --agent llama`. |
| `Done:` with no `REVIEW NEEDED` | The pages are open in the window; tell the user in a short summary. |

Never: press Post, Send, Reply or Join on any platform; type passwords; solve CAPTCHAs; post
anything automatically. The desk only fills a reply box, and the user presses the platform's own
button.

Unknown ids are refused with an error that names them: run `report --list` to see the ids again.
