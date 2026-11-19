---
name: social-lead-finder
description: Finds people asking questions related to whatever the user sells (any product, service or niche) on Facebook groups, Quora, Reddit, LinkedIn, X (Twitter), Instagram and TikTok - the user picks one, several or all. Searches in the user's own browser with their own logins at a slow, human pace (no API keys), with free web search and an optional ScrapeCreators key as alternatives. Ranks the questions by buying intent, freshness and how few replies they have, drafts helpful replies (written by the user's AI agent, or by a free local Llama model to avoid AI usage charges) and builds a review page where a person edits and posts each reply. Supports weekly sweeps that pick up only new questions. Use when the user wants leads, community questions to answer, social listening for buying intent, or reply drafts for these platforms. It never posts, comments or messages anyone.
license: Commercial. Licensed to the purchaser for their own use under MCP Market's buyer terms; do not resell or redistribute.
metadata:
  version: 2.0.0
  author: Fotios Basagiannis
---

# Social Lead Finder

Works for any business. The user says what they sell, who their customers are and which
platforms to search. The skill then:

1. Finds the questions those people ask on the chosen platforms: **Facebook groups, Quora,
   Reddit, LinkedIn, X (Twitter), Instagram and TikTok** (one, several or all).
2. Ranks the ones most worth answering.
3. Drafts replies: written by you (the user's AI agent) by default, or by a free local Llama
   model if the user does not want to spend their AI subscription or credits on drafting.
4. Builds a review page where a person edits, posts and marks each reply.

## Ground rules (always follow)

- **No automated activity:** never post, comment, react, vote, follow, send messages or
  friend/connection requests on the user's behalf. Your job ends at the review page; the
  user posts.
- **Logins are the user's:** never type, ask for, read or store a password or login code. When
  a script says LOGIN NEEDED, the user logs in themselves in the window it opened.
- **No getting around security checks:** when a site shows a puzzle, "confirm it's you" or a
  block page (CHECK NEEDED), stop and let the user deal with it, or use web search for that
  platform instead.
- **Light collection:** keep the scripts' slow pace and keyword limits. Do not loop them, run
  them in parallel or raise their limits unless the user asks.
- **No personal data:** do not collect contact details or visit personal profiles. A lead is
  the public post or comment, its link, and the author's display name as shown there.
- **Honest replies:** replies must be genuinely helpful, must not invent experiences or
  results, and must disclose any affiliation if the business is mentioned. The drafting rules
  enforce this.
- **User responsibility:** tell the user they are responsible for following each platform's
  rules (including its rules on automated access, and subreddit rules on self-promotion) and
  their local advertising and privacy laws.

## The scripts

Node.js 22.12+ scripts in `scripts/`. Run them with `node` from the user's project folder;
they read and write `./leadfinder/` there. Only `collect-browser.js` needs a package:
`npm i puppeteer-core` in the project folder, once (it drives the browser the user already has).

| Script | Network | What it does |
|---|---|---|
| `setup.js` | none | `init` settings, `sweep` plan and date window, `posts` (Instagram/TikTok posts to read comments from) |
| `collect-browser.js` | the chosen platforms, in the user's browser | `search` (opens the search form first), `plan`, `check`, `comments`, `quora-pages`, `login`, `status`, `close` |
| `form.js` | 127.0.0.1 only | the search form `collect-browser.js search` shows in the window (not run directly) |
| `collect-api.js` | api.scrapecreators.com (optional) | `plan`, `search`, `comments`, `credits` with the user's own key |
| `rank.js` | none | `ingest` all saved results into one ranked queue |
| `draft.js` | local Llama only (optional) | `brief`/`save` for your drafts; `suggest`/`run` with Llama |
| `review.js` | 127.0.0.1 only | review page (`--serve` saves marks live), `list`, `set` statuses |

**Where the posts come from.** Each platform uses one of three sources:

| Source | Cost | Needs | Detail |
|---|---|---|---|
| **The user's browser** (default for Facebook, Quora, Reddit, TikTok) | free | the user's logins, Chrome/Edge/Brave, `puppeteer-core` | full: reply counts, dates, comments |
| **Web search** (default for LinkedIn, X, Instagram) | free | your web search tool | titles and snippets; fewer counts and dates |
| **ScrapeCreators API** (optional, all but Quora) | about 1 credit per search, the user's own account | `SCRAPECREATORS_API_KEY` | full, fast, no logins |

X, Instagram and LinkedIn are quick to restrict accounts that browse automatically, so the
browser is only used for them if the user accepts that risk (`--browser-ok`).

## Workflow

### 1. Learn what the user is looking for

Ask these in plain words. The answers drive everything else.

1. **Business:** name, what it does (one line), and where, if location matters.
2. **Offerings:** which services or products should these conversations lead to?
3. **Leads:** who is the ideal lead? For example "homeowners planning a kitchen renovation in Leeds".
4. **Subject matter:** what are those people talking about when they need you? Usually their
   problem, not your product name.
5. **Exclusions:** words that mark competitors or other providers, for example "agency",
   "clinic", "dr".
6. **Platforms:** which of Facebook groups, Quora, Reddit, LinkedIn, X, Instagram and TikTok?
   Suggest a fit: local services → Facebook, Reddit, Instagram; B2B → LinkedIn, X, Reddit;
   consumer products → TikTok, Instagram, Reddit, Quora. "All" is fine. For Facebook, ask for
   the groups they belong to (group links).
7. **How to search:** explain the three sources above in two sentences. The default is their
   browser for Facebook, Quora, Reddit and TikTok, and web search for LinkedIn, X and Instagram.
   Ask whether they also want their browser used for X, Instagram or LinkedIn (account risk:
   those platforms can restrict accounts), and whether they have a ScrapeCreators key.
8. **Drafting:** who writes the reply drafts?
   - **You, their AI agent (default):** best quality, no installs, uses their AI plan or credits.
   - **Free local Llama:** runs on their computer through Ollama, so drafting costs nothing in AI
     usage. Needs a one-time install (see **Optional: local Llama**).
9. **Replies:** reply language, and whether replies may mention the business. The default is
   no; "soft" allows one mention with a disclosure.

Save the answers (run again any time to change a field):

```bash
node scripts/setup.js init --name "..." --description "..." --location "..." \
  --offerings "service A,product B" --lead "..." --subject "..." --exclude "competitor words" \
  --language English --platforms "reddit,facebook,linkedin,tiktok" --drafting agent
```

- `--platforms all` selects every platform; `--drafting llama` selects the local model.
- `--browser-ok x,instagram,linkedin` uses the browser for those too (only with the user's OK).
- `--web facebook,quora` uses free web search for just those platforms; `--browser facebook`
  moves one back to the browser. `--source web` uses web search for everything (no browser at all).
- `--api scrapecreators` uses the user's ScrapeCreators key where it can (`--api none` to stop).
- Facebook groups go in `facebookGroups` in `leadfinder/config.json` (a list of group links).
  Without groups, the browser searches Facebook posts in general.
- For the mention setting, set `reply.mentionBusiness` in the config to `never` or `soft`.

### 2. Keywords and typical questions

- **Agent drafting:** run `node scripts/draft.js suggest --brief` and answer the printed prompt
  yourself.
- **Llama drafting:** run `node scripts/draft.js suggest`.

Either way you get about 15 search keywords and 15 questions the leads typically ask. Show both
lists, agree which keywords to keep, and save them with
`node scripts/setup.js init --keywords "a,b,c"`. The browser uses the first 5 per run
(`--max-keywords`), in customers' words.

### 3. Start the sweep

Run `node scripts/setup.js sweep`. It prints the plan: which platforms use the browser, web
search or the API, the exact commands, and the date window. The first sweep covers the last
`maxAgeDays` (45); later sweeps start where the last one began, so a weekly run only picks up
new posts.

### 4. Search

Do the parts of the plan that apply, in this order.

**a) The user's browser (`collect-browser.js`).** Every browser search starts with a **search
form** in the Social Lead Finder window, so the user decides each time what runs.

1. If `puppeteer-core` is missing, run `npm i puppeteer-core` in the project folder (ask first).
2. **Before anything opens**, tell the user, in your own words:
   - a separate window of their browser will open, with its own profile, so their everyday
     browser profile is not touched;
   - it opens on a form listing every platform with its login status. There they choose what to
     search this time: one platform or several, logged in or not, plus the keywords, the date
     window and the pace. They can also move a platform to free web search;
   - for each chosen platform that isn't logged in, its login page opens and **they log in
     themselves** (the tool never sees passwords). The form notices each login by itself;
   - then the window is minimized and it browses slowly, like a person (the form shows the
     estimated time), and it only reads: it never posts or messages.
3. Run the `collect-browser.js search ...` command from the sweep plan (its `--platforms` are
   only pre-ticked in the form). It waits for the user, so run it in the background if you can.
   The user can restore the window at any time to watch progress on the form, or press Stop.
4. Handle how it ends:
   - **exit 0:** done (or the user cancelled; the output says which). If it printed **SKIPPED:**,
     tell the user which platforms were left out and how to include them later.
   - **exit 5, FORM NOT SUBMITTED:** nothing was chosen within 30 minutes (`--form-timeout`).
     Ask whether to open it again.
   - If a search page asks for a login or shows a security check mid-run, the window is restored
     and the form asks the user to sort it out there or skip that platform; the run continues.

**Fallbacks, when the form can't be used** (the user prefers to choose in the chat, or the window
can't show a page), add `--no-form`:

1. Run `node scripts/collect-browser.js check --json`. It opens the window, checks the logins and
   searches nothing. Show it as a checklist, logged-in platforms ticked (in Claude Code a
   multi-select question, otherwise a numbered list), and ask which to search. For each chosen
   one that is **not** logged in, ask whether to:
   - **log in now:** `node scripts/collect-browser.js login --platforms <them>`; the user logs in
     in the window and tells you when done;
   - **skip it this time:** leave it out;
   - **use free web search for it from now on:** `node scripts/setup.js init --web <them>`.
2. Run `node scripts/collect-browser.js search --no-form --platforms <picked> --logged-in-only --days <N>`.
   `--logged-in-only` skips a platform whose login has gone instead of stopping.
3. Without `--logged-in-only`, a missing login stops the run: **exit 3, LOGIN NEEDED** (the user
   logs in in the window, then you run the same command again; it continues where it stopped, or
   add `--skip <them>`). **Exit 4, CHECK NEEDED** means a security check: the user completes it,
   then you run the command again, or skip that platform or move it to web search.

A person running the scripts in a terminal gets the same choices as prompts with `--no-form`;
an agent never gets prompts. Other commands: `status` lists the logins while the window is open,
`login --platforms a,b` opens login pages, `--skip a,b` leaves platforms out, `close` closes the window.

**b) Web search (your own web search tool).** For each platform marked `web` and each keyword,
search with the query the sweep printed, for example
`site:linkedin.com/posts "kitchen fitter" after:2026-10-05`. If your tool has a domain filter
(for example allowed domains), use it for the platform's domain instead of `site:`: some search
tools ignore `site:`. Check that the results really are on that platform. Save each result list to
`leadfinder/raw/<platform>-web-<n>.json` in this shape (keep every result's real link):

```json
{"source": "web-search", "platform": "linkedin", "query": "<the query>",
 "results": [{"url": "...", "title": "...", "snippet": "...", "date": "<if shown>"}]}
```

If you have no web search tool, say so and offer the browser or the API for those platforms.
For Quora, `node scripts/collect-browser.js quora-pages --from-raw` then opens the question
pages it found (no login needed) and adds answer counts and related unanswered questions.

**c) ScrapeCreators API (optional).** Run `node scripts/collect-api.js plan` and tell the user
how many credits the search uses. With their OK, run
`node scripts/collect-api.js search --confirm` (add `--platforms` and `--days` from the plan).
The key comes from the `SCRAPECREATORS_API_KEY` environment variable: the user sets it
themselves. Do not write the key into any file or ask them to paste it into the chat.

