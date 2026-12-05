---
name: social-lead-finder
description: Finds people asking about, or showing interest in, whatever the user promotes (any product, service, brand, niche or cause) on Facebook groups, Quora, Reddit, LinkedIn, X (Twitter), Instagram and TikTok - the user picks one, several or all. Searches in the user's own browser with their own logins at a slow, human pace (no API keys), with free web search and an optional ScrapeCreators key as alternatives. Ranks the questions by buying intent, freshness and how few replies they have, reads the comments under each post for more leads, and opens a reply desk where the user ticks what to answer and writes each reply or has it filled in by their own AI agent or a free local Llama model, then posts it with the platform's own button. Supports weekly sweeps that pick up only new questions. Use when the user wants leads, community questions to answer, social listening for buying intent, or reply drafts for these platforms. It never posts, comments or messages anyone by itself.
license: Commercial. Licensed to the purchaser for their own use under MCP Market's buyer terms; do not resell or redistribute.
metadata:
  version: 2.0.0
  author: Fotios Basagiannis
---

# Social Lead Finder

Works for promoting anything: a product, a service, a shop, an app, a course or a cause. The
user says what they promote, who a good lead is and which platforms to search. The skill then:

1. Finds the questions those people ask on the chosen platforms: **Facebook groups, Quora,
   Reddit, LinkedIn, X (Twitter), Instagram and TikTok** (one, several or all).
2. Ranks the ones most worth answering.
3. Shows two pages, **Search results** and **Leads in comments** (people asking in the comments),
   where the user ticks the ones to answer.
4. Opens the **reply desk** for those: the user writes each reply, or has it filled in by you
   (their AI agent) or by a free Llama model on their own computer, checks it, and posts it with
   the platform's own button.

## Ground rules (always follow)

