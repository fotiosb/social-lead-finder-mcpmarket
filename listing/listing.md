# MCP Market listing: Social Lead Finder

Copy these into the MCP Market seller form. MCP Market doesn't publish its listing fields, so
use whichever of these the form asks for.

## Title

Social Lead Finder: Facebook Groups, Quora, Reddit, LinkedIn, X, Instagram & TikTok

## One-line summary

Tell it what you sell. It finds people already asking for it on 7 platforms, ranks the best
questions to answer and drafts helpful replies for you to post. Runs in your own browser:
no API keys, nothing posted automatically.

## Category

Marketing Automation (second choice: Social Media Management)

## Price

To decide (one-time). Comparable paid skills on MCP Market sell for $19-$37.

## Description

**Find the people who are already asking for what you sell, and answer them first.**

Every day, potential customers ask questions like *"Which USB Wi-Fi adapter actually gets a
signal through two walls?"*, *"My PC has no Bluetooth, what's the best adapter for my headphones?"*
or *"Looking for a bookkeeper for my small business"*.
Social Lead Finder finds those questions, ranks the ones worth your time and drafts genuinely
helpful replies, so you can show up as the expert without hours of scrolling.

### Pick your platforms
Facebook groups · Quora · Reddit · LinkedIn · X (Twitter) · Instagram · TikTok: one, several or
all. It also reads the **comments** under every post it finds, where people ask "how much was
it?" and "where can I get this?", and lists those people as leads too.

### Runs on your computer, with your own logins
- **No API keys, no subscriptions.** It opens a separate window of your own browser (Chrome,
  Edge or Brave), with its own profile.
- **You choose every time.** Each search opens on a simple form showing which platforms you're
  logged in to. Pick one platform or all of them, logged in or not, plus the keywords, how far
  back to look and how many posts you want from each platform. The form remembers your last
  choices.
- **It keeps going until it has what you asked for.** Each platform is searched until it has
  the number of posts you set, or until a time limit you choose (up to 60 minutes) passes
  without a new one.
- **Two clear reports.** When it's done, *Search results* and *Leads in comments* open in the
  same window, every post a click away and each post's leads folded neatly under it. Your AI
  agent checks them first and drops anything that isn't really about your business.
- **Reply your way.** Tick the posts and comments you want to answer (or a whole platform at
  once), then write the replies yourself, or have them filled in by your own AI agent or by a
  free Llama model on your computer (it offers the download). The reply desk takes you through
  them one by one: check, edit, and one click puts each reply into the platform's own reply box,
  ready for you to post.
- **You stay in control of your accounts.** For any platform you pick that isn't logged in, its
  login page opens and you log in yourself; it never sees your password.
- **Slow and human-paced.** It reads a few searches at a time with pauses, then minimizes the
  window and carries on while you work.
- **Free web search** for LinkedIn, X and Instagram by default (those platforms are strict about
  automated browsing), with the browser available if you choose.
- **Optional:** plug in your own ScrapeCreators key for faster, fuller searches.

### How it works
1. **Describe your business.** Your AI agent asks what you sell, who your customers are, where
   you are and which platforms to search.
2. **Search and rank.** It suggests keywords in your customers' words, searches, then scores
   every question by buying intent ("anyone recommend", "how much", "worth it"), how few
   replies it has, recency and your location. Off-topic posts that only share a word with your
   keywords are dropped, along with competitors, company pages and promotional posts.
3. **Draft replies.** 2-3 candidate replies per question, in each platform's style: no
   marketing tone on Reddit, under 280 characters on X, under 150 on TikTok. Drafts never invent
   results, and any mention of your business comes with a disclosure.
4. **You post.** A review page lets you open each post, edit and copy a draft, and mark it posted
   or skipped. A CSV export is included.

### Who writes the drafts? You choose
- **Your own AI agent** (default): best quality, nothing to install.
- **A free local Llama model** through Ollama: drafting costs nothing in AI usage. Fine-tuning is
  never required; an optional guide shows how to make it sound even more like you.

### Weekly sweeps
Say *"run my weekly lead sweep"*. It only searches since the last run, skips what you've already
handled, and continues where it stopped if a login was needed.

### Safe by design
It never posts, comments, likes, follows or messages anyone by itself: every reply is posted by you, with the platform's own button. It doesn't visit personal profiles
or collect contact details. A lead is the public question, its link and the author's display
name.

## Requirements

- Node.js 22.12 or newer (Windows, macOS or Linux)
- Chrome, Edge, Brave, Chromium or Vivaldi, plus `npm i puppeteer-core` (one small package)
- Your own logins on the platforms you search in the browser
- Optional: Ollama + Llama 3.1 8B for free drafting (about 5 GB, 8 GB+ RAM)
- Optional: a ScrapeCreators API key

Works with Claude Code, Codex, Cursor and other agents that can run shell commands.

## FAQ

**Does it post or comment for me?** No. It drafts replies; you post the ones you like yourself.

**Will it get my accounts banned?** It reads at a slow, human pace in a normal browser window,
a few searches per run, and stops for logins and security checks instead of getting around them.
LinkedIn, X and Instagram are strict about automated browsing, so by default they are searched
through web search, not your account. You're responsible for each platform's rules.

**Do I need API keys?** No. A ScrapeCreators key is optional, for speed.

**Does it see my passwords or my normal browser?** No. It uses a separate browser profile, and
you type your own logins into it.

**Do I have to fine-tune Llama?** No. The stock model is good for most businesses, and the skill
never fine-tunes anything.

**Which languages?** Any reply language. Buying-intent detection uses English phrases by
default, and you can add your own.

## Known limitations

- Searching in the browser takes time on purpose: about 2 minutes per search.
- Sites change their pages; if one platform stops returning posts, use web search for it until
  an update ships.
- Web search gives less detail (often no reply counts or dates).
- Firefox and Safari can't be driven; it uses Chrome, Edge or Brave instead.
