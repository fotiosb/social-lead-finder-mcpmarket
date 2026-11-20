# Social Lead Finder (MCP Market skill)

> Branch `mcp-market-skill`: a generic, human-in-the-loop rebuild of the original
> *Social Media Lead Discovery and Auto-Posting Bot* (still on `main`, written for one beauty
> clinic), packaged as a paid agent skill for [MCP Market](https://mcpmarket.com/sell).

You tell it **what you sell**, **who your ideal customers are** and **which platforms to
search**: **Facebook groups, Quora, Reddit, LinkedIn, X (Twitter), Instagram and TikTok**, any
or all. It finds the questions those people ask, ranks the ones most worth answering and drafts
helpful replies. Drafts come from the buyer's own AI agent by default, or from a **free local
Llama** model for buyers who want no AI usage charges. Everything lands on a review page where
a person edits and posts. **Nothing is posted automatically.**

## Where the posts come from

| Source | Default for | Cost | Notes |
|---|---|---|---|
| **The buyer's own browser** | Facebook, Quora, Reddit, TikTok | free | A separate window of their default browser (Chrome, Edge, Brave, Chromium, Vivaldi) with its own profile. Each run opens on a search form showing every platform's login status; the user picks what to search (one or several, logged in or not), how many posts per platform and after how many minutes without a new post a platform stops (up to 60), logs in themselves where needed, then it browses slowly and minimized. The form opens with the last search's settings. Chrome 136+ won't let tools control the everyday profile, so the window has its own, and logins made there stay saved. |
| **The agent's web search** | LinkedIn, X, Instagram | free | `site:` searches; less detail. These platforms restrict accounts that browse automatically, so the browser is opt-in for them (`--browser-ok`). |
| **ScrapeCreators API** | none (optional) | the buyer's own credits | `SCRAPECREATORS_API_KEY`; all platforms but Quora. |

```
 you: offerings, ideal lead, platforms ─► setup.js init / sweep (plan + date window)
                                                        │
 collect-browser.js (your logins, slow) ─┐              ▼
 web search (agent, free) ───────────────┼→ leadfinder/raw/ → rank.js ingest → ranked questions
 collect-api.js (optional key) ──────────┘                                       │
                                       draft.js: your agent (brief/save) or local Llama (run)
                                                                                 │
                     review.js --serve: open post, edit, copy, mark posted ◄─────┘
```

## What changed from `main`

| `main` (bot) | `mcp-market-skill` (this branch) |
|---|---|
| Hard-wired to one beauty clinic | Any business: offerings, lead profile, subject matter, keywords, exclusions in one config |
| Facebook and Quora | Facebook groups, Quora, Reddit, LinkedIn, X, Instagram and TikTok; the user picks |
| Auto-posts AI answers to Quora | Drafts only; a person reviews and posts |
| Scrapes commenters, reactors and their contact pages | No profile visits, no contact harvesting; a lead is the public question or comment |
| Exported login cookies, headless crawling on a server | The user's own browser window, their own logins (typed by them), a slow human pace |
| MySQL, cron, PM2 | JSON files in `./leadfinder/`, weekly sweeps that continue where they stopped |
| External chatbot URL | The buyer's own AI agent, or a free local Llama through Ollama |

## Layout

```
skill/social-lead-finder/              ← this folder is the skill (zip it with SKILL.md at the root)
  SKILL.md                             instructions for the buyer's agent
  scripts/setup.js                    settings, sources per platform, sweep plan, IG/TikTok posts to read
  scripts/collect-browser.js          the buyer's browser: login checks, human pace, 7 platform readers
  scripts/form.js                     the search form shown in that window (127.0.0.1, one-time token)
  scripts/collect-api.js              optional ScrapeCreators searches (credits shown first)
  scripts/rank.js                     ingest + normalise + score + merge (no network)
  scripts/draft.js                    agent drafting (brief/save) or local Llama (suggest/run)
  scripts/review.js                   review page (static or --serve on 127.0.0.1), list, set statuses
  references/fine-tuning-guide.md      optional advice on making the local Llama sound like the business
test/                                  node:test suite + fixtures
tools/package-skill.mjs                validation + zip builder
listing/                               MCP Market listing copy
```

## Try it locally

```bash
npm install                     # dev only: puppeteer-core for the tests
npm test

mkdir demo && cd demo && npm init -y && npm i puppeteer-core
S=../skill/social-lead-finder/scripts
node $S/setup.js init --name "Acme Dog Training" --location "Leeds" \
  --offerings "puppy classes,obedience training" --lead "new puppy owners" \
  --subject "puppy behaviour, house training, biting" --exclude "trainer,academy" \
  --keywords "puppy biting,crate training" --platforms "reddit,facebook,tiktok,linkedin"
node $S/setup.js sweep                         # the plan: browser / web search / API per platform
node $S/collect-browser.js plan                # what will happen, before any window opens
node $S/collect-browser.js search --review-first --days 30   # the window opens on the search form: tick
#   platforms (logged in or not), keywords, days, pace, posts per platform, minutes without a new post
#   -> log in where needed -> it minimizes and searches each platform until it has that many
#   on-topic posts (off-topic ones are dropped) or the minutes pass without a new one
#   -> it reads the comments of every post found and keeps the ones that could be leads
#   -> it lists posts (p1..) and comment leads (c1..) for the agent to check
node $S/collect-browser.js report --drop p3,c2  # drop what isn't really on topic; opens "Search results"
#   and "Leads in comments" (foldable per post) as tabs in the same window; the search tab closes.
#   Tick what to answer (select all per platform / per post), then: write the replies yourself, or
#   fill them in with a free local Llama 3.1 8B (offered for download) or your own AI agent
#   -> the reply desk: list on the left, reply form on the right; its button puts the reply in
#   the platform's own reply box, and you press the platform's button to post it
node $S/collect-browser.js report --drafts drafts.json  # your AI agent's drafts, after it exited with 6
# fallbacks without the form:
node $S/collect-browser.js check                       # which are logged in; in a terminal, tick and start
node $S/collect-browser.js search --no-form --review-first --platforms reddit,tiktok --logged-in-only --per-platform 30 --idle-minutes 10
node $S/setup.js posts && node $S/collect-browser.js comments   # comments of posts found by web search or the API
node $S/rank.js ingest                         # then the agent marks off-topic ones: review.js set <ids> --status off-topic
node $S/draft.js brief --top 10        # agent drafting; or: ollama pull llama3.1:8b && node $S/draft.js run
node $S/review.js --serve              # http://localhost:4477
```

## Package for MCP Market

```bash
npm run validate     # frontmatter (Agent Skills keys only), no npm imports, risky patterns, secrets
npm run package      # → dist/social-lead-finder-<version>.zip (SKILL.md at the zip root)
```

Sell it at [mcpmarket.com/sell](https://mcpmarket.com/sell): create a seller account (Stripe
payouts), then import this repo's `skill/social-lead-finder` folder from GitHub or upload the
skill, and fill in the listing from [`listing/listing.md`](listing/listing.md).

## Responsible use

Users are responsible for complying with each platform's terms (including rules on automated
access, and subreddit rules on self-promotion) and with local advertising, regulated-industry
and privacy law. The skill:
- never posts, comments, likes, follows or messages anyone by itself (the reply desk fills the reply box; you press the platform's button)
- never handles passwords: users log in themselves, and it stops for logins and security checks
- browses slowly, a few searches per run, and does not get around security checks
- does not visit personal profiles or collect contact details
- forbids invented experiences or results in its drafting rules, and requires disclosure
  whenever the business is mentioned

## License

Commercial. The skill is licensed to MCP Market buyers for their own use under MCP Market's
buyer terms. © Fotios Basagiannis.