- **No automated activity:** never post, comment, react, vote, follow, send messages or
  friend/connection requests on the user's behalf. When the user presses a reply's button in
  the reply desk, the script puts that reply into the platform's reply box; the user always
  presses the platform's own button. Never add anything that presses it.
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
  results, and must disclose any affiliation if what the user promotes is mentioned. The drafting rules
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
| `collect-browser.js` | the chosen platforms, in the user's browser | `search` (opens the search form first), `report` (results, leads and the reply desk), `plan`, `check`, `comments`, `quora-pages`, `login`, `status`, `close` |
| `form.js` | 127.0.0.1 only | the search form `collect-browser.js search` shows in the window (not run directly) |
| `desk.js` | 127.0.0.1 only | the results, leads and reply desk pages `collect-browser.js report` shows (not run directly) |
| `collect-api.js` | api.scrapecreators.com (optional) | `plan`, `search`, `comments`, `credits` with the user's own key |
| `rank.js` | none | `ingest` all saved results into one ranked queue |
| `draft.js` | local Llama only (optional) | `brief`/`save` for your drafts; `suggest`/`run` with Llama (the reply desk uses it too) |
| `local-agent.js` | local Llama only (optional) | with `--agent llama`, the local model does the AI agent's checks and keyword steps (not run directly) |
| `llama-setup.js` | GitHub (Ollama's releases) and Ollama on this computer, only after the user agrees | downloads, checks, installs and starts Ollama and the Llama model: `status`, `install --yes`, `chat` (the user talks to the model in a terminal), `stop` |
| `llama-coach.js` | none (Ollama on this computer for `eval`) | better questions for the local Llama: field brief, the user's own similar decisions and the closest built-in cases as examples, posted replies as voice examples: `status`, `eval --file` |
| `llama-cases.js` | none | the built-in library of judged posts the check retrieves its examples from |
| `agentio.js` | none | reads the JSON files and answers an AI agent writes (not run directly) |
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

The skill works for promoting anything: a product, a service, a shop, an app, a course, a
cause. Ask these in plain words. The answers drive everything else. (The search form also has a
**What you are promoting** section, filled in from these answers; whatever the user changes there
is saved back to `config.json`, so read `leadfinder/config.json` again after a search.)

1. **What they promote:** a sentence or two: what it is, who it is for, and where, if location
   matters. A name (business, brand or product) if they have one. **No area unless the user
   gives one:** the search, the ranking and the replies stay area-agnostic unless the user types
   an area for this search on the form (or `--area`); an area saved in an older setup is not used
   once the form has been used.
2. **Products or services:** which ones should these conversations lead to?
3. **Leads:** who is a good lead? For example "people whose PC Wi-Fi is weak or keeps
   dropping" or "gamers who need a Bluetooth adapter for their PC".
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
8. **Drafting:** tell them that after each search they choose, in the reply desk, how the replies
   they want get written: **by themselves**, by **a free Llama 3.1 8B on their own computer**
   (no AI charges; the desk offers the one-time download, about 4.9 GB, and needs the free
   Ollama app), or by **you, their AI agent** (best quality, uses their AI plan). The
   `--drafting` setting below only sets who drafts for the ranked queue (step 7b).
9. **Replies:** reply language, and whether replies may mention what they promote by name. The default is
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
   - every search starts in a new window whose only tab is the form (a Social Lead Finder
     window still open from before is closed first; logins stay saved). The form lists every
     platform with its login status, read from the window's cookies (no page is opened for it). There they choose what to
     search this time: one platform or several, logged in or not, plus the keywords, the date
     window, the speed of navigation (Normal (Human Like), Slower (Safer) or Slowest (Safest)),
     **how many posts to find per platform** and **how many minutes (up to 60)
     a platform may go without a new post before it stops**. They can also move a platform to
     free web search. The form opens with the settings of their last search, and whatever they
     choose is saved for next time. At the top, **What you are promoting** (required) and who a
     good lead is: you get them back before every check (below). Its keyword list is the saved
     keywords: one the user unticks disappears and is no longer saved, one they type is added.
     Quote marks are fine; Facebook, TikTok and Instagram search the words without them. Under
     the keywords, quick ideas from simple rules, and a button that asks **you** for ideas (below);
     the user presses an idea to add it;
   - for each chosen platform that isn't logged in, its login page opens and **they log in
     themselves** (the tool never sees passwords). The form notices each login by itself;
   - logins they make in that window stay saved there, so each platform needs logging in only
     once (Chrome doesn't let tools use their everyday profile, so those logins don't carry over);
   - then the window is minimized (it stays in the taskbar, and the user can restore it in full
     view any time). Only where a page must be drawn is it moved completely off the screen instead,
     at its normal size, and minimized again right after: Facebook's search and its group joining,
     LinkedIn's and X's searches (their pages load more results only when drawn), and the post pages
     read on screen. So it never comes up in front of the user for those. It comes back by itself when
     the user is needed (a login, a check, a question on the form, the results and the reply desk);
     `node scripts/collect-browser.js show` brings it back when the user asks to look. A new window
     always opens in full view (`--minimize` on `search` minimizes always, the old way). Reddit's
     comments are read in Reddit's old design (old.reddit.com); it browses slowly, like a person (the form shows the
     estimated time), and it only reads: it never posts or messages. Each platform is searched,
     keyword after keyword, until it has the number of posts wanted, or until no new post has
     turned up for the chosen minutes (and, with a lead goal, at least 6 searches in a row found
     nothing new; 12 on Facebook; a search whose results were all found before does not count);
     then the next platform starts. With "look further back by itself", a platform whose results
     are nearly all older than the window looks back 60, then 120 days, not further, and not while
     it still finds a new post a search. Posts that are not about
     the keywords, and TikTok or Instagram posts without a caption, are dropped as they are found
     and are not counted (with the AI agent's check, a post about a problem with what is promoted,
     "bluetooth not working", is kept for the check even without a keyword). How-to, tip and news
     posts (a group admin's "Bluetooth not working? Try these 6 fixes!", a "tutorial series: part
     43/50", a "secret command") are marked "how-to or news post", and adverts or shop posts (a
     price, WhatsApp, "best price", a promotion, a video that sells) "advert or shop post"; neither
     ever counts as asking, nor as a new find: a search stops scrolling, and a platform moves on,
     when only those come, and a Facebook group whose first 6 or more posts are all of them is
     left for the rest of the search and taken out of the list on the next form; so is, for this
     search, a group whose first 3 or more searches found only posts older than the window. A comment is a
     lead only when its writer wants something (asks, has the same need, means to buy one, or
     likes it in a few words): a comment that only talks about the topic is not one. Quora reads
     the answers of questions with no known date first: their dates tell an old question. **Platform order** (on the form, saved for next time): *most results
     first* (default: the platforms that gave the most leads and posts in the last search go
     first, and each round of a lead goal starts with the one that gave the most so far) or *my
     order* (the user's own, with up and down buttons). Quora is searched over the last year at
     least, whatever the date window: its search finds almost nothing in a month, and its
     questions stay open for years. When Quora's dated search shows no results at all, the same
     words are searched once more without the date range (most relevant first), and questions
     whose answers are all older than the window (or that name a year long past) are left out.
     Once the dated search found nothing at all twice in a row, Quora's other searches go without
     the date range at once (each would only be searched twice).
     With *most results first*, later rounds of a lead goal go by results per minute, and a
     platform that has not had its turn yet goes first. Near a lead goal's time limit (12
     minutes before) searching stops so the comments of what was found get read;
   - then (unless they untick it on the form) it opens each post found that has replies and reads
     its comments (on Quora, its answers): people asking there are leads too;
   - at the end two pages open in new tabs of that same window, **Search results** and **Leads in
     comments**, after you have checked them. The search tab closes; the form tab stays.
3. Run the `collect-browser.js search --review-first ...` command from the sweep plan, as printed (its
   `--platforms` are only pre-ticked in the form). It waits for the user, so run it in the
   background if you can. The user can restore the window at any time to watch progress on the
   form, or press Stop: the search stops at once, its tabs close and the form opens again for a new
   search (`STOPPED by the user`): nothing for you to do until they press Start. With a time limit
   each platform gets an equal share of the time left, so one platform cannot take the whole round.