### 5. Instagram and TikTok: read the comments

On these platforms the people asking ("how much was it?", "where can I get this?") are in the
comments, not the posts. After the searches:

1. Run `node scripts/setup.js posts`. It lists the posts worth reading: ones with comments that
   match the keywords and have not been read yet.
2. Run `node scripts/collect-browser.js comments --logged-in-only` (same login rules as step 4a), or
   `node scripts/collect-api.js comments --confirm` with the user's OK on the credits.

Each post's comments are saved with the post they belong to.

### 6. Rank

Run `node scripts/rank.js ingest`. It merges every raw file, removes duplicates and posts by
excluded authors, company pages and creators replying under their own posts. It then scores each
question on:

- keyword and offering matches (with the post, for comments)
- question phrasing and buying intent ("can anyone recommend", "how much", "worth it")
- few or no replies
- views
- recency
- mentions of the business location
- TikTok's own purchase-intent flag

Show the user the top results (`node scripts/review.js list --top 20`, add `--fresh` on a weekly
sweep). If the list is noisy, adjust `keywords`, `excludeAuthors` or `minScore` and ingest again.
That is free because nothing is fetched.

### 7. Draft replies

Each draft follows the business details and rules in the config, plus a platform note. For
example, Reddit replies avoid any marketing tone, X replies stay under 280 characters and
TikTok replies under 150. Each item gets 2 candidate drafts (`reply.candidates`, up to 3), each
from a different angle. Drafts are flagged for risky wording, links, undisclosed business
mentions and length.

