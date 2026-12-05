# Agent protocol: what the search prints, and the answer to each

For any AI agent running this skill, including smaller ones (a Llama-based coding agent, for
example). SKILL.md has the full workflow; this is the short list. Run commands from the user's
project folder. Run `search` and `report` **in the background** and watch their output for these
lines (with a Monitor, filter on `NEEDED|READY|SUBMITTED|LEAD GOAL|DATE WINDOW|LLAMA SETUP|Done`). Answer straight away,
without asking the user, unless the line says to ask them.

Files you write are JSON. Code fences, a sentence around the JSON, curly quotes and a trailing
comma are tolerated, but plain JSON is best. Always copy the `requestId` you were given.

| The line starts with | What to do |
|---|---|
| `KEYWORD IDEAS NEEDED` | Read `leadfinder/keyword-ideas-needed.json`. Write `leadfinder/keyword-ideas.json`: `{"requestId": "<id>", "ideas": [{"keyword": "...", "why": "..."}]}`, 12 to 15 short keywords (1 to 4 words), none already chosen. Within 1 to 2 minutes. |
| `GROUP SEARCHES NEEDED` | Read `leadfinder/group-searches-needed.json`. Write `leadfinder/group-searches.json`: `{"requestId": "<id>", "searches": ["pc help", "..."]}`, 6 to 10 Facebook group searches of 1 to 3 words naming the communities where the leads gather (hobby, problem, trade), not the product's name alone, no buy-and-sell. Within 2 minutes. |
| `LOGIN NEEDED` / `CHECK NEEDED` | The user logs in or completes the check in the Social Lead Finder window. Tell them in one line. Never type passwords or solve checks. With the form, the search goes on by itself. Exit code 3 (login) or 4 (check) without the form: run the same command again once they are done, or add `--skip <platform>`. |
| `FORM NOT SUBMITTED` (exit 5) | Nothing was chosen in the form. Ask the user whether to open it again. |
| `REVIEW NEEDED` | Above it is a list of posts (`p12`) and comment leads (`c3`) and `WHAT THE USER PROMOTES`. Keep the real leads (asking about it, looking for it, needing it, comparing, showing interest). Drop the rest: `node scripts/collect-browser.js report --drop p2,p7,c3` (or just `report` when all are fine). Another seller's post (an advert) with leads in its comments: `--sellers p5` drops the post and keeps those leads (marked on another seller's post); `--drop p5` takes them along. Correct asking marks on the same command: `--not-asking p21`, `--asking p9`. `how-to or news post` marks a group admin's tutorial or tip ("Try these 6 fixes!"): nobody asks in it, so drop it unless its comments hold leads. TikTok and Instagram results are mostly sellers' and affiliates' videos: use `--sellers` for them, never `--drop`, even when their comments were not read yet (`comments not read yet` in the list): the next round reads those comments, busiest first. A Quora answer counts only when its writer asks something or has the same need; drop answers that give advice or advertise. `TAKE CARE` marks an item that mentions self-harm: keep it if it is a real lead, but never write a sales reply for it. |
| `LEAD GOAL` / `KEYWORDS SO FAR` / `KEYWORDS NEEDED` | A lead goal is running. On the same `report` command as your drops add 5 to 10 new keywords (`--add-keywords "a,b"`), put the best first (`--keywords-first "a"`), and retire useless ones (`--drop-keywords "x"`). No "near me" or places unless the line says the user works locally. Never re-add a keyword, and never one with "selling" or "for sale" in it (that finds other sellers; the tool strips those words). Quora and Facebook groups want short keywords (1 to 3 words); a keyword marked `no results at all` on a platform needs fewer, shorter words there. The next round starts when you run it. Pass the `Lead goal: N of M` line on to the user in one line. |
| `DATE WINDOW` | Where the date window stands. If you judge older posts would bring more leads, add `--suggest-days N` (up to 365) `--days-why "one short sentence for the user"` to the same `report` command: with the user's "ask me first" the form asks them during the next round; with "by itself" the next round looks back N days, and the round's line names you and your reason. Quora always searches the last year, so a wider window only searches the other platforms again. |
| `DRAFTS NEEDED` | The user wants you to write replies; the reply desk stays open and waits. Follow `leadfinder/drafts-needed.json` and save `leadfinder/drafts.json`: `{"requestId": "<id>", "drafts": [{"id": "p1", "drafts": ["...", "..."]}]}`. The desk fills them in by itself. Answer, don't advertise: no pitch, no links. An item with a `textNote` was read only by its title: answer what the title asks, without assuming details. Items that mention self-harm are never in the brief: the user answers those themselves. (`report --drafts <file>` only when the desk was closed.) |
| `STOPPED by the user` | The user pressed Stop: the search tabs closed and the form is open again in the same window. Nothing to check; the same process waits for their new Start and then prints the usual lines. |
| `LLAMA SETUP:` / `LLAMA SETUP DONE` / `LLAMA SETUP STOPPED` | The user chose the free local Llama; the tool downloads and installs it by itself (stopped: the form was closed or they went on with you; it resumes another time). Nothing to do; the form waits. |
| `LLAMA SETUP FAILED:` | Tell the user the reason in one line; the form offers Try again or their AI agent. |
| `AI: the free local Llama checks the leads` / `For the local Llama (...)` | Llama does the checks and keyword steps for this search, in the same process: those lines are its questions, not yours. Do not run `report` for them. |
| `LLAMA NOT READY` | Only with Llama as the AI: Ollama can't be reached. `node scripts/llama-setup.js status`; with the user's OK to download, `install --yes`; then `report --agent llama`. |
| `YOU REPLIED BEFORE` (in a post or lead line) | The user answered it in an earlier search. It is marked so on the pages and not counted for the lead goal: keep it unless it is no real lead; don't draft for it unless the user selects it. |
| `FACEBOOK GROUPS TO JOIN` | Groups whose joining had a problem (questions to answer, a Join that did not work, a check) were not joined, and the search never tries them again (never answer their questions). Tell the user in one line: the Search results page lists them with their reasons and a button that opens them all, to join themselves if they like. |
| The user wants to see the search window | It is minimized while it searches (restoring it from the taskbar shows it), or off the screen while Facebook, LinkedIn or X is searched. Run `node scripts/collect-browser.js show` to bring it back; the search may move it away again at its next step. |
| `Done:` with no `REVIEW NEEDED` | The pages are open in the window; tell the user in a short summary. |

Never: press Post, Send, Reply or Join on any platform yourself; type passwords; solve CAPTCHAs;
post anything automatically; answer a Facebook group's membership questions. The desk only fills a
reply box, and the user presses the platform's own button. The only Join the tool presses is the
script's own, on a few new Facebook groups whose names are clearly about the subject, when the
user allowed it on the form; when the output names groups that ask questions before joining, tell the user they can join
them themselves (they are still searched).

Unknown ids are refused with an error that names them: run `report --list` to see the ids again.