4. Handle how it ends:
   - **exit 0:** done (or the user cancelled; the output says which). It prints one line per
     platform, such as `Quora: 25 of 25 posts (reached 25); 9 off-topic dropped`, or
     `(stopped: no new post for 10 minutes)`, or `(no more results for these keywords)`. Pass
     these on. If it printed **SKIPPED:**, tell the user which platforms were left out and how to
     include them later.
     With comments read, a second line per platform says how many were read and how many
     potential leads they hold.
   - It then prints **RESULTS**, one line per post with an id (`p1`, `p2`, ...: replies, text,
     link), and **LEADS IN COMMENTS**, one line per comment that could be a lead (`c1`, `c2`, ...:
     the post it is on, score, author, text), and ends with **REVIEW NEEDED**.
   - **Check them now, before the user sees them.** Right before REVIEW NEEDED it prints
     **WHAT THE USER PROMOTES**, the products or services and **GOOD LEADS**, as saved from the
     form. That is the yardstick, not the keywords and not anything said earlier in the chat (the
     user may have changed it). Word matching can't judge meaning: read each post and each lead
     against it. Drop the ones that are not real leads for it, for example "which travel adapter
     do I need for the US" for a USB Wi-Fi adapter shop, news of the next Bluetooth version for a
     Bluetooth adapter shop, or a seller's own advert:
     `node scripts/collect-browser.js report --drop p3,p8,c2` (a dropped post takes its leads with
     it; plain `report` when everything is fine). When unsure, keep it.
     **Another seller's post (an advert, a shop's post) with leads in its comments:** use
     `--sellers p5` instead of `--drop p5` (both can go on the same command). The post is dropped,
     but the people asking under it stay leads, marked *on another seller's post*; the pages and
     the reply desk tell the user that the seller and their audience see the reply and the seller
     may delete it. `--drop p5` would take those leads with it. TikTok and Instagram results are
     mostly sellers' and affiliates' videos whose captions ask the viewer a question ("No Wi-Fi on
     your PC? Just add this!"): these are never marked *asks*; use `--sellers` for them. A post
     marked `comments not read yet` (the time ran out, or a round reads only the busiest 15 per
     platform) keeps its place: the next round reads those comments first, even after `--sellers`.
     A Quora answer is a lead only when its writer asks something or has the same need (not
     advice, not a seller's answer); the same answer pasted under two questions counts once.
     `TAKE CARE` marks a post or comment that mentions self-harm (often only slang): never answer
     it with a sales reply; the desk writes no draft for it, and the user answers as a person.
     **A comment is a real lead when its writer shows interest in the subject:** they ask for
     something, praise the post or the product ("love these", "great tips"), comment positively,
     say they want or need it, or talk about the subject in general (an answer about choosing
     running shoes under a running-shoe question is a lead for a shoe shop). Drop a comment only
     when it is by a seller, a competitor or the post's own author, is an advert or spam, is
     negative about the subject, or is about something else (a question about their phone bill
     under a Wi-Fi adapter post). Keyword matching keeps one-word keywords ("dongle") without
     the shared word of the other keywords when you check the results, so drop the ones that use
     the word in another sense ("HDMI dongle" for "dongle"). This opens both pages in
     the Social Lead Finder window and remembers what you dropped (`leadfinder/off-topic.json`),
     so ranking never brings it back. `report --list` shows the run again (`--json` for data).
     Run `report` **in the background**: it keeps the reply desk open (step 7a) until the user
     closes it there or closes the window.
   - **Lead goal.** When the user set one on the form ("keep searching until I have N leads"),
     the listing ends with **LEAD GOAL** too. Leads are the comment leads plus the posts marked
     `asks` (the post itself asks for something: a price, a recommendation, where to get it,
     how it works). Check the same way, and correct the marks where the words mislead, for example a
     seller's rhetorical "Wi-Fi dropping again?" you keep as a post but is not someone
     asking: `--not-asking p21` (or `--asking p9` for one that asks without the usual words),
     on the same `report` command as your drops.
     **With a lead goal there is no number of posts per platform.** Each platform is searched,
     keyword after keyword (on Facebook keywords and groups are mixed from the start: the first
     keyword in the first group, then the first keyword in the second group and the second
     keyword in the first, and so on; before the keywords, each group's newest posts are read once,
     which covers every keyword in one visit), until the user's "minutes without a new post" for
     that platform pass (one number per platform on the form; Facebook 20 unless the user changes
     it, the others 10); then the next platform, round
     after round, until N leads are kept or the user's hour limit passes. The hour limit counts
     from when they pressed Start, includes your checks, and cuts a round short when it is reached.
     If fewer than N leads are left after your drops, `report --drop ...` does not open the pages
     yet: it searches the next round, which takes as long as a search, so run it in the
     background. Each round does first the searches not done yet, then, deeper, those whose last
     run found posts and had more. A search moves on early when scrolling further can't help (no
     results at all, or three rounds of scrolling with nothing new on-topic; a group's feed once
     it reaches posts older than the window): browsing is never made faster than the chosen speed.
     **The date window** (a year at most on every platform) follows the user's choice on the form:
     *ask me first* (the default): you judge whether older posts would bring more leads, and add
     `--suggest-days N --days-why "one short sentence"` to your `report` command; the plan also
     suggests it after a full pass of the keywords or a round with nothing new but older posts. The
     form then asks the user during the next round (**Look further back in time?**), and the
     window grows only when they say yes (when nothing is left to search, the round waits up to 10
     minutes for the answer). *By itself*: it grows (60, 120, 240 days, then a year) after one full
     pass of the user's keywords and one more round with your new ones, at once when everything has
     been searched, or after a round with nothing new but older posts; `--suggest-days N` then
     widens it from the next round. The output's **DATE WINDOW** line says which, and what the last
     round left out as too old. The searches then run again for the older posts, the keywords never
     searched coming first. Every post already found, kept or dropped, is skipped.
     **After every round** (also the first, and also a round that found nothing) the output ends
     with **KEYWORDS SO FAR** (the new posts each keyword found on each platform),
     **KEYWORDS NEEDED** and **REVIEW NEEDED**. Then, **straight away and without asking the
     user**: check the new posts and leads as before, and change the keywords on the same `report`
     command so the next round finds more people who could become leads for what the user
     promotes: `--add-keywords "a,b"` adds 5 to 10 new keywords (their questions, problems, needs,
     comparisons, the everyday names of the thing, nearby subjects where the same people gather;
     short, 1 to 4 words; add "near me" or a town only when the user named a place or a local
     service), `--keywords-first "a,b"` moves the ones that found most (or new ones you trust most)
     to the front, and `--drop-keywords "x"` retires ones that found nothing on any platform or only
     off-topic posts. A keyword is never used twice. The user's own keywords stay first unless
     they found nothing. Then the next round starts by itself. This repeats until N leads are kept,
     the hour limit passes, nothing is left to search back to a year (more keywords help then), or
     40 rounds have run. Before your check the count is only of *possible* leads: when a round
     reaches the goal with them, you get **REVIEW NEEDED** first, and if fewer are kept after your
     drops and time is left, your `report` command starts the next round. Quora and searches
     inside Facebook groups find far more with short keywords (1 to 3 words) than long phrases.
     When the goal stops short, the Search results page shows **Search
     again**: it gives the goal a new hour window from then and starts again from the user's own
     date window; when your `report` command then ends with **REVIEW NEEDED**, carry on as
     before. Each time it prints where the goal stands, for example `Lead goal: 3 of 10 leads
     kept after your AI agent's check, after 2 rounds`; pass that on in one line, with the
     keywords you added. `--stop-goal` ends the goal and opens the pages. Only the `report`
     right after a search or a round goes on searching: running `report` again later just opens
     the pages. Without `--review-first`, the rounds run straight on in the search itself. With
     `--no-form`, set the goal with `--lead-target N --max-hours H`, and the area with `--area "Leeds, UK"` (add `--area-only`, `--area-search`).
   - **Area.** When the user typed their area on the form, posts and leads that name it are
     marked `names your area`. With "only my area", the others are left out and listed under
     **LEFT OUT, NOT NAMING ...**; when one is clearly from there after all (a local group, a
     local street), bring it back with `--restore p12` on your `report` command. The user can
     also have each keyword searched with the area added.
   - Then show the user a short version of both listings in the chat and say how many you
     dropped and why, in one line. The Search results page also lists, folded per platform,
     what was left out, each with a **Restore** button: the user can bring back anything you
     dropped (it leaves `off-topic.json` again). `report --restore p3,c2` does the same. The pages are `leadfinder/results.html` and
     `leadfinder/leads.html` (each post's leads fold open and shut).
   - **exit 5, FORM NOT SUBMITTED:** nothing was chosen within 30 minutes (`--form-timeout`).
     Ask whether to open it again.
   - If a search page asks for a login or shows a security check mid-run, the window is restored
     and the form asks the user to sort it out there or skip that platform; the run continues.

**Keyword ideas from you (KEYWORD IDEAS NEEDED).** When the user presses **Ask my AI agent for
keyword ideas** on the form, the search prints `KEYWORD IDEAS NEEDED: ...` with a request id and
writes `leadfinder/keyword-ideas-needed.json` (what is promoted, good leads, the keywords already
chosen, the area, the platforms). Answer within a minute or two, without asking the user: read
it, then write `leadfinder/keyword-ideas.json` as
`{"requestId": "<the id>", "ideas": [{"keyword": "...", "why": "..."}]}` with 12 to 15 short
keywords (1 to 4 words, the words those people type: questions, problems, needs, comparisons,
everyday names, nearby subjects where they gather; no hashtags, no brands they do not sell). The
form shows them at once; the user picks. So while the search runs in the background, watch its
output for this line as well as for LOGIN NEEDED and the end (with a Monitor, include
`KEYWORD IDEAS NEEDED`, `GROUP SEARCHES NEEDED` and `DRAFTS NEEDED` in the filter). You may also write the file before the search with ideas
from step 2 (no request id needed then): the form shows them from the start.

**Facebook groups.** Facebook's search across all posts rarely finds people asking: it mostly
returns ads and posts from far away. Searching inside groups works far better, and **public groups
can be searched without joining**. On the form:
- **When the search starts, find N new public groups about this** (a number box, 5 unless the
  user changes it, 0 to 20, saved for next time): right after Start the search prints
  `GROUP SEARCHES NEEDED: ...` with a request id and writes `leadfinder/group-searches-needed.json`.
  Answer within two minutes, without asking the user: name the kinds of communities where people
  who could become leads gather and ask questions (their hobby, their problem, their trade, what
  they use it for: for USB Wi-Fi adapters "pc help", "computer help", "pc building", "gaming pc",
  "laptop problems"), not the product's name alone (that finds groups selling it, or headphone
  groups for "bluetooth"), and write `leadfinder/group-searches.json` as
  `{"requestId": "<the id>", "searches": ["...", "..."]}` (6 to 10, 1 to 3 words each). With the
  window out of sight, the tool types them (then the keywords' phrases) into Facebook's own group
  search (web search engines hardly list Facebook groups) and searches the groups it finds too:
  public ones whose name matches a search or keyword phrase (its words close together; "home
  network" is not "Home Care & Home Wellness Network"), that the user does not search yet, groups
  where members ask (help, support, problems, a users' community) and the busiest and biggest
  first, searched before the older groups (each group's newest posts after all the keyword
  searches; a group named after a country or region ranks below the rest unless that place is the user's area or part of what they promote); buy-and-sell, shop, supplier and factory groups (full of other sellers), groups
  where admins publish tips, tricks or news, work-from-home, "opportunity", diaspora and care
  groups, and groups selling cracks or free downloads are left out. The output, the end page, the Search results page and the reply desk list them
  with links and how many of each one's searches were done so far (the rest come in later rounds
  or the next search). With "Join the most relevant ones for me" ticked on the form (the default,
  up to 3 a search, 5 at most), the most relevant new groups whose names are clearly about the
  subject (they name what is promoted, or they are help groups matching a whole community search)
  are joined at Facebook's turn, off the screen like its search (the window is never brought up to
  join), one at a time, minutes apart at random (the result is awaited up to 15 seconds and
  read again after a reload; "may not have worked" when the page still shows Join); a group whose joining has any problem is not joined and never tried again by the search: its Join
  opens questions, rules or a form (the dialog is closed unanswered), Join did not seem to work, no
  Join button showed, or Facebook showed a login or a check (the groups after it are not tried
  either). It stays in the list (it is public, so it is still searched), and is marked with its
  reason: at the end the Search results page lists all such groups with **Open all to join** (they
  open together in tabs of the window, for the user to answer and join themselves if they like),
  **Joined** and **Not for me**, and the output says **FACEBOOK GROUPS TO JOIN** (tell the user);
  the next form lists them too. With Llama as the AI, Llama names the
  searches. When a group's page opens, its name is read: a buy-and-sell group is left at once.
  On the next form, saved groups for buying and selling (by name or address) and groups that gave
  no post in 8 searches are taken out of the list (Undo brings them back). Saved keywords and
  products in a seller's words ("selling ...", "best selling ...") are shown as the thing itself.
- **Groups I belong to** reads the list of groups the user belongs to (facebook.com/groups/joins;
  it only reads).
- The groups searched stay in the form's list for next time. When the user changes what they
  promote to something else, the form takes the old groups (and the old keywords) out, with Undo;
  so does the next form, for groups and keywords saved for an earlier subject.
The tool presses Join only on the few new groups above, when the user allowed it on the form; it
never answers a group's questions and never joins any other group. To post replies in a group the
user must be a member (some groups need an admin's approval first). When you pass on the groups found,
or suggest groups in the chat, say the same. With `--no-form`, pass `--groups <links>`.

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
2. Ask how many posts they want per platform (default 25, up to 500) and after how many minutes
   without a new post a platform should stop (default 10, up to 60). Then run
   `node scripts/collect-browser.js search --no-form --review-first --platforms <picked> --logged-in-only --days <N> --per-platform <posts> --idle-minutes <minutes>`
   (`--no-comments` to skip reading the comments). Then check the results as above.
   `--logged-in-only` skips a platform whose login has gone instead of stopping. Left out, these
   options come from the last search, which is saved in `config.json` (`lastSearch`).
3. Without `--logged-in-only`, a missing login stops the run: **exit 3, LOGIN NEEDED** (the user
   logs in in the window, then you run the same command again; it continues where it stopped, or
   add `--skip <them>`). **Exit 4, CHECK NEEDED** means a security check: the user completes it,
   then you run the command again, or skip that platform or move it to web search.

A person running the scripts in a terminal gets the same choices as prompts with `--no-form`;
an agent never gets prompts. Other commands: `status` lists the logins while the window is open,
`login --platforms a,b` opens login pages, `--skip a,b` leaves platforms out, `close` closes the window.

**b) Web search (your own web search tool).** For each platform marked `web` and each keyword,
search with the query the sweep printed, for example
`site:linkedin.com/posts "usb wifi adapter" after:2026-10-05`. If your tool has a domain filter
(for example allowed domains), use it for the platform's domain instead of `site:`: some search
tools ignore `site:`. Check that the results really are on that platform. Save each result list to
`leadfinder/raw/<platform>-web-<n>.json` in this shape (keep every result's real link):

```json
{"source": "web-search", "platform": "linkedin", "query": "<the query>",
 "results": [{"url": "...", "title": "...", "snippet": "...", "date": "<if shown>"}]}
```

These results join the last search run: `node scripts/collect-browser.js report --list` shows
them with ids (marked "web search") next to the browser's, so you check them the same way, and
after `report` they are on the Search results page and in the reply desk. If you run `report`
before listing them, it shows you the new ones first and opens the pages on the next `report`.
If you have no web search tool, say so and offer the browser or the API for those platforms.
For Quora, `node scripts/collect-browser.js quora-pages --from-raw` then opens the question
pages it found (no login needed) and adds answer counts and related unanswered questions.

**c) ScrapeCreators API (optional).** Run `node scripts/collect-api.js plan` and tell the user
how many credits the search uses. With their OK, run
`node scripts/collect-api.js search --confirm` (add `--platforms` and `--days` from the plan).
It prints the posts with ids like a browser search; check them the same way and show the page
with `node scripts/collect-browser.js report --drop <ids>`.
The key comes from the `SCRAPECREATORS_API_KEY` environment variable: the user sets it
themselves. Do not write the key into any file or ask them to paste it into the chat.

### 5. Comments found another way

A browser search already reads the comments of every post it finds (step 4a). For posts that came
from web search or the API, and on Instagram and TikTok, where the people asking ("how much was
it?", "where can I get this?") are mostly in the comments:

1. Run `node scripts/setup.js posts`. It lists the posts worth reading: ones with comments that
   match the keywords and have not been read yet.
2. Run `node scripts/collect-browser.js comments --logged-in-only` (same login rules as step 4a), or
   `node scripts/collect-api.js comments --confirm` with the user's OK on the credits.

Each post's comments are saved with the post they belong to.

### 6. Rank, and drop what is off-topic

Run `node scripts/rank.js ingest`. It merges every raw file (browser, web search and API alike),
removes duplicates and posts by excluded authors, company pages and creators replying under
their own posts, and drops **off-topic** posts: a keyword only counts when its words are close
together in the post ("bluetooth adapter pc" matches "Bluetooth adapter for my PC", not "Bluetooth
headphones ... on the PC ... the charging adapter"), plural or singular alike ("dongles" matches
"Bluetooth dongle"). A one-word keyword
also needs one of the business's theme words, the words shared by two or more of its multi-word
keywords and offerings: with "usb bluetooth adapter" and "bluetooth adapter for pc", "dongle" matches
"Bluetooth dongle for my PC" but not "HDMI dongle for the TV". Suggest multi-word keywords where you can. It then
scores each question on:

- keyword and offering matches (with the post, for comments)
- question phrasing and buying intent ("can anyone recommend", "how much", "worth it")
- few or no replies
- views
- recency
- mentions of the search's area (only when the user gave one)
- TikTok's own purchase-intent flag

What you dropped after the search (`report --drop`) stays dropped here. Word matching can't
judge meaning, so **then check the new questions you have not checked yet**, such as web search
results, yourself: run
`node scripts/review.js list --status new --json --top 100` (add `--fresh` on a weekly sweep),
read each one against what the user promotes and who a good lead is (step 1), and mark the
ones that are not about that, for example a question about a router's admin password for a USB
Wi-Fi adapter shop, or a car's Bluetooth stereo for a Bluetooth adapter shop:
`node scripts/review.js set <id> <id> --status off-topic`. Off-topic posts are hidden from the
lists, the drafts and the review page, and a later ingest never brings them back. When unsure,
keep the post. Tell the user how many you marked and why, in one line.

Show the user the top results (`node scripts/review.js list --top 20`, add `--fresh` on a weekly
sweep). If the list is noisy, adjust `keywords`, `excludeAuthors` or `minScore` and ingest again.
That is free because nothing is fetched.

### 7. Replies

**a) The reply desk (after a browser search).** `collect-browser.js report` opens **Search
results** and **Leads in comments** in the Social Lead Finder window, with a checkbox on every
post and comment, **Select all** for each platform, and, on the leads page, one for every post's
comments. Each thread is listed once: a post that asks for nothing itself but has leads in its
comments is only on **Leads in comments**, with them. Items of the same thread picked together are
marked "same thread", and once one reply in a thread is in its box or posted, the desk warns on
the others and asks before putting in a second one. While the AI agent (or Llama) checks a round,
the window stays minimized; it comes into view when these pages open. At the bottom the user
chooses how the replies get written:

- **Write the replies myself:** the reply desk opens with empty forms.
- **Fill in the replies with AI**, with either:
  - **Llama 3.1 8B, free, on this computer:** the desk checks for it. If Ollama is missing it
    links to the free download (ollama.com/download); if the model is missing it offers a
    **Download** button (about 4.9 GB, once, through Ollama). Llama then fills in each reply in
    the background. Nothing leaves the computer.
  - **My own AI agent (you):** the desk saves a brief to `leadfinder/drafts-needed.json` and
    prints **DRAFTS NEEDED** with it and a request id; the desk **stays open** (its pages keep
    working) and says you are writing; meanwhile the reply boxes stay grey and a progress bar
    under that notice shows the time passed and about how long is left. Write the drafts as it says (same rules as below) and save
    them to `leadfinder/drafts.json` as `{"requestId": "<the id>", "drafts": [{"id": "p1", "drafts": ["...", "..."]}]}`:
    the desk fills them in by itself within seconds. Do not run `report --drafts` while the desk
    is open (it is for a desk that was closed: `report --drafts <file>` opens it on the drafts).
    Then tell the user they are ready in the window.

Wherever replies are written, the desk and the form say: **answer, don't advertise.** Never
promote directly in a reply: answer the question and share useful information and insight;
people who are interested contact the user through the contact details on their profile (so
the profile should show them). Direct promotion usually gets posts taken down and accounts
blocked. Say the same when the user asks you for replies in the chat. TikTok also limits how
often a comment can be posted (more so on new accounts) and holds back replies that look alike:
if it won't post one, the user waits a while (often 10 minutes or more) and keeps each reply
different; the desk says so and shows when the last TikTok reply went out.

The reply desk lists the selected items on the left; on the right, the post or comment, the
drafts to pick from, an editable reply, and one button named after the platform (**Comment on
Reddit**, **Answer on Quora**, **Reply on X** and so on). That button opens the post in another
tab of the window and puts the reply into the platform's reply box (under the person's own
comment where it can find it) and copies it. The user checks it there and presses the
platform's own button; the desk watches that tab and marks it posted by itself once the reply shows on the page (or X says "Your post was sent"), and **Mark as posted** does the same by hand. Its choices are saved in
`leadfinder/reply-desk.json`. When `report` ends, it prints how many were posted, put in a
reply box or skipped; pass that on. The text must stay in the box: Reddit can swap its first box
for the real editor just after, so the box is watched for a few seconds and the text typed again
when it is gone. TikTok's box takes the text key by key, and its Post button is checked: when it
stays off, the desk tells the user to type a space at the end of the text there (when the button
is on but does nothing, TikTok is limiting how often they comment: they wait).

**Replied before.** Every post or comment the user marks posted, or has put in a reply box, is
remembered for good (`leadfinder/replied.json`; replies remembered for drafting count too). When
one comes back in a later search it is marked **you replied before (date)** (or *you put a reply
in its box before: maybe posted*) in your list, on the Search results and Leads pages and on the
desk, and it is not counted for the lead goal. Keep it listed (drop it only when it is no lead).

**b) Drafts for the ranked queue** (weekly sweeps, web search and API results). Each draft follows the business details and rules in the config, plus a platform note. For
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
4. `rank.js ingest`, then mark off-topic posts (step 6)
5. `review.js list --fresh`
6. Drafting (step 7), which only drafts questions without drafts
7. `review.js --serve --fresh`

If the user's agent can schedule tasks (for example a scheduled or recurring task in Claude
Code), offer to set up a weekly run of "run my weekly lead sweep". A scheduled browser search
opens the search form and waits for the user (30 minutes by default), so schedule it for a time
they are at the computer, or schedule only the web-search and API parts.