- **Agent drafting (default):**
  1. Run `node scripts/draft.js brief --top 10`.
  2. Write the drafts yourself, following `guidelines`, each item's `platformNote` and the
     angles. For a comment, the reply goes under that comment and `onPost` is the post it was
     left on.
  3. Save them as `[{"id": "...", "drafts": ["...", "..."]}]` and run
     `node scripts/draft.js save --file <file>`.
- **Llama drafting:**
  1. Run `node scripts/draft.js check`. If the model isn't ready, see **Optional: local Llama**.
  2. Run `node scripts/draft.js run --top 10`.
  3. If Llama can't be used, fall back to agent drafting, and tell the user these drafts came
     from you.

Better replies without any training: put 2-5 replies the user has written themselves in
`reply.examples` in the config. Every draft then matches their voice.

### 8. Review and post (the user)

**Preferred:** run `node scripts/review.js --serve` as a background process and give the user the
link it prints, `http://localhost:4477`. On that page they can:

- **Open post:** opens the post, or for a comment the post it is under.
- **Copy:** copies an editable draft.
- **Mark posted / Skip:** saved straight to `leadfinder/questions.json`.

Stop the server when they are done. Posted and skipped items stay out of later drafts and reviews.

If you cannot keep a process running, use one of these instead:
- **Static page:** run `node scripts/review.js` and give the user `leadfinder/review.html`. After
  posting, they click **Export status**, and you import the file with
  `node scripts/review.js set --import <file>`.
