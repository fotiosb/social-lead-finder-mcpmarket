<div align="center">

# Social Lead Finder

### Find people who are asking for what you sell, and answer them yourself, from your own desktop.

An agent skill for [MCP Market](https://mcpmarket.com). It searches **Facebook groups, Reddit, Quora,
LinkedIn, X, TikTok and Instagram** for real people asking questions you can answer. It keeps
the posts and comments that are real leads, and drafts helpful replies for you to check and
post. The AI can be **your own agent** (Claude, ChatGPT, Gemini…) or a **free Llama that runs
on your own computer**.

![Node.js 22.12+](https://img.shields.io/badge/node-%E2%89%A522.12-3c873a)
![Platforms](https://img.shields.io/badge/platforms-7-4f8cf7)
![Tests](https://img.shields.io/badge/tests-277%20passing-2ea44f)
![AI](https://img.shields.io/badge/AI-your%20agent%20or%20free%20local%20Llama-8a63d2)
![No auto-posting](https://img.shields.io/badge/posting-always%20by%20you-e5534b)
[![License](https://img.shields.io/badge/license-commercial-lightgrey)](LICENSE.md)
![Status](https://img.shields.io/badge/status-final%20testing-f0a500)

</div>

> [!NOTE]
> **Status: almost finished.** Social Lead Finder is in its final stages of testing: long live
> runs on real accounts, with a person watching. It has **not yet been submitted to MCP Market**,
> so it can't be bought there yet. This README describes the skill as it will be listed.

<div align="center">

<img src="docs/screenshots/results.png" alt="Search results: posts found on Facebook and Reddit, ticked for replies" width="880">

</div>

---

## Contents

- [Why Social Lead Finder](#why-social-lead-finder)
- [How it works](#how-it-works)
- [A tour of the app](#a-tour-of-the-app)
- [Your AI: your own agent, or a free local Llama](#your-ai-your-own-agent-or-a-free-local-llama)
- [Where the posts come from](#where-the-posts-come-from)
- [Safe by design](#safe-by-design)
- [Getting started](#getting-started)
- [Command reference](#command-reference)
- [Project layout](#project-layout)
- [Development, tests and packaging](#development-tests-and-packaging)
- [Responsible use](#responsible-use)
- [License](#license)

---

## Why Social Lead Finder

Every day, people ask in public where to buy something, who to hire or how to fix a problem. A
business that answers them helpfully, at the right moment, wins customers without paying for
ads. Finding those questions by hand across seven platforms takes hours. Marketing tools that
do it usually cost a monthly fee, need API keys, or post for you and get your accounts banned.

Social Lead Finder brings **cheap, easy and safe lead generation and product marketing to
everyone's desktop**:

| | |
|---|---|
| 💸 **Cheap** | You buy it once. It searches through **your own browser with your own logins**, so it needs no API keys and no paid data feeds. It can use the free **local Llama AI**, so it can run with **no AI charges at all**. A ScrapeCreators API key is optional, never required. |
| 🧭 **Easy** | You fill in one form: what you promote, who a good lead is, which platforms to search, and for how long. Then you press Start. It suggests keywords, finds and joins relevant Facebook groups if you allow it, and searches round after round until it reaches your lead goal. It ends on three clear pages: **Search results**, **Leads in comments** and the **Reply desk**. |
| 🛡️ **Safe** | It **never posts, likes, follows or messages anyone**. The reply desk puts your reply in the platform's own reply box; **you** press the platform's button. It never sees your passwords, browses at a slow human pace, stops for security checks instead of getting around them, and never collects contact details. |
| 🌍 **For any business** | Products, services, shops, apps, courses, local trades, B2B or causes. You describe it in plain words, and every check and draft is based on that description. |

---

## How it works

```mermaid
flowchart LR
    A["📝 <b>Search form</b><br/>what you promote,<br/>platforms, keywords,<br/>lead goal, time limit"] --> B["🔐 <b>Your logins</b><br/>you log in yourself<br/>in its own window"]
    B --> C["🔎 <b>Slow, human-paced search</b><br/>Facebook groups · Reddit · Quora<br/>LinkedIn · X · TikTok · Instagram"]
    C --> D["💬 <b>Comments read</b><br/>people asking in the<br/>comments of every post"]
    D --> E["🤖 <b>AI check</b><br/>your agent or local Llama<br/>keeps real leads,<br/>drops adverts & off-topic"]
    E -->|"lead goal not met"| F["🔁 <b>Next round</b><br/>keywords added<br/>& reordered"]
    F --> C
    E -->|"goal met or time up"| G["📋 <b>Results & leads</b><br/>tick what to answer"]
    G --> H["✍️ <b>Reply desk</b><br/>AI drafts, you edit"]
    H --> I["👤 <b>You post</b><br/>with the platform's<br/>own button"]

    classDef you fill:#2d4a7a,stroke:#7fb0ff,color:#fff
    classDef auto fill:#2b2f36,stroke:#6e7681,color:#fff
    classDef ai fill:#4b3576,stroke:#b39ddb,color:#fff
    class A,B,G,I you
    class C,D,F auto
    class E,H ai
```

<sub>Blue: you decide. Grey: the tool reads, slowly, in its own window. Purple: the AI you chose.</sub>

1. **You describe what you promote** once (it is saved): a sentence about it, who a good lead
   is, your products or services and, if you are local, your area.
2. **You choose the platforms** (one, several or all), the keywords (your AI suggests more), how
   many posts per platform, and a lead goal with a time limit (for example *40 leads within 3 hours*).
3. **The search runs in a separate window of your own browser**, with its own profile, so your
   everyday browsing is never touched. It stays minimized and you keep working. While Facebook,
   LinkedIn or X are searched, it is moved completely off the screen instead, because they draw
   nothing in a minimized window. It comes back by itself when it needs you, for example for a
   login.
4. **It reads the comments** of every post it finds, because the best leads are often the people
   who reply *"same here, where did you get it?"*.
5. **Your AI checks everything** against what you promote. It keeps people asking for it,
   including people asking about a rival brand. It drops other sellers' adverts, people from
   the same trade, news, and posts that only share a word with your field.
6. **Rounds repeat** until the lead goal is met or the time is up. Between rounds the AI adds
   and reorders keywords based on what worked.
7. **You review, the AI drafts, you post.** You tick the posts and comments to answer. Then you
   write the replies yourself or let the AI draft them. The reply desk puts each reply in the
   platform's own reply box, and you press **Post**.

---

## A tour of the app

<sub>All screenshots show the real pages of the app, filled with made-up example data for an imaginary
dog-training business.</sub>

### 1. The search form: what you promote

Every run opens on this form, in its own window. It keeps your last choices. The footer always
summarizes in plain words exactly what the search will do.

<img src="docs/screenshots/form-top.png" alt="The search form: what you are promoting" width="820">

### 2. Platforms, logins and order

Each platform shows whether you are logged in. For each one you choose to search it in the
browser, skip it this time, or use web search. Platforms that quickly restrict accounts that
browse automatically are marked **account risk**. You can let the tool search the platforms that
brought the most results last time first, or set your own order.

<img src="docs/screenshots/form-platforms.png" alt="Platforms with login status, account-risk badges and order" width="820">

### 3. Facebook groups

Searching inside Facebook groups finds people asking questions far better than Facebook's
general search. The tool finds new public groups on your subject with Facebook's own group
search. If you allow it, it joins a few of the most relevant ones, one at a time, a few minutes
apart. It never answers a group's membership questions. Groups that ask questions are listed at
the end so you can join them yourself. Groups named after a country or region ("… Malaysia",
"Pinoy …") rank below the rest, unless the place is your area or part of what you promote, so the
search's group turns are not spent abroad.

<img src="docs/screenshots/form-facebook.png" alt="Facebook groups: find, join and search groups" width="820">

### 4. You log in yourself

The login pages open as tabs in the same window. You log in, the page notices by itself, and the
search starts. **The tool never sees your password.** Logins stay saved in that window's own
profile for next time.

<img src="docs/screenshots/run-login.png" alt="Log in yourself: login status for each platform" width="820">

### 5. The search, round by round

Progress per platform shows the posts found, the searches done, the off-topic and too-old posts
dropped, the comments read and the leads so far. You can keep working; the window stays out of
your way: minimized, or moved fully off the screen while a platform that only draws pages on
screen (Facebook, LinkedIn, X) is read. It stays minimized while your AI checks each round, and
never pops up over your work. Each search is capped (results seen and minutes), and what it found
is saved after every search. On LinkedIn, "Load more comments" is pressed a couple of times, so
more than the first few comments are read.

<img src="docs/screenshots/run-progress.png" alt="Searching: lead goal progress and per-platform progress bars" width="820">

### 6. Search results

The posts, grouped by platform. Each shows its group, author, date, the keyword that found it,
and whether it **asks for something**. Posts you replied to in an earlier search are marked.
Dropped posts are listed at the bottom, so you can bring back anything the AI got wrong.

**Each thread is listed once.** A post that asks for nothing itself but has leads in its comments
is shown only on the *Leads in comments* page, together with those leads, so you never meet the
same thread on two pages and answer it twice. A post that asks for something itself stays here;
if you pick it and one of its comments as well, both get a *Same thread* mark.

<img src="docs/screenshots/results.png" alt="Search results with ticked posts and the reply choice at the bottom" width="880">

### 7. Leads in comments

The comments that are real leads, folded under their posts, with a score. Tick the ones you want
to answer.

<img src="docs/screenshots/leads.png" alt="Leads in comments, grouped by post" width="880">

### 8. The reply desk

Your list on the left, the reply on the right. Drafts come from your AI agent or the local
Llama, and you can edit them freely. The button puts the reply into the platform's own reply
box in another tab. **You press the platform's button to post it.** The desk watches that tab
and marks the reply as posted by itself once it shows on the page (or X says "Your post was
sent"); *Mark as posted* is there too.

<img src="docs/screenshots/reply-desk.png" alt="The reply desk: list of selected items and the reply editor" width="880">

**One reply per thread.** Items from the same thread are marked *same thread* in the list. Once
you have replied in a thread, the others in it show a warning, and the button asks before a
second reply goes into the same thread: two replies in one thread can look like spam.

<img src="docs/screenshots/same-thread.png" alt="The reply desk warns that you already replied in this thread" width="880">

---

## Your AI: your own agent, or a free local Llama

Social Lead Finder needs an AI for four jobs:

1. checking which posts and comments are real leads;
2. suggesting keywords;
3. adjusting keywords between rounds;
4. drafting replies.

**You choose the AI on the form**, and you can change it any time.

```mermaid
flowchart TB
    S["Social Lead Finder<br/>(search · check · keywords · drafts)"]
    S --> Q{"Your AI"}
    Q -->|"default"| A["🤖 <b>Your own AI agent</b><br/>Claude, ChatGPT, Gemini, Cursor…<br/>the agent that runs this skill"]
    Q -->|"free, private"| L["🦙 <b>Llama 3.1 8B on your computer</b><br/>through Ollama, localhost only<br/>no account · no API key · $0"]
    A --> R["Same pages, same checks,<br/>same reply desk"]
    L --> R
```

### Option 1: your own AI agent (the default)

Social Lead Finder is an **agent skill**: a folder with a `SKILL.md` that any skills-capable
agent can follow, such as Claude Code, Claude Desktop, ChatGPT/Codex, Cursor or Gemini CLI. The
search script prints clear requests such as `REVIEW NEEDED` or `KEYWORDS NEEDED`. Your agent
answers them with a file and one command, and the search goes on. Every line and its exact
answer are documented in
[`references/agent-protocol.md`](skill/social-lead-finder/references/agent-protocol.md), so any
agent can drive it. Large agents judge leads best and write the most natural drafts. Their usage
counts against your plan with that AI provider.

### Option 2: a free, specialized Llama on your own computer

Choose **"A free Llama AI on this computer"** on the form. The first time, a popup explains the
one-time download and asks before anything happens:

<img src="docs/screenshots/form-llama-setup.png" alt="The one-time Llama setup popup" width="820">

After you press **Download and set up**,
[`llama-setup.js`](skill/social-lead-finder/scripts/llama-setup.js) does everything while the
form stays open:

```mermaid
sequenceDiagram
    autonumber
    actor U as You
    participant F as Search form
    participant S as llama-setup.js
    participant G as GitHub (Ollama releases)
    participant O as Ollama (localhost:11434)
    U->>F: Choose "free Llama AI" → Download and set up
    F->>S: install (only after you agree)
    S->>G: Download Ollama (resumes if interrupted)
    S->>S: Verify the SHA-256 checksum, never run a damaged file
    S->>S: Install for this user only, no admin rights
    S->>O: Start the server, hidden, this computer only
    S->>O: Pull llama3.1:8b (≈4.9 GB)
    S->>O: Test one answer
    S-->>F: Ready: Llama saved as your AI
    Note over O: Runs only while the tool needs it, then stopped
```

**Exactly what gets installed, and where:**

| | Windows | macOS | Linux |
|---|---|---|---|
| Ollama (free, open source) | the official standalone zip in `%LOCALAPPDATA%\social-lead-finder\ollama` (≈1.7 GB) | `Ollama.app` in `~/Applications`, never opened | the official archive in `~/.local/share/social-lead-finder/ollama` |
| Admin rights | not needed | not needed | not needed |
| Tray icon, start with the computer, PATH change | none | none | none |
| Model | `llama3.1:8b` (≈4.9 GB), downloaded through Ollama itself | same | same |
| Server | `http://localhost:11434`, this computer only, started hidden and stopped when the tool is done | same | same |

The whole download is about **6.6 GB, once**: 20 to 60 minutes on a typical home connection.
After that, Llama costs **nothing to use**, needs no account or API key, and keeps everything
you search on your computer. A server you started yourself is never stopped. Each step is
skipped when it is already done.

**What makes it specialized for finding leads.** A stock 8B model is not a marketer, so the tool
coaches it on your computer, with no other AI involved
([`llama-coach.js`](skill/social-lead-finder/scripts/llama-coach.js)):

- **A field brief.** Once per profile, Llama describes your field: the kinds of product, rivals,
  the problems it solves, and nearby kinds it could be confused with. Every check knows what
  counts as on-topic.
- **A built-in case library** ([`llama-cases.js`](skill/social-lead-finder/scripts/llama-cases.js)).
  It holds about 200 judged posts from 48 kinds of business, local and online, consumer and B2B.
  For every post it checks, the closest cases are retrieved (RAG, BM25 word match, no extra
  model): a lead and a non-lead, plus an example of every kind of answer. Examples include a
  rival brand, a seller's advert, people of the trade, news and the same word in another sense.
- **Your own decisions.** The posts your AI agent kept or dropped, the posts you brought back,
  and the replies you actually posted all become examples. The replies also become voice
  examples for new drafts. Llama never learns from its own verdicts.
- **Small, structured questions.** Five posts at a time. The answer is JSON giving who wrote the
  post, what it is about and whether it asks for something. An unclear answer keeps the post for
  you to judge.

On 347 labelled posts it was never tuned on (303 from 18 kinds of business and 44 real posts),
the coached `llama3.1:8b` judged **84% correctly** and **kept 94% of the real leads**. That
beat the best-known free "marketing" fine-tune we tried. You can measure it on your own posts
with `node scripts/llama-coach.js eval`.

| Your computer | Model |
|---|---|
| 16 GB+ RAM (a GPU helps but is optional) | `llama3.1:8b`, the default and the best balance |
| 8 GB RAM or an older laptop | `llama3.2:3b`: faster, but check its picks more carefully |
| 64 GB+ RAM or 48 GB+ GPU memory | `llama3.3:70b`: best quality |

Prefer **llama.cpp** or **LM Studio**? Point `llm.baseUrl` at any OpenAI-compatible server on
your computer or local network. Want drafts that sound even more like you? The optional
[fine-tuning guide](skill/social-lead-finder/references/fine-tuning-guide.md) starts with
no-training improvements. The skill never fine-tunes anything by itself.

> **Honest trade-off:** a small local model judges leads less well than a large AI agent. With
> Llama, look over the results pages before you reply. Running a few searches with your AI agent
> first teaches Llama from its decisions.

---

## Where the posts come from

| Source | Used for | Cost | What you get |
|---|---|---|---|
| **Your own browser** (a separate window with its own profile: Chrome, Edge, Brave, Chromium, Vivaldi) | Facebook groups, Reddit, Quora, TikTok by default; LinkedIn, X and Instagram if you accept the account risk | **free** | Full detail: dates, reply counts, comments |
| **Your agent's web search** | LinkedIn, X, Instagram by default | **free** | Titles and snippets; fewer dates and counts |
| **ScrapeCreators API** (optional) | All except Quora | your own credits (≈1 per search) | Full and fast, no logins; the key is read only from `SCRAPECREATORS_API_KEY` |

Chrome 136+ does not let tools control your everyday profile. So the search window has its own
profile, and the logins you make there stay saved for next time. Your everyday browser, its
cookies and its tabs are never read or touched.

---

## Safe by design

```mermaid
flowchart LR
    y1["👤 You log in<br/>and pass any checks<br/>(it never sees passwords)"] --> t1["⚙️ It reads public<br/>posts and comments,<br/>slowly"]
    t1 --> t2["⚙️ Your AI checks<br/>which are real leads"]
    t2 --> y2["👤 You choose<br/>what to answer"]
    y2 --> t3["⚙️ Your AI drafts,<br/>you edit"]
    t3 --> t4["⚙️ It fills the<br/>platform's reply box"]
    t4 --> y3["👤 You press the<br/>platform's Post button"]
    N["🚫 <b>Never</b>: auto-posting · likes · follows · DMs · profile visits<br/>contact harvesting · answering group questions · getting around bot checks"]

    classDef you fill:#2d4a7a,stroke:#7fb0ff,color:#fff
    classDef tool fill:#2b2f36,stroke:#6e7681,color:#fff
    classDef never fill:#5a1e1e,stroke:#e5534b,color:#fff
    class y1,y2,y3 you
    class t1,t2,t3,t4 tool
    class N never
```

- **Human in the loop:** nothing is ever posted, liked, followed or messaged automatically.
- **No double replies:** each thread is listed once, and the desk warns before a second reply
  in a thread you already answered.
- **Your passwords stay yours:** you log in yourself; it stops for logins and security checks.
- **Slow, human pace:** a few searches per run, natural scrolling, limits on every search
  (results seen and minutes), and pauses between Facebook group joins.
- **Privacy:** no profile visits and no contact harvesting. A lead is a public question or comment.
  All data stays in a `leadfinder/` folder in your project. The local Llama keeps even the AI on
  your machine.
- **Honest replies:** the drafting rules forbid invented experiences or results, and ask for
  helpful answers, not adverts. Direct promotion gets posts removed and accounts blocked.

---

## Getting started

### For buyers (via MCP Market, once it is listed)

1. **Get the skill** on [MCP Market](https://mcpmarket.com) once it is listed (it is still in
   final testing and not yet submitted). Add the `social-lead-finder` folder
   to your agent's skills: for example `~/.claude/skills/` for Claude Code, or upload the zip in
   Claude Desktop under *Settings → Capabilities → Skills*.
2. **Have Node.js 22.12+** and a Chromium-based browser (Chrome, Edge, Brave…).
3. **Ask your agent**, for example: *"Find me leads for my dog-training business in Leeds."* It
   sets up the project folder, installs `puppeteer-core`, and opens the search form.
4. Fill in the form, log in where asked, press **Start**, and come back to your results.

Prefer no AI bill? On the form, pick **A free Llama AI on this computer**.

### For developers (try it from this repo)

```bash
npm install          # dev only: puppeteer-core for the tests
npm test             # 277 tests

mkdir demo && cd demo && npm init -y && npm i puppeteer-core
S=../skill/social-lead-finder/scripts
node $S/setup.js init --name "Acme Dog Training" --location "Leeds" \
  --offerings "puppy classes,obedience training" --lead "new puppy owners" \
  --subject "puppy behaviour, house training, biting" --exclude "trainer,academy" \
  --keywords "puppy biting,crate training" --platforms "reddit,facebook,tiktok,linkedin"
node $S/collect-browser.js search --review-first --days 30   # opens the search form
node $S/collect-browser.js report --drop p3,c2               # your AI drops what isn't a lead → results pages
```

To run without any AI agent, use the local Llama:

```bash
node $S/llama-setup.js install --yes     # after you agree to the ≈6.6 GB one-time download
node $S/setup.js init --agent llama      # Llama becomes the AI for checks, keywords and drafts
node $S/collect-browser.js search --review-first
node $S/llama-setup.js chat              # optional: talk to the model in this terminal
```

---

## Command reference

| Command | What it does |
|---|---|
| `collect-browser.js search [--review-first]` | Opens the search form, then searches. Options include `--max-hours N`, `--lead-target N`, `--platforms …`, `--no-form`. |
| `collect-browser.js report [--drop ids] [--add-keywords "…"] [--drafts file]` | Applies your AI's check and opens **Search results**, **Leads in comments** and the **Reply desk**. |
| `collect-browser.js check` / `plan` / `status` | Shows login status, what will happen, and where things stand. |
| `collect-browser.js show` / `close` | Brings the search window into view, or closes it. |
| `setup.js init` / `sweep` / `posts` | Saves your settings, plans weekly sweeps, and lists the Instagram/TikTok posts to read. |
| `collect-api.js plan` / `search` / `comments` / `credits` | Runs the optional ScrapeCreators searches with your own key. |
| `rank.js ingest` | Merges every saved result into one ranked queue. |
| `draft.js brief` / `save` / `suggest` / `run` | Drafts with your agent, or with the local Llama. |
| `review.js [--serve]` / `list` / `set` | Shows the review page (127.0.0.1), lists items and sets statuses. |
| `llama-setup.js status` / `install --yes` / `chat` / `stop` | Sets up the local Llama and talks to it. |
| `llama-coach.js status` / `eval` | Shows what Llama has learnt, and measures models on your labelled posts. |

The full workflow your agent follows is in [`SKILL.md`](skill/social-lead-finder/SKILL.md).

---

## Project layout

```
skill/social-lead-finder/          ← the skill itself (zip it with SKILL.md at the root)
  SKILL.md                         instructions your AI agent follows
  references/
    agent-protocol.md              every line the search prints for an agent, and the answer
    fine-tuning-guide.md           optional: making the local Llama sound like your business
  scripts/
    collect-browser.js             your browser: logins, human pace, 7 platform readers, rounds
    form.js                        the search form (127.0.0.1, one-time token)
    desk.js                        results, leads and the reply desk pages
    groups.js                      finding (and optionally joining) Facebook groups
    profile.js                     what you promote and who a lead is
    setup.js                       settings, sweep plan, date window
    collect-api.js                 optional ScrapeCreators searches
    rank.js                        ingest, normalise, score, merge (no network)
    draft.js                       keyword ideas and drafts: your agent or local Llama
    review.js                      review page, lists and statuses
    local-agent.js                 --agent llama: Llama does the agent's judgement steps
    llama-setup.js                 downloads, verifies, installs and runs Ollama + the model
    llama-coach.js                 field brief, retrieval (RAG), memory of your decisions
    llama-cases.js                 the built-in library of judged posts
    agentio.js                     reads the JSON an agent or model writes
test/                              node:test suite (277 tests) + made-up fixtures
tools/package-skill.mjs            validation + zip builder
listing/listing.md                 MCP Market listing copy
docs/screenshots/                  the images in this README
```

---

## Development, tests and packaging

```bash
npm test             # 277 tests: readers for each platform's page design, the form, the desk, Llama coaching…
npm run validate     # SKILL.md frontmatter, no npm imports in scripts, risky patterns, secrets
npm run package      # → dist/social-lead-finder-<version>.zip (SKILL.md at the zip root)
```

The platforms change their page designs often. Each reader is tested against the current
design, and the project is tested in long live runs on real accounts, with a person watching.
All test data is made up.

### Selling it on MCP Market

Create a seller account at [mcpmarket.com/sell](https://mcpmarket.com/sell) (Stripe payouts).
Then import `skill/social-lead-finder` from this repository or upload the packaged zip, and fill
in the listing from [`listing/listing.md`](listing/listing.md).

### Where it came from

This branch is a full rebuild of the original *Social Media Lead Discovery and Auto-Posting Bot*
(on `main`), which was written for one beauty clinic.

| `main` (the original bot) | `mcp-market-skill` (this edition) |
|---|---|
| Hard-wired to one business | Any business, described in one form |
| Facebook and Quora | Facebook groups, Reddit, Quora, LinkedIn, X, TikTok, Instagram |
| Auto-posted AI answers | Drafts only; a person reviews and posts |
| Scraped commenters' contact pages | No profile visits, no contact harvesting |
| Exported cookies, headless crawling on a server | Your own browser window, your own logins, a human pace |
| MySQL, cron, PM2 | JSON files in `./leadfinder/`, no server |
| An external chatbot | Your own AI agent, or a free local Llama |

---

## Responsible use

You are responsible for following each platform's terms, including its rules on automated
access and each community's rules on self-promotion. You are also responsible for following
local advertising, regulated-industry and privacy law. The tool is built to keep you inside
those lines: it reads slowly, never posts by itself, and asks you to answer, not advertise.

---

## License

Commercial. The skill is licensed to MCP Market buyers for their own use under MCP Market's buyer
terms; do not resell or redistribute it. The source is public so you can see exactly what it does
before you run it; reading it grants no right to use it. See [LICENSE.md](LICENSE.md).
© Fotios Basagiannis. All rights reserved.