## Optional: local Llama

The reply desk offers this itself (step 7a). By hand, or for `--drafting llama`: any
OpenAI-compatible local server works; the default is Ollama at `http://localhost:11434/v1` with
`llama3.1:8b`.

The simplest: `node scripts/llama-setup.js install --yes` (after the user agreed to the download):
no window, no tray app, nothing that starts with the computer, and the server runs only while the
tool needs it. The user can talk to the model in a terminal with `node scripts/llama-setup.js chat`
(`--model <name>` for another downloaded model; `/bye` ends). By hand instead:
1. Install Ollama from https://ollama.com (free; its installer adds a tray app that starts with
   Windows: the user's choice).
2. Run `ollama pull llama3.1:8b` (about a 5 GB download, once).
3. Keep Ollama running, then run `node scripts/draft.js check`.

| Computer | Model (`llm.model` in config, or `--model`) |
|---|---|
| 16 GB+ RAM (a GPU helps but is optional) | `llama3.1:8b` (default, the best balance) |
| 8 GB RAM or an older laptop | `llama3.2:3b` (faster; review drafts more carefully) |
| 64 GB+ RAM or 48 GB+ of GPU memory | `llama3.3:70b` (best quality) |

There is no free marketing fine-tune of Llama 3.1 8B worth using. The best-known general
fine-tune, `ajindal/llama3.1-storm:8b`, judged leads worse than the stock model with this
skill's questions (74% against 82% right on 76 labelled posts from three businesses), so the
stock model stays the default. With the coached questions, `llama3.1:8b` got 84% right and kept
94% of the real leads on 347 labelled posts it had never been tuned on (303 from 18 kinds of
business, 44 real posts), better than the other free 8B model tried. To compare models on the user's own posts, without any other AI:
`node scripts/llama-coach.js eval --file labeled.json --models llama3.1:8b,<other> [--verbose]`
(the file: `[{"name", "profile": {"business": {...}, "offerings": [...], "leadProfile"}, "items":
[{"text", "platform", "lead": true|false}]}]`), then set `llm.model` to the winner.