- **Ask:** ask the user which ones they posted, then run
  `node scripts/review.js set <id> <id> --status posted`.

`leadfinder/review.csv` holds the same queue for spreadsheets.

### Weekly sweeps

To pick up only what is new, repeat these steps each week, with no need to answer the setup
questions again:
1. `setup.js sweep`
2. The searches it lists (step 4); the browser keeps the user's logins, so usually no login is needed
3. `setup.js posts` and comments (step 5)
4. `rank.js ingest`
5. `review.js list --fresh`
6. Drafting (step 7), which only drafts questions without drafts
7. `review.js --serve --fresh`

If the user's agent can schedule tasks (for example a scheduled or recurring task in Claude
Code), offer to set up a weekly run of "run my weekly lead sweep". A scheduled browser search
opens the search form and waits for the user (30 minutes by default), so schedule it for a time
they are at the computer, or schedule only the web-search and API parts.

## Optional: local Llama

Use this when the user picked `--drafting llama`. Any OpenAI-compatible local server works; the
default is Ollama at `http://localhost:11434/v1` with `llama3.1:8b`.

1. Install Ollama from https://ollama.com (free).
2. Run `ollama pull llama3.1:8b` (about a 5 GB download, once).
3. Keep Ollama running, then run `node scripts/draft.js check`.