To use llama.cpp or LM Studio instead, set `llm.baseUrl` (this computer or the local network
only). The stock model's drafts are good enough for most users. Fine-tuning is **optional** and
this skill never does it or asks for it. If a user wants drafts that know their business even
better, `references/fine-tuning-guide.md` explains their options, starting with the no-training
ones.

## Optional: a local Llama as the AI agent (`--agent llama`)

For users without a capable AI agent, or to run without one: the search script asks a Llama
model on their own computer the AI agent's questions itself and acts on the answers, in the same
process, so nobody has to watch the output.

**The user chooses it in the form** ("Your AI": *A free Llama AI on this computer*). The first
time, a popup says it is a one-time download of about 7 GB (Ollama about 1.7 GB, the model about
4.9 GB; 20 to 60 minutes on a typical connection) and that the tool does the rest. After they
press *Download and set up*, `llama-setup.js` does everything while the form stays open (the form
waits as long as the setup runs):
1. downloads Ollama from its official GitHub releases (an interrupted download resumes) and checks
   it against the release's SHA-256 list; a damaged download is never run,
2. installs it for this user only, no admin rights, in the tool's own folder, without any window
   (Windows: Ollama's standalone zip in `%LOCALAPPDATA%\social-lead-finder\ollama`, not its
   installer: no tray app, no start with Windows, no PATH change; macOS: Ollama.app in
   ~/Applications, never opened; Linux: the official archive in ~/.local/share, which needs
   `zstd`),
3. starts only Ollama's server, hidden (http://localhost:11434, this computer only); the tool
   stops it again when the setup, the search or the reply desk that started it ends (a server
   left by a run that was killed is stopped by the next run; `llama-setup.js stop` stops it now).
   A server the user started themselves is never stopped,
4. downloads `llama3.1:8b` through Ollama,
5. tests one answer, and (from the form) saves Llama as the user's AI (`agent: "llama"` in config.json).
Each step is skipped when already done; an installed Ollama that is not running is started
without asking. The output shows `LLAMA SETUP: ...` lines (progress, every 10%), then
`LLAMA SETUP DONE` or `LLAMA SETUP FAILED: <why>`: nothing for you to do but tell the user in one
line if it failed. During a search with Llama, its questions are printed as `For the local Llama
(...)` instead of `REVIEW NEEDED` / `KEYWORDS NEEDED` / `LEAD GOAL`: Llama answers them itself;
never run `report` for them. The page then says Llama is ready, and the user presses Start. The reply desk's
Llama option uses the same setup ("Set up Llama for me").

Without the form: `node scripts/llama-setup.js status`, and `node scripts/llama-setup.js install
--yes` **only after the user agreed to the download**. Then `node scripts/setup.js init --agent
llama` (back with `--agent host`), or add `--agent llama` to `search` and `report`.