| Computer | Model (`llm.model` in config, or `--model`) |
|---|---|
| 16 GB+ RAM (a GPU helps but is optional) | `llama3.1:8b` (default, the best balance) |
| 8 GB RAM or an older laptop | `llama3.2:3b` (faster; review drafts more carefully) |
| 64 GB+ RAM or 48 GB+ of GPU memory | `llama3.3:70b` (best quality) |

To use llama.cpp or LM Studio instead, set `llm.baseUrl` (this computer or the local network
only). The stock model's drafts are good enough for most users. Fine-tuning is **optional** and
this skill never does it or asks for it. If a user wants drafts that know their business even
better, `references/fine-tuning-guide.md` explains their options, starting with the no-training
ones.

## Security and privacy

- **The browser window** runs the user's own Chrome, Edge, Brave, Chromium or Vivaldi with a
  separate profile in `leadfinder/browser-profile/`. Their everyday profile, passwords and
  history are never opened. The script controls the window through a debugging port on
  127.0.0.1 while it runs, and closes the window when it is done.
- `leadfinder/browser-profile/` holds the user's logins for that window: it is git-ignored and
  must never be shared or uploaded. Delete it to log out everywhere.
- `draft.js` only talks to a Llama server on this computer or the local network.
- `review.js --serve` listens on 127.0.0.1 only and accepts requests only from its own page.
- The search form (`form.js`) is served by `collect-browser.js` on 127.0.0.1 only, with a one-time
  token per run, and accepts only JSON requests from its own page.
- `collect-api.js` sends the user's key to api.scrapecreators.com only, and never saves it.

## Files

| Path | Contents |
|---|---|
| `leadfinder/config.json` | settings |
| `leadfinder/raw/` | saved search results and comment lists |
| `leadfinder/questions.json` | the ranked queue, with drafts, statuses and the current sweep |
| `leadfinder/review.html`, `review.csv` | the review page and spreadsheet |
| `leadfinder/browser-profile/` | the logins for the Social Lead Finder window (private) |
| `leadfinder/browser-progress.json` | which browser searches this sweep has done, so a rerun continues |

Delete the folder to start over.

## Troubleshooting

- **"puppeteer-core is not installed":** run `npm i puppeteer-core` in the project folder.
- **"No Chrome, Edge, Brave..." / Firefox or Safari is the default:** the window needs a
  Chromium-based browser. Install Chrome or Edge, or pass `--browser "<path>"`.
- **No account on a platform:** skip it (`--skip <platform>`) or move it to free web search
  (`setup.js init --web <platform>`).
- **LOGIN NEEDED again right after logging in:** make sure the login happened in the Social Lead
  Finder window (not the user's normal browser), then run the command again.
- **CHECK NEEDED keeps coming back:** the site is wary of automated browsing. Wait a day, use
  `--pace slow`, or switch that platform to web search (`setup.js init --source web` or leave it
  out of `--browser-ok`).
- **A platform returns nothing:** try a shorter, more everyday phrase; on Instagram a one-word
  hashtag. Widen the window with `setup.js sweep --days 90`.
- **Few or irrelevant results:** use the words customers use, not industry jargon. Sharpen
  `--lead`/`--subject` with `setup.js init`, ask for new keywords (step 2), and add excluded words.
- **"Port 4477 is busy":** run `review.js --serve --port 4478`.
- **Llama drafting is slow:** most of the time is the model running on the CPU. Use
  `llama3.2:3b`, `--top 5`, or agent drafting.