What it does, and what it can't:
- **Checks** every post and comment lead against what the user promotes, five at a time, as
  JSON: who wrote it (a customer, a seller, people in the trade, other), what it is about (this
  kind of product or service, a nearby kind, other) and whether the post itself asks for
  something; then it runs `report` with the drops. A lead is a customer about this (a rival
  brand is the same kind of thing; a related but different kind is not); an item with no clear
  answer is kept, for the user to judge on the pages; a post with a "?" is never marked as not asking. Llama's drops are left out
  of this run only: unlike the AI agent's, they are not remembered in `off-topic.json`, so a
  wrong drop is not hidden for good.
- **Coached questions** (`llama-coach.js`, all on this computer, no other AI): once per profile
  Llama writes a short brief of the field (kinds of product, rivals, problems it solves), kept in
  `leadfinder/llama-brief.json`, with the related but different kinds it may be confused with;
  each check also shows it the user's own earlier decisions most like the posts being judged
  (retrieved by word match), and the closest cases from a built-in library of about 200 judged
  posts for 48 kinds of business, products and services, local and online (`llama-cases.js`),
  found by their words, by the kind of post (a question, a "which one is that?", a price, a
  problem, an advert, trade talk, a job ad, news, a "why" question, a review or showcase) and by
  how alike the business is: for every post, the closest lead and non-lead, and a case of every
  kind of answer (someone asking about a rival is a lead; a seller's advert, a creator's review,
  people of the trade, news, trivia, the same word in another sense and a nearby kind are not).
  The answer form shows no filled-in answer (a small model copies one).
- **Learns** from the AI agent and the user, never from itself: when the AI agent runs the check
  (`report` after `REVIEW NEEDED`), what it kept and dropped; when the user brings a dropped
  post back (Restore), or marks a reply as posted, that post counts as a lead and the reply as
  an example of their voice for later drafts. Kept in `leadfinder/llama-memory.json` (the newest
  600 decisions and 120 replies); `node scripts/llama-coach.js status` shows what it has. So
  using the AI agent for a few searches first makes a later switch to Llama better.
- **Lead goal:** after every round it reads the keyword report and adds, reorders or drops
  keywords (never the user's own, no "near me" unless the user works locally), and the next round
  starts, until the goal, the hour limit, or nothing left to search.
- **Keyword ideas** on the form ("Ask my AI agent for keyword ideas") come from it.
- **No web search:** the Facebook group finder uses Facebook's own group search only, and the web
  search step for LinkedIn, X and Instagram (4b) is not done; search those in the browser or
  leave them out.
- **Replies:** the reply desk offers Llama only (no "my own AI agent"). Its drafts follow the
  user's posted replies to similar posts, never state facts about a brand the post does not state,
  and a draft too long for its platform gets one "shorten it" pass.
- If Ollama can't be reached (and is not installed, or does not start), the search stops at
  `LLAMA NOT READY` with everything saved; set it up (above), then
  `node scripts/collect-browser.js report --agent llama` goes on from the same step.

A small model judges less well than a large AI agent: the user should look over the pages before
replying, and `llama3.1:8b` or bigger is recommended for the checks (`llama3.2:3b` is weak at them).

`references/agent-protocol.md` lists every line the search prints for an AI agent and the exact
answer to each, for any other agent (for example a Llama-based coding agent) that runs this skill.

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
| `leadfinder/results.html` | the last search's posts, each with a link (before ranking) |
| `leadfinder/leads.html` | the potential leads in the comments of those posts, one foldable section per post |
| `leadfinder/last-run.json` | the last search's posts and comment leads with their ids (`report --list`) |
| `leadfinder/off-topic.json` | posts and comments you dropped as off-topic; ranking keeps them out |
| `leadfinder/reply-desk.json` | the reply desk: what was ticked, each reply, and what was posted or skipped |
| `leadfinder/drafts-needed.json` | the brief for you when the user picks their own AI agent in the desk |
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
  the Slower or Slowest speed (`--pace slow` / `--pace slowest`), or switch that platform to web search (`setup.js init --source web` or leave it
  out of `--browser-ok`).
- **A platform returns nothing:** try a shorter, more everyday phrase; on Instagram a one-word
  hashtag. Widen the window with `setup.js sweep --days 90`.
- **Few or irrelevant results:** use the words customers use, not industry jargon. Sharpen
  `--lead`/`--subject` with `setup.js init`, ask for new keywords (step 2), and add excluded words.
- **"Port 4477 is busy":** run `review.js --serve --port 4478`.
- **Llama drafting is slow:** most of the time is the model running on the CPU. Use
  `llama3.2:3b`, `--top 5`, or agent drafting.
