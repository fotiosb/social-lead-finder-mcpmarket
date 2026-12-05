#!/usr/bin/env node
// social-lead-finder / collect-browser.js
// Searches the chosen platforms in a separate window of the user's own default
// browser (Chrome, Edge, Brave, Chromium or Vivaldi), using the user's own logins,
// at a slow, human pace. READ-ONLY: it opens search pages, scrolls and reads.
// It never clicks, types, posts, likes, follows, messages anyone or visits profiles.
//
// How a run goes:
//   1. It says which platforms need the user's login before anything starts.
//   2. It opens (or reuses) the Social Lead Finder window. That window has its own
//      profile in leadfinder/browser-profile, so the user's normal profile is never read.
//   3. It checks the logins. If one is missing it stops, shows that platform's login
//      page and asks the user to log in themselves (it never sees passwords). Running
//      the same command again continues where it stopped. Or the user leaves that
//      platform out (--skip, --logged-in-only) or moves it to web search (setup.js init --web).
//      `check` shows which platforms are logged in first, so the user can pick from a list.
//   4. Once the logins are there it minimizes the window and keeps going. Each platform is searched
//      until it has the posts wanted, or no new post has turned up for the chosen minutes.
//      Posts that are not about the keywords (rank.js keywordHits) are dropped as they are found.
//   By default `search` starts with a form in that window (form.js, served on 127.0.0.1 only):
//   every platform with its login status, and the user's choice of what to search this time.
//
// Needs `npm i puppeteer-core` in the user's project folder (it drives the browser
// that is already installed; nothing else is downloaded).
//
//   node collect-browser.js plan    [--platforms a,b] [--skip a,b] [--keywords "a,b"]   what will happen (no browser)
//   node collect-browser.js check   [--platforms a,b] [--json]   which are logged in (no search); at a terminal, pick and start
//   node collect-browser.js search  opens the search form in the window (the default): the user picks the
//                                   platforms (logged in or not), keywords, days, pace, posts wanted per platform and
//                                   minutes without a new post before a platform stops; logs in; then it searches.
//                                   The form starts from the last search's settings (kept in config.json lastSearch).
//                                   [--platforms a,b] pre-ticks; [--form-timeout 30] [--login-timeout 30] minutes
//   node collect-browser.js search --no-form  runs straight from the options (fallback):
//                                   [--platforms a,b] [--skip a,b] [--logged-in-only] [--keywords "a,b"] [--days N]
//                                   [--max-keywords 5] [--scrolls 4] [--pace normal|slow|slowest] [--wait-for-login M]
//                                   [--per-platform 25 (1-500)] [--idle-minutes 10 (1-60)] [--no-comments | --comments]
//   search, either way: [--no-comments] skips reading the comments of each post found. At the end it
//                                   lists the posts and comment leads (ids p1.., c1..), saves them in
//                                   leadfinder/last-run.json and opens two pages in the search window,
//                                   "Search results" and "Leads in comments" (search tab closes, form stays).
//                                   [--review-first]: the pages wait until the AI agent has checked the run.
//   node collect-browser.js report  [--list [--json]] [--drop p3,c7] [--no-open]   the last run's pages, with
//                                   the reply desk: tick posts/comments, write the replies or have Llama or
//                                   the AI agent fill them in (DRAFTS NEEDED; the desk waits), post each yourself
//   node collect-browser.js report --drafts drafts.json   the AI agent's drafts into the reply desk
//                                   [--no-minimize] [--keep-open] [--restart] [--accept-risk] [--no-prompt]
//   node collect-browser.js comments [--platform tiktok|instagram] [--top 5] [--urls "u1,u2"] [--skip a] [--logged-in-only]
//   node collect-browser.js quora-pages --from-raw [--fresh] | --urls "u1,u2"   (no login needed)
//   node collect-browser.js login   [--platforms a,b]    open the login pages and leave the window open
//   node collect-browser.js status                        which platforms are logged in
//   node collect-browser.js close                         close the Social Lead Finder window
//   common: [--browser chrome|edge|brave|chromium|vivaldi|<path to the browser>]
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startForm } from './form.js';
import { sourcesFor, BROWSER_RISKY, BROWSER_DEFAULT, pickPosts, platformName, PLATFORMS, applyInitOptions } from './setup.js';
import { onTopic, tidyCounts, topicTerms, scoreItem, parseWhen, keywordHits, normaliseUrl, ASKS, asksFor, showsInterest, looksLikeAd, nobodyAsks } from './rank.js';
import { makeRun, saveRun, loadRun, dropFromRun, runListing, writeReports, addWebResults, mergeRound, goalStatus, leadCount, markAsking, restoreInRun, restartGoal, reportGroups, GROUPS_NOTE, PROMO_NOTE, groupsHead, groupSearchedLabel, unreadComments, rememberReplied } from './review.js';
import { remember, rememberReply } from './llama-coach.js';
import { startDesk, deskItems, loadDesk, saveDesk, deskItem, mergeDrafts, findReplyBox, focusReplyBox, replyBoxHas, replyPosted, postedToast, postButtonReady, KEYED, isDeskUrl, deskView, draftsNeededFile, draftsFile as agentDraftsFile, ONE_LINE } from './desk.js';
import { readAgentFile } from './agentio.js';
import { loadSettings, llamaStatus, draftWithLlama, systemPrompt, cleanReply, flagReply, chat, ANGLES, PLATFORM_NOTES, ON_SELLER } from './draft.js';
import { llamaReady, llamaReview, llamaKeywordStep, llamaIdeas } from './local-agent.js';
import { setupStatus as llamaSetupStatus, setupLlama, startInstalled, adoptServer } from './llama-setup.js';
import { profileOf, checkProfile, applyProfile, reviewContext, quickIdeas, sellerlessList, sellerless, ideasBrief, readIdeas, subjectPhrases, localWords, IDEAS_FILE, IDEAS_BRIEF, LIMITS as PROFILE_LIMITS } from './profile.js';
import { facebookGroupCards, rankGroups, groupQueries, SALE, staleGroups, groupYields, groupSearchesBrief, readGroupSearches, llamaGroupSearches, GROUP_SEARCHES_FILE, GROUP_SEARCHES_BRIEF, GROUP_SEARCHES_WAIT_MS, GROUPS_PER_TURN, GROUPS_MAX, MIN_MEMBERS } from './groups.js';

const isMain = () => !!process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();
const DIR = path.resolve('leadfinder');
const PROFILE = path.join(DIR, 'browser-profile');
const RAW = path.join(DIR, 'raw');
const STATE = path.join(DIR, 'browser.json');
const PROGRESS = path.join(DIR, 'browser-progress.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, Number(ms) || 0)));
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
/** "PC Builds &amp; Hardware" -> "PC Builds & Hardware" (names read from Facebook's markup). */
export const decodeHtml = (s) => (typeof s !== 'string' ? s : s.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' })[k]));
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n'); };
const list = (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
const EXIT_LOGIN = 3;
const EXIT_CHECK = 4;
const EXIT_FORM = 5;

export const SITES = {
  facebook: { name: 'Facebook', domain: 'facebook.com', home: 'https://www.facebook.com/', login: 'https://www.facebook.com/login/', cookies: ['c_user'] },
  quora: { name: 'Quora', domain: 'quora.com', home: 'https://www.quora.com/', login: 'https://www.quora.com/', cookies: ['m-lat'] },
  reddit: { name: 'Reddit', domain: 'reddit.com', home: 'https://www.reddit.com/', login: 'https://www.reddit.com/login/', cookies: ['reddit_session'] },
  tiktok: { name: 'TikTok', domain: 'tiktok.com', home: 'https://www.tiktok.com/', login: 'https://www.tiktok.com/login', cookies: ['sessionid', 'sid_tt'] },
  x: { name: 'X', domain: 'x.com', home: 'https://x.com/home', login: 'https://x.com/i/flow/login', cookies: ['auth_token'] },
  instagram: { name: 'Instagram', domain: 'instagram.com', home: 'https://www.instagram.com/', login: 'https://www.instagram.com/accounts/login/', cookies: ['sessionid'] },
  linkedin: { name: 'LinkedIn', domain: 'linkedin.com', home: 'https://www.linkedin.com/feed/', login: 'https://www.linkedin.com/login', cookies: ['li_at'] },
};

// ---------------------------------------------------------------- pace ----
// Seconds. Everything is randomised inside these ranges; 'slow' and 'slowest' stretch them.
// The form calls them Normal (Human Like), Slower (Safer) and Slowest (Safest).
export const PACES = {
  normal: { load: [4, 8], scroll: [2.5, 6], read: [8, 16], readChance: 0.2, between: [25, 70], platform: [40, 90] },
  slow: { load: [6, 12], scroll: [4, 9], read: [12, 25], readChance: 0.3, between: [50, 120], platform: [70, 150] },
  slowest: { load: [9, 18], scroll: [6, 13], read: [18, 35], readChance: 0.4, between: [100, 220], platform: [150, 300] },
  quick: { load: [3, 5], scroll: [1.5, 3], read: [3, 6], readChance: 0.1, between: [6, 12], platform: [8, 15] }, // for testing
};
export const PACE_NAMES = { normal: 'Normal (Human Like)', slow: 'Slower (Safer)', slowest: 'Slowest (Safest)', quick: 'quick (testing)' };
const rand = ([a, b]) => a + Math.random() * (b - a);
// the user pressed Stop: every wait in the search ends at once (set by the Stop button, reset when a search starts)
let halted = false;
export const setHalted = (v) => { halted = !!v; };
/** A wait that ends at once when the user presses Stop (or, with `ui`, when the time limit comes). */
async function pause(range, ui = null) {
  const end = Date.now() + rand(range) * 1000;
  while (Date.now() < end) { if (halted || ui?.stopped?.()) return; await sleep(Math.min(500, end - Date.now())); }
}
const wait = (range) => pause(range);
const avg = ([a, b]) => (a + b) / 2;

/**
 * Rough minutes a run takes, so the user knows what to expect. With `target` (posts wanted per
 * platform) it assumes about 5 new posts per round of scrolling; sparse results take longer.
 * With `comments`, each post found is also opened to read its comments.
 */
export function estimateMinutes(searches, platforms, scrolls, pace = PACES.normal, target = 0, comments = false) {
  const batch = scrolls * (avg(pace.scroll) + pace.readChance * avg(pace.read)) + 1;
  const batches = Math.max(searches, target ? platforms * Math.ceil(target / 5) : searches);
  const perSearch = avg(pace.load) + avg(pace.between);
  const perPost = avg(pace.load) + 3 * (avg(pace.scroll) + pace.readChance * avg(pace.read)) + avg(pace.between) / 3 + 1;
  const posts = comments ? platforms * (target || 10) : 0;
  return Math.max(1, Math.round((batches * batch + searches * perSearch + posts * perPost + platforms * (avg(pace.platform) + avg(pace.load))) / 60));
}

/** page.evaluate with a time limit, so one stuck page can't hang the run. */
function evalIn(page, fn, arg, ms = 20000) {
  let timer;
  return Promise.race([
    page.evaluate(fn, arg),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('the page stopped responding')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

// A flick of the wheel is a few small jumps. (Smooth scrolling waits for screen frames,
// and a minimized window draws none, so it would never finish.)
// Where a post keeps its comments closed until asked: TikTok's video page shows them only after its
// comment button is pressed, in a side panel that scrolls on its own (scrolling the page itself
// moves on to the next video).
// The video page is a feed: the first comment button is the one of the video in the address.
// `panel` shows the panel is open (its comment box), even before its comments have loaded.
const COMMENT_PANEL = { tiktok: { open: '[data-e2e="comment-icon"]', item: '[data-e2e="comment-level-1"]', panel: '[data-e2e="comment-input"]' } };

/**
 * Opens the comments of the post on this page, where they start closed (read-only: it only shows
 * them). A click that comes before the page is ready does nothing, so it waits for the button and
 * tries again, up to three times; once the panel is open it only waits (another click would close it).
 */
export async function openComments(page, p, { tries = 3, waitMs = 8000 } = {}) {
  const spec = COMMENT_PANEL[p];
  if (!spec) return;
  const has = async (sel) => !!(await page.$(sel).catch(() => null));
  for (let k = 0; k < tries; k++) {
    if (await has(spec.item)) return;
    if (await has(spec.panel)) { await page.waitForSelector(spec.item, { timeout: waitMs }).catch(() => {}); return; }
    await page.waitForSelector(spec.open, { timeout: 10000 }).catch(() => {});
    // the click is made in the page itself, with a time limit: puppeteer's own click first scrolls the
    // button into view and waits for the screen to show it, and a minimized window draws nothing, so
    // it could hang for many minutes (TikTok's first comment page of each round took 10 to 30)
    const clicked = await evalIn(page, (sel) => { const b = document.querySelector(sel); if (b) b.click(); return !!b; }, spec.open, 8000).catch(() => false);
    if (!clicked) return;
    const ok = await page.waitForFunction((a, b) => !!(document.querySelector(a) || document.querySelector(b)), { timeout: waitMs, polling: 400 }, spec.item, spec.panel).then(() => true).catch(() => false);
    if (ok) { if (!(await has(spec.item))) await page.waitForSelector(spec.item, { timeout: waitMs }).catch(() => {}); return; }
    await sleep(2000 * (k + 1));
  }
}

/**
 * When a post that has replies gives no comments: what the page showed instead (read in the page).
 * login: the page asks to log in to see or post comments; panel: the comment list is there but empty;
 * button: the comments button is there (the panel did not open). Recorded in the raw file and the log.
 */
export function emptyCommentsReason(spec) {
  const text = (document.body?.innerText || '').slice(0, 20000);
  const login = /log ?in to (?:see|view|read|comment|join|post)|sign up (?:to|for) (?:see|view)|log in to tiktok/i.test(text)
    || !!document.querySelector('[data-e2e="login-modal"], #loginContainer, [data-e2e="comment-login"]');
  if (login) return 'login';
  if (spec && (document.querySelector(spec.item) || (spec.panel && document.querySelector(spec.panel)))) return 'panel';
  if (spec && document.querySelector(spec.open)) return 'button';
  return 'nothing';
}

/** Scrolls through a post's comments like a person: inside the comment panel where there is one. */
async function scrollComments(page, p, times, pace) {
  const spec = COMMENT_PANEL[p];
  if (!spec) return humanScroll(page, times, pace);
  for (let i = 0; i < times; i++) {
    await evalIn(page, ({ sel, dy }) => {
      const all = document.querySelectorAll(sel);
      let el = all[all.length - 1]?.parentElement;
      while (el && !(el.scrollHeight > el.clientHeight + 20 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
      if (el) el.scrollBy(0, dy);
    }, { sel: spec.item, dy: Math.round(400 + Math.random() * 500) }).catch(() => {});
    await wait(pace.scroll);
    if (Math.random() < pace.readChance) await wait(pace.read);
  }
}

async function humanScroll(page, times, pace) {
  for (let i = 0; i < times; i++) {
    const steps = 3 + Math.floor(Math.random() * 3);
    const dy = Math.round((300 + Math.random() * 500) / steps);
    for (let k = 0; k < steps; k++) {
      // a page whose results scroll inside a panel (LinkedIn's since late 2026: the page itself does not
      // scroll, its <main> does) is scrolled in that panel
      await evalIn(page, (y) => {
        const se = document.scrollingElement || document.documentElement;
        const box = se.scrollHeight <= se.clientHeight + 50 ? [...document.querySelectorAll('main, [role="main"]')].find((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY)) : null;
        if (box) box.scrollBy(0, y); else window.scrollBy(0, y);
      }, dy);
      await sleep(60 + Math.random() * 140);
    }
    await wait(pace.scroll);
    if (Math.random() < pace.readChance) await wait(pace.read);
  }
}

// ----------------------------------------------------- default browser ----
const SUPPORTED = ['chrome', 'edge', 'brave', 'chromium', 'vivaldi'];

/** Browser kind from a Windows ProgId, a macOS bundle id or a Linux .desktop name. */
export function browserKind(id) {
  const s = String(id || '').toLowerCase();
  if (!s) return null;
  if (/chromium/.test(s)) return 'chromium';
  if (/msedge|microsoft-edge|edgemac|\bedge/.test(s)) return 'edge';
  if (/brave/.test(s)) return 'brave';
  if (/vivaldi/.test(s)) return 'vivaldi';
  if (/chrome/.test(s)) return 'chrome';
  if (/firefox/.test(s)) return 'firefox';
  if (/safari/.test(s)) return 'safari';
  if (/opera/.test(s)) return 'opera';
  return 'other';
}

/** The system's default web browser, or null when it can't be read. */
export function defaultBrowser(platform = process.platform) {
  try {
    if (platform === 'win32') {
      const out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
      return browserKind(out.match(/ProgId\s+REG_SZ\s+(\S+)/i)?.[1]);
    }
    if (platform === 'darwin') {
      const out = execFileSync('defaults', ['read', path.join(os.homedir(), 'Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure'), 'LSHandlers'], { encoding: 'utf8', timeout: 5000 });
      const block = out.split(/\}\s*,?/).find((b) => /LSHandlerURLScheme\s*=\s*https;/.test(b));
      return block ? browserKind(block.match(/LSHandlerRoleAll\s*=\s*"?([\w.-]+)"?/)?.[1]) : 'safari';
    }
    return browserKind(execFileSync('xdg-settings', ['get', 'default-web-browser'], { encoding: 'utf8', timeout: 5000 }).trim());
  } catch { return null; }
}

export function browserPaths(kind, platform = process.platform) {
  const h = os.homedir();
  if (platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const la = process.env.LOCALAPPDATA || path.join(h, 'AppData', 'Local');
    return {
      chrome: [`${pf}\\Google\\Chrome\\Application\\chrome.exe`, `${pf86}\\Google\\Chrome\\Application\\chrome.exe`, `${la}\\Google\\Chrome\\Application\\chrome.exe`],
      edge: [`${pf86}\\Microsoft\\Edge\\Application\\msedge.exe`, `${pf}\\Microsoft\\Edge\\Application\\msedge.exe`],
      brave: [`${pf}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`, `${pf86}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`, `${la}\\BraveSoftware\\Brave-Browser\\Application\\brave.exe`],
      chromium: [`${la}\\Chromium\\Application\\chrome.exe`],
      vivaldi: [`${la}\\Vivaldi\\Application\\vivaldi.exe`, `${pf}\\Vivaldi\\Application\\vivaldi.exe`],
    }[kind] || [];
  }
  if (platform === 'darwin') {
    const app = { chrome: 'Google Chrome', edge: 'Microsoft Edge', brave: 'Brave Browser', chromium: 'Chromium', vivaldi: 'Vivaldi' }[kind];
    return app ? [`/Applications/${app}.app/Contents/MacOS/${app}`, path.join(h, `Applications/${app}.app/Contents/MacOS/${app}`)] : [];
  }
  return {
    chrome: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'],
    edge: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'],
    brave: ['/usr/bin/brave-browser', '/usr/bin/brave'],
    chromium: ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'],
    vivaldi: ['/usr/bin/vivaldi', '/usr/bin/vivaldi-stable'],
  }[kind] || [];
}

const NICE = { chrome: 'Chrome', edge: 'Edge', brave: 'Brave', chromium: 'Chromium', vivaldi: 'Vivaldi', firefox: 'Firefox', safari: 'Safari', opera: 'Opera', other: 'an unrecognised browser' };

/** Which browser to open: the default one when it can be driven, else the first installed one. */
export function chooseBrowser({ wanted, defaultKind = defaultBrowser(), exists = fs.existsSync, platform = process.platform } = {}) {
  if (wanted && !SUPPORTED.includes(wanted)) {
    if (exists(wanted)) return { kind: browserKind(wanted) || 'custom', exe: wanted, note: `Using ${wanted}.` };
    throw new Error(`--browser must be one of ${SUPPORTED.join(', ')} or the path to the browser`);
  }
  const find = (k) => browserPaths(k, platform).find((p) => exists(p));
  if (wanted) {
    const exe = find(wanted);
    if (!exe) throw new Error(`${NICE[wanted]} is not installed in the usual place. Pass --browser "<path to ${NICE[wanted]}>".`);
    return { kind: wanted, exe, note: `Using ${NICE[wanted]} (as asked).` };
  }
  if (defaultKind && SUPPORTED.includes(defaultKind)) {
    const exe = find(defaultKind);
    if (exe) return { kind: defaultKind, exe, note: `Using your default browser, ${NICE[defaultKind]}, in a separate window.` };
  }
  for (const k of ['chrome', 'edge', 'brave', 'chromium', 'vivaldi']) {
    const exe = find(k);
    if (exe) {
      const why = defaultKind && !SUPPORTED.includes(defaultKind) ? `Your default browser (${NICE[defaultKind]}) can't be driven by this tool, so` : 'Using';
      return { kind: k, exe, note: `${why} ${why === 'Using' ? '' : 'using '}${NICE[k]} in a separate window.`.replace(/\s+/g, ' ') };
    }
  }
  throw new Error('No Chrome, Edge, Brave, Chromium or Vivaldi found. Install one, or pass --browser "<path>".');
}

// ------------------------------------------------------ browser window ----
function loadPuppeteer() {
  const req = createRequire(path.join(process.cwd(), 'noop.js'));
  for (const name of ['puppeteer-core', 'puppeteer']) {
    try { return req(name); } catch { /* try next */ }
  }
  throw new Error('puppeteer-core is not installed here. Run `npm i puppeteer-core` in this folder first (it uses the browser you already have).');
}

const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
});

async function devtoolsUp(port) {
  try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) }); return r.ok; } catch { return false; }
}

/**
 * Opens the Social Lead Finder window (or reuses the one already open) and connects to it.
 * `fresh`: a window already open is closed first, so it starts as a new window with one tab.
 */
async function openWindow(opts, { quiet = false, fresh = false } = {}) {
  const pp = loadPuppeteer();
  let state = readJson(STATE, null);
  let note = null;
  if (fresh && state?.port && await devtoolsUp(state.port)) {
    const old = await pp.connect({ browserURL: `http://127.0.0.1:${state.port}`, defaultViewport: null }).catch(() => null);
    await old?.close().catch(() => {});
    // wait until that browser has really gone, so the new one does not hand over to it
    for (let i = 0; i < 30 && await devtoolsUp(state.port); i++) await sleep(500);
    await sleep(1500);
    fs.rmSync(STATE, { force: true }); state = null;
  }
  let launched = false;
  if (!(state?.port && await devtoolsUp(state.port))) {
    launched = true;
    const pick = chooseBrowser({ wanted: typeof opts.browser === 'string' ? opts.browser : typeof opts.chrome === 'string' ? opts.chrome : undefined });
    note = pick.note;
    fs.mkdirSync(PROFILE, { recursive: true });
    const ignore = path.join(DIR, '.gitignore');
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, 'browser-profile/\nbrowser.json\nbrowser-progress.json\n');
    const port = await freePort();
    // A separate profile: the user's everyday browser profile is never opened or read.
    // The background flags keep pages loading while the window is minimized.
    const child = spawn(pick.exe, [
      `--remote-debugging-port=${port}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check',
      '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      'about:blank',
    ], { detached: true, stdio: 'ignore' });
    child.unref();
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await sleep(500); up = await devtoolsUp(port); }
    if (!up) throw new Error(`${pick.exe} did not start. If that browser is already open with the Social Lead Finder profile, close it and try again.`);
    writeJson(STATE, { port, kind: pick.kind, exe: pick.exe, startedAt: new Date().toISOString() });
  }
  const { port } = readJson(STATE, {});
  const browser = await pp.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
  const pages = await browser.pages();
  const page = pages.find((p) => p.url() === 'about:blank') || pages[0] || await browser.newPage();
  // a new window has exactly one tab (anything Chrome brings back by itself is closed)
  if (launched) for (const t of pages) if (t !== page) await t.close().catch(() => {});
  // Chrome opens a window where the last one was: one closed off the screen came back almost all
  // hidden at the left edge (live test 18), so a new window is put in full view first
  if (launched) await setWindow(page, 'normal');
  if (note && !quiet) console.log(note);
  return { browser, page };
}

/**
 * The window while it searches is minimized, where it stays in the taskbar. Only where a page must
 * be drawn ('restored': Facebook's search and its group joining, LinkedIn's and X's searches, the post
 * pages read on screen) is it moved completely off the screen instead, at its normal size: a page
 * there is drawn as on screen (with the background flags), while a minimized window is hidden from its
 * pages; so it is never brought up in front of the user for that (live test 17). 'normal' brings it
 * back where the user last saw it, in full view on the screen (the form, a login, a check, the desk).
 *
 * Chrome cannot move a minimized window: un-minimizing puts it back where it was before (live test
 * 18: minimized from the screen, it came back on the screen for LinkedIn's search). So the search
 * always minimizes it from off the screen, and it comes back off the screen, never in front of the
 * user. When the user restores it from the taskbar it then comes back off the screen too: a watcher
 * (every 2 seconds) sees that, or the window getting the focus while it is off the screen, and puts it
 * in full view; the search then leaves it where the user has it until they minimize it again.
 * --minimize: the old way (minimized always; Facebook then needs the window on screen).
 */
export const AWAY = { left: -31000, top: 0 };
/** How long a minimize may still be under way after Chrome's call returns (live test 18). */
export const WINDOW_SETTLE_MS = 400;
export const isAway = (b) => !!b && b.windowState === 'normal' && Number(b.left) <= -20000;
let minimizeMode = false; // --minimize
/** Whether bounds lie fully on a screen of availWidth x availHeight (a few pixels of frame allowed). */
export const inView = (b, scr) => !!b && !!scr && Number(b.left) >= (scr.left || 0) - 10 && Number(b.top) >= (scr.top || 0) - 10
  && Number(b.left) + Number(b.width) <= (scr.left || 0) + scr.width + 10 && Number(b.top) + Number(b.height) <= (scr.top || 0) + scr.height + 10;
/** Bounds moved and shrunk to fit the screen (the user's size kept where it fits). */
export function fitView(b, scr) {
  const width = Math.min(Math.max(Number(b?.width) || 1200, 600), scr.width); const height = Math.min(Math.max(Number(b?.height) || 900, 400), scr.height);
  const left = Math.min(Math.max(Number(b?.left) || 0, scr.left || 0), (scr.left || 0) + scr.width - width);
  const top = Math.min(Math.max(Number(b?.top) || 0, scr.top || 0), (scr.top || 0) + scr.height - height);
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) };
}
const screenOf = (page) => evalIn(page, () => ({ left: screen.availLeft || 0, top: screen.availTop || 0, width: screen.availWidth, height: screen.availHeight }), undefined, 4000).catch(() => null);
/** Where the window was in view (kept in browser.json for the next command), or null. */
const onScreenBounds = () => readJson(STATE, {}).onScreen || null;
const keepOnScreen = (b, scr) => { if (!b || isAway(b) || b.windowState === 'minimized' || (scr && b.windowState === 'normal' && !inView(b, scr))) return; const st = readJson(STATE, null); if (st) writeJson(STATE, { ...st, onScreen: { left: b.left, top: b.top, width: b.width, height: b.height, maximized: b.windowState === 'maximized' } }); };
/** What the search last asked of the window, and whether the user has brought it up to watch. */
export const windowWatch = { expected: null, userViewing: false, timer: null, focused: null };
/** The user's own view of the window: in view and not minimized (while they watch, the search leaves it). */
const userHasIt = (b, scr) => windowWatch.userViewing && b.windowState !== 'minimized' && !isAway(b) && (!scr || b.windowState !== 'normal' || inView(b, scr));
async function boundsOf(page) {
  const s = await page.createCDPSession();
  const { windowId, bounds } = await s.send('Browser.getWindowForTarget');
  return { s, windowId, bounds, set: (bb) => s.send('Browser.setWindowBounds', { windowId, bounds: bb }) };
}
async function toViewWith(set, bounds, scr) {
  const o = onScreenBounds();
  const fit = scr ? fitView(o && o.width ? o : { left: 80, top: 40, width: bounds.width, height: bounds.height }, scr) : { left: 80, top: 40 };
  await set({ windowState: 'normal', ...fit });
  if (o?.maximized) await set({ windowState: 'maximized' });
}
export async function setWindow(page, state) {
  windowWatch.moving = (windowWatch.moving || 0) + 1; // the watcher waits while the search moves the window
  try {
    const { s, bounds, set } = await boundsOf(page);
    const scr = await screenOf(page);
    if (!minimizeMode) startWindowWatch(page);
    if (state === 'normal') windowWatch.userViewing = false;
    if (state !== 'normal' && userHasIt(bounds, scr)) { await s.detach(); windowWatch.expected = state; return; } // the user is watching it
    windowWatch.expected = state;
    if (!minimizeMode && state === 'restored') {
      // drawn but out of sight: completely off the screen, never in front of the user
      if (bounds.windowState === 'minimized') {
        await set({ windowState: 'normal' }); // back where it was minimized from: off the screen
        const now = (await s.send('Browser.getWindowForTarget')).bounds;
        if (!isAway(now)) await set({ windowState: 'normal', ...AWAY });
      } else if (!isAway(bounds)) {
        keepOnScreen(bounds, scr);
        if (bounds.windowState === 'maximized' || bounds.windowState === 'fullscreen') await set({ windowState: 'normal' });
        await set({ windowState: 'normal', ...AWAY });
      } else {
        // off the screen already, but a minimize asked for just before may still be under way (live
        // test 18: it finished after this check, and LinkedIn loaded in a minimized window): look again
        await sleep(WINDOW_SETTLE_MS);
        const now = (await s.send('Browser.getWindowForTarget')).bounds;
        if (now.windowState === 'minimized') await set({ windowState: 'normal' });
      }
    } else if (state === 'minimized') {
      if (bounds.windowState !== 'minimized') {
        keepOnScreen(bounds, scr);
        if (!minimizeMode && !isAway(bounds)) {
          // minimized from off the screen, so that un-minimizing it later (for a page that must be drawn) never shows it
          if (bounds.windowState === 'maximized' || bounds.windowState === 'fullscreen') await set({ windowState: 'normal' });
          await set({ windowState: 'normal', ...AWAY });
        }
        await set({ windowState: 'minimized' });
        // the call returns before the window is minimized: wait for it, so that the next step sees it as it is
        for (let i = 0; i < 10; i++) {
          if ((await s.send('Browser.getWindowForTarget')).bounds.windowState === 'minimized') break;
          await sleep(WINDOW_SETTLE_MS / 2);
        }
      }
    } else if (state === 'normal') {
      if (isAway(bounds) || bounds.windowState === 'minimized' || (scr && bounds.windowState === 'normal' && !inView(bounds, scr))) {
        if (bounds.windowState === 'minimized') await set({ windowState: 'normal' });
        await toViewWith(set, bounds, scr);
      }
    } else if (bounds?.windowState !== 'normal') await set({ windowState: 'normal' });
    await s.detach();
    if (state === 'normal') await page.bringToFront();
  } catch { /* window control is best effort */ } finally { windowWatch.moving -= 1; windowWatch.movedAt = Date.now(); }
}
/**
 * Every 2 seconds while the search runs: a window the user restored from the taskbar comes back off the
 * screen (where it was minimized from), and a click on its taskbar button while it is off the screen
 * gives it the focus without showing it; either way it is put in full view and left there for them.
 * When they minimize it again, the search takes it back.
 */
function startWindowWatch(page) {
  if (windowWatch.timer) return;
  const browser = page.browser();
  // the search's own tab switches (bringToFront) can give the window the focus: those are not the user
  // and so can its own tab closes and new tabs: the next tab shows and takes the focus (live test 18:
  // closing the search tab at the end of a round put the window in front of the user)
  const proto = Object.getPrototypeOf(page);
  if (proto && !proto.__lfFront) {
    for (const k of ['bringToFront', 'close']) {
      if (typeof proto[k] !== 'function') continue;
      const orig = proto[k];
      proto[k] = function (...a) { windowWatch.ownAt = Date.now(); return orig.apply(this, a); };
    }
    proto.__lfFront = true;
  }
  const bproto = Object.getPrototypeOf(browser);
  if (bproto && !bproto.__lfNew && typeof bproto.newPage === 'function') {
    const orig = bproto.newPage;
    bproto.newPage = function (...a) { windowWatch.ownAt = Date.now(); return orig.apply(this, a); };
    bproto.__lfNew = true;
  }
  windowWatch.timer = setInterval(async () => {
    if (windowWatch.busy || windowWatch.moving > 0 || Date.now() - (windowWatch.movedAt || 0) < 1500) return;
    windowWatch.busy = true;
    try {
      const tab = (await browser.pages()).find((t) => !t.isClosed());
      if (!tab) return;
      const { s, bounds, set } = await boundsOf(tab);
      const visible = (await browser.pages()).find((t) => !t.isClosed() && /^https?:/.test(t.url())) || tab;
      const focused = await evalIn(visible, () => document.hasFocus(), undefined, 3000).catch(() => false);
      const gotFocus = focused && windowWatch.focused === false && Date.now() - (windowWatch.ownAt || 0) > 6000;
      windowWatch.focused = focused;
      if (windowWatch.userViewing && bounds.windowState === 'minimized') windowWatch.userViewing = false; // they put it away again
      else if (!windowWatch.userViewing && isAway(bounds) && (windowWatch.expected === 'minimized' || gotFocus)) {
        const scr = await screenOf(visible);
        await toViewWith(set, bounds, scr);
        windowWatch.userViewing = true;
        await visible.bringToFront().catch(() => {});
      }
      await s.detach().catch(() => {});
    } catch { /* the window is closing */ } finally { windowWatch.busy = false; }
  }, 2000);
  windowWatch.timer.unref?.();
  browser.once('disconnected', () => { clearInterval(windowWatch.timer); windowWatch.timer = null; });
}


/**
 * Facebook shows its posts only in a window that is on screen: in a minimized window the page says
 * it is hidden and its posts stay grey "Loading..." placeholders (live test 11; the background flags
 * keep timers running but do not change that). So while Facebook is searched the window stays at
 * its normal size (it may sit behind the user's other windows); every other platform works
 * minimized. Nothing about the page is faked: the window is simply not minimized.
 */
// LinkedIn and X too since their late-2026 pages: they load more results only in a drawn page (live
// test 18, minimized: LinkedIn 8 posts and X 6, where off the screen gave 20 and 10)
export const ON_SCREEN = new Set(['facebook', 'linkedin', 'x']);
export const windowStateFor = (p) => (ON_SCREEN.has(p) ? 'restored' : 'minimized');
export const ON_SCREEN_NOTE = 'Facebook shows its posts only in a window that is not minimized: while Facebook is searched the window is moved completely off the screen (out of sight), and minimized again after.';
export const onScreenNote = (name) => ON_SCREEN_NOTE.replace(/Facebook/g, name);
// Reddit draws a post's own page (the post and its comments) only in a window on screen: minimized,
// the page stays empty (a probe after live test 14: 0 comments minimized, 27 and 100 on screen; live
// test 14 read 0 comments from 13 posts with replies). Its search pages work minimized.
export const ON_SCREEN_COMMENTS = new Set(['facebook', 'reddit', 'linkedin', 'x']);
// in the drafts brief, for a Reddit post whose own text was not read (live test 14: the 5 Reddit drafts answered the titles alone)
export const TITLE_ONLY_NOTE = 'Only the title of this post was read, not its text: answer what the title asks in general terms, without assuming details, and the user checks the post before posting.';
export const COMMENTS_ON_SCREEN_NOTE = (name) => `${name} shows a post's comments only while the window is on screen, so the window is moved completely off the screen while they are read (out of sight), and minimized again after.`;
/** The window for searching platform `p` (the search tab showing): see ON_SCREEN. */
// a question for the user on the form tab (a wider date window): the window stays shown on that tab
// until they answer, or for WIDEN_SHOW_MS at most; meanwhile the search does not minimize it
let windowHeldUntil = 0;
export const WIDEN_SHOW_MS = 3 * 60000;
const windowHeld = () => Date.now() < windowHeldUntil;
async function windowFor(page, p, opts = {}) {
  if (opts['no-minimize'] || windowHeld()) return;
  const state = windowStateFor(p);
  await setWindow(page, state);
  // on screen, the search tab must be the one showing (not the form tab); a minimized window is
  // left alone (bringing a tab to the front would show the window)
  if (state === 'restored' && await tabHidden(page)) await page.bringToFront().catch(() => {});
}
/** Whether this tab is hidden now (a minimized window, or another tab showing). */
const tabHidden = (page) => evalIn(page, () => document.visibilityState === 'hidden', undefined, 5000).catch(() => false);
/** The window for reading the comments of platform `p`: on screen for those in ON_SCREEN_COMMENTS. */
async function commentsWindow(page, p, opts = {}) {
  if (!ON_SCREEN_COMMENTS.has(p) || opts['no-minimize'] || windowHeld()) return;
  await setWindow(page, 'restored');
  if (await tabHidden(page)) await page.bringToFront().catch(() => {});
}
/**
 * Reddit's old design (old.reddit.com, Reddit's own) puts a post and its comments in the page itself,
 * so they are there with the window minimized; the new design draws nothing in a hidden window (live
 * test 15: 8 of 15 posts' comments lost when the window was minimized, and bringing it back put it in
 * front of the user's work). The first page of comments, as a person sees it ("load more" is not pressed).
 */
export const oldRedditUrl = (u) => { try { const x = new URL(u); if (!/(^|\.)reddit\.com$/.test(x.hostname)) return null; x.hostname = 'old.reddit.com'; return x.href; } catch { return null; } };
async function readOldReddit(page, post, pace) {
  const u = oldRedditUrl(post.url);
  if (!u) return null;
  await gotoPage(page, u);
  await wait(pace.load);
  if (await wallOf(page)) return { wall: true };
  await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 0.8))).catch(() => {});
  await wait([1, 2]);
  const comments = await evalIn(page, extractOldRedditComments).catch(() => []);
  const body = await evalIn(page, oldRedditPostBody).catch(() => '');
  return { comments: comments || [], body: body || '' };
}
/** In an old.reddit.com post page: its comments (as extractRedditComments gives them). */
export function extractOldRedditComments() {
  const out = [];
  for (const c of document.querySelectorAll('.commentarea .thing.comment')) {
    const md = c.querySelector(':scope > .entry .usertext-body .md');
    const text = (md && md.innerText || '').trim();
    if (!text) continue;
    const author = c.getAttribute('data-author');
    const t = c.querySelector(':scope > .entry time[datetime]');
    let depth = 0;
    for (let q = c.parentElement; q; q = q.parentElement) if (q.classList && q.classList.contains('comment')) depth++;
    out.push({ id: c.getAttribute('data-fullname') || `${author}:${text.slice(0, 40)}`, text: text.slice(0, 3000), author: author && author !== '[deleted]' ? author : null,
      postedAt: t ? t.getAttribute('datetime') : null, depth });
  }
  return out;
}
/** In an old.reddit.com post page: the post's own text. */
export function oldRedditPostBody() {
  const el = document.querySelector('#siteTable .thing.link .usertext-body .md');
  return (el && el.innerText || '').trim().slice(0, 3000);
}
/** The text of the Reddit post on this page (search results give only its title). Read in the page. */
export function redditPostBody() {
  const el = document.querySelector('shreddit-post [slot="text-body"], shreddit-post [id$="-post-rtjson-content"], [data-post-click-location="text-body"]');
  return (el?.innerText || '').trim().slice(0, 3000);
}

async function getCookies(browser) {
  const s = await browser.target().createCDPSession();
  try { return (await s.send('Storage.getCookies')).cookies || []; } finally { await s.detach().catch(() => {}); }
}

/** True when the cookies show a logged-in session for that platform (null: it has no such cookie). */
export function hasLogin(cookies, platform, now = Date.now()) {
  const site = SITES[platform];
  if (!site?.cookies) return null;
  return cookies.some((c) => site.cookies.includes(c.name) && String(c.domain).replace(/^\./, '').endsWith(site.domain) && c.value
    && !(c.expires > 0 && c.expires * 1000 < now));
}

/** Runs on facebook.com/groups/joins: the groups the user belongs to, by name and link (read only). */
export function facebookGroupList() {
  const skip = new Set(['feed', 'discover', 'joins', 'create', 'notifications', 'you', 'search', 'category', 'learn', 'manage', 'member_requests', 'pending', 'your_groups', 'invites']);
  const out = new Map();
  for (const a of document.querySelectorAll('a[href*="/groups/"]')) {
    let u; try { u = new URL(a.getAttribute('href'), location.href); } catch { continue; }
    const m = u.pathname.match(/^\/groups\/([^/]+)\/?$/);
    if (!m || skip.has(m[1].toLowerCase())) continue;
    const name = String(a.innerText || a.getAttribute('aria-label') || '').trim().split('\n')[0].trim();
    if (!name || name.length > 120 || /^(view group|see all|join group|visit group|see more)$/i.test(name) || /^\d+\s/.test(name)) continue;
    if (!out.has(m[1])) out.set(m[1], { url: `https://www.facebook.com/groups/${m[1]}/`, name });
  }
  return [...out.values()];
}

// Runs in the page: is this a login page, or a security check the user has to clear?
export function pageWall() {
  const u = location.href;
  const body = (document.body?.innerText || '').slice(0, 4000);
  const pwd = [...document.querySelectorAll('input[type="password"]')].some((i) => i.offsetParent !== null);
  if (/\/login|\/accounts\/login|\/i\/flow\/login|\/i\/jf\/onboarding|\/uas\/login|\/authwall|\/checkpoint|\/challenge/i.test(u) || pwd) return 'login';
  // security checks: the title, or the text of a near-empty page (not words inside real posts)
  const checkRe = /captcha|verify you are human|drag the slider|security verification|just a moment|unusual activity|blocked by network security|confirm it's you/i;
  if (checkRe.test(document.title) || (document.querySelectorAll('a').length < 40 && checkRe.test(body.slice(0, 1500)))) return 'check';
  // a check box or puzzle laid over the page (Cloudflare, hCaptcha, Arkose), when it is on screen
  const widget = document.querySelector('iframe[src*="challenges.cloudflare.com"], iframe[src*="hcaptcha.com"], iframe[src*="arkoselabs"], iframe[src*="funcaptcha"], #challenge-form, #cf-challenge-running, .cf-turnstile');
  if (widget) { const r = widget.getBoundingClientRect(); if (r.width > 40 && r.height > 40 && getComputedStyle(widget).visibility !== 'hidden') return 'check'; }
  return null;
}

async function wallOf(page) { return evalIn(page, pageWall).catch(() => null); }

// A person at a terminal gets questions; an AI agent running the script never does.
const interactive = (opts) => !!(process.stdin.isTTY && process.stdout.isTTY) && !opts['no-prompt'] && !opts.json;

async function ask(question) {
  const readline = await import('node:readline/promises');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(question)).trim(); } finally { rl.close(); }
}

// a list as people write it: "Facebook", "LinkedIn and X", "Reddit, LinkedIn and X"
export const andList = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);
const names = (ps) => andList(ps.map((p) => SITES[p]?.name || p));

/** Which of these platforms the window is logged in to: {platform: true|false}. */
async function loginStates(browser, page, platforms, pace) {
  const cookies = await getCookies(browser);
  const out = {};
  for (const p of platforms) {
    const ok = hasLogin(cookies, p);
    if (ok !== null) { out[p] = ok; continue; }
    // Quora has no tell-tale cookie: look at its home page
    await page.goto(SITES[p].home, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await wait(pace.load);
    out[p] = await wallOf(page) !== 'login';
  }
  return out;
}

/** Shows the window with one login page per platform (the first in `page`). */
async function openLoginTabs(browser, page, platforms) {
  await setWindow(page, 'normal');
  const tabs = {};
  for (const [i, p] of platforms.entries()) {
    const tab = i === 0 ? page : await browser.newPage();
    tabs[p] = tab;
    if (!tab.url().includes(SITES[p].domain)) await tab.goto(SITES[p].login, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  }
  return tabs;
}

/** Waits up to `minutes` for the user to log in; returns the platforms still not logged in. */
async function waitForLogins(browser, tabs, need, minutes) {
  const until = Date.now() + minutes * 60000;
  while (need.length && Date.now() < until) {
    await sleep(10000);
    const cookies = await getCookies(browser);
    const still = [];
    for (const p of need) if (SITES[p].cookies ? !hasLogin(cookies, p) : await wallOf(tabs[p]) === 'login') still.push(p);
    need = still;
  }
  return need;
}

/** Moves platforms to free web search in config.json (the same as setup.js init --web). */
function switchToWeb(platforms) {
  const file = path.join(DIR, 'config.json');
  writeJson(file, applyInitOptions(readJson(file, {}), { web: platforms.join(',') }));
}

/** At a terminal: for each platform without a login, log in now, skip it this time, or use web search. */
async function askAboutMissing(browser, page, missing) {
  const login = []; const skip = []; const web = [];
  for (const p of missing) {
    const a = (await ask(`${SITES[p].name} is not logged in. [l] log in now, [s] skip it this time, [w] use free web search for it from now on (l/s/w): `)).toLowerCase();
    (a.startsWith('w') ? web : a.startsWith('s') ? skip : login).push(p);
  }
  if (web.length) { switchToWeb(web); console.log(`${names(web)}: web search from now on (your AI agent runs those searches).`); }
  let failed = [];
  if (login.length) {
    const tabs = await openLoginTabs(browser, page, login);
    console.log(`Please log in to ${names(login)} in the Social Lead Finder window (this tool never sees your password). Waiting up to 15 minutes...`);
    failed = await waitForLogins(browser, tabs, login, 15);
    console.log(failed.length ? `Still not logged in: ${names(failed)}. Skipping ${failed.length === 1 ? 'it' : 'them'} this time.` : 'Thanks, the logins are there.');
  }
  return { ready: login.filter((p) => !failed.includes(p)), skipped: [...skip, ...failed], web };
}

/**
 * Checks the logins a run needs. Returns {platforms: to search, skipped}.
 * When some are missing: --logged-in-only skips them; a person at a terminal chooses per
 * platform; --wait-for-login M waits for them; otherwise it stops with LOGIN NEEDED (exit 3).
 */
async function ensureLogins(browser, page, platforms, opts, pace) {
  const states = await loginStates(browser, page, platforms, pace);
  const missing = platforms.filter((p) => !states[p]);
  if (!missing.length) return { platforms, skipped: [] };
  if (opts['logged-in-only']) {
    console.log(`Skipping ${names(missing)}: not logged in.`);
    return { platforms: platforms.filter((p) => states[p]), skipped: missing };
  }
  if (interactive(opts)) {
    const r = await askAboutMissing(browser, page, missing);
    return { platforms: platforms.filter((p) => states[p] || r.ready.includes(p)), skipped: [...r.skipped, ...r.web] };
  }
  const tabs = await openLoginTabs(browser, page, missing);
  let need = missing;
  const minutes = Number(opts['wait-for-login'] || 0);
  if (minutes > 0) {
    console.log(`LOGIN NEEDED: ${names(need)}. Please log in yourself in the Social Lead Finder window. Waiting up to ${minutes} minutes...`);
    need = await waitForLogins(browser, tabs, need, minutes);
    if (!need.length) { console.log('Thanks, the logins are there. Continuing.'); return { platforms, skipped: [] }; }
  }
  const ready = platforms.filter((p) => !need.includes(p));
  const them = need.length === 1 ? 'it' : 'them';
  console.log(`\nLOGIN NEEDED: ${names(need)}`);
  console.log('The Social Lead Finder window is open on the login page(s). Either:');
  console.log('- log in yourself (this tool never sees or stores your password), then run the same command again: it continues where it stopped;');
  console.log(`- or skip ${them} this time: run the same command with --skip ${need.join(',')}${ready.length ? ` (or --logged-in-only, which searches ${names(ready)})` : ''};`);
  console.log(`- or use free web search for ${them} from now on: node scripts/setup.js init --web ${need.join(',')}`);
  browser.disconnect();
  process.exit(EXIT_LOGIN);
}

// ------------------------------------------------------------- search ----
const bucket = (days, opts) => opts.find(([d]) => days <= d)?.[1] ?? opts.at(-1)[1];
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export const bareKeyword = (k) => String(k || '').replace(/["\u201C\u201D]/g, '').replace(/\s+/g, ' ').trim();
/** A keyword for the log: in quotes once, whether or not the user typed them. */
export const quoted = (k) => `"${bareKeyword(k)}"`;

/** The keyword of a group-feed search: the group's newest posts, read without a search (all keywords at once). */
export const FEED_KW = 'newest posts in the group';
export const isFeed = (j) => !!j?.feed;

export function searchUrl(platform, keyword, days = 30, { group = null, now = Date.now(), feed = false, anyTime = false } = {}) {
  if (platform === 'facebook' && group && feed) return `${group.replace(/\/+$/, '')}/?sorting_setting=CHRONOLOGICAL`;
  // Facebook, TikTok and Instagram find almost nothing for an exact phrase in quotes
  if (['facebook', 'tiktok', 'instagram'].includes(platform)) keyword = bareKeyword(keyword);
  const q = encodeURIComponent(keyword);
  switch (platform) {
    case 'reddit': return `https://www.reddit.com/search/?q=${q}&type=posts&sort=relevance&t=${bucket(days, [[1, 'day'], [7, 'week'], [31, 'month'], [366, 'year'], [Infinity, 'all']])}`;
    case 'quora': { const t = anyTime ? null : bucket(days, [[1, 'day'], [7, 'week'], [31, 'month'], [366, 'year'], [Infinity, null]]); return `https://www.quora.com/search?q=${q}&type=question${t ? `&time=${t}` : ''}`; }
    case 'facebook': return group ? `${group.replace(/\/+$/, '')}/search/?q=${q}` : `https://www.facebook.com/search/posts/?q=${q}`;
    case 'tiktok': return `https://www.tiktok.com/search/video?q=${q}`;
    case 'x': return `https://x.com/search?q=${encodeURIComponent(`${keyword} since:${isoDay(now - days * 86400000)}`)}&src=typed_query&f=live`;
    case 'instagram': {
      const tag = keyword.replace(/^#/, '').replace(/[^\p{L}\p{N}_]/gu, '');
      return /\s/.test(keyword.trim()) ? `https://www.instagram.com/explore/search/keyword/?q=${q}` : `https://www.instagram.com/explore/tags/${encodeURIComponent(tag.toLowerCase())}/`;
    }
    case 'linkedin': { const d = bucket(days, [[1, 'past-24h'], [7, 'past-week'], [31, 'past-month'], [Infinity, null]]); return `https://www.linkedin.com/search/results/content/?keywords=${q}&sortBy=%22date_posted%22${d ? `&datePosted=%22${d}%22` : ''}`; }
    default: throw new Error(`Unknown platform: ${platform}`);
  }
}

/** Walks a JSON tree; `fn` returns true to stop descending into that node. */
function walk(node, fn, depth = 0, seen = new WeakSet()) {
  if (!node || typeof node !== 'object' || depth > 40 || seen.has(node)) return;
  seen.add(node);
  if (!Array.isArray(node) && fn(node)) return;
  for (const v of Array.isArray(node) ? node : Object.values(node)) walk(v, fn, depth + 1, seen);
}

/** TikTok's own search data (api/search/item/full or general/full). */
export function tiktokFromJson(json) {
  const items = json?.item_list || (Array.isArray(json?.data) ? json.data.map((d) => d.item).filter(Boolean) : []);
  return items.filter((v) => v?.id && v.author?.uniqueId).map((v) => ({
    platform: 'tiktok', url: `https://www.tiktok.com/@${v.author.uniqueId}/video/${v.id}`, text: v.desc || '', author: v.author.uniqueId,
    comments: v.stats?.commentCount ?? v.statsV2?.commentCount ?? null, views: v.stats?.playCount ?? v.statsV2?.playCount ?? null, postedAt: v.createTime || null,
  }));
}

export function tiktokCommentsFromJson(json) {
  return (json?.comments || []).filter((c) => c?.text).map((c) => ({
    id: String(c.cid), text: c.text, author: c.user?.unique_id || c.user?.nickname || null, postedAt: c.create_time || null, comments: c.reply_comment_total ?? null,
  }));
}

/** Instagram media objects anywhere in its own page data (tags, keyword search, graphql). */
export function instagramFromJson(json) {
  const out = [];
  walk(json, (o) => {
    if (typeof o.code === 'string' && /^[\w-]{5,}$/.test(o.code) && (o.taken_at || 'caption' in o) && (o.user || o.owner)) {
      out.push({ platform: 'instagram', url: `https://www.instagram.com/p/${o.code}/`, text: o.caption?.text || '', author: o.user?.username || o.owner?.username || null,
        comments: o.comment_count ?? null, views: o.play_count ?? o.view_count ?? null, postedAt: o.taken_at || null });
      return true;
    }
    return false;
  });
  return out;
}

export function instagramCommentsFromJson(json) {
  const out = [];
  walk(json, (o) => {
    if (typeof o.text === 'string' && o.created_at && (o.user?.username || o.owner?.username) && (o.pk || o.id) && !o.code) {
      out.push({ id: String(o.pk || o.id), text: o.text, author: o.user?.username || o.owner?.username, postedAt: o.created_at, comments: o.child_comment_count ?? null });
      return true;
    }
    return false;
  });
  return out;
}

/** Tweets in X's own search data (graphql SearchTimeline). */
export function tweetsFromJson(json) {
  const out = [];
  walk(json, (o) => {
    if (o.rest_id && typeof o.legacy?.full_text === 'string') {
      const u = o.core?.user_results?.result;
      const sn = u?.legacy?.screen_name || u?.core?.screen_name;
      if (!sn) return true;
      out.push({ platform: 'x', url: `https://x.com/${sn}/status/${o.rest_id}`, text: o.note_tweet?.note_tweet_results?.result?.text || o.legacy.full_text, author: sn,
        comments: o.legacy.reply_count ?? null, views: o.views?.count ? Number(o.views.count) : null, postedAt: o.legacy.created_at || null });
      return true;
    }
    return false;
  });
  return out;
}

/**
 * LinkedIn's search page from late 2026 (server-built, "SDUI") shows no post id or link in the page:
 * each card has a key (componentkey "update-card-focus<key>FeedType_..."), and the page's own data
 * (the search page itself, then each "pagination" answer while scrolling) pairs that key with the
 * post's id ("TranslationState-null<key>", then "reactionState-urn:li:activity:N", or ugcPost or share
 * for some posts). Returns [{liKey, liUrn}].
 */
export function linkedInIdsFromText(text) {
  const out = []; const seen = new Set();
  const add = (key, urn) => { if (!seen.has(key)) { seen.add(key); out.push({ liKey: key, liUrn: urn }); } };
  const s = String(text);
  for (const m of s.matchAll(/TranslationState-null([A-Za-z0-9_-]{20,}?)\\?"[\s\S]{0,300}?reactionState-(urn:li:(?:activity|ugcPost|share):\d+)/g)) add(m[1], m[2]);
  for (const m of s.matchAll(/feedControlMenu([A-Za-z0-9_-]+?)FeedType_[A-Z_]+[\s\S]{0,400}?activityUrn\\?":\{\\?"activityId\\?":\\?"(\d+)/g)) add(m[1], 'urn:li:activity:' + m[2]);
  return out;
}
/** LinkedIn ids carry their time: the first 41 bits count milliseconds since 1970. */
export function linkedInTime(id) { try { return new Date(Number(BigInt(id) >> 22n)).toISOString(); } catch { return null; } }
/** The new design's cards get their links from the page data (cards with no id yet wait for the next read). */
export function linkedInLinks(dom, captured) {
  const ids = new Map(captured.filter((c) => c?.liKey).map((c) => [c.liKey, c.liUrn]));
  return dom.map((d) => {
    if (d.url || !d.liKey) return d;
    const urn = ids.get(d.liKey);
    if (!urn) return null;
    const { liKey, ...rest } = d;
    return { ...rest, url: `https://www.linkedin.com/feed/update/${urn}/`, postedAt: linkedInTime(urn.split(':').pop()) || d.postedAt };
  }).filter(Boolean);
}

const CAPTURE = {
  linkedin: [/linkedin\.com\/(search\/results\/content\/|flagship-web\/rsc-action\/actions\/pagination)/, linkedInIdsFromText, 'text'],
  facebook: [/\/api\/graphql\/?(\?|$)/, (j) => facebookFromJson(j)],
  tiktok: [/\/api\/search\/(item|general)\/full\//, tiktokFromJson],
  x: [/\/graphql\/[^/]+\/SearchTimeline/, tweetsFromJson],
  instagram: [/\/api\/v1\/(tags\/|fbsearch\/|feed\/tag)|\/graphql\/query|\/api\/graphql/, instagramFromJson],
};
/** Replies under a tweet, from X's own TweetDetail data (the tweet itself is dropped later). */
export function tweetRepliesFromJson(json) {
  return tweetsFromJson(json).map((t) => ({ id: t.url.split('/').pop(), url: t.url, text: t.text, author: t.author, postedAt: t.postedAt, comments: t.comments }));
}

const CAPTURE_COMMENTS = {
  tiktok: [/\/api\/comment\/list\//, tiktokCommentsFromJson],
  instagram: [/\/api\/v1\/media\/\d+\/comments|\/graphql\/query|\/api\/graphql/, instagramCommentsFromJson],
  x: [/\/graphql\/[^/]+\/TweetDetail/, tweetRepliesFromJson],
};

/** Collects matching JSON responses while the page loads and scrolls. */
/** A response body as JSON: one object, or (Facebook) one per line, maybe after "for (;;);". */
export function jsonOf(text) {
  const t = String(text).replace(/^for \(;;\);/, '');
  try { return JSON.parse(t); } catch { /* several, one per line */ }
  return t.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

function capture(page, spec) {
  const items = [];
  if (!spec) return { items, stop: () => {} };
  const [re, parse] = spec;
  const onResponse = async (r) => {
    if (!re.test(r.url())) return;
    try { const t = await r.text(); items.push(...parse(spec[2] === 'text' ? t : jsonOf(t))); } catch { /* not JSON, or not ours */ }
  };
  page.on('response', onResponse);
  return { items, stop: () => page.off('response', onResponse) };
}

/** Same URL found twice (page data and page text): keep every field either one has. */
export function mergeItems(items) {
  const by = new Map();
  for (const it of items) {
    if (!it?.url) continue;
    const prev = by.get(it.url);
    if (!prev) { by.set(it.url, { ...it }); continue; }
    for (const [k, v] of Object.entries(it)) if (v !== null && v !== undefined && v !== '' && (prev[k] === null || prev[k] === undefined || prev[k] === '' || (k === 'text' && String(v).length > String(prev[k]).length))) prev[k] = v;
  }
  return [...by.values()];
}

// ------------------------------------------------- page readers (DOM) ----
// Each runs inside the page, so it must not use anything from this file.

export function extractQuora() {
  const out = []; const seen = new Set();
  const skip = /^\/(profile|topic|q|search|answer|spaces?|about|careers|contact|press|settings|notifications|following|answer_requests|bookmarks|stats|content|messages|privacy|tos|poll)\b/i;
  for (const a of document.querySelectorAll('a[href]')) {
    let u; try { u = new URL(a.getAttribute('href'), location.href); } catch { continue; }
    if (!/(^|\.)quora\.com$/.test(u.hostname)) continue;
    const p = decodeURIComponent(u.pathname);
    const unanswered = /^\/unanswered\/[^/]+$/.test(p);
    if (!unanswered && (!/^\/[^/]+-[^/]+$/.test(p) || skip.test(p))) continue;
    const raw = (a.innerText || a.textContent || '').trim();
    const text = raw.split('\n')[0].trim().replace(/\s+/g, ' ');
    if (text.length < 15 || !/[?]|^(how|what|which|where|when|why|who|is|are|can|could|should|would|does|do|did|has|have)\b/i.test(text)) continue;
    const key = p.replace(/^\/unanswered/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    let box = a; let meta = '';
    for (let k = 0; k < 7 && box.parentElement; k++) {
      box = box.parentElement;
      const t = box.innerText || '';
      if (t.length > 2500) break;
      if (/\d[\d,.]*\s*[kKmM]?\s+answers?\b|no answer yet|last followed|last requested/i.test(t)) { meta = t; break; }
    }
    const m = meta.match(/(\d[\d,.]*\s*[kKmM]?)\s+answers?\b/i);
    const views = raw.match(/(\d[\d,.]*\s*[kKmM]?)\s+views?\b/i);
    out.push({ platform: 'quora', url: `https://www.quora.com${p}`, text, comments: unanswered || /no answer yet/i.test(meta) ? 0 : m ? m[1] : null, views: views ? views[1] : null });
  }
  const title = document.title.replace(/\s*-\s*Quora\s*$/i, '').trim();
  const path0 = decodeURIComponent(location.pathname);
  if (/\?$/.test(title) && /^\/(unanswered\/)?[^/]+-[^/]+$/.test(path0) && !seen.has(path0.replace(/^\/unanswered/, ''))) {
    const answers = new Set([...document.querySelectorAll('a[href*="/answer/"]')].map((a) => a.getAttribute('href').replace(/^https:\/\/www\.quora\.com/, '').split('?')[0]).filter((h) => h.startsWith(`${path0}/answer/`)));
    const unanswered = path0.startsWith('/unanswered/') || /no answer yet/i.test(document.body.innerText.slice(0, 3000));
    out.unshift({ platform: 'quora', url: `https://www.quora.com${path0}`, text: title.replace(/^[^:?]{3,40}:\s+(?=\S)/, ''), comments: unanswered ? 0 : answers.size || null, isPage: true });
  }
  return out;
}

export function extractFacebook() {
  const out = []; const seen = new Set();
  const groupName = !/\/search\//.test(location.pathname) ? ((document.querySelector('h1')?.innerText || document.title || '').replace(/\s*\|\s*Facebook\s*$/i, '').replace(/^\(\d+\)\s*/, '').trim() || null) : null;
  for (const n of document.querySelectorAll('[role="article"]')) {
    if (n.parentElement && n.parentElement.closest('[role="article"]')) continue; // comments are nested articles
    const anchors = [...n.querySelectorAll('a[href]')];
    const perma = anchors.find((a) => /\/groups\/[^/]+\/(posts|permalink)\/\d+/.test(a.href)) || anchors.find((a) => /story_fbid=|\/permalink\.php|\/posts\/[\w.]+/.test(a.href));
    if (!perma) continue;
    const url = /story_fbid=/.test(perma.href) ? perma.href.replace(/&__.*$/, '') : perma.href.split('?')[0];
    if (seen.has(url)) continue;
    const msg = n.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"]');
    const text = ((msg && msg.innerText) || n.innerText || '').trim();
    if (text.length < 20) continue;
    seen.add(url);
    const author = n.querySelector('h2 a, h3 a, h4 a, strong a, h2 span, h3 span');
    const all = n.innerText || '';
    const cm = all.match(/(\d[\d,.]*\s*[KkMm]?)\s+comments?\b/i);
    const gm = url.match(/\/groups\/([^/]+)\//);
    const timeText = (perma.getAttribute('aria-label') || perma.innerText || '').trim();
    out.push({ platform: 'facebook', url, text: text.slice(0, 3000), author: author ? author.innerText.trim().split('\n')[0] : null, group: groupName || (gm ? gm[1] : null), comments: cm ? cm[1] : null, postedAt: timeText.length < 40 ? timeText : null });
  }
  return out;
}

export function extractReddit() {
  const out = []; const seen = new Set();
  const idOf = (a) => { try { return new URL(a.getAttribute('href'), location.href).pathname.match(/^\/r\/([^/]+)\/comments\/([a-z0-9]+)/i); } catch { return null; } };
  for (const a of document.querySelectorAll('a[href*="/comments/"]')) {
    const m = idOf(a);
    if (!m || seen.has(m[2])) continue;
    const title = (a.innerText || a.textContent || '').trim().replace(/\s+/g, ' ');
    if (title.length < 8 || /^\d[\d.,]*\s*[kK]?\s+comments?$/i.test(title)) continue;
    seen.add(m[2]);
    // the post's card: the largest ancestor that still holds only this post
    let box = a;
    while (box.parentElement && [...box.parentElement.querySelectorAll('a[href*="/comments/"]')].every((x) => { const y = idOf(x); return !y || y[2] === m[2]; })) box = box.parentElement;
    const t = box.querySelector('faceplate-timeago[ts], time[datetime]');
    const all = box.innerText || '';
    const cm = all.match(/(\d[\d,.]*\s*[kK]?)\s+comments?\b/i);
    const user = box.querySelector('a[href^="/user/"], a[href*="reddit.com/user/"]');
    out.push({ platform: 'reddit', url: `https://www.reddit.com/r/${m[1]}/comments/${m[2]}/`, text: title, group: `r/${m[1]}`,
      author: user ? user.getAttribute('href').split('/user/')[1].split('/')[0] : null, comments: cm ? cm[1] : null, postedAt: t ? t.getAttribute('ts') || t.getAttribute('datetime') : null });
  }
  return out;
}

export function extractX() {
  // X's page from late 2026 has no data-testid marks and no <time>: each post is an <article> inside a
  // link box (data-href="/user/status/id"), its text in a [lang] block, its replies in the Reply button's
  // label; the post's id carries its time (X ids count milliseconds since 2010-11-04). The older page's
  // marks are still read first.
  const out = []; const seen = new Set();
  const when = (id) => { try { return new Date(Number(BigInt(id) >> 22n) + 1288834974657).toISOString(); } catch { return null; } };
  for (const art of document.querySelectorAll('article')) {
    if (art.parentElement && art.parentElement.closest('article')) continue; // a post quoted inside another
    const box = art.closest('[data-href*="/status/"]');
    const links = [...art.querySelectorAll('a[href*="/status/"]')].filter((a) => !/\/(analytics|photo|video|quotes|retweets|likes)\b/.test(a.getAttribute('href')));
    const link = links.find((a) => a.querySelector('time')) || null;
    const href = link?.getAttribute('href') || box?.getAttribute('data-href') || links[0]?.getAttribute('href');
    if (!href) continue;
    const m = new URL(href, /^https?:/.test(location.href) ? location.href : 'https://x.com/').pathname.match(/^\/([^/]+)\/status\/(\d+)/);
    if (!m || seen.has(m[2])) continue;
    const old = art.querySelector('[data-testid="tweetText"]');
    const langs = [...art.querySelectorAll('[lang]')].filter((e) => !art.contains(e.parentElement.closest('[lang]')) && !/^\s*show more\s*$/i.test(e.innerText));
    const text = ((old ? old.innerText : langs[0]?.innerText) || '').trim();
    if (!text) continue;
    seen.add(m[2]);
    const btns = [...art.querySelectorAll('button,[role="button"]')].map((e) => e.getAttribute('aria-label') || '');
    const rep = art.querySelector('[data-testid="reply"]');
    const rl = rep ? (rep.getAttribute('aria-label') || rep.innerText || '') : (btns.find((l) => /\brepl(?:y|ies)\b/i.test(l)) || '');
    const rc = rl.match(/(\d[\d,.]*\s*[KkMm]?)/);
    const an = art.querySelector('a[href$="/analytics"]');
    const vw = ((an?.getAttribute('aria-label') || an?.innerText || '')).match(/(\d[\d,.]*\s*[KkMm]?)/);
    out.push({ platform: 'x', url: `https://x.com/${m[1]}/status/${m[2]}`, text, author: m[1], comments: rc ? rc[1].trim() : 0,
      views: vw ? vw[1].trim() : null, postedAt: link?.querySelector('time')?.getAttribute('datetime') || when(m[2]) });
  }
  return out;
}

export function extractLinkedIn() {
  const out = []; const seen = new Set();
  const nodes = [...document.querySelectorAll('[data-urn^="urn:li:activity:"], [data-id^="urn:li:activity:"], [data-chameleon-result-urn^="urn:li:activity:"]')];
  for (const n of nodes) {
    if (n.parentElement && n.parentElement.closest('[data-urn^="urn:li:activity:"], [data-id^="urn:li:activity:"]')) continue;
    const urn = (n.getAttribute('data-urn') || n.getAttribute('data-id') || n.getAttribute('data-chameleon-result-urn')).match(/urn:li:activity:\d+/)?.[0];
    if (!urn || seen.has(urn)) continue;
    const body = n.querySelector('.update-components-text, .feed-shared-update-v2__description, .feed-shared-inline-show-more-text, [class*="commentary"]');
    const text = ((body && body.innerText) || '').trim();
    if (text.length < 20) continue;
    seen.add(urn);
    const actor = n.querySelector('.update-components-actor__title span[aria-hidden="true"], .update-components-actor__name span[aria-hidden="true"], .update-components-actor__title, .update-components-actor__name');
    const actorLink = n.querySelector('a.update-components-actor__meta-link, a.update-components-actor__image, a[href*="/in/"], a[href*="/company/"]');
    const sub = n.querySelector('.update-components-actor__sub-description')?.innerText || '';
    const cm = (n.innerText || '').match(/(\d[\d,.]*)\s+comments?\b/i);
    out.push({ platform: 'linkedin', url: `https://www.linkedin.com/feed/update/${urn}/`, text: text.slice(0, 3000),
      author: actor ? actor.innerText.trim().split('\n')[0] : null, authorUrl: actorLink ? actorLink.href.split('?')[0] : null,
      comments: cm ? cm[1] : 0, postedAt: (sub.match(/^\s*(\d+\s*[smhdwy]o?)\b/i) || [])[1] || null });
  }
  // the new design (late 2026): no ids in the page; each card's key is matched to its post id later
  for (const box of document.querySelectorAll('[componentkey^="update-card-focus"]')) {
    const key = box.getAttribute('componentkey').replace(/^update-card-focus/, '').replace(/FeedType_.*$/, '');
    if (!key || seen.has(key)) continue;
    const text = (box.querySelector('[data-testid="expandable-text-box"]')?.innerText || '').trim();
    if (text.length < 20) continue;
    seen.add(key);
    const who = [...box.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label').match(/^View (.+?)[’']s?\s+(?:profile|page)/i)).find(Boolean);
    const actorLink = box.querySelector('a[href*="/in/"], a[href*="/company/"]');
    // the counts sit on the buttons: the number on the Comment button is the comment count (no number: 0)
    const cm = (box.querySelector('button[aria-label="Comment"]')?.innerText || '').match(/(\d[\d,.]*\s*[KkMm]?)/) || (box.innerText || '').match(/(\d[\d,.]*)\s+comments?\b/i);
    const ago = [...box.querySelectorAll('p, span')].map((e) => (e.innerText || '').trim()).find((t) => /^\d+\s*(?:s|m|h|d|w|mo|y|yr)s?\b\s*•/.test(t));
    out.push({ platform: 'linkedin', url: null, liKey: key, text: text.slice(0, 3000), author: who ? who[1] : null,
      authorUrl: actorLink ? actorLink.href.split('?')[0] : null, comments: cm ? cm[1] : 0, postedAt: ago ? ago.split('•')[0].trim() : null });
  }
  return out;
}

export function extractTikTok() {
  const out = []; const seen = new Set();
  for (const a of document.querySelectorAll('a[href*="/video/"]')) {
    let u; try { u = new URL(a.getAttribute('href'), location.href); } catch { continue; }
    const m = u.pathname.match(/^\/@([^/]+)\/video\/(\d+)/);
    if (!m || seen.has(m[2])) continue;
    seen.add(m[2]);
    let card = a;
    for (let k = 0; k < 5 && card.parentElement; k++) { card = card.parentElement; if (card.querySelector('[data-e2e*="desc"], [data-e2e*="caption"]')) break; }
    const cap = card.querySelector('[data-e2e="search-card-video-caption"], [data-e2e="search-card-desc"], [data-e2e*="caption"], [data-e2e*="desc"]');
    const text = ((cap && cap.innerText) || a.querySelector('img')?.getAttribute('alt') || '').trim();
    const views = card.querySelector('[data-e2e="video-views"], [data-e2e*="views"]')?.innerText || null;
    out.push({ platform: 'tiktok', url: `https://www.tiktok.com/@${m[1]}/video/${m[2]}`, text, author: m[1], comments: null, views });
  }
  return out;
}

export function extractInstagram() {
  const out = []; const seen = new Set();
  for (const a of document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]')) {
    const m = (a.getAttribute('href') || '').match(/\/(p|reel)\/([\w-]+)/);
    if (!m || seen.has(m[2])) continue;
    seen.add(m[2]);
    out.push({ platform: 'instagram', url: `https://www.instagram.com/p/${m[2]}/`, text: (a.querySelector('img')?.getAttribute('alt') || '').trim(), author: null, comments: null });
  }
  return out;
}

export function extractTikTokComments() {
  const out = [];
  for (const n of document.querySelectorAll('[data-e2e="comment-level-1"]')) {
    const text = (n.innerText || '').trim();
    if (!text) continue;
    let box = n;
    for (let k = 0; k < 4 && box.parentElement && !box.querySelector('[data-e2e="comment-username-1"]'); k++) box = box.parentElement;
    const author = (box.querySelector('[data-e2e="comment-username-1"]')?.innerText || '').trim() || null;
    out.push({ id: `${author || 'anon'}:${text.slice(0, 40)}`, text, author });
  }
  return out;
}

/**
 * Facebook posts from Facebook's own page data (the JSON in the search page and in the results it
 * loads while scrolling). Its search results have no post link in the page itself until the
 * mouse is over the time, but the data has each post's id, link, text, date and author.
 */
export function facebookFromJson(json) {
  const stories = new Map();
  const story = (id) => { if (!stories.has(id)) stories.set(id, { id, texts: [] }); return stories.get(id); };
  const idOf = (o) => {
    if (typeof o.post_id === 'string' && /^\d+$/.test(o.post_id)) return o.post_id;
    return null;
  };
  const gather = (o, s, depth) => {
    if (!o || typeof o !== 'object' || depth > 30) return;
    if (Array.isArray(o)) { for (const v of o) gather(v, s, depth + 1); return; }
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string') {
        if (/^https:\/\/www\.facebook\.com\//.test(v) && v.includes(s.id) && /\/(posts|permalink)\/|story_fbid=/.test(v)) {
          if (!s.url || (/\/posts\//.test(v) && !/\/posts\//.test(s.url))) s.url = v.split('?')[0];
        }
      } else if (v && typeof v === 'object') {
        if (k === 'message' && typeof v.text === 'string' && v.text.trim()) s.texts.push({ depth, text: v.text.trim() });
        if (k === 'actors' && Array.isArray(v) && v[0]?.name && (s.authorDepth ?? 99) > depth) { s.author = v[0].name; s.authorDepth = depth; }
        if ((k === 'to' || k === 'target_group' || k === 'group') && v.__typename === 'Group' && v.name && !s.group) s.group = v.name;
        if (k === 'comments' && typeof v.total_count === 'number') s.comments = Math.max(s.comments ?? 0, v.total_count);
        gather(v, s, depth + 1);
      } else if (k === 'creation_time' && typeof v === 'number' && !s.time) s.time = v;
      else if (k === 'total_comment_count' && typeof v === 'number') s.comments = Math.max(s.comments ?? 0, v);
    }
  };
  const visit = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 80) return;
    if (Array.isArray(o)) { for (const v of o) visit(v, depth + 1); return; }
    const id = idOf(o);
    if (id) gather(o, story(id), 0);
    for (const v of Object.values(o)) visit(v, depth + 1);
  };
  visit(json, 0);
  const out = [];
  for (const s of stories.values()) {
    if (!s.url || !s.texts.length) continue;
    // the post's own text is the shallowest message; deeper ones are comments shown under it
    const top = Math.min(...s.texts.map((t) => t.depth));
    const text = s.texts.filter((t) => t.depth === top).sort((a, b) => b.text.length - a.text.length)[0].text;
    const gm = s.url.match(/\/groups\/([^/]+)\//);
    out.push({ platform: 'facebook', url: s.url.replace(/\/permalink\//, '/posts/'), text: text.slice(0, 3000), author: s.author || null,
      group: s.group || (gm ? gm[1] : null), comments: s.comments ?? null, postedAt: s.time ? new Date(s.time * 1000).toISOString() : null });
  }
  return out;
}

/** In the page: Facebook's page data (the JSON scripts that hold posts), for facebookFromJson. */
export function facebookPageData() {
  return [...document.querySelectorAll('script[type="application/json"]')].map((s) => s.textContent || '').filter((t) => t.includes('"post_id"') || t.includes('"creation_time"'));
}

// Page data read in the page and turned into posts here
const PAGE_DATA = { facebook: [facebookPageData, (texts) => facebookFromJson(texts.map((t) => jsonOf(t)))] };

const EXTRACT = { quora: extractQuora, facebook: extractFacebook, reddit: extractReddit, x: extractX, linkedin: extractLinkedIn, tiktok: extractTikTok, instagram: extractInstagram };

// ------------------------------------------- comment readers (in page) ----
// Each reads the comments (Quora: answers) on one post's own page. Same rules: page-only code.

export function extractRedditComments() {
  const out = [];
  for (const c of document.querySelectorAll('shreddit-comment')) {
    const body = c.querySelector(':scope > [slot="comment"]') || c.querySelector('[slot="comment"]');
    const text = (body?.innerText || '').trim();
    if (!text) continue;
    const author = c.getAttribute('author');
    const t = c.querySelector(':scope faceplate-timeago[ts], :scope time[datetime]');
    out.push({ id: c.getAttribute('thingid') || `${author}:${text.slice(0, 40)}`, text: text.slice(0, 3000), author: author && author !== '[deleted]' ? author : null,
      postedAt: t ? t.getAttribute('ts') || t.getAttribute('datetime') : null, depth: Number(c.getAttribute('depth') || 0) });
  }
  return out;
}

export function extractQuoraAnswers() {
  const out = []; const seen = new Set();
  // the date Quora shows next to the writer: "Answered 3y", "Updated Jan 5, 2021", "· 2y", "Answered March 2"
  // (in the page: this function is sent to the page whole, so the helper lives inside it)
  function quoraWhen(head) {
    const m = String(head || '').match(/(?:Answered|Updated)\b[^\n·]*?(\d+\s*(?:y|yr|mo|w|d|h)\b|[A-Z][a-z]{2,8}\.? \d{1,2}(?:, \d{4})?|\b(?:19|20)\d\d\b)/)
      || String(head || '').match(/(?:^|[\n·•])\s*(\d+\s*(?:y|yr|mo|w|d|h))\s*(?:$|[\n·•])/m);
    return m ? m[1] : null;
  }
  let boxes = [...document.querySelectorAll('[class*="dom_annotate_question_answer_item"]')];
  if (!boxes.length) {
    // fallback: each answer has a permalink ".../answer/<name>"; its card is the largest box holding only that one
    const q = decodeURIComponent(location.pathname).replace(/^\/unanswered/, '');
    for (const a of document.querySelectorAll('a[href*="/answer/"]')) {
      const h = decodeURIComponent((a.getAttribute('href') || '').replace(/^https:\/\/www\.quora\.com/, '').split('?')[0]);
      if (!h.startsWith(`${q}/answer/`)) continue;
      let box = a;
      while (box.parentElement && box.parentElement.querySelectorAll('a[href*="/answer/"]').length <= 2 && (box.parentElement.innerText || '').length < 8000) box = box.parentElement;
      boxes.push(box);
    }
  }
  for (const box of boxes) {
    const body = box.querySelector('[class*="spacing_log_answer_content"]') || box;
    const text = (body.innerText || '').replace(/\s*\(more\)\s*$/, '').trim();
    if (text.length < 15 || seen.has(text)) continue;
    seen.add(text);
    // the writer's line (name, credentials, date) is often outside the answer's own box: the box
    // grows up to the nearest one that holds a profile link and still only this answer (live test
    // 13: neither the writer nor the date was read on 186 of 190 answers)
    let card = box;
    const hasName = (el) => [...el.querySelectorAll('a[href*="/profile/"]')].some((a) => (a.innerText || '').trim());
    for (let k = 0; k < 5 && card.parentElement && !hasName(card); k++) {
      const up1 = card.parentElement;
      if (up1.querySelectorAll('[class*="spacing_log_answer_content"]').length > 1 || (up1.innerText || '').length > text.length + 1500) break;
      card = up1;
    }
    // the first profile link is often the writer's picture (no text: live test 14 read 0 writers of
    // 219 answers): the writer is the first one with a name, else the picture's alt text
    const profs = [...card.querySelectorAll('a[href*="/profile/"]')];
    const named = profs.find((a) => (a.innerText || '').trim()) || null;
    // "Profile photo for Ann Bell" -> "Ann Bell"; a bare "photo" says nothing
    const pic = profs.map((a) => (a.querySelector('img[alt]')?.getAttribute('alt') || a.getAttribute('aria-label') || '').trim().replace(/^(?:profile )?(?:photo|picture|image|avatar) (?:of|for) /i, ''))
      .find((s) => s && !/^(?:profile )?(?:photo|picture|image|avatar)$/i.test(s));
    const prof = named || (pic ? { innerText: pic } : null);
    const link = [...card.querySelectorAll('a[href*="/answer/"]')].map((a) => a.href.split('?')[0])[0] || null;
    const all = card.innerText || '';
    const up = all.match(/(\d[\d,.]*\s*[KkMm]?)\s+comments?\b/i);
    const when = quoraWhen(all.slice(0, Math.max(0, all.indexOf(text.slice(0, 30))) || 600));
    out.push({ id: link || `${prof?.innerText || 'anon'}:${text.slice(0, 40)}`, url: link, text: text.slice(0, 3000), author: (prof?.innerText || '').trim().split('\n')[0] || null, comments: up ? up[1] : null, postedAt: when });
  }
  return out;
}

export function extractFacebookComments() {
  const out = []; const seen = new Set();
  for (const n of document.querySelectorAll('[role="article"]')) {
    const label = n.getAttribute('aria-label') || '';
    const nested = n.parentElement && n.parentElement.closest('[role="article"]');
    if (!nested && !/^(comment|reply) by /i.test(label)) continue; // the post itself
    const parts = [...n.querySelectorAll('div[dir="auto"]')].filter((d) => !d.querySelector('div[dir="auto"]')).map((d) => d.innerText.trim()).filter(Boolean);
    const text = parts.join('\n').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const m = label.match(/^(?:comment|reply) by (.+?)(?:\s+\d+\s*\w+\s+ago|\s+(?:a|an)\s+\w+\s+ago|$)/i);
    const author = m ? m[1] : (n.querySelector('a[role="link"] span, h3 span, strong span')?.innerText || '').trim() || null;
    out.push({ id: `${author || 'anon'}:${text.slice(0, 40)}`, text: text.slice(0, 3000), author });
  }
  return out;
}

export function extractLinkedInComments() {
  const out = []; const seen = new Set();
  for (const n of document.querySelectorAll('article.comments-comment-entity, article.comments-comment-item, .comments-comment-item')) {
    const body = n.querySelector('.comments-comment-item__main-content, .comments-comment-entity__content, .update-components-text');
    const text = (body?.innerText || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const who = n.querySelector('.comments-comment-meta__description-title, .comments-post-meta__name-text, .comments-comment-meta__actor span[aria-hidden="true"]');
    out.push({ id: n.getAttribute('data-id') || `${who?.innerText || 'anon'}:${text.slice(0, 40)}`, text: text.slice(0, 3000), author: (who?.innerText || '').trim().split('\n')[0] || null });
  }
  // the new design (late 2026): each comment is a "replaceableComment_urn:li:comment:(...)" block
  for (const n of document.querySelectorAll('[componentkey^="replaceableComment_urn:li:comment:"]')) {
    const text = (n.querySelector('[data-testid="expandable-text-box"]')?.innerText || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const who = [...n.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label').match(/^View (.+?)[’']s?\s+(?:profile|page)/i)).find(Boolean);
    const link = n.querySelector('a[href*="/in/"], a[href*="/company/"]');
    out.push({ id: n.getAttribute('componentkey').replace(/^replaceableComment_/, ''), text: text.slice(0, 3000),
      author: who ? who[1] : ((link?.innerText || '').trim().split('\n')[0] || null) });
  }
  return out;
}

// x: the post page lists the replies as tweets, so extractX reads them (the post itself is dropped)
const READ_COMMENTS = { reddit: extractRedditComments, quora: extractQuoraAnswers, facebook: extractFacebookComments, linkedin: extractLinkedInComments, tiktok: extractTikTokComments, x: extractX };

// ------------------------------------------------------------ helpers ----
function stamp() { return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13); }

function saveRaw(name, data) {
  fs.mkdirSync(RAW, { recursive: true });
  const file = path.join(RAW, `${name}-${stamp()}-${Math.random().toString(36).slice(2, 6)}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
}

function readConfig() { return readJson(path.join(DIR, 'config.json'), {}); }

function parseArgs(argv) {
  const pos = []; const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) opts[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    else pos.push(a);
  }
  return { pos, opts };
}

/** Which platforms this run searches, after the account-risk opt-in. */
export function planPlatforms(cfg, opts = {}) {
  const chosen = cfg.platforms || PLATFORMS;
  const allowed = cfg.sources?.browser ?? BROWSER_DEFAULT;
  const by = sourcesFor({ ...cfg, platforms: chosen, sources: { ...(cfg.sources || {}), api: null } });
  let platforms = list(opts.platforms).length ? list(opts.platforms).map((p) => platformName(p) || p) : chosen.filter((p) => by[p] === 'browser');
  const bad = platforms.filter((p) => !SITES[p]);
  if (bad.length) throw new Error(`Unknown platform(s): ${bad.join(', ')}`);
  const refused = platforms.filter((p) => BROWSER_RISKY.includes(p) && !allowed.includes(p) && !opts['accept-risk']);
  const skip = list(opts.skip).map((p) => platformName(p) || p);
  const badSkip = skip.filter((p) => !SITES[p]);
  if (badSkip.length) throw new Error(`Unknown platform(s) in --skip: ${badSkip.join(', ')}`);
  platforms = platforms.filter((p) => !refused.includes(p) && !skip.includes(p));
  return { platforms, refused, skipped: skip };
}

/** The end-of-run note about platforms left out, with what to do about them. */
function skippedNote(skipped) {
  if (!skipped.length) return;
  const ps = [...new Set(skipped)];
  console.log(`SKIPPED: ${names(ps)}. Their searches stay open for this sweep. To include ${ps.length === 1 ? 'it' : 'them'} later, log in`
    + ` (node scripts/collect-browser.js login --platforms ${ps.join(',')}) and run the search again, or switch to free web search`
    + ` (node scripts/setup.js init --web ${ps.join(',')}).`);
}

/** Which window this run will use, said before anything opens. */
async function windowNote(opts) {
  const state = readJson(STATE, null);
  if (state?.port && await devtoolsUp(state.port)) return `It uses the Social Lead Finder window that is already open (${NICE[state.kind] || state.kind}).`;
  return chooseBrowser({ wanted: typeof opts.browser === 'string' ? opts.browser : typeof opts.chrome === 'string' ? opts.chrome : undefined }).note;
}

function notice(platforms, searches, scrolls, pace, note, { target = 0, idleMin = IDLE_DEFAULT, comments = false } = {}) {
  const mins = estimateMinutes(searches, platforms.length, scrolls, pace, target, comments);
  console.log('Before this starts:');
  if (note) console.log(`- ${note} It has its own profile (leadfinder/browser-profile); your everyday browser profile is not used.`);
  console.log(`- Your own login is needed on: ${platforms.map((p) => SITES[p].name).join(', ')}. If one is missing I'll stop, open its login page and ask you to log in yourself (or you can leave that platform out).`);
  console.log(`- It browses slowly, like a person: ${searches} search${searches === 1 ? '' : 'es'}, about ${mins} minute${mins === 1 ? '' : 's'}. After the logins are confirmed the window is minimized${minimizeMode ? '' : ' (moved completely off the screen instead while Facebook, LinkedIn or X is searched, as they show nothing in a minimized window)'}; leave it running.`);
  if (target) console.log(`- It keeps searching each platform until it has ${target} on-topic posts, or until ${idleMin} minute${idleMin === 1 ? '' : 's'} pass without a new one. Off-topic posts are dropped.`);
  if (comments) console.log('- Then it opens each post found that has replies and reads the comments, where people asking are leads too.');
  console.log('- It only reads and scrolls. It never posts, likes, follows or messages anyone.');
  const risky = platforms.filter((p) => BROWSER_RISKY.includes(p));
  if (risky.length) console.log(`- ${risky.map((p) => SITES[p].name).join(', ')} can restrict accounts that browse automatically. You chose to include them.`);
}

// one platform after another. On Facebook with groups, keywords and groups are mixed from the
// start, diagonally: the first keyword in the first group, then the first keyword in the second
// group and the second keyword in the first, and so on, so the first few minutes try different
// keywords in different groups and the first keywords still come first
// Before the keywords, each group's newest posts are read once (FEED_KW): one visit covers every
// keyword, where a search inside the group covers one, and people asking are usually among the
// newest posts.
export function jobsFor(platforms, keywords, cfg, opts = {}) {
  const groups = list(opts.groups).length ? list(opts.groups) : list(Array.isArray(cfg.facebookGroups) ? cfg.facebookGroups.join(',') : '');
  // inside a group, short keywords find far more than long phrases: those first (in their order)
  const fbKws = [...keywords].map((kw, i) => ({ kw, i, short: kw.split(/\s+/).length <= 2 })).sort((a, b) => (b.short - a.short) || a.i - b.i).map((x) => x.kw);
  const mixed = () => {
    const diag = fbKws.flatMap((kw, k) => groups.map((g, i) => ({ p: 'facebook', kw, group: g, d: k + i, k })))
      .sort((a, b) => a.d - b.d || a.k - b.k).map(({ d, k, ...j }) => j);
    // the groups' newest posts after all the keyword searches: the feeds of general groups are rarely
    // about the subject (live test 13: six took the whole turn; live test 14: 0 posts from 5 feeds
    // of about 20 posts each, while keyword searches inside the groups found 2 to 14 each, and only 5
    // of 10 new groups were searched in Facebook's share)
    return [...diag, ...groups.map((g) => ({ p: 'facebook', kw: FEED_KW, group: g, feed: true }))];
  };
  return platforms.flatMap((p) => (p === 'facebook' && groups.length ? mixed() : keywords.map((kw) => ({ p, kw, group: null }))));
}

/**
 * The order the platforms are searched in: the user's own (`mode` 'mine'), or the ones that gave
 * the most results first ('yield'): this search's leads and kept posts so far, then the last
 * search's; the user's order breaks ties. With `minutes` (the minutes each platform has had in this
 * search) it goes by results per minute, and a platform that has not had its turn yet comes first:
 * one that found little in a short first try is not kept waiting behind a slow one.
 */
export function orderPlatforms(platforms, { mode = 'yield', order = PLATFORMS, now = {}, before = {}, minutes = null } = {}) {
  const at = (p) => { const i = (order || []).indexOf(p); return i < 0 ? 100 + PLATFORMS.indexOf(p) : i; };
  const mine = [...platforms].sort((a, b) => at(a) - at(b));
  if (mode === 'mine') return mine;
  const n = (o, p) => Number(o?.[p]) || 0;
  const rate = (p) => (!minutes ? n(now, p) : n(minutes, p) > 0 ? n(now, p) / n(minutes, p) : Infinity);
  // a platform not searched last time (no count kept for it) is not "0": it goes first, to be tried
  const known = before && Object.keys(before).length ? (p) => Object.prototype.hasOwnProperty.call(before, p) : () => true;
  const prev = (p) => (known(p) ? n(before, p) : Infinity);
  const cmp = (x, y) => (x === y ? 0 : x > y ? -1 : 1);
  return mine.sort((a, b) => cmp(rate(a), rate(b)) || cmp(prev(a), prev(b)));
}
/** A time for the user: their computer's clock, with UTC for anyone reading the log elsewhere ("10:39 on this computer, 07:39 UTC"). */
export function clockOf(ms, tz = undefined) {
  const d = new Date(ms); const utc = d.toISOString().slice(11, 16);
  let local = utc;
  try { local = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, ...(tz ? { timeZone: tz } : {}) }); } catch { /* UTC only */ }
  return local === utc ? `${utc} UTC` : `${local} on this computer (${utc} UTC)`;
}
/** The minutes each platform has had in a lead goal so far (added up over the rounds). */
export const addMinutes = (a = {}, b = {}) => { const out = { ...(a || {}) }; for (const [p, m] of Object.entries(b || {})) out[p] = Math.round(((Number(out[p]) || 0) + (Number(m) || 0)) * 10) / 10; return out; };

/** What each platform gave in a run: its leads in comments and the posts kept (not other sellers' posts). */
export function runYield(run) {
  const out = {};
  for (const p of run?.posts || []) if (!p.seller) out[p.platform] = (out[p.platform] || 0) + 1;
  for (const l of run?.leads || []) out[l.platform] = (out[l.platform] || 0) + 1;
  return out;
}
/** Kept in config.json, so the next search can start with the platform that gave the most. */
function keepYield(run) {
  const file = path.join(DIR, 'config.json'); const cur = readJson(file, null);
  // a platform searched without results is 0; one not searched is left out (unknown: it goes first next time)
  if (cur) writeJson(file, { ...cur, platformYield: { ...Object.fromEntries((run.searched || []).map((p) => [p, 0])), ...runYield(run) } });
}
/**
 * Each Facebook group's name (read on its page) and what its searches gave, kept in config.json: the
 * next form takes out the buy-and-sell groups and the ones that gave nothing (see staleGroups).
 */
function keepGroupYields(jobs = []) {
  const fb = (jobs || []).filter((j) => j.p === 'facebook' && j.group);
  if (!fb.length) return;
  const file = path.join(DIR, 'config.json'); const cur = readJson(file, null);
  if (!cur) return;
  const names = { ...(cur.facebookGroupNames || {}) };
  for (const j of fb) if (j.groupName) names[j.group] = j.groupName;
  writeJson(file, { ...cur, facebookGroupNames: names, facebookGroupYield: groupYields(cur.facebookGroupYield || {}, fb) });
}
const ORDER_NOTE = { yield: 'the ones with the most results first', mine: 'your order' };
/** A platform order: the known platforms in the order given, then the others. */
export const orderOf = (v) => [...new Set([...(Array.isArray(v) ? v : []).filter((p) => PLATFORMS.includes(p)), ...PLATFORMS])];

// ------------------------------------------------- the lead goal's plan ----
// With a lead goal there is no number of posts per platform: each platform is searched until no
// new post turns up for the user's minutes, then the next platform, round after round until the
// goal or the time limit. The plan remembers every search (platform, group, keyword) and the
// date window it was done in, so the next round starts with what has not been searched yet; when
// everything has been searched, the date window gets wider (60, 120, 240, 365 days) and the
// searches run again, finding the older posts. Between rounds the AI agent adds keywords.
export const DAY_STEPS = [30, 60, 120, 240, 365];
/** The next wider date window, or null when it is already a year. */
export const widerDays = (days) => (days >= 365 ? null : DAY_STEPS.find((d) => d > days) || 365);

/**
 * The plan after a round: what each search found in which date window (`found` adds up over the
 * rounds in that window, `last` is what its latest run found), and whether its results ran out.
 */
export function planAfter(plan, jobs = [], days) {
  const next = { ...(plan || {}), days: plan?.days || days, jobs: { ...(plan?.jobs || {}) }, widened: [...(plan?.widened || [])] };
  for (const j of jobs) {
    // a search done before the user allowed a wider window keeps its own; each platform's own
    // window counts (Quora always searches a year, so a wider window does not search it again)
    const d = platformDays(j.p, j.days || days);
    const r = next.jobs[j.key]; const same = r && r.days === d;
    next.jobs[j.key] = { p: j.p, kw: j.kw, group: j.group || null, days: d, found: (same ? r.found : 0) + (j.fresh || 0), last: j.fresh || 0,
      searches: (same ? r.searches : 0) + 1, end: j.why === 'end', ...(j.early === 'no results' && !(same && r.found) && !j.fresh ? { none: true } : {}) };
  }
  // what the round found in all: new posts, and posts left out as older than the window
  if (jobs.length) next.lastRound = { fresh: jobs.reduce((t, j) => t + (j.fresh || 0), 0), old: jobs.reduce((t, j) => t + (j.old || 0), 0) };
  return next;
}

/** The plan in a wider date window: the keywords now in use get their pass in it. */
export const widenPlan = (plan, days, keywords = []) => ({ ...plan, days, widened: [...(plan.widened || []), days], base: [...keywords], baseDoneAt: null });
/** How the date window gets wider with a lead goal: by itself, or only once the user allows it on the form. */
export const WIDEN_MODES = ['ask', 'auto'];
export const widenOf = (v, fb = 'ask') => (WIDEN_MODES.includes(v) ? v : fb);
/** How long a round with nothing left to search waits for the user's answer about a wider window. */
export const WIDEN_WAIT_MS = 10 * 60000;

/**
 * The next round's searches in the current date window: first the ones not done in it yet (never
 * searched at all first, in the order of the keywords; then the ones searched in a shorter window,
 * those that found posts there first), then, deeper, the ones whose last run found posts and
 * still had more results (one that found nothing new is not searched deeper again).
 */
export function planQueue(all, plan) {
  const rec = (j) => plan?.jobs?.[jobKey(j)];
  const here = (r, j) => r && r.days === platformDays(j.p, plan.days);
  const notHere = all.filter((j) => !here(rec(j), j));
  const earlier = notHere.filter((j) => rec(j));
  const pending = [...notHere.filter((j) => !rec(j)), ...earlier.filter((j) => rec(j).found > 0).sort((a, b) => rec(b).found - rec(a).found),
    ...earlier.filter((j) => !(rec(j).found > 0))];
  const deeper = all.filter((j) => { const r = rec(j); return here(r, j) && (r.last ?? r.found) > 0 && !r.end; })
    .sort((a, b) => rec(b).found - rec(a).found);
  return { pending, deeper };
}

/**
 * What the next round searches, and in which date window. The window gets wider (30 -> 60 -> 120
 * -> 240 -> 365 days) after one pass of the keywords the window started with (the user's own, at
 * first) and one more round (with the AI agent's new keywords), or as soon as everything has been
 * searched in it. `baseJobs`: the searches of those first keywords. Exhausted: nothing left, back
 * to a year.
 */
export function roundPlan({ all, baseJobs = all, plan, round, keywords = [], widen = 'auto', allowed = null }) {
  let p = { ...plan };
  const searchedHere = (j) => p.jobs?.[jobKey(j)]?.days === platformDays(j.p, p.days);
  if (p.baseDoneAt == null && baseJobs.every(searchedHere)) p.baseDoneAt = round;
  let q = planQueue(all, p);
  let widened = null; let suggest = null;
  const passesDone = p.baseDoneAt != null && round > p.baseDoneAt;
  // the last round found nothing new in the window but left out older posts: further back may help
  const dry = !!p.lastRound && !p.lastRound.fresh && p.lastRound.old > 0;
  const to = (d) => { widened = d; p = widenPlan(p, d, keywords); q = planQueue(all, p); };
  if (allowed && allowed > p.days) to(Math.min(365, allowed)); // the user allowed it (or the AI agent chose it, by itself)
  else if ((!q.pending.length || passesDone || dry) && widerDays(p.days)) {
    if (widen === 'ask') suggest = widerDays(p.days); else to(widerDays(p.days));
  }
  const queue = [...q.pending, ...q.deeper];
  return { plan: p, pending: q.pending, deeper: q.deeper, queue, widened, suggest, dry, exhausted: !queue.length };
}

/**
 * The question for the user about a wider date window (ask mode): the AI agent's own suggestion
 * when it made one, else the plan's (`suggest`); none when the user said no to that window (or a
 * wider one) less than three rounds ago.
 */
export function widenQuestion(g, { suggest = null, dry = false, days, round }) {
  const a = g.daysAsk;
  if (a?.status === 'asked' && a.days > days) return a;
  if (!suggest) return null;
  if (a?.status === 'declined' && a.days >= suggest && round - (a.round || 0) < 3) return null;
  return { days: suggest, by: 'tool', status: 'asked', round,
    why: dry ? `the last round found no new posts from the last ${days} days, only older ones` : `the keywords have had their pass in the last ${days} days` };
}

/** For the AI agent: what each keyword found on each platform (in the current date window, or the last one it was searched in). */
export function keywordReport(plan, keywords, platforms) {
  if (!plan) return [];
  const rows = Object.values(plan.jobs || {});
  return keywords.map((kw) => {
    const per = platforms.map((p) => {
      const all = rows.filter((x) => x.kw === kw && x.p === p);
      const here = all.filter((x) => x.days === platformDays(p, plan.days));
      const r = here.length ? here : all.filter((x) => x.days === Math.max(...all.map((y) => y.days)));
      if (!r.length) return `${SITES[p]?.name || p} not searched yet`;
      const n = r.reduce((t, x) => t + x.found, 0);
      // "no results" (the platform's own page said so, not 0 on-topic): shorter words may help there
      const none = !n && r.every((x) => x.none) ? ' (no results at all: try fewer, shorter words there)' : '';
      return `${SITES[p]?.name || p} ${n}${none}${r.length > 1 ? ` (${r.length} groups)` : ''}${here.length ? '' : ` (in ${r[0].days} days; not yet in ${platformDays(p, plan.days)})`}`;
    });
    return `  ${quoted(kw)}: ${per.join(', ')}`;
  });
}

/** The keywords a goal searches (with the area added to each when the user asked for that). */
const goalKeywords = (s, kws = s.keywords) => (s.areaSearch ? withArea(kws, s.area) : kws);
/** The search's first plan: round 1's searches, and the user's own keywords as the first pass. */
const firstPlan = (days, jobs, keywords) => ({ ...planAfter({ days, jobs: {} }, jobs, days), base: [...keywords], baseDoneAt: null });

// ----------------------------------------------------------- commands ----
// Login check that never mistakes a page in mid-navigation for "logged in".
const tabWall = (t) => (t && !t.isClosed() ? evalIn(t, pageWall).catch(() => 'unknown') : Promise.resolve('unknown'));

/** A person at a terminal: what to do when a search page asks for a login or shows a check. */
const ttyUi = {
  async wall(p, kind, page) {
    await setWindow(page, 'normal');
    const what = kind === 'login' ? 'wants you to log in' : 'is showing a security check';
    const a = (await ask(`${SITES[p].name} ${what}. Do it in the Social Lead Finder window and press Enter, or type s to skip ${SITES[p].name} this time: `)).toLowerCase();
    return a.startsWith('s') ? 'skip' : 'retry';
  },
};

const isConnected = (browser) => !!(browser.connected ?? browser.isConnected?.());

/**
 * page.goto that tries once more when the page swapped itself out mid-load (Chrome reports
 * "Navigating frame was detached" or "Execution context was destroyed"; the window is fine).
 */
async function gotoPage(page, url) {
  try { return await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }); } catch (e) {
    if (page.isClosed() || !/detached|context was destroyed|ERR_ABORTED/i.test(e.message)) throw e;
    await sleep(3000);
    return page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }
}

/** Where the page is: [page height, bottom of what is on screen]. */
const scrollState = (page) => evalIn(page, () => {
  const se = document.scrollingElement || document.documentElement;
  const box = se.scrollHeight <= se.clientHeight + 50 ? [...document.querySelectorAll('main, [role="main"]')].find((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY)) : null;
  return box ? [box.scrollHeight, box.scrollTop + box.clientHeight] : [document.documentElement.scrollHeight, window.scrollY + window.innerHeight];
}).catch(() => null);

export const TARGET_DEFAULT = 25;
export const TARGET_MAX = 500;
export const IDLE_DEFAULT = 10;
export const IDLE_MAX = 60;
// the lead goal: keep searching, round after round, until this many leads are kept
export const GOAL_MAX = 100;
export const HOURS_MAX = 24;
// with a lead goal, each round takes up to this many new posts per platform
export const GOAL_ROUND_POSTS = 25;
/** "wifi adapter" -> also "wifi adapter Leeds" (the first part of the area), when asked for. */
export const withArea = (keywords, area) => {
  const place = String(area || '').split(',')[0].trim();
  return place ? [...new Set([...keywords, ...keywords.filter((k) => !k.toLowerCase().includes(place.toLowerCase())).map((k) => `${k} ${place}`)])] : keywords;
};
const goalOf = (n) => { const v = Number(n); return Number.isInteger(v) && v >= 1 && v <= GOAL_MAX ? v : 0; };
const hoursOf = (n, fb = 4) => { const v = Number(n); return v >= 1 && v <= HOURS_MAX ? v : fb; };
const clampInt = (v, lo, hi, fb) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(hi, Math.max(lo, n)) : fb; };
/** Results wanted per platform (1-500) and minutes without a new result before a platform stops (1-60). */
export const targetOf = (v, fb = TARGET_DEFAULT) => clampInt(v, 1, TARGET_MAX, fb);
export const idleOf = (v, fb = IDLE_DEFAULT) => clampInt(v, 1, IDLE_MAX, fb);
/**
 * Minutes without a new post before each platform stops (or, with a lead goal, the next one
 * starts), one number per platform. Facebook takes longest per search (and its groups' feeds are
 * read slowly), so it gets 20 unless the user says otherwise.
 */
export const IDLE_PLATFORM_DEFAULT = { facebook: 20 };
export function idleByOf(v, fb = IDLE_DEFAULT) {
  const o = v && typeof v === 'object' ? v : {};
  return Object.fromEntries(PLATFORMS.map((p) => [p, idleOf(o[p], IDLE_PLATFORM_DEFAULT[p] ?? idleOf(fb))]));
}

/**
 * The date window a platform is searched in. Quora's questions stay open for years and its search
 * finds almost nothing in a month, so Quora is searched over a year at least.
 */
export const QUORA_MIN_DAYS = 365;
export const platformDays = (p, days) => (p === 'quora' ? Math.max(QUORA_MIN_DAYS, days) : days);

// A search moves on early when scrolling further can't help (no time is saved by browsing faster,
// which platforms notice; the time saved is the scrolling through results that can't be leads):
// no results at all after two rounds of scrolling, or this many rounds in a row whose new results
// were all off-topic or too old (results come best match first). A group's feed, newest first,
// gets more rounds, and ends once two rounds in a row brought only posts older than the window.
export const DRY_ROUNDS = 3;
/** The least time a results page stays open, even when it is left early: about as long as a person takes to see it is empty and read a little. */
export const stayMs = (pace = PACES.normal) => Math.round(rand([pace.load[0] + 2 * pace.scroll[0] + pace.read[0], pace.load[1] + 2 * pace.scroll[1] + pace.read[1]]) * 1000);
/** How many times a run shows Facebook's tab again after it was hidden (see ON_SCREEN), before it leaves the window as the user put it. */
export const ON_SCREEN_RESTORES = 3;
export const FEED_DRY_ROUNDS = 6;
/**
 * Why a search should stop after one round of scrolling, or null to go on. `r`: {batch, seen (all
 * results so far), fresh (new, not from earlier rounds), added (new on-topic), old (fresh but too
 * old), bottom (the page has stopped growing)}; `st` is kept between rounds ({dry, oldRun}).
 */
export function earlyEnd(r, st, { feed = false } = {}) {
  if (!r.seen && r.bottom && r.batch >= 1) return 'no results';
  if (r.added) { st.dry = 0; st.oldRun = 0; return null; }
  if (r.fresh) st.dry = (st.dry || 0) + 1;
  st.oldRun = r.fresh && r.old >= r.fresh ? (st.oldRun || 0) + 1 : 0;
  if (feed && st.oldRun >= 2) return 'older posts only';
  if (st.dry >= (feed ? FEED_DRY_ROUNDS : DRY_ROUNDS)) return 'nothing on-topic';
  return null;
}

/**
 * One search: opens it, then keeps scrolling and reading until the platform has `need` posts,
 * nothing new has turned up for `idleMs`, or the results run out (or can't help any more:
 * earlyEnd). Returns why it stopped: 'enough' | 'idle' | 'end' | 'skip' (the page wanted a login
 * or check and the user skipped it). A Facebook group's feed (`j.feed`) reads its newest posts
 * instead of searching, and keeps the ones about any of the keywords.
 */
async function searchOne({ browser, page, j, days: windowDays, scrolls, pace, opts, ui, plat, need, idleMs, terms, saveNow }) {
  const days = platformDays(j.p, windowDays);
  const url = searchUrl(j.p, j.kw, days, { group: j.group, feed: isFeed(j), anyTime: !!j.anyTime });
  const cap = capture(page, CAPTURE[j.p]);
  j.result = { fresh: 0, off: 0 };
  try {
    await gotoPage(page, url);
    const opened = Date.now();
    await wait(pace.load);
    let wall = await wallOf(page);
    const hadWall = !!wall;
    while (wall && !opts['logged-in-only'] && ui?.wall) {
      if (await ui.wall(j.p, wall, page) !== 'retry') { wall = 'skip'; break; }
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      await wait(pace.load);
      plat.lastNew = Date.now(); // time spent on a login or a check is not "searching without results"
      wall = await wallOf(page);
    }
    if (hadWall) await windowFor(page, j.p, opts);
    // Facebook draws no posts in a hidden tab: the window was minimized (or another of its tabs
    // shown) meanwhile, so it is put back on screen, a few times a run at most, and the log says so
    if (!wall && ON_SCREEN.has(j.p) && !opts['no-minimize'] && !windowHeld() && await tabHidden(page)) {
      plat.restores = (plat.restores || 0) + 1;
      if (plat.restores <= ON_SCREEN_RESTORES) {
        console.log(minimizeMode ? `  ${SITES[j.p].name}'s tab was hidden (the window minimized, or another tab showing): it is shown again, since ${SITES[j.p].name} loads no posts in a hidden tab. Please leave the window open behind your other windows.`
          : `  ${SITES[j.p].name}'s tab was hidden (the window minimized, or another tab showing): it is put back out of sight, off the screen, since ${SITES[j.p].name} loads no posts in a hidden tab. Please do not minimize the window.`);
        await windowFor(page, j.p, opts); await wait(pace.load);
      } else {
        j.result.hidden = true; // not counted against the group (see groupYields)
        if (plat.restores === ON_SCREEN_RESTORES + 1) console.log(`  ${SITES[j.p].name}'s tab is hidden again: it is left as you put it, but ${SITES[j.p].name} shows no posts until the window is open with its search tab showing.`);
      }
    }
    // a group's own name (the feed's title): kept for the form, and a buy-and-sell group is left at once
    if (isFeed(j) && !wall) {
      const name = await evalIn(page, () => document.title.replace(/^\(\d+\+?\)\s*/, '').replace(/\s*[|·-]\s*Facebook\s*$/i, '').trim(), undefined, 5000).catch(() => '');
      if (name && !/^facebook$/i.test(name)) { j.result.groupName = decodeHtml(name); if (SALE.test(name)) { j.result.early = 'a buy-and-sell group'; return 'end'; } }
    }
    if (wall && (opts['logged-in-only'] || wall === 'skip')) {
      console.log(`  ${SITES[j.p].name} ${wall === 'login' ? 'asks for a login' : wall === 'check' ? 'shows a security check' : 'skipped'}: leaving it out of this run.`);
      return 'skip';
    }
    if (wall) {
      cap.stop();
      const saved = saveNow();
      await setWindow(page, 'normal');
      console.log(`\n${wall === 'login' ? 'LOGIN NEEDED' : 'CHECK NEEDED'}: ${SITES[j.p].name} ${wall === 'login' ? 'wants you to log in' : 'is showing a security check (for example a puzzle or "confirm it\'s you")'}.`);
      console.log(`The Social Lead Finder window shows it. Please ${wall === 'login' ? 'log in' : 'complete it'} yourself, then run the same command again: it continues where it stopped.`);
      console.log(`To leave ${SITES[j.p].name} out instead, run the same command with --skip ${j.p} (or --logged-in-only).`);
      if (saved.length) console.log(`Saved so far: ${saved.map((f) => path.basename(f)).join(', ')}`);
      browser.disconnect();
      process.exit(wall === 'login' ? EXIT_LOGIN : EXIT_CHECK);
    }
    let lastHeight = 0; let still = 0;
    const seenRaw = new Set(); const early = {};
    for (let batch = 0; batch < 200; batch++) {
      if (ui?.stopped?.() || ui?.skipped?.(j.p)) return ui?.stopped?.() ? 'stopped' : 'skip';
      await humanScroll(page, scrolls, pace);
      const midWall = await wallOf(page);
      if (midWall && ui?.wall && !opts['logged-in-only']) {
        if (await ui.wall(j.p, midWall, page) !== 'retry') return 'skip';
        plat.lastNew = Date.now();
        await windowFor(page, j.p, opts);
      } else if (midWall) return 'skip';
      let dom = await evalIn(page, EXTRACT[j.p]).catch(() => []);
      if (j.p === 'linkedin') dom = linkedInLinks(dom, cap.items);
      const data = PAGE_DATA[j.p] ? PAGE_DATA[j.p][1](await evalIn(page, PAGE_DATA[j.p][0]).catch(() => [])) : [];
      let added = 0; let fresh = 0; let old = 0; let useful = 0;
      for (const raw of mergeItems([...cap.items, ...data, ...dom])) {
        if (plat.found.size >= plat.target) break; // exactly the number wanted, no more
        if (seenRaw.has(raw.url)) continue;
        seenRaw.add(raw.url);
        if (plat.found.has(raw.url) || plat.dup?.has(raw.url)) { j.result.already = (j.result.already || 0) + 1; continue; }
        if (plat.off.has(raw.url)) continue;
        // found in an earlier round
        if (plat.known && (plat.known.has(raw.url) || plat.known.has(normaliseUrl(raw.url)))) { j.result.already = (j.result.already || 0) + 1; continue; }
        fresh++;
        // older than the date window: not counted (Facebook's search has no date filter)
        const when = Date.parse(parseWhen(raw.postedAt) || '');
        if (when && Date.now() - when > days * 86400000) { plat.off.add(raw.url); plat.old.add(raw.url); j.result.old = (j.result.old || 0) + 1; old++; continue; }
        const it = tidyCounts({ ...raw, foundVia: isFeed(j) ? 'the group\'s newest posts' : j.kw, ...(j.group ? { groupUrl: j.group } : {}) });
        if (!onTopic(it, terms, { loose: !!opts?.['review-first'] })) { plat.off.add(raw.url); j.result.off++; continue; }
        // the same question under another address (Quora keeps copies): once
        const tk = sameText(it.text);
        if (tk && (plat.texts ||= new Set()).has(tk)) { (plat.dup ||= new Set()).add(raw.url); continue; }
        // without a date (Quora's search with no date filter): a question naming a year long past, or
        // something long out of date (Windows 7, an Xbox 360), is an old one
        if (j.p === 'quora' && !when && oldQuestion(it.text)) { plat.off.add(raw.url); plat.old.add(raw.url); j.result.old = (j.result.old || 0) + 1; old++; continue; }
        if (j.anyTime) it.anyDate = true;
        if (tk) plat.texts.add(tk);
        plat.found.set(raw.url, it); added++;
        // a tip, tutorial or advert is kept for the check, but it is no new find: the platform does
        // not keep searching for those (live test 15: a Facebook search took 5 minutes for 12 tutorials)
        if (nobodyAsks(it.text, j.p)) j.result.junk = (j.result.junk || 0) + 1; else useful++;
      }
      if (added) { j.result.fresh += added; plat.onNew(); }
      if (useful) plat.lastNew = Date.now();
      if (plat.found.size >= need) return 'enough';
      if (Date.now() - plat.lastNew >= idleMs && (plat.dry || 0) >= (plat.minDry || 0)) return 'idle';
      if (seenRaw.size >= SEARCH_MAX_SEEN || Date.now() - opened >= SEARCH_MAX_MIN * 60000) { j.result.early = SEARCH_CAP_SAID; return 'end'; }
      // the bottom of the results: the page stopped growing and nothing new came in, twice
      const s = await scrollState(page);
      const bottom = !!s && s[1] >= s[0] - 300 && s[0] === lastHeight;
      if (bottom && !added) { if (++still >= 2) return 'end'; } else still = 0;
      lastHeight = s ? s[0] : lastHeight;
      // only posts where someone may ask keep it scrolling (tips and adverts do not)
      const stop = earlyEnd({ batch, seen: seenRaw.size, fresh, added: useful, old, bottom: bottom || (!!s && s[1] >= s[0] - 300 && batch >= 1) }, early, { feed: isFeed(j) });
      if (stop) {
        j.result.early = stop;
        // a page left at once (an empty search) is not read faster than a person would: it stays
        // open a little while, so page loads don't come quicker than usual (Quora showed its
        // security check right after an empty search left early in live test 11)
        const left = stayMs(pace) - (Date.now() - opened);
        if (left > 0) await sleep(left);
        return 'end';
      }
    }
    return 'end';
  } catch (e) {
    // only a really closed window ends the run; a closed tab gets a new one (runJobs)
    if (!isConnected(browser)) throw new Error('The Social Lead Finder window was closed. Run the command again to reopen it and continue.');
    if (page.isClosed()) return 'tab-closed';
    console.warn(`  ${quoted(j.kw)}: failed (${e.message.split('\n')[0]}); moving on`);
    return 'end';
  } finally { cap.stop(); }
}

export { ASKS };

/** Whether Quora answers can be leads (the form's "Count Quora answers as leads"; on by default). */
export const quoraAnswersCount = (cfg = {}) => cfg.lastSearch?.quoraAnswers !== false;
const plainText = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/**
 * A Quora answer's own text, or null when it answers another question. Under a question Quora also
 * shows answers to related questions, each starting with that question ("Q: ..." or a long question
 * line); those are about something else. An answer that starts with this post's own question keeps
 * the rest.
 */
export function quoraAnswerOf(question, text) {
  const t = String(text || '').trim();
  const m = t.match(/^(Q:\s*)?([^\n]{8,500}\?)[ \t]*\n+([\s\S]+)$/);
  if (!m) return /^Q:/.test(t) ? null : t;
  const q = plainText(question); const head = plainText(m[2]);
  if (q && (head === q || q.startsWith(head) || head.startsWith(q))) return m[3].trim();
  return m[1] || head.length > 40 ? null : t; // a short question to start with is the answer's own
}

/**
 * The comments of one post that could be leads: the commenter asks for something, the comment is
 * about the topic on its own (or is a short ask under the post, like "how much was it?"), and it
 * scores like ranking does (rank.js scoreItem, the post as context), so the post author's own
 * replies, businesses and plain chatter drop out.
 */
export function commentLeads(platform, post, comments, cfg, now = Date.now()) {
  // Quora's "comments" are its answers: leads only when the user wants them (the form's option, on
  // unless they turned it off), and only the answers to this question (see quoraAnswerOf)
  if (platform === 'quora' && !quoraAnswersCount(cfg)) return [];
  const minScore = Number(cfg.minScore ?? 4);
  const terms = [...(cfg.keywords || []), ...(cfg.offerings || [])];
  return comments.map((c) => {
    const text = platform === 'quora' ? quoraAnswerOf(post.text, c.text) : String(c.text || '');
    if (text === null) return null;
    // a Quora answer is a lead only when its writer asks something or has the same need themselves;
    // most answers give advice (not buyers), and some are sellers' adverts written as answers
    if (platform === 'quora' && !quoraAnswerLead(text)) return null;
    const asks = asksFor(text); const keen = showsInterest(text);
    const topical = keywordHits(text, terms).length > 0;
    // the commenter wants something: asks, likes it, has the same need or means to buy one. A comment
    // that is only about the topic is talk, not a lead (live test 15: replies arguing about a VR
    // headset's dongle, and others recommending an adapter, came through as leads)
    // (liking it counts in a short comment, "Love this, where to get?"; a long one that likes a product recommends it)
    const plain = text.replace(/[‘’]/g, "'");
    const wants = asks || (keen && text.length <= 80) || OWN_NEED.test(plain) || MEANS_TO_BUY.test(plain);
    // a long comment (a Quora answer, a story) must be about the topic itself, not only its post
    if (!wants || !(topical || text.length <= 280)) return null;
    const item = { platform, kind: 'comment', text, author: c.author || null, parentText: String(post.text || ''), parentAuthor: post.author || null,
      comments: typeof c.comments === 'number' ? c.comments : null, postedAt: parseWhen(c.postedAt, now) };
    const s = scoreItem(item, { ...cfg, keywords: cfg.keywords || [], offerings: cfg.offerings || [] }, now);
    return s.excluded || s.score < minScore ? null : { ...c, text, score: s.score, reasons: s.reasons };
  }).filter(Boolean).sort((a, b) => b.score - a.score);
}

// a seller writing an answer: their company, shop or offer
const SELLER_ANSWER = /\b(?:we (?:offer|provide|sell|supply|stock|ship|deliver|have (?:a|the) (?:best|perfect|right))|our (?:store|shop|website|site|company|products?|team|range|brand)|contact us|visit (?:us|our)|check out our|order (?:from us|now|today)|use (?:my|our) (?:code|link)|affiliate link)\b/i;
// the answerer's own need: the same problem, or looking for one too
const OWN_NEED = /\b(?:i (?:also |too )?(?:have|had|got|get) (?:the )?same (?:problem|issue)|same (?:problem|issue) here|same here|me too|i(?:'m| am) (?:also |still )?(?:looking|searching) for|i(?:'m| am) (?:also )?having (?:the same|this|that)|i need (?:one|a|an|to find|help)|i(?:'d| would) like to know)\b/i;
// the commenter means to buy one ("I'm gonna get a better adapter", "I need to order one")
const MEANS_TO_BUY = /\b(?:i'?m (?:gonna|going to|planning to|about to)|i am (?:going to|planning to|about to)|i'?ll|i will|i (?:want|need|have|plan) to|i wanna) (?:get|buy|order|grab|purchase|pick up)\b/i;
/** Whether a Quora answer can be a lead (see commentLeads): it asks, or tells of the answerer's own need; never an advert. */
export const quoraAnswerLead = (text) => { const t = String(text || ''); return !looksLikeAd(t) && !SELLER_ANSWER.test(t) && (asksFor(t) || OWN_NEED.test(t)); };

/** The same comment text twice (an answer pasted under two questions, a spam reply): only the first is a lead. */
export function sameTextOnce(leads, seen = new Set()) {
  return leads.filter((l) => { const k = plainText(l.comment?.text ?? l.text).slice(0, 400); if (!k || seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * Whether a Quora question is older than the window: its answers' dates (the newest of them) say
 * so, or, when none has a date, it names a year at least two years back ("Windows 10 1903 (May
 * 2019)"). Quora's "past year" search goes by activity, not the question's date.
 */
export function quoraTooOld(post, answers = [], days = 365, now = Date.now()) {
  const dates = answers.map((a) => Date.parse(parseWhen(a.postedAt, now) || '')).filter((t) => t && t <= now + 86400000);
  if (dates.length) return Math.max(...dates) < now - days * 86400000;
  const years = [...String(post?.text || '').matchAll(/\b(19[89]\d|20\d\d)\b/g)].map((m) => Number(m[1]));
  return years.length > 0 && Math.max(...years) <= new Date(now).getUTCFullYear() - 2;
}

/** Facebook moves on after this many searches without a new post (and its idle minutes). */
export const FB_DRY_SEARCHES = 12;
/**
 * Every other platform after this many (live test 14: Reddit moved on after about 4 empty searches,
 * with an hour of its share left and 11 searches not done). A search whose results were all found
 * before does not count.
 */
export const MIN_DRY_SEARCHES = 6;
/** A reply put in its box is watched in its tab this long, this often, until it is seen posted (live test 18g). */
export const POSTED_WATCH_MIN = 20;
export const POSTED_WATCH_MS = 3000;
/**
 * One search reads at most this many results, or for this many minutes, then the next keyword gets
 * its turn: a results page that never ends (LinkedIn's, late 2026) kept growing for 25 minutes on one
 * keyword, 195 posts held in the page, until the computer ran low on memory (live test 18).
 */
export const SEARCH_MAX_SEEN = 150;
export const SEARCH_MAX_MIN = 12;
export const SEARCH_CAP_SAID = 'enough read for one search (the next keyword gets its turn)';
/** The end of a search's line in the log: why it stopped scrolling. */
export function earlySaid(r = {}) {
  if (!r.early) return '';
  if (r.early === 'no results') return '; no results';
  // the reason is about the last scrolls only: with posts kept it would read as if nothing was found
  if (r.fresh && r.early === 'nothing on-topic') return '; stopped scrolling: the last scrolls brought nothing new on-topic';
  if (r.fresh && r.early === 'older posts only') return '; stopped scrolling: the last scrolls brought only older posts';
  return `; moved on: ${r.early}`;
}
/**
 * With "look further back by itself": after at least 4 searches on a platform in this round, when
 * its results are nearly all older than the window (old ones at least 4 times the new ones, and 20
 * or more), the next step of the window for that platform alone (60, 120, 240 days, a year).
 */
export function platWiden({ widen, jobs = [], days, platform = null }) {
  if (widen !== 'auto' || platform === 'quora' || days >= WIDEN_SELF_MAX) return 0;
  const done = jobs.filter((j) => !j.anyTime);
  if (done.length < 4) return 0;
  const fresh = done.reduce((t, j) => t + (j.fresh || 0), 0); const old = done.reduce((t, j) => t + (j.old || 0), 0);
  if (old < 20 || old < 4 * Math.max(1, fresh)) return 0;
  // still finding new posts at a useful rate (one a search or more, over the last 4): no need (live
  // test 14: TikTok went on to 240 days while finding 2 new posts a search at 120)
  const last = done.slice(-4).reduce((t, j) => t + (j.fresh || 0), 0);
  if (last >= 4) return 0;
  return [60, 120].find((d) => d > days) || 0;
}
/**
 * "By itself" looks back this far at most: older posts rarely get a reply noticed (an 8-month-old
 * video). Further only when the user allows it on the form (a wider date window of the round).
 */
export const WIDEN_SELF_MAX = 120;
/** A post's text for spotting copies of the same post: lower case, letters and digits only. */
export const sameText = (t) => { const s = String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return s.length >= 20 ? s.slice(0, 200) : ''; };
// things long out of date: a question about them is an old one
const OUTDATED = /\b(windows\s*(?:xp|vista|7|8(?:\.1)?)|xbox\s*360|ps\s?3|playstation\s*3|ipod|iphone\s*[3-8]s?|galaxy\s*s[2-9]\b|android\s*[2-7](?:\.\d)?|bluetooth\s*[1-3](?:\.\d)?\b|802\.11\s*[bg]\b|wireless[- ]g\b|internet explorer|windows phone|blackberry|nokia lumia)\b/i;
/** A question with no date that is surely old: it names a year two or more years back, or something long out of date. */
export function oldQuestion(text, now = Date.now()) {
  const years = [...String(text || '').matchAll(/\b(19[89]\d|20\d\d)\b/g)].map((m) => Number(m[1]));
  if (years.length && Math.max(...years) <= new Date(now).getUTCFullYear() - 2) return true;
  return OUTDATED.test(String(text || ''));
}

/** Comments read per platform each round, at most: the busiest posts first; the rest wait for the next round. */
export const COMMENTS_PER_ROUND = 15;
/** With a lead goal, searching stops at least this long before the time limit, so the comments of what was found get read. */
export const COMMENT_RESERVE_MS = 12 * 60000;
const mid = ([a, b]) => (a + b) / 2;
/** About how long reading one post's comments takes at this pace (the page, three scrolls, the gap). */
export const commentPostMs = (pace) => Math.round((mid(pace.between) / 3 + mid(pace.load) + 3 * (mid(pace.scroll) + pace.readChance * mid(pace.read)) + 20) * 1000);
/**
 * With a time limit, each platform gets an equal share of the time left (the platforms still to
 * come included), so one that keeps finding posts (Quora) does not take the whole round. Its
 * searching stops early enough to read the comments of what it found within its share: `need`
 * is that reading time. Returns when searching stops (ms), or 0 without a time limit.
 */
export function shareEnd({ deadline, now = Date.now(), platformsLeft = 1 }) {
  if (!deadline) return 0;
  return now + Math.max(0, deadline - now) / Math.max(1, platformsLeft);
}
const replies = (x) => (typeof x.comments === 'number' ? x.comments : x.comments == null ? 1 : Number(tidyCounts(x).comments) || 1);
/**
 * The posts whose comments are worth reading, the busiest first; a question found without the date
 * filter (Quora) before the others, as its answers' dates tell whether it is old (live test 15: 9 of
 * 15 read were years old and left out; 29 with no known date were never read and counted as leads).
 */
export const commentOrder = (posts) => posts.filter((x) => x.comments !== 0).sort((a, b) => (!!b.anyDate - !!a.anyDate) || replies(b) - replies(a));

/**
 * Reads the comments (Quora: the answers) of each found post on its own page, slowly. Posts known to
 * have no replies are skipped. Stops for this platform if a page asks for a login or a check.
 * Returns {page, read: [{post, comments}]} (page: a new tab if the old one was closed).
 */
/** How many times a post's "Load more comments" is pressed while its comments are read (LinkedIn: about 4 show at first). */
export const MORE_COMMENTS_CLICKS = { linkedin: 2 };
/** In the page: presses the post's "Load more comments" (or "Show previous comments") button; false when there is none. */
export function clickMoreComments() {
  const b = [...document.querySelectorAll('button')].find((e) => e.offsetParent && /^(load|show|see|view)\s+(more|previous)\s+comments?$/i.test(String(e.innerText || e.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()));
  if (!b) return false;
  b.scrollIntoView({ block: 'center' }); b.click();
  return true;
}
export async function readComments({ browser, page, p, posts, pace, opts, ui, onEach }) {
  const read = [];
  const todo = posts.filter((x) => x.comments !== 0);
  const gap = [pace.between[0] / 3, pace.between[1] / 3];
  const onScreen = ON_SCREEN_COMMENTS.has(p) && !opts['no-minimize'];
  // Reddit: its old design first, which works with the window minimized; on screen only for a post
  // that shows nothing there (see readOldReddit)
  let shown = false;
  const showWindow = async () => {
    if (shown || !onScreen) return;
    shown = true;
    await commentsWindow(page, p, opts);
    if (!ON_SCREEN.has(p)) { console.log(`  (${COMMENTS_ON_SCREEN_NOTE(SITES[p].name)})`); ui?.note?.(COMMENTS_ON_SCREEN_NOTE(SITES[p].name)); }
  };
  if (todo.length && p !== 'reddit') await showWindow();
  let restores = 0;
  const own = (post) => String(post.text || '').trim();
  for (const [i, post] of todo.entries()) {
    if (ui?.stopped?.() || ui?.skipped?.(p)) break;
    if (i) await pause(gap, ui);
    if (p === 'reddit' && !opts['reddit-new']) {
      const old = await readOldReddit(page, post, pace).catch(() => null);
      if (old && !old.wall && (old.comments.length || !(post.comments > 0))) {
        if (old.body && !own(post).includes(old.body.slice(0, 60))) post.text = `${post.text || ''}\n\n${old.body}`.trim().slice(0, 3000);
        post.bodyRead = true;
        const seen = new Set();
        read.push({ post, comments: old.comments.filter((c) => c.text.trim() !== own(post) && !seen.has(c.text) && seen.add(c.text)) });
        onEach?.(read.length, todo.length);
        continue;
      }
      // nothing there (or a login): the new design, which needs the window on screen
      await showWindow();
    }
    const cap = capture(page, CAPTURE_COMMENTS[p]);
    try {
      await gotoPage(page, post.url);
      await wait(pace.load);
      let wall = await wallOf(page);
      if (wall && ui?.wall && !opts['logged-in-only']) {
        if (await ui.wall(p, wall, page) === 'retry') {
          await gotoPage(page, post.url); await wait(pace.load); wall = await wallOf(page);
          await windowFor(page, p, opts);
        }
      }
      if (wall) { console.log(`  ${SITES[p].name} ${wall === 'login' ? 'asks for a login' : 'shows a security check'} on a post page; its comments are skipped this time.`); break; }
      // the window was minimized meanwhile: shown again (a few times a run), as the page draws nothing hidden
      // (Facebook only: Reddit is read in its old design, which works minimized; a window the user
      // minimizes during Reddit's fallback stays minimized: bringing it back put it over their work in live test 15)
      if (onScreen && ON_SCREEN.has(p) && !windowHeld() && await tabHidden(page) && ++restores <= ON_SCREEN_RESTORES) {
        console.log(`  ${SITES[p].name}'s tab was hidden (the window minimized, or another tab showing): it is ${minimizeMode ? 'shown again' : 'put back out of sight, off the screen'}, since ${SITES[p].name} shows no comments in a hidden tab. Please do not minimize the window.`);
        await commentsWindow(page, p, opts); await wait(pace.load);
      }
      await openComments(page, p);
      await scrollComments(page, p, 3, pace);
      // LinkedIn shows a few comments, then a "Load more comments" button: pressed a couple of times to
      // read further (it only shows more of the page, like scrolling; nothing is sent)
      if (MORE_COMMENTS_CLICKS[p]) for (let k = 0; k < MORE_COMMENTS_CLICKS[p]; k++) { if (!await evalIn(page, clickMoreComments).catch(() => false)) break; await wait([1.5, 3]); }
      const dom = READ_COMMENTS[p] ? await evalIn(page, READ_COMMENTS[p]).catch(() => []) : [];
      // on X, the post it replies to shows above it: a reply is never older than the post
      const xAt = p === 'x' ? Date.parse(post.postedAt) : NaN;
      const fromDom = p === 'x' ? dom.filter((t) => !(xAt && Date.parse(t.postedAt) < xAt)).map((t) => ({ id: t.url.split('/').pop(), url: t.url, text: t.text, author: t.author, postedAt: t.postedAt, comments: t.comments })) : dom;
      const seen = new Set();
      const own = String(post.text || '').trim();
      const comments = [...cap.items, ...fromDom]
        .filter((c) => c?.text && c.text.trim() !== own && c.url !== post.url && !seen.has(c.text) && seen.add(c.text))
        .map((c) => ({ ...c, comments: tidyCounts(c).comments }));
      // "hidden" only where a hidden tab is the reason (TikTok's panel is read minimized on purpose)
      const empty = !comments.length && post.comments !== 0 ? (onScreen && await tabHidden(page) ? 'hidden' : COMMENT_PANEL[p] ? await evalIn(page, emptyCommentsReason, COMMENT_PANEL[p]).catch(() => 'unknown') : null) : null;
      // a Reddit search gives only the post's title: its own text is read here, for the check and the replies
      if (p === 'reddit') {
        const body = await evalIn(page, redditPostBody).catch(() => '');
        if (body && !String(post.text || '').includes(body.slice(0, 60))) post.text = `${post.text || ''}\n\n${body}`.trim().slice(0, 3000);
        if (body || comments.length) post.bodyRead = true;
      }
      read.push(empty ? { post, comments, empty } : { post, comments });
    } catch (e) {
      if (!isConnected(browser)) throw new Error('The Social Lead Finder window was closed. Run the command again to reopen it and continue.');
      if (page.isClosed()) { if (ui?.stopped?.()) break; page = await browser.newPage(); await windowFor(page, p, opts); }
      console.warn(`  comments of ${post.url}: failed (${e.message.split('\n')[0]}); moving on`);
    } finally { cap.stop(); }
    onEach?.(read.length, todo.length);
  }
  return { page, read, todo: todo.length };
}

/** The log's note on posts with replies whose comments did not show, e.g. "; 5 showed none (TikTok asked to log in to see them)". */
export function emptyNote(p, read) {
  const e = read.filter((x) => x.empty);
  if (!e.length) return '';
  const by = (w) => e.filter((x) => x.empty === w).length;
  const why = by('login') ? `${SITES[p].name} asked to log in to see them${by('login') < e.length ? ` on ${by('login')}` : ''}; logging in to ${SITES[p].name} usually shows them`
    : by('hidden') ? `the window was minimized or its tab hidden${by('hidden') < e.length ? ` on ${by('hidden')}` : ''}; ${SITES[p].name} shows comments only while the window is on screen`
    : by('button') ? 'the comments panel did not open' : by('panel') ? 'the comments panel stayed empty' : 'no comments on the page';
  return `; ${e.length} post${e.length === 1 ? '' : 's'} with replies showed none (${why})`;
}

/**
 * Runs the searches in `page`, slowly, one platform at a time. Each platform keeps searching until
 * it has `target` new on-topic posts (off-topic ones are dropped), or `idleMin` minutes pass without
 * a new one (then that platform stops), or its searches run out of results. The keywords share the
 * target: each gets an equal part of what is still missing, and what one can't find passes to the next.
 * `ui` (optional) is told the progress and asked what to do when a page wants a login or shows a
 * check: 'retry' (the user sorted it out) or 'skip'. Without a ui it skips that platform
 * (--logged-in-only) or stops with exit 3/4.
 */
export async function runJobs({ browser, page, jobs, days: daysIn, scrolls, pace, opts, done, sweepId, skipped, ui = null, target = TARGET_DEFAULT, idleMin = IDLE_DEFAULT, idleBy = null, terms = [], withComments = false, cfg = {}, known = null, deadline = 0, platformOrder = null, unread = [] }) {
  // the date window can be a function: the user may allow a wider one while the round runs
  const daysNow = () => (typeof daysIn === 'function' ? daysIn() : daysIn);
  let days = daysNow();
  const idleFor = (p) => idleOf(idleBy?.[p], idleMin);
  // a time limit (the lead goal's hours) stops the search like the Stop button, and says so
  const timeUp = () => !!deadline && Date.now() > deadline;
  const userUi = ui;
  const userStopped = () => !!userUi?.stopped?.();
  ui = { ...(userUi || {}), stopped: () => userStopped() || timeUp() };
  const skipNow = new Set(skipped);
  const inJobs = [...new Set(jobs.map((j) => j.p))];
  const order = platformOrder ? [...platformOrder.filter((p) => inJobs.includes(p)), ...inJobs.filter((p) => !platformOrder.includes(p))] : inJobs;
  // target 0: no number per platform (a lead goal): each platform until nothing new for idleMin
  const cap = target > 0 ? target : Infinity;
  // Facebook moves on only after FB_DRY_SEARCHES searches without a new post as well as its minutes:
  // its searches are slow, and a few empty ones say little (live test 13: 6 searches in 20 minutes)
  const plats = Object.fromEntries(order.map((p) => [p, { found: new Map(), off: new Set(), old: new Set(), known, lastNew: 0, onNew: () => {}, status: 'waiting', target: cap, searches: 0,
    dry: 0, minDry: p === 'facebook' ? FB_DRY_SEARCHES : MIN_DRY_SEARCHES, days: null }]));
  const jobsDone = [];
  const saved = []; let current = null;
  const progress = () => Object.fromEntries(order.map((p) => [p, { found: plats[p].found.size, offTopic: plats[p].off.size - plats[p].old.size, tooOld: plats[p].old.size, status: plats[p].status,
    searches: plats[p].searches, of: jobs.filter((j) => j.p === p).length, days: platformDays(p, days), idle: idleFor(p),
    commentsRead: plats[p].commentsRead || 0, commentsTodo: plats[p].commentsTodo || 0, leads: plats[p].leads?.length || 0 }]));
  const tell = () => ui?.progress?.({ target: cap === Infinity ? 0 : cap, idleMinutes: idleMin, current, platforms: progress() });
  const saveP = (p) => {
    const items = [...plats[p].found.values()];
    if (!items.length) return;
    const data = { source: 'collect-browser', platform: p, collectedAt: new Date().toISOString(), days, target, items };
    // written after every search and rewritten as it grows: a run stopped half way (low memory, live
    // test 18) keeps what it found
    if (plats[p].savedFile) { try { fs.writeFileSync(plats[p].savedFile, JSON.stringify(data, null, 2)); } catch { /* kept as it was */ } return; }
    plats[p].savedFile = saveRaw(`${p}-browser`, data);
    saved.push(plats[p].savedFile);
  };
  const markDone = (j) => { if (!done) return; done.add(jobKey(j)); writeJson(PROGRESS, { sweep: sweepId, done: [...done] }); };
  const lines = [];
  // near the time limit (a lead goal, with comments) searching stops, so the time left goes to the
  // comments of what was found: the people asking are often there (TikTok's results are mostly
  // sellers' adverts with buyers in the comments), and the next platforms are left for next time
  let reserved = false;
  // the reading time of the comments still to read on this platform: measured on this run once some
  // were read, else from the pace (doubled: pages with many answers take longer)
  const took = { ms: 0, n: 0 };
  const perPost = () => (took.n ? Math.max(commentPostMs(pace), took.ms / took.n) : 1.3 * commentPostMs(pace));
  const toRead = (plat, before) => Math.min(COMMENTS_PER_ROUND, commentOrder([...plat.found.values(), ...before]).length);
  const readMs = (plat, before) => (withComments ? perPost() * toRead(plat, before) : 0);
  let shareUntil = 0; let lastShare = false;
  const reserveHit = (plat, before) => !!deadline && withComments && toRead(plat, before) > 0
    && Date.now() > Math.min(deadline - Math.max(COMMENT_RESERVE_MS, readMs(plat, before)), shareUntil ? shareUntil - readMs(plat, before) : Infinity);
  const shareHit = () => !!shareUntil && !lastShare && Date.now() > shareUntil;
  const commentsDone = new Set(); const minutes = {};
  for (const [n, p] of order.entries()) {
    const plat = plats[p];
    const idleM = idleFor(p); const idleMs = idleM * 60000;
    const pj = jobs.filter((j) => j.p === p);
    if (ui?.stopped?.()) { if (timeUp() && !userStopped()) lines.push(`${SITES[p].name}: not searched (the time limit was reached)`); continue; }
    if (reserved) { lines.push(`${SITES[p].name}: not searched (the time limit is near: the time left went to reading comments)`); continue; }
    const startedAt = Date.now();
    if (skipNow.has(p) || ui?.skipped?.(p)) { if (!skipNow.has(p)) { skipNow.add(p); skipped.push(p); } plat.status = 'skipped'; tell(); continue; }
    if (n) await pause(pace.platform, ui);
    // its share of the time left (with a time limit): the platforms still to come get theirs
    const left = order.slice(n).filter((q) => !skipNow.has(q) && !ui?.skipped?.(q)).length;
    shareUntil = shareEnd({ deadline, platformsLeft: left }); lastShare = left <= 1;
    const before = (unread || []).filter((x) => x.platform === p && x.url && !plat.found.has(x.url));
    plat.status = 'searching'; plat.lastNew = Date.now(); plat.onNew = tell;
    console.log(cap === Infinity ? `${SITES[p].name}: ${pj.length} search${pj.length === 1 ? '' : 'es'} to do; moves on to the next platform after ${idleM} minute${idleM === 1 ? '' : 's'} without a new post:`
      : `${SITES[p].name}: looking for ${target} posts (stops after ${idleM} minute${idleM === 1 ? '' : 's'} without a new one):`);
    if (shareUntil && !lastShare) console.log(`  (its share of the time left: about ${Math.round((shareUntil - Date.now()) / 60000)} minutes, comments included; the next platform${left > 2 ? 's get' : ' gets'} the rest)`);
    if (platformDays(p, days) > days) console.log(`  (${SITES[p].name}: questions from the last ${platformDays(p, days)} days: its search finds almost nothing in ${days} days)`);
    await windowFor(page, p, opts);
    if (ON_SCREEN.has(p) && !opts['no-minimize']) { console.log(`  (${onScreenNote(SITES[p].name)})`); ui?.note?.(onScreenNote(SITES[p].name)); }
    // the form's own step for this platform (joining the new Facebook groups), with the window as this platform needs it
    if (ui?.beforePlatform) await ui.beforePlatform(p, page).catch((e) => console.warn(`  ${SITES[p].name}: ${e.message.split('\n')[0]}`));
    await page.goto(SITES[p].home, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await wait(pace.load);
    let why = 'end';
    // a verification check can hide the results for a while: once the user has completed it, the
    // keywords that found nothing before it are searched again (once)
    const queue = [...pj]; let cleared = false;
    const platUi = ui.wall ? { ...ui, wall: async (...a) => { const r = await ui.wall(...a); if (r === 'retry') cleared = true; return r; } } : ui;
    for (let k = 0; k < queue.length; k++) {
      const j = queue[k];
      if (ui?.stopped?.()) { why = 'stopped'; break; }
      // a group that gave only tips, tutorials or adverts: its other searches are left out (see junkGroup)
      if (j.group && plat.groupFinds?.[j.group]?.left) continue;
      // Quora: once its search over a date range found nothing at all twice in a row, the rest are
      // searched without it at once (live test 16: 11 of 16 searches found nothing and ran twice, an hour)
      if (p === 'quora' && plat.datedDead >= 2 && !j.anyTime && !j.again && !isFeed(j)) { j.anyTime = true; j.direct = true; }
      // Quora's second try of a search that found nothing is part of that search: it is not cut off
      const counts = !j.anyTime || j.direct;
      if (counts && reserveHit(plat, before)) { why = lastShare ? 'reserve' : 'share'; break; }
      if (counts && shareHit()) { why = 'share'; break; }
      if (k) await pause(pace.between, ui);
      const was = days; days = daysNow();
      if (days !== was) console.log(`  from now on: posts from the last ${days} days (you allowed a wider date window)`);
      // a wider window of this platform's own (see platWiden): it overrides the round's
      const dNow = plat.days && plat.days > days ? plat.days : days;
      const need = cap === Infinity ? Infinity : plat.found.size + Math.ceil((cap - plat.found.size) / (queue.length - k));
      current = isFeed(j) ? `${SITES[p].name}: newest posts of a group` : `${SITES[p].name}: "${j.kw}"${j.group ? ' (group)' : ''}`; tell();
      const one = () => searchOne({ browser, page, j, days: dNow, scrolls, pace, opts, ui: platUi, plat, need, idleMs, terms, saveNow: () => { saveP(p); return saved; } });
      why = await one();
      // Stop closes the search tabs at once: no new tab, the search ends here
      if (why === 'tab-closed' && ui?.stopped?.()) why = 'stopped';
      if (why === 'tab-closed') {
        console.log('  the search tab was closed; opening a new one and trying again');
        page = await browser.newPage();
        await page.bringToFront().catch(() => {});
        await windowFor(page, p, opts);
        why = await one();
        if (why === 'tab-closed') why = 'end';
      }
      console.log(`  ${isFeed(j) ? 'newest posts' : quoted(j.kw)}${j.group ? ` in ${j.group}` : ''}${j.result.groupName ? ` (${j.result.groupName})` : ''}${j.anyTime ? ' (any date, most relevant first)' : ''}${j.again ? ' (again, after the check)' : ''}: ${j.result.fresh} post${j.result.fresh === 1 ? '' : 's'}${j.result.off || j.result.old ? ` (${[j.result.off ? `${j.result.off} off-topic` : '', j.result.old ? `${j.result.old} older than ${platformDays(j.p, dNow)} days` : ''].filter(Boolean).join(', ')} dropped)` : ''}${j.result.already ? `; ${j.result.already} already found` : ''}${earlySaid(j.result)}${j.result.hidden ? `; the tab was hidden, so ${SITES[p].name} showed no posts` : ''}`);
      if (cleared) {
        cleared = false;
        const again = queue.slice(0, k).filter((e) => !e.again && e.result?.fresh === 0 && !queue.some((q) => q.again && q.kw === e.kw && q.group === e.group))
          .map((e) => ({ ...e, again: true, result: null }));
        if (again.length) { queue.push(...again); console.log(`  the check may have hidden earlier results: the earlier searches that found nothing are searched again at the end: ${again.map((e) => `"${e.kw}"`).join(', ')}`); }
      }
      if (why === 'skip' || why === 'stopped') break;
      markDone(j); if (!j.anyTime || j.direct) plat.searches++;
      saveP(p);
      if (p === 'quora' && !j.anyTime && !isFeed(j)) plat.datedDead = j.result.early === 'no results' ? (plat.datedDead || 0) + 1 : 0;
      if (j.direct && plat.datedDead === 2 && !plat.saidDirect) { plat.saidDirect = true; console.log('  (Quora: its search over the date window found nothing twice in a row, so the rest are searched without it, most relevant first; old questions are left out later)'); }
      // a search whose results were all found before is not a dry one: the platform still has them (live test 14)
      // tips, tutorials and adverts are not new finds either
      const real = j.result.fresh - (j.result.junk || 0);
      if (!j.result.hidden) plat.dry = real ? 0 : j.result.already || j.result.fresh ? plat.dry : plat.dry + 1;
      if (j.group) {
        const g = (plat.groupFinds ||= {})[j.group] ||= { posts: 0, junk: 0 };
        g.posts += j.result.fresh; g.junk += j.result.junk || 0;
        g.searches = (g.searches || 0) + 1; g.old = (g.old || 0) + (j.result.old || 0);
        if (!g.left && oldGroup(g)) { g.left = true; console.log(`  ${j.result.groupName || j.group}: its ${g.searches} searches found only posts older than the date window (${g.old}), so its other searches are left out this time`); }
        if (!g.left && junkGroup(g)) { g.left = true; console.log(`  ${j.result.groupName || j.group}: its ${g.posts} posts so far are all tips, tutorials or adverts (nobody asks there), so its other searches are left out this time`); }
      }
      jobsDone.push({ key: jobKey(j), p, kw: j.kw, group: j.group || null, ...(isFeed(j) ? { feed: true } : {}), fresh: j.result.fresh, old: j.result.old || 0, why, days: dNow,
        ...(j.result.early ? { early: j.result.early } : {}), ...(j.result.hidden ? { hidden: true } : {}), ...(j.result.junk ? { junk: j.result.junk } : {}), ...(j.result.groupName ? { groupName: j.result.groupName } : {}), ...(j.anyTime ? { anyTime: true } : {}) });
      // Quora's question search over a date range often finds nothing at all, even for common
      // words: the same words are then searched once more without it (most relevant first), and
      // questions found that way whose answers are all older than the window are left out later
      if (p === 'quora' && j.result.early === 'no results' && !j.anyTime && !j.again && !isFeed(j)) queue.splice(k + 1, 0, { ...j, anyTime: true, result: null });
      // a group that turns out to be for buying and selling: its other searches are left out
      if (j.result.early === 'a buy-and-sell group') {
        let n = 0; for (let i = queue.length - 1; i > k; i--) if (queue[i].group === j.group) { queue.splice(i, 1); n++; }
        console.log(`  ${j.result.groupName}: a group for buying and selling (other sellers' adverts): left out${n ? `, with its ${n} other search${n === 1 ? '' : 'es'}` : ''}; it is taken out of the groups list on the next form`);
      }
      // "look further back by itself": a platform whose results are nearly all older than the window
      // gets a wider window of its own at once, for the rest of this round (TikTok, live test 13:
      // 2 posts kept, 68 older than 30 days)
      const wider = platWiden({ widen: opts?.widenAuto, jobs: jobsDone.filter((x) => x.p === p && x.days === dNow), days: dNow, platform: p });
      if (wider) { plat.days = wider; console.log(`  ${SITES[p].name}: almost everything it finds is older than ${dNow} days, so it looks back ${wider} days from now on (you chose "by itself")`); }
      if (plat.found.size >= cap) { why = 'enough'; break; }
      if (why === 'idle') break;
      why = 'end';
    }
    if (why === 'skip') {
      if (!skipNow.has(p)) { skipNow.add(p); skipped.push(p); }
      plat.status = 'skipped';
    } else {
      if (why === 'stopped' && timeUp() && !userStopped()) why = 'time';
      if (why === 'reserve') reserved = true;
      plat.status = { enough: 'target', idle: 'idle', stopped: 'stopped', time: 'time', reserve: 'reserve', share: 'share' }[why] || 'end';
      const mins = `${idleM} minute${idleM === 1 ? '' : 's'}`;
      const said = { target: `reached ${target}`, idle: cap === Infinity ? `moved on after ${mins} without a new post` : `stopped: no new post for ${mins}`,
        end: plat.searches >= pj.length ? 'all its searches done' : 'no more results', stopped: 'stopped by you', time: 'stopped: the time limit was reached',
        reserve: `stopped searching ${Math.max(1, Math.round((deadline - Date.now()) / 60000))} minutes before the time limit, to read the comments of what it found`,
        share: 'moved on: its share of the time is used (the rest is left for its comments and the next platforms)' }[plat.status];
      const offN = plat.off.size - plat.old.size;
      const n = plat.found.size;
      lines.push(`${SITES[p].name}: ${cap === Infinity ? `${n} new post${n === 1 ? '' : 's'}` : `${n} of ${target} posts`} from ${plat.searches} of ${pj.length} search${pj.length === 1 ? '' : 'es'}; ${said}`
        + `${offN ? `; ${offN} off-topic left out` : ''}${plat.old.size ? `; ${plat.old.size} older than ${plat.days && plat.days > platformDays(p, days) ? `its date window (${platformDays(p, days)} to ${plat.days} days)` : `${platformDays(p, days)} days`} left out` : ''}`);
      console.log(`  ${lines.at(-1)}`);
    }
    saveP(p);
    tell();
    // then the comments of each post found: people asking there are leads too
    // posts of earlier rounds whose comments were not read yet (the time ran out, or more than a round reads)
    const earlier = before.filter((x) => !plat.found.has(x.url));
    if (withComments && !['skipped', 'stopped', 'time'].includes(plat.status) && (plat.found.size || earlier.length) && !ui?.stopped?.()) {
      const after = plat.status;
      plat.status = 'comments'; current = `${SITES[p].name}: reading comments`; tell();
      // the busiest posts first (most replies), up to COMMENTS_PER_ROUND a round; the rest next round
      const all = commentOrder([...plat.found.values(), ...earlier]);
      const todo = all.slice(0, COMMENTS_PER_ROUND);
      const withReplies = todo.length;
      plat.commentsRead = 0; plat.commentsTodo = withReplies; tell(); // the form shows "0 of N" at once, not 0/0
      const each = Math.max(1, Math.round(perPost() / 60000 * 2) / 2);
      if (withReplies) console.log(`  ${SITES[p].name}: reading the comments of ${withReplies} post${withReplies === 1 ? '' : 's'} with replies, the busiest first${earlier.length ? ` (${Math.min(earlier.length, withReplies)} from earlier rounds)` : ''}${all.length > todo.length ? `; ${all.length - todo.length} more next round` : ''} (about ${each} minute${each === 1 ? '' : 's'} each)...`);
      await pause([pace.between[0] / 3, pace.between[1] / 3], ui);
      // within its share (a few minutes over at most): the rest are read next round
      const until = shareUntil && !lastShare ? shareUntil + 3 * 60000 : 0;
      const cUi = until ? { ...ui, stopped: () => ui.stopped() || Date.now() > until } : ui;
      const t0 = Date.now();
      const r = await readComments({ browser, page, p, posts: todo, pace, opts, ui: cUi,
        onEach: (n, of) => { plat.commentsRead = n; plat.commentsTodo = of; tell(); } });
      if (r.read.length) { took.ms += Date.now() - t0; took.n += r.read.length; }
      page = r.page;
      for (const x of r.read) commentsDone.add(x.post.url);
      // a Quora question whose answers are all older than the window (or that names a year long
      // past and has none dated) is an old question: Quora's "past year" is about its activity
      if (p === 'quora') {
        for (const x of r.read) {
          if (x.comments.some((a) => a.postedAt)) delete x.post.anyDate; // its answers' dates are known now
          if (!plat.found.has(x.post.url) || !quoraTooOld(x.post, x.comments, platformDays(p, days))) continue;
          plat.found.delete(x.post.url); plat.off.add(x.post.url); plat.old.add(x.post.url); x.old = true;
        }
        const nOld = r.read.filter((x) => x.old).length;
        if (nOld) console.log(`  ${SITES[p].name}: ${nOld} question${nOld === 1 ? '' : 's'} left out as older than ${platformDays(p, days)} days (by the dates of ${nOld === 1 ? 'its' : 'their'} answers)`);
      }
      plat.comments = r.read.filter((x) => !x.old);
      plat.leads = sameTextOnce(plat.comments.flatMap(({ post, comments }) => commentLeads(p, post, comments, cfg).map((c) => ({ platform: p, post, comment: c }))));
      if (r.read.length) {
        saved.push(saveRaw(`${p}-comments-browser`, { source: 'collect-browser', platform: p, collectedAt: new Date().toISOString(),
          posts: r.read.map(({ post, comments, empty }) => ({ commentsOf: { url: post.url, text: String(post.text || '').slice(0, 600), author: post.author || null }, response: { comments }, ...(empty ? { empty } : {}) })) }));
      }
      const n = r.read.reduce((t, x) => t + x.comments.length, 0);
      const said = `${SITES[p].name}: comments read on ${r.read.length} of ${r.todo} post${r.todo === 1 ? "" : "s"} with replies: ${n} comment${n === 1 ? "" : "s"}, ${plat.leads.length} potential lead${plat.leads.length === 1 ? '' : 's'}${emptyNote(p, r.read)}`;
      lines.push(said); console.log(`  ${said}`);
      plat.status = ui?.stopped?.() ? 'stopped' : after;
      tell();
    }
    minutes[p] = Math.round((Date.now() - startedAt) / 6000) / 10;
  }
  current = null; tell();
  const searched = order.filter((p) => !skipNow.has(p) && plats[p].status !== 'waiting');
  const total = searched.reduce((t, p) => t + plats[p].found.size, 0);
  return { total, saved, searched, lines, page, jobs: jobsDone, days: daysNow(), found: Object.fromEntries(searched.map((p) => [p, [...plats[p].found.values()]])),
    withComments, commentsDone: [...commentsDone], minutes,
    leads: searched.flatMap((p) => plats[p].leads || []), commentsRead: searched.reduce((t, p) => t + (plats[p].comments?.length || 0), 0),
    commentsFound: searched.reduce((t, p) => t + (plats[p].comments || []).reduce((n, x) => n + x.comments.length, 0), 0) };
}

function doneSet(opts) {
  const sweepId = readJson(path.join(DIR, 'questions.json'), {})?.sweep?.startedAt || 'manual';
  const prog = readJson(PROGRESS, {});
  return { sweepId, done: new Set(!opts.restart && prog.sweep === sweepId ? prog.done || [] : []) };
}
const jobKey = (j) => `${j.p}|${j.group || ''}|${j.kw}`;
/**
 * A Facebook group whose posts are all tips, tutorials or adverts (an admin's feed, a shop's group):
 * nobody asks there. After JUNK_GROUP_POSTS such posts and not one other, its other searches are left out
 * for the rest of the search (live test 15: two "help" groups gave 36 posts, every one a tutorial).
 */
export const JUNK_GROUP_POSTS = 6;
/** A group whose searches found only old posts (3 searches or more, 30 old posts or more, none new): left for this search. */
export const OLD_GROUP_SEARCHES = 3;
export const oldGroup = (g) => !!g && (g.searches || 0) >= OLD_GROUP_SEARCHES && !g.posts && (g.old || 0) >= 30;
export const junkGroup = (g) => !!g && g.posts >= JUNK_GROUP_POSTS && g.junk >= g.posts;

/**
 * The reply desk (desk.js) in the Social Lead Finder window, after a search: the "Search results"
 * and "Leads in comments" pages with checkboxes, then the "Reply desk" where the user writes,
 * or has Llama / their own AI agent fill in, a reply to each selected post or comment. Its button
 * puts the reply into the platform's own reply box in a tab of this window; the user posts it there
 * with the platform's own button. The search tab closes; the form tab stays.
 * Ends when the user closes the desk or the window: 'finished' | 'closed' | 'idle', or 'agent'
 * (with the user's own AI agent the desk stays open: DRAFTS NEEDED, and it takes leadfinder/drafts.json;
 * `report --drafts <file>` opens a closed desk on drafts).
 */
/** How long the desk waits for the AI agent's drafts before it says they are late (it still takes them later). */
export const DRAFTS_LATE_MS = 10 * 60000;
/**
 * The drafting progress bar's estimate: the AI agent reads the brief and sends every reply at once
 * (about a minute, then half a minute a reply); Llama on this computer takes about a minute a reply
 * until its own time is known.
 */
export const agentDraftMs = (n) => 60000 + 30000 * Math.max(1, n);
export const LLAMA_DRAFT_MS = 60000;
/** The selected replies that have drafts (or text) now, whichever batch they came in. */
export const filledIn = (desk) => desk.selected.filter((i) => desk.items[i] && ((desk.items[i].drafts || []).length || String(desk.items[i].text || '').trim())).length;

export async function runDesk({ browser, run, opts = {}, draftsFile = null }) {
  const s = loadSettings();
  const cfg = readConfig();
  const items = deskItems(run);
  const llamaOnly = agentIsLlama(opts);
  const desk = loadDesk(run, { ai: llamaOnly || cfg.replyAi === 'llama' ? 'llama' : 'agent', noHost: llamaOnly });
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const promptItem = (it) => ({ platform: it.platform, kind: it.kind, text: it.text, author: it.author, group: it.group, parentText: it.parentText, parentAuthor: it.parentAuthor, onSeller: !!it.onSeller });
  // one desk tab: the links at the top of the page switch between Search results, Leads in comments
  // and the Reply desk (two tabs ended up showing the same page in live test 13)
  let views = ['results'];
  if (draftsFile) {
    const rows = readJson(path.resolve(draftsFile), null);
    mergeDrafts(desk, rows, { clean: cleanReply, flags: (t, id) => flagReply(t, s, promptItem(items.get(id))) });
    desk.mode = 'agent';
    console.log(`Drafts from your AI agent: ${filledIn(desk)} of ${desk.selected.length} replies filled in.`);
    views = ['reply'];
  }
  const save = () => saveDesk(desk);
  save();

  let finish; const ended = new Promise((r) => { finish = r; });
  const deskStop = new AbortController();
  let replyTab = null; let looping = false; let lastSeen = Date.now();
  const llamaLoop = async () => {
    if (looping) return;
    looping = true;
    // the progress bar under the desk's notice: replies done of all, and Llama's time per reply so far
    const t0 = Date.now(); let doneHere = 0;
    try {
      for (;;) {
        if (desk.mode !== 'llama' || desk.llama?.status !== 'ready') break;
        // an item that mentions self-harm gets no automatic draft: the user answers it as a person, or not at all
        const todo = desk.selected.filter((i) => { const q = deskItem(desk, i); return q.status === 'todo' && !q.drafts.length && !q.failed && !items.get(i)?.care; });
        if (!todo.length) break;
        const id = todo[0]; const q = deskItem(desk, id);
        q.drafting = true;
        desk.progress = { by: 'llama', total: doneHere + todo.length, done: doneHere, startedAt: t0, itemStartedAt: Date.now(), perMs: doneHere ? Math.round((Date.now() - t0) / doneHere) : desk.llamaMs || LLAMA_DRAFT_MS };
        desk.drafting = `Llama is filling in the replies on this computer: ${todo.length} to go. You can start on the ready ones.`;
        try {
          q.drafts = await draftWithLlama(s, promptItem(items.get(id)));
          if (!q.text && q.drafts[0]) q.text = q.drafts[0].text;
          if (!q.drafts.length) q.failed = 'no text came back';
        } catch (e) {
          q.failed = e.message.split('\n')[0];
          if (/cannot reach|ECONNREFUSED|fetch failed|ECONNRESET/i.test(e.message)) desk.llama = await deskLlama(s);
        } finally { q.drafting = false; doneHere++; save(); }
      }
    } finally { looping = false; desk.drafting = null; desk.progress = null; if (doneHere) desk.llamaMs = Math.round((Date.now() - t0) / doneHere); }
  };
  const agentBrief = (ids, requestId) => ({
    requestId,
    instructions: `Write ${s.reply.candidates} candidate replies for each item, following "guidelines" and the item's "platformNote", one per angle. A comment's reply goes under that comment; "onPost" is the post it was left on. Save them to leadfinder/drafts.json as {"requestId": "${requestId}", "drafts": [{"id": "p1", "drafts": ["...", "..."]}]}. The reply desk is open and waiting for that file: the drafts appear there as soon as it is saved, and the user checks and posts each one (do not run report --drafts while the desk is open).`,
    guidelines: systemPrompt(s),
    angles: ANGLES.slice(0, s.reply.candidates),
    items: ids.map((i) => { const it = items.get(i); return { id: i, platform: it.platform, kind: it.kind, platformNote: PLATFORM_NOTES[it.platform] || null, group: it.group, author: it.author, text: it.text,
      ...(it.kind === 'comment' ? { onPost: it.parentText, postAuthor: it.parentAuthor } : {}), ...(it.onSeller ? { onAnotherSellersPost: true, note: ON_SELLER } : {}),
      ...(it.titleOnly ? { textNote: TITLE_ONLY_NOTE } : {}) }; }),
  });

  // the user answered it: a lead, their reply a voice example, and "you replied before" in later searches
  const markPosted = (id) => {
    const q = deskItem(desk, id);
    q.status = 'posted'; q.postedAt = new Date().toISOString();
    const it = items.get(id);
    if (it) {
      learn([learnRow(it, true, 'user')]);
      try { rememberReply({ url: it.postId ? undefined : it.url, post: it.text, reply: q.text, platform: it.platform }); } catch { /* a bonus */ }
      try { rememberReplied({ kind: it.kind, url: it.url, text: it.text, platform: it.platform, how: 'posted' }); } catch { /* a bonus */ }
    }
    save();
  };
  // A reply put in its box is watched in its tab until it is posted there (out of the box, on the page,
  // or X's "Your post was sent"), then marked posted by itself: live test 18g, an X reply posted on the
  // reply's own page stayed "in the reply box" because the tab was closed without Mark as posted.
  const watchers = new Map(); // id -> { tab, start, timer }
  const seenPosted = async (tab, start) => {
    if (!tab || tab.isClosed()) return false;
    if (await evalIn(tab, replyBoxHas, start, 4000).catch(() => true)) return false; // still in the box
    return (await evalIn(tab, replyPosted, start, 4000).catch(() => false)) || (await evalIn(tab, postedToast, undefined, 4000).catch(() => false));
  };
  const postedSeen = (id) => {
    const w = watchers.get(id); if (w) { clearInterval(w.timer); watchers.delete(id); }
    const q = desk.items[id]; if (!q || q.status !== 'sent') return;
    markPosted(id); q.seenPosted = true; save();
    const it = items.get(id);
    console.log(`Reply desk: the reply to ${id} is on ${SITES[it?.platform]?.name || 'the page'} now; marked as posted.`);
  };
  const watchPosted = (id, tab, start) => {
    const old = watchers.get(id); if (old) clearInterval(old.timer);
    const until = Date.now() + POSTED_WATCH_MIN * 60000; let busy = false;
    const timer = setInterval(async () => {
      if (busy) return; busy = true;
      try {
        const q = desk.items[id];
        if (!q || q.status !== 'sent' || Date.now() > until || tab.isClosed()) { clearInterval(timer); watchers.delete(id); return; }
        if (await seenPosted(tab, start)) postedSeen(id);
      } catch { /* the tab is closing */ } finally { busy = false; }
    }, POSTED_WATCH_MS);
    timer.unref?.();
    watchers.set(id, { tab, start, timer });
  };
  // before the tab is used for the next reply: one last look for the ones still watched in it
  const lastLook = async (tab) => {
    for (const [id, w] of [...watchers]) {
      if (w.tab !== tab) continue;
      if (await seenPosted(tab, w.start).catch(() => false)) postedSeen(id);
      else { clearInterval(w.timer); watchers.delete(id); }
    }
  };
  const sendReply = async (id, text) => {
    const it = items.get(id);
    if (!it || !text.trim()) return { error: 'Write the reply first.' };
    if (replyTab && !replyTab.isClosed()) await lastLook(replyTab);
    const q = deskItem(desk, id); q.text = text; save();
    const name = SITES[it.platform]?.name || it.platform;
    if (!/^https?:\/\//.test(it.replyUrl || '')) return { html: `There is no link for this one. Your reply is copied: open it on ${esc(name)} and paste it (Ctrl+V).` };
    try {
      if (!replyTab || replyTab.isClosed()) replyTab = await browser.newPage();
      await replyTab.bringToFront().catch(() => {});
      await gotoPage(replyTab, it.replyUrl);
      await wait([2, 4]);
      const wall = await wallOf(replyTab);
      if (wall) {
        await setWindow(replyTab, 'normal');
        return { html: `${esc(name)} ${wall === 'login' ? 'wants you to log in' : 'is showing a security check'} in the tab that just opened. Sort it out there, then press the button again. Your reply is copied too.` };
      }
      // TikTok keeps the comments (and their box) in a panel that opens from its button
      if (COMMENT_PANEL[it.platform]) { await openComments(replyTab, it.platform); await wait([1.5, 2.5]); }
      const find = () => replyTab.evaluate(findReplyBox, { kind: it.kind, platform: it.platform, snippet: it.kind === 'comment' ? it.text : '', replyStart: text }).catch(() => ({ ok: false }));
      // a page that is still loading has no box yet: one more try a few seconds later
      let r = await find();
      if (!r?.ok) { await wait([3, 5]); r = await find(); }
      let missed = false; let postOff = false; let start = ''; let wasPosted = false;
      if (r?.ok) {
        const lines = ONE_LINE.has(it.platform) ? [text.replace(/\s*\n+\s*/g, ' ').trim()] : text.split(/\r?\n/);
        const type = async () => {
          // the box that has the focus once the page has settled (Reddit swaps its stand-in box for the real editor)
          await evalIn(replyTab, focusReplyBox, undefined, 8000).catch(() => {});
          for (const [k, line] of lines.entries()) {
            // Shift+Enter: a new line; plain Enter could send the reply on some platforms
            if (k) { await replyTab.keyboard.down('Shift'); await replyTab.keyboard.press('Enter'); await replyTab.keyboard.up('Shift'); }
            // TikTok's box (and Instagram's) keeps its own copy of the text, filled from key presses: text
            // put in all at once can show in the box while its Post button stays off (live test 16), so
            // it is typed key by key there
            if (line) { if (KEYED.has(it.platform)) await replyTab.keyboard.type(line, { delay: 20 + Math.floor(Math.random() * 25) }); else await replyTab.keyboard.sendCharacter(line); }
          }
        };
        start = lines.find((l) => l.trim()) || '';
        const has = () => evalIn(replyTab, replyBoxHas, start, 5000).catch(() => true);
        // the text must be in the box, and stay there: Reddit can swap its first box for the real
        // editor a moment after the text went in, and the text is gone (live test 16: it showed, then
        // vanished). It is watched for a few seconds and typed again into the box there then (twice at most).
        // gone from the box because the user already posted it (it is on the page now, outside any box):
        // done, never typed again (live test 17: both Reddit replies were typed a second time after posting)
        const posted = () => evalIn(replyTab, replyPosted, start, 5000).catch(() => false);
        const stays = async () => { for (const ms of [900, 1400, 1800]) { await sleep(ms); if (!await has()) { if (await posted()) { wasPosted = true; return true; } return false; } } return true; };
        await type();
        let held = await stays();
        for (let t = 0; !held && t < 2; t++) {
          if (await posted()) { wasPosted = true; held = true; break; }
          const again = await find();
          if (again?.ok) r = again;
          if (!await has() && !await posted()) await type();
          held = await stays();
        }
        missed = !held;
        // TikTok: the text shows, but its Post button must have taken it too; else typed once more
        if (held && !wasPosted) {
          let ready = await evalIn(replyTab, postButtonReady, it.platform, 5000).catch(() => null);
          if (ready === false) {
            const again = await find();
            if (again?.ok) { r = again; if (!await has()) await type(); await sleep(1200); }
            ready = await evalIn(replyTab, postButtonReady, it.platform, 5000).catch(() => null);
          }
          postOff = ready === false;
        }
      }
      await setWindow(replyTab, 'normal');
      await replyTab.bringToFront().catch(() => {});
      q.status = 'sent'; q.sentAt = new Date().toISOString(); save();
      // posted already (the user did it before): marked so; else watched until it is posted
      if (r?.ok && !missed && wasPosted) { postedSeen(id); return { html: `Your reply is already on ${esc(name)}: marked as posted.` }; }
      if (r?.ok && !missed && start) watchPosted(id, replyTab, start);
      // put in the reply box: marked in later searches too ("maybe posted"), even if never marked posted here
      try { if (r?.ok && !missed) rememberReplied({ kind: it.kind, url: it.url, text: it.text, platform: it.platform, how: 'sent' }); } catch { /* a bonus */ }
      if (!r?.ok) return { html: `The ${esc(name)} page is open in the next tab, but its reply box wasn't found. Your reply is copied: click ${esc(name)}'s reply box there, press Ctrl+V, and post it with ${esc(name)}'s own button.` };
      if (postOff) return { html: `Your reply is in ${esc(name)}'s reply box in the next tab (and copied), but ${esc(name)}'s Post button has not turned on. Click at the end of the text there and type a space, then delete it: that turns the button on. Then post it and come back here to press <b>Mark as posted</b>.` };
      if (missed) return { html: `The ${esc(name)} page is open in the next tab, but its reply box didn't take the text. Your reply is copied: click ${esc(name)}'s reply box there, press Ctrl+V, check it and post it with ${esc(name)}'s own button.` };
      const under = it.kind === 'comment' && r.how === 'post'
        ? ` ${esc(it.author || 'Their')}'s comment had no Reply button that could be found, so it is in the post's main box; you may prefer to paste it under their comment instead (it is copied).` : '';
      // Quora saves an answer box's text as a draft at once: say where it stays if it is not posted
      const draftNote = it.platform === 'quora' && r.how === 'post'
        ? ' If you decide not to post it, Quora keeps it as an answer draft: discard it under Answer &gt; Drafts (quora.com/drafts).' : '';
      // TikTok's button can do nothing when TikTok limits how often someone comments
      const tikNote = it.platform === 'tiktok' ? ' If TikTok\'s Post button does nothing, click at the end of your text and type a space (then delete it); if it still does nothing, TikTok is limiting how often you comment: wait several minutes, then press it again.' : '';
      return { html: `Your reply is in ${esc(name)}'s reply box in the next tab (and copied).${under}${draftNote}${tikNote} Check it there and press ${esc(name)}'s own button to post it, then come back to this tab: the desk marks it as posted by itself once it shows on ${esc(name)} (or press <b>Mark as posted</b>).` };
    } catch (e) {
      if (!isConnected(browser)) { finish('closed'); return { error: 'The window was closed.' }; }
      return { error: `Could not open ${name}: ${e.message.split('\n')[0]}. Your reply is copied.` };
    }
  };

  const onAction = async (a) => {
    lastSeen = Date.now();
    switch (a.type) {
      case 'select': {
        const set = new Set(desk.selected);
        for (const i of (Array.isArray(a.ids) ? a.ids : []).filter((x) => items.has(x))) { if (a.on) set.add(i); else set.delete(i); }
        desk.selected = [...items.keys()].filter((i) => set.has(i));
        save();
        if (desk.mode === 'llama') llamaLoop(); // newly ticked ones get drafted too
        return { ok: true };
      }
      case 'ai': {
        desk.ai = a.ai === 'agent' && !desk.noHost ? 'agent' : 'llama';
        const c = readConfig(); c.replyAi = desk.ai; writeJson(path.join(DIR, 'config.json'), c);
        // Llama chosen: an installed Ollama that is not running is started (no download)
        if (desk.ai === 'llama' && desk.llama?.status !== 'ready') deskLlama(s).then((st) => { desk.llama = { ...st, checkedAt: new Date().toISOString() }; }).catch(() => {});
        save(); return { ok: true };
      }
      case 'llama-check': desk.llama = { ...(await deskLlama(s, desk.ai === 'llama')), checkedAt: new Date().toISOString() }; if (desk.llama.status === 'ready') llamaLoop(); return { ok: true };
      case 'search-again': {
        const g = goalStatus(run);
        if (!g || g.open || g.why === 'reached') return { error: 'There is nothing to search again for.' };
        desk.searchAgain = true; setTimeout(() => finish('search-again'), 600);
        console.log('The user pressed Search again on the results page.');
        return { ok: true };
      }
      case 'llama-pull': {
        if (desk.pull && !desk.pull.done && !desk.pull.error) return { ok: true };
        // the whole setup: Ollama when it is missing (download, checksum, install, start), then the model
        desk.pull = { pct: null, status: 'Setting up Llama' };
        console.log('LLAMA SETUP: the user agreed on the reply desk; this tool sets up the local Llama (nothing for you to do).');
        const job = {};
        const tick = setInterval(() => { if (job.status === 'running') desk.pull = { pct: job.pct ?? null, status: job.text }; }, 1000);
        setupLlama(s, { job, signal: deskStop.signal }).then(async (ok) => {
          clearInterval(tick);
          desk.pull = ok ? { done: true } : { error: job.error };
          desk.llama = await llamaStatus(s);
          if (ok) llamaLoop();
        });
        return { ok: true };
      }
      case 'start': {
        if (!desk.selected.length) return { error: 'Tick at least one post or comment first.' };
        let mode = ['manual', 'llama', 'agent'].includes(a.mode) ? a.mode : 'manual';
        if (mode === 'agent' && desk.noHost) mode = 'llama'; // the local Llama is the only AI here
        if (mode === 'llama') {
          desk.llama = await deskLlama(s);
          if (desk.llama.status !== 'ready') return { error: 'Llama is not ready yet: see the line next to it.' };
        }
        desk.mode = mode;
        for (const i of desk.selected) deskItem(desk, i);
        desk.current = desk.selected.find((i) => !['posted', 'skipped'].includes(desk.items[i].status)) || desk.selected[0];
        save();
        console.log(`Reply desk: ${desk.selected.length} selected; replies ${mode === 'manual' ? 'written by the user' : mode === 'llama' ? `filled in by ${s.llm.model}` : 'filled in by the AI agent'}.`);
        if (mode === 'llama') llamaLoop();
        if (mode === 'agent') askAgent();
        return { ok: true };
      }
      case 'open': if (items.has(a.id)) { desk.current = a.id; save(); } return { ok: true };
      case 'edit': if (desk.selected.includes(a.id)) { deskItem(desk, a.id).text = String(a.text ?? '').slice(0, 20000); save(); } return { ok: true };
      case 'redraft': {
        const q = deskItem(desk, a.id);
        Object.assign(q, { drafts: [], failed: null, text: '', status: 'todo' });
        save(); llamaLoop(); return { ok: true };
      }
      case 'mark': {
        const q = deskItem(desk, a.id);
        if (['posted', 'skipped', 'todo'].includes(a.status)) q.status = a.status;
        if (a.status === 'posted') markPosted(a.id);
        save(); return { ok: true };
      }
      case 'send': return sendReply(a.id, String(a.text ?? ''));
      // the Facebook groups that ask questions before joining: all opened at once, for the user to join
      case 'open-groups': {
        const list = toJoinList().filter((g) => !a.url || g.url === a.url);
        if (!list.length) return { error: 'There are no groups to open.' };
        let first = null;
        for (const [k, g] of list.entries()) {
          if (k) await sleep(800 + Math.random() * 700);
          const t = await browser.newPage(); first ||= t;
          await t.goto(g.url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
        }
        if (first) { await setWindow(first, 'normal'); await first.bringToFront().catch(() => {}); }
        console.log(`The user opened ${list.length} Facebook group${list.length === 1 ? '' : 's'} that ask questions before joining, to join them themselves.`);
        return { ok: true, html: `${list.length} group${list.length === 1 ? ' is' : 's are'} open in the next tabs. In each, press Join, answer its questions and send them; then come back here and press Joined for it.` };
      }
      case 'group-joined': case 'group-forget': {
        const g = toJoinList().find((x) => x.url === a.url);
        if (!g) return { ok: true };
        saveToJoin([{ url: g.url, name: g.name, joined: a.type === 'group-joined', search: true, forget: a.type === 'group-forget' }]);
        publish(); return { ok: true };
      }
      case 'finish': desk.closed = true; setTimeout(() => finish('finished'), 1800); return { ok: true };
      case 'restore': { // the user brings back a post or lead that was dropped
        const ids = [].concat(a.id || []).map(String);
        const before = run.droppedItems || {};
        try { run = saveRun(restoreInRun(run, ids)); } catch (e) { return { error: e.message }; }
        learnRestored(before, ids);
        for (const [k, v] of deskItems(run)) if (!items.has(k)) items.set(k, v);
        publish(); writeReports(run);
        console.log(`Brought back by the user: ${ids.join(', ')}.`);
        return { ok: true };
      }
      default: return { error: 'unknown action' };
    }
  };

  // The user's own AI agent writes the drafts while the desk stays open (its pages keep working):
  // the brief goes to leadfinder/drafts-needed.json, the agent saves leadfinder/drafts.json, and
  // the desk fills the replies in as soon as it is there.
  let agentAsk = null; let agentTimer = null;
  function askAgent() {
    const todo = desk.selected.filter((i) => deskItem(desk, i).status === 'todo' && !deskItem(desk, i).drafts.length && !items.get(i)?.care);
    if (!todo.length) return;
    // still waiting for an earlier brief: the same request, with the new ones added (its answer still counts)
    const requestId = agentAsk?.requestId || crypto.randomBytes(4).toString('hex');
    const ids = [...new Set([...(agentAsk?.ids || []), ...todo])];
    const brief = agentBrief(ids, requestId);
    fs.writeFileSync(draftsNeededFile(), JSON.stringify(brief, null, 2) + '\n');
    agentAsk = { requestId, since: agentAsk?.since || Date.now(), ids };
    desk.agentWaiting = true; desk.agentLate = false; desk.agentIds = ids;
    desk.progress = { by: 'agent', total: ids.length, done: 0, startedAt: agentAsk.since, estimateMs: agentDraftMs(ids.length) };
    console.log(`\nDRAFTS NEEDED: the user wants you, their AI agent, to fill in ${ids.length} repl${ids.length === 1 ? 'y' : 'ies'} on the reply desk, which stays open and waits. The brief is in leadfinder/drafts-needed.json:`);
    console.log(JSON.stringify(brief, null, 2));
    console.log(`Write the drafts as that file says, to leadfinder/drafts.json with "requestId": "${requestId}". The desk fills them in by itself as soon as the file is saved.`);
    clearInterval(agentTimer);
    agentTimer = setInterval(() => {
      const got = readAgentFile(agentDraftsFile(), { requestId, since: agentAsk.since });
      const rows = got && (Array.isArray(got.data) ? got.data : Array.isArray(got.data?.drafts) ? got.data.drafts : null);
      if (rows) {
        clearInterval(agentTimer); agentTimer = null;
        mergeDrafts(desk, rows, { clean: cleanReply, flags: (t, id) => flagReply(t, s, promptItem(items.get(id))) });
        desk.agentWaiting = false; desk.agentLate = false; desk.agentIds = []; desk.progress = null; agentAsk = null; save();
        console.log(`Drafts from your AI agent: ${filledIn(desk)} of ${desk.selected.length} replies filled in.`);
        return;
      }
      // no answer for a long while: the desk says so (and still takes the drafts if they come)
      if (!desk.agentLate && Date.now() - agentAsk.since > DRAFTS_LATE_MS) { desk.agentLate = true; save(); console.log('DRAFTS NEEDED (still waiting): the reply desk is waiting for leadfinder/drafts.json.'); }
    }, 2000);
  }

  let pub; let itemsObj;
  // the groups that asked questions before joining (this search's and earlier ones), not joined yet
  const toJoinList = () => (readConfig().facebookGroupsToJoin || []).filter((g) => g && /^https:\/\/(?:www\.)?facebook\.com\//.test(g.url || '')).map((g) => ({ url: g.url, name: decodeHtml(g.name || g.url), why: JOIN_PROBLEM_LABEL[g.why || 'questions'] }));
  function publish() {
    pub = { at: run.at, review: run.review, checkedBy: run.checkedBy, lines: run.lines, report: reportGroups(run.lines), groupsFound: (run.groupsFound || []).map((g) => ({ ...g, label: groupSearchedLabel(g) })), groupsHead: groupsHead(run.groupsFound || []), groupsNote: GROUPS_NOTE, commentsRead: run.commentsRead, commentsFound: run.commentsFound, dropped: run.dropped,
      droppedItems: run.droppedItems, goalText: goalStatus(run)?.text || '', area: run.area || null, toJoin: toJoinList(),
      goalShort: (() => { const g = goalStatus(run); return g && !g.open && g.why !== 'reached' ? run.goal.maxHours || 4 : 0; })(), posts: run.posts, leads: run.leads };
    itemsObj = Object.fromEntries(items);
  }
  publish();
  const server = await startDesk(() => { lastSeen = Date.now(); return { run: pub, items: itemsObj, desk, closed: !!desk.closed, now: Date.now() }; }, onAction);

  // the tabs: desk pages from an earlier desk are reused, the search tab and empty tabs close
  const tabs = await browser.pages();
  // a desk tab whose desk has stopped shows Chrome's error page; its target still has the desk address
  const urlOf = (t) => { const u = t.url(); return u.startsWith('chrome-error:') ? (t.target()?.url() || u) : u; };
  const deskTabs = tabs.filter((t) => isDeskUrl(urlOf(t)));
  for (const t of deskTabs.slice(1)) await t.close().catch(() => {}); // one desk tab is enough
  const old = deskTabs.slice(0, 1);
  const onPlatform = (u) => Object.values(SITES).some((x) => { try { return new URL(u).hostname.endsWith(x.domain); } catch { return false; } });
  for (const t of tabs) {
    if (old.includes(t)) continue;
    if (old.length && !replyTab && onPlatform(t.url())) { replyTab = t; continue; }
    if (t.url() === 'about:blank' || onPlatform(t.url())) await t.close().catch(() => {});
  }
  let front = null;
  const stale = tabs.filter((t) => !old.includes(t) && /^http:\/\/127\.0\.0\.1:\d+\/\?t=/.test(t.url()));
  const oldViews = new Map(old.map((t) => [t, deskView(urlOf(t))]));
  for (const t of old) { const v = views.includes(oldViews.get(t)) ? oldViews.get(t) : views[0]; oldViews.set(t, v); await t.goto(server.url(v)).catch(() => {}); front ||= t; }
  for (const v of views) {
    if (old.length) continue;
    const t = stale.shift() || await browser.newPage();
    await t.goto(server.url(v)).catch(() => {});
    front ||= t;
  }
  front ||= old[0];
  if (front) { await setWindow(front, 'normal'); await front.bringToFront().catch(() => {}); }
  const tj = toJoinList();
  if (tj.length) console.log(`FACEBOOK GROUPS TO JOIN: ${tj.length} group${tj.length === 1 ? '' : 's'} had a problem joining (questions to answer, a Join that did not work, a check), so ${tj.length === 1 ? 'it was' : 'they were'} not joined for the user and the search never tries again: ${tj.map((g) => `${g.name} (${g.why})`).join('; ')}. The results page lists them with a button that opens them all, for the user to join themselves if they like: tell the user.`);
  console.log(`Reply desk open in the Social Lead Finder window (${views.includes('reply') ? 'Reply desk' : 'Search results; Leads in comments is one click away at the top'}). It stays open until the user closes it there or closes the window.`);

  const onGone = () => finish('closed');
  browser.once('disconnected', onGone);
  const idle = setInterval(() => { if (Date.now() - lastSeen > 8 * 3600e3) finish('idle'); }, 60000);
  const why = await ended;
  clearInterval(agentTimer);
  deskStop.abort(); // a Llama setup still running stops with the desk (it resumes another time)
  clearInterval(idle);
  browser.off?.('disconnected', onGone);
  if (why !== 'agent' && why !== 'search-again') desk.closed = true;
  save();
  await server.close();
  const st = (k) => desk.selected.filter((i) => desk.items[i]?.status === k).length;
  console.log(`Reply desk closed: ${st('posted')} marked as posted, ${st('sent')} put in a reply box but not marked, ${st('skipped')} skipped, of ${desk.selected.length} selected. Record: leadfinder/reply-desk.json`);
  if (why === 'search-again') console.log('Searching again: the pages come back when it is done.');
  if (isConnected(browser)) browser.disconnect();
  return why;
}

/**
 * The end of a search: saves the run (leadfinder/last-run.json), lists it for the AI agent, and
 * shows the two pages in the search window. With --review-first the pages wait for the agent: it
 * checks every post and lead, drops the off-topic ones and opens the pages (`report --drop ...`).
 */
async function finishRun(result, skipped, opts, browser, goal = null, area = null) {
  const review = opts['review-first'] ? 'agent' : 'none';
  if (goal && !goal.plan) goal = { ...goal, plan: firstPlan(goal.search.days, result.jobs || [], goal.search.keywords) };
  let run = addWebResults(makeRun(result, { review, goal, area })).run;
  if (review === 'agent' && agentIsLlama(opts)) run.checkedBy = 'llama'; // the pages name Llama, not "your AI agent"
  run = saveRun(run);
  const gave = (result.searched || []).filter((p) => result.found?.[p]?.length);
  console.log(`Done: ${result.total} on-topic post${result.total === 1 ? '' : 's'}${gave.length ? ` from ${names(gave)}` : ''} (searched: ${names(result.searched) || 'no platform'}), ${run.leads.length} potential lead${run.leads.length === 1 ? '' : 's'} in their comments.${result.saved.length ? ` Saved ${result.saved.map((f) => path.basename(f)).join(', ')}.` : ''}`);
  skippedNote(skipped);
  console.log('');
  runListing(run);
  if (review === 'agent') {
    browser?.disconnect(); // the window stays open for the pages
    printReviewContext();
    // Llama with nothing to check: no question line (the host's line stays: it may add web results)
    if (!(agentIsLlama(opts) && !run.goal && !run.posts.length && !run.leads.length)) {
      console.log(agentLine(opts, 'REVIEW NEEDED: check every post (p..) and lead (c..) above against what the user promotes (above). Drop the ones that are not real leads for it'
        + ' and open the pages: node scripts/collect-browser.js report --drop p3,c7 (or just `report` when all are fine). A post by another seller (an advert, a shop) whose comments hold leads:'
        + ' --sellers p5 instead of --drop p5 drops the post but keeps those leads (marked as on another seller\'s post); --drop p5 takes its leads with it.'
        + ' One marked "you replied before" was answered by the user in an earlier search: it stays listed and marked so, and is not counted for the lead goal; drop it only when it is no real lead.'));
    }
    if (run.goal) {
      saveRun({ ...run, goal: { ...run.goal, awaiting: true } });
      console.log(agentLine(opts, `LEAD GOAL: ${run.goal.target} leads kept after your check (stop after ${run.goal.maxHours} hours). When fewer are kept, \`report --drop\` searches the next round`
        + ' straight away: first what has not been searched yet, then a wider date window (by itself, or with the OK of the user on the form: see DATE WINDOW). It prints the new posts and leads for you to check the same way.'));
      printKeywordStep(run, opts);
    }
    const need = asked({ posts: run.posts.map((p) => p.id), leads: run.leads.map((l) => l.id), keywords: !!run.goal });
    if (agentIsLlama(opts)) await llamaDrive(need, opts);
    return need;
  } else {
    if (run.goal) {
      while (goalStatus(run)?.open && browser && isConnected(browser)) {
        const r = await goalRound(run, opts, { browser });
        run = saveRun(r.run);
        if (r.stoppedByUser) { console.log(STOPPED_LINE); browser.disconnect(); return 'again'; }
      }
      console.log(goalStatus(run).text);
    }
    const files = writeReports(run); keepYield(run);
    if (opts['no-open'] || !browser) console.log(`Pages: ${files.results} and ${files.leads}`);
    else await runDesk({ browser, run, opts });
  }
  console.log('Next: node scripts/rank.js ingest');
}

/**
 * `report`: the last search run. --list [--json] shows it; --drop p3,c7 drops off-topic items
 * (remembered in off-topic.json); then the two pages open in the Social Lead Finder window.
 */
/** Teaches the local Llama (llama-coach.js) from the AI agent's and the user's decisions; never stops a command. */
function learn(rows) { try { remember(rows); } catch { /* learning is a bonus */ } }
const learnRow = (it, lead, by) => ({ url: it.postId ? undefined : it.url, text: it.text, platform: it.platform, kind: it.postId ? 'comment' : 'post', lead, by });
/** Dropped items brought back by the user: leads in the user's own words (area drops aside). */
const learnRestored = (before, ids) => learn([...(before.posts || []), ...(before.leads || [])]
  .filter((x) => ids.includes(x.id) && x.why !== 'area').map((x) => learnRow(x, true, 'user')));

async function report(opts) {
  let run = loadRun();
  if (!run) throw new Error('No search run yet. Run collect-browser.js search first.');
  const web = addWebResults(run);
  if (web.added.length) console.log(`Added ${web.added.length} web search result${web.added.length === 1 ? '' : 's'} your AI agent saved: ${web.added.map((p) => p.id).join(', ')}.`);
  run = web.run;
  const seen = (r) => ({ ...r, posts: r.posts.map(({ unchecked, ...p }) => p) });
  if (opts.list) { saveRun(seen(run)); return opts.json ? console.log(JSON.stringify(run, null, 2)) : runListing(run); }
  if (typeof opts.restore === 'string' && !opts.drafts) {
    const before = run.droppedItems || {};
    run = restoreInRun(run, list(opts.restore));
    learnRestored(before, list(opts.restore));
    console.log(`Brought back: ${run.restored.join(', ')}. Now ${run.posts.length} posts and ${run.leads.length} leads.`);
  }
  const drop = opts.drafts ? [] : list(typeof opts.drop === 'string' ? opts.drop : '');
  // other sellers' posts: dropped, their comment leads kept
  const sellers = opts.drafts ? [] : list(typeof opts.sellers === 'string' ? opts.sellers : '').filter((id) => !drop.includes(id));
  // the AI agent's answer to its check: what it kept and dropped teaches the local Llama
  if (run.pending && !agentIsLlama(opts) && !opts.drafts) {
    const waiting = new Set([...(run.pending.posts || []), ...(run.pending.leads || [])]);
    learn([...run.posts, ...run.leads].filter((x) => waiting.has(x.id)).map((x) => learnRow(x, !drop.includes(x.id) && !sellers.includes(x.id), 'agent')));
  }
  if (drop.length || sellers.length) {
    run = dropFromRun(run, drop, { remember: !agentIsLlama(opts), sellers }); // Llama's drops: this run only
    console.log(`${drop.length ? `Dropped as off-topic: ${drop.join(', ')}. ` : ''}${sellers.length ? `Dropped as other sellers' posts, their comment leads kept: ${sellers.join(', ')}. ` : ''}Now ${run.posts.length} post${run.posts.length === 1 ? '' : 's'} and ${run.leads.length} lead${run.leads.length === 1 ? '' : 's'}.`);
  }
  // web search results the AI agent has not seen yet: it checks them before the pages open
  const unseen = run.posts.filter((p) => p.unchecked);
  if (unseen.length && !opts.drafts) {
    saveRun(seen(run));
    console.log(agentLine(opts, `\nREVIEW NEEDED: ${unseen.length} new web search result${unseen.length === 1 ? '' : 's'} to check first:`));
    runListing({ ...run, posts: unseen, leads: [] }, (l) => { if (!/^(LEADS IN COMMENTS|RESULTS)/.test(l)) console.log(l); });
    printReviewContext();
    console.log('Drop the ones that are not real leads for what the user promotes and open the pages: node scripts/collect-browser.js report --drop p40 (or just `report`).');
    return asked({ posts: unseen.map((p) => p.id), leads: [], keywords: false });
  }
  run = { ...seen(run), pending: null }; // this command is the AI agent's answer to what it was asked
  if (run.goal && ['add-keywords', 'drop-keywords', 'keywords-first'].some((k) => typeof opts[k] === 'string')) {
    const kws = changeKeywords(run.goal.search?.keywords || [], { add: list(opts['add-keywords'] || ''), drop: list(opts['drop-keywords'] || ''), first: list(opts['keywords-first'] || '') });
    run = { ...run, goal: { ...run.goal, lastNew: null, exhausted: false, search: { ...run.goal.search, keywords: kws } } };
    console.log(`Keywords for the next rounds: ${kws.join(', ')}`);
    // a keyword dropped as off-subject is taken off the saved list too, so the next form does not bring it back
    const dropped = list(opts['drop-keywords'] || '').map(kwKey);
    if (dropped.length) {
      const file = path.join(DIR, 'config.json'); const cur = readJson(file, {});
      const keep = (a) => (Array.isArray(a) ? a.filter((k) => !dropped.includes(kwKey(k))) : a);
      cur.keywords = keep(cur.keywords);
      if (cur.lastSearch) cur.lastSearch = { ...cur.lastSearch, keywords: keep(cur.lastSearch.keywords) };
      writeJson(file, cur);
    }
  }
  if (typeof opts.asking === 'string' || typeof opts['not-asking'] === 'string') {
    run = markAsking(run, list(typeof opts.asking === 'string' ? opts.asking : ''), list(typeof opts['not-asking'] === 'string' ? opts['not-asking'] : ''));
    console.log(`Posts asking for something (they count as leads): ${run.posts.filter((p) => p.asks).map((p) => p.id).join(', ') || 'none'}.`);
  }
  if (run.goal && opts['suggest-days'] !== undefined && !opts.drafts) run = suggestDays(run, opts['suggest-days'], opts['days-why']);
  if (run.goal && opts['stop-goal']) run = { ...run, goal: { ...run.goal, stopped: true, awaiting: false } };
  const gs = goalStatus(run);
  if (gs?.open && run.goal.awaiting && !opts.drafts) {
    run = saveRun({ ...run, reviewed: true, goal: { ...run.goal, awaiting: false } });
    while (goalStatus(run)?.open) {
    const before = goalStatus(run);
    console.log(`${before.text} Searching round ${before.round + 1}.`);
    const r = await goalRound(run, opts);
    run = saveRun(r.run);
    if (r.stoppedByUser) return againAfterStop(opts, run);
    const now = goalStatus(run);
    if (run.review !== 'agent') continue; // nobody checks: the next round starts while the goal is open
    const fresh = r.posts.length || r.leads.length || (r.outside || []).length;
    if (!now.open && fresh) {
      // the goal ended (reached, the hours ran out, nothing left to search, or the user pressed
      // Stop) during a round that found something: the AI agent still checks it, as the form says;
      // the next `report` then opens the pages
      // still awaiting the check: when fewer leads are kept than the goal and time is left, the next
      // report goes on searching (the count before the check is only of possible leads)
      saveRun({ ...run, goal: { ...run.goal, awaiting: true } });
      const early = now.why === 'reached' && run.review === 'agent';
      console.log(`
Round ${now.round}: ${r.posts.length} new post${r.posts.length === 1 ? '' : 's'} and ${r.leads.length} new possible lead${r.leads.length === 1 ? '' : 's'}. ${goalStatus(run, Date.now(), { beforeCheck: true }).text}`);
      runListing({ ...run, posts: r.posts, leads: r.leads, droppedItems: { posts: r.outside || [], leads: [] } });
      printReviewContext();
      console.log(agentLine(opts, `REVIEW NEEDED: check the new posts and leads above the same way and run node scripts/collect-browser.js report --drop p40,c9 (or just \`report\`)${early ? '. If fewer than the goal are left after your check and there is time left, the next round starts; otherwise the pages open' : ': it opens the pages'}.`));
      return asked({ posts: r.posts.map((p) => p.id), leads: r.leads.map((l) => l.id), keywords: false });
    }
    if (!run.goal.stopped && !now.open && now.why === 'exhausted') {
      // nothing left to search: only new keywords can find more
      saveRun({ ...run, goal: { ...run.goal, awaiting: true } });
      printKeywordStep(run, opts);
      console.log(agentLine(opts, `REVIEW NEEDED: ${now.text} Add keywords with node scripts/collect-browser.js report --add-keywords "a,b" to search on (straight away, without asking the user), or run \`report\` to open the pages.`));
      return asked({ posts: [], leads: [], keywords: true, exhausted: true });
    }
    if (!run.goal.stopped && now.open) {
      // back to the AI agent after every round: it checks what is new and adds keywords
      saveRun({ ...run, goal: { ...run.goal, awaiting: true } });
      console.log(`\nRound ${now.round}: ${r.posts.length} new post${r.posts.length === 1 ? '' : 's'} and ${r.leads.length} new possible lead${r.leads.length === 1 ? '' : 's'}.`);
      if (r.posts.length || r.leads.length || (r.outside || []).length) runListing({ ...run, posts: r.posts, leads: r.leads, droppedItems: { posts: r.outside || [], leads: [] } });
      printReviewContext();
      printKeywordStep(run, opts);
      console.log(agentLine(opts, `REVIEW NEEDED: ${r.posts.length || r.leads.length ? 'check the new posts and leads above the same way, and ' : ''}run node scripts/collect-browser.js report`
        + `${r.posts.length || r.leads.length ? ' --drop p40,c9' : ''} with your keyword changes, straight away (the next round starts then). ${now.text} --stop-goal ends it and opens the pages.`));
      return asked({ posts: r.posts.map((p) => p.id), leads: r.leads.map((l) => l.id), keywords: true });
    }
    }
  } else if (gs && run.goal.awaiting) run = saveRun({ ...run, goal: { ...run.goal, awaiting: false } });
  if (gs) console.log(goalStatus(run).text);
  run = saveRun({ ...run, reviewed: true });
  writeReports(run);
  if (!opts.drafts) keepYield(run); // what each platform gave, after the check: the next search starts with the best
  if (opts['no-open']) return console.log('Pages written: leadfinder/results.html and leadfinder/leads.html');
  const { browser } = await openWindow(opts, { quiet: true });
  const ended = await runDesk({ browser, run, opts, draftsFile: typeof opts.drafts === 'string' ? opts.drafts : null });
  if (ended === 'search-again') {
    const again = saveRun(restartGoal(loadRun()));
    console.log(`Search again: a new ${again.goal.maxHours}-hour window from now for the lead goal.`);
    return report({ ...opts, drop: undefined, restore: undefined, asking: undefined, 'not-asking': undefined, 'add-keywords': undefined, 'drop-keywords': undefined, 'keywords-first': undefined, 'stop-goal': false, drafts: undefined, list: false });
  }
  return null;
}

/** --agent llama (or "agent": "llama" in leadfinder/config.json): the local Llama is the AI agent. */
/** Notes in the run what the AI agent is asked to check now (`report --agent llama` goes on from it). */
function asked(need) { const r = loadRun(); if (r) saveRun({ ...r, pending: need }); return need; }
const DECISIONS = ['drop', 'sellers', 'asking', 'not-asking', 'add-keywords', 'keywords-first', 'drop-keywords', 'restore', 'stop-goal', 'drafts', 'list', 'suggest-days'];

/**
 * The AI agent's judgement that older posts would help (`report --suggest-days 120 --days-why
 * "..."`, up to a year): with the user's "ask me first" (the default) the form asks the user during
 * the next round; with "by itself" the next round looks back that far.
 */
export function suggestDays(run, value, why = '') {
  const g = run.goal; const cur = g.plan?.days || g.search?.days || 30;
  const d = Math.round(Number(value));
  if (!(d > cur && d <= 365)) { console.log(`--suggest-days: a number of days from ${cur + 1} to 365 (the window is ${cur} days now); left out.`); return run; }
  if (widenOf(g.search?.widen, 'auto') === 'ask') {
    console.log(`Date window: the form asks the user during the next round whether to look back ${d} days instead of ${cur}.`);
    return { ...run, goal: { ...g, daysAsk: { days: d, why: String(why || '').replace(/\s+/g, ' ').trim().slice(0, 300), by: 'agent', status: 'asked', round: g.rounds || 1 } } };
  }
  console.log(`Date window: the next round looks back ${d} days (instead of ${cur}).`);
  return { ...run, goal: { ...g, allowDays: d, allowWhy: String(why || '').replace(/\s+/g, ' ').trim().slice(0, 300) } };
}
/** `report --agent llama` with no answer of its own: the Llama checks what is waiting, then goes on. */
async function reportCommand(opts) {
  const run = loadRun();
  if (agentIsLlama(opts) && run?.pending && !DECISIONS.some((k) => opts[k] !== undefined && opts[k] !== false)) return llamaDrive(run.pending, opts);
  const need = await report(opts);
  if (need && agentIsLlama(opts)) return llamaDrive(need, opts);
  return need;
}

export const agentIsLlama = (opts = {}) => String(opts.agent ?? readConfig().agent ?? '').toLowerCase() === 'llama';

/**
 * The AI agent's part, done by the local Llama in this process: it checks what the last step
 * printed for checking (`need`: post and lead ids), changes the keywords between the rounds of a
 * lead goal, and runs `report` with its answer, again and again until the pages open. When the
 * model can't be reached, everything stays saved and `report --agent llama` goes on later.
 */
export async function llamaDrive(need, opts, { review = llamaReview, keywordStep = llamaKeywordStep, ready = llamaReady, next = report } = {}) {
  const s = loadSettings(opts);
  const st = await ready(s);
  if (!st.ok) {
    console.log(`\nLLAMA NOT READY: ${st.reason || 'the model could not be reached'}. Nothing is lost. Set it up or start it: node scripts/llama-setup.js status (and install --yes once the user agrees to the download), then run node scripts/collect-browser.js report --agent llama to go on.`);
    return null;
  }
  for (let step = 0; need && step < 200; step++) {
    const run = loadRun();
    const posts = run.posts.filter((p) => need.posts.includes(p.id));
    const leads = run.leads.filter((l) => need.leads.includes(l.id));
    let r = { drop: [], sellers: [], asking: [], notAsking: [], unclear: 0 };
    if (posts.length || leads.length) {
      console.log(`\nLlama (${s.llm.model}) checks ${posts.length} post${posts.length === 1 ? '' : 's'} and ${leads.length} lead${leads.length === 1 ? '' : 's'} against what the user promotes...`);
      r = await review(s, { context: reviewContext(readConfig()), posts, leads, postsById: Object.fromEntries([...(run.droppedItems?.posts || []).filter((p) => p.why === 'seller'), ...run.posts].map((p) => [p.id, p])) });
      r.sellers ||= [];
      console.log(`Llama: drops ${r.drop.join(', ') || 'none'}${r.sellers.length ? `; other sellers' posts (their comment leads kept): ${r.sellers.join(', ')}` : ''}${r.asking.length ? `; asking: ${r.asking.join(', ')}` : ''}${r.notAsking.length ? `; not asking: ${r.notAsking.join(', ')}` : ''}${r.unclear ? `; ${r.unclear} without a clear answer, kept for the user to judge` : ''}.`);
    }
    let k = { add: [], first: [], drop: [] };
    const g = run.goal; const sg = g?.search;
    if (need.keywords && sg) {
      const kept = leadCount(run) - r.drop.filter((id) => /^c/.test(id) || run.posts.find((p) => p.id === id)?.asks).length;
      try {
        k = await keywordStep(s, { context: reviewContext(readConfig()), report: keywordReport(g.plan, goalKeywords(sg), sg.platforms), keywords: sg.keywords,
          userKeywords: sg.userKeywords || [], kept: Math.max(0, kept), target: g.target,
          // what real leads wrote (newest first, not the ones just dropped): keywords in their words
          leadTexts: [...run.leads, ...run.posts.filter((p) => p.asks)].filter((x) => !r.drop.includes(x.id)).reverse().map((x) => x.text).filter(Boolean),
          local: !!sg.area || localWords(`${readConfig().business?.description || ''} ${sg.keywords.join('. ')}`), area: sg.area || '' });
      } catch (e) { console.log(`Llama gave no keywords this time (${e.message.split('\n')[0]}).`); }
      console.log(`Llama keywords: ${k.add.length ? `adds ${k.add.join(', ')}` : 'adds none'}${k.first.length ? `; first: ${k.first.join(', ')}` : ''}${k.drop.length ? `; drops ${k.drop.join(', ')}` : ''}.`);
    }
    const csv = (a) => (a.length ? a.join(',') : undefined);
    need = await next({ ...opts, drop: csv(r.drop), sellers: csv(r.sellers), asking: csv(r.asking), 'not-asking': csv(r.notAsking), 'add-keywords': csv(k.add), 'keywords-first': csv(k.first),
      'drop-keywords': csv(k.drop), restore: undefined, 'stop-goal': false, drafts: undefined, list: false });
  }
  return need;
}

const kwKey = (k) => String(k || '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
/**
 * The AI agent's keyword changes between rounds: `first` moves to the front (added if new), `add`
 * goes after the user's, `drop` is removed. Never the same keyword twice (quotes and case aside).
 */
export function changeKeywords(keywords, { add = [], drop = [], first = [] } = {}) {
  const gone = new Set(drop.map(kwKey));
  const out = [];
  // a new keyword in a seller's words ("selling ...") would find other sellers: the thing itself instead
  for (const k of [...first, ...keywords, ...add.map((a) => sellerless(String(a || '')) || a)]) {
    const t = String(k || '').trim();
    if (t && !gone.has(kwKey(t)) && !out.some((x) => kwKey(x) === kwKey(t))) out.push(t);
  }
  return out;
}

/** For the AI agent, while the goal is open: what each keyword found, and its keyword step. */
function printKeywordStep(run, opts = {}) {
  const g = run.goal; const s = g?.search; if (!s) return;
  const plan = g.plan || { days: s.days, jobs: {} };
  const kws = goalKeywords(s);
  console.log(`\nKEYWORDS SO FAR (new posts found per platform, posts from the last ${plan.days} days):`);
  for (const l of keywordReport(plan, kws, s.platforms)) console.log(l);
  const left = planQueue(jobsFor(s.platforms, kws, { facebookGroups: s.groups || [] }, {}), plan).pending.length;
  const local = !!s.area || localWords(`${readConfig().business?.description || ''} ${(s.userKeywords || s.keywords).join('. ')}`);
  console.log(agentLine(opts, `KEYWORDS NEEDED: ${run.reviewed ? `${leadCount(run)} of ${g.target} leads kept so far` : `${leadCount(run)} possible lead${leadCount(run) === 1 ? '' : 's'} before your check (goal ${g.target})`}. Judge which keywords work for what the user promotes and, on the same report command,`
    + ` add 5 to 10 new ones that people who could become leads would type (their questions, problems, needs, comparisons, everyday names; ${local ? (s.area ? `adding "${String(s.area).split(',')[0].trim()}" to some is fine` : '"near me" on some is fine: the user works locally') : 'no "near me" and no places: the user named none'})`
    + ' with --add-keywords "a,b"; put the most promising first with --keywords-first "a,b"; drop ones that cannot work with --drop-keywords "x" (the user\'s own keywords stay unless they found nothing anywhere).'
    + `${s.platforms.some((p) => p === 'quora' || p === 'facebook') ? ' Quora and searches inside Facebook groups find far more with short keywords (1 to 3 words, such as "usb wifi" or "wifi dongle") than with long phrases.' : ''}`
    + ` ${left ? `${left} search${left === 1 ? ' is' : 'es are'} not done yet in this date window; they come first.` : 'Everything has been searched in this date window.'}`
    + `${widerDays(plan.days) && widenOf(s.widen, 'auto') === 'auto' ? ` After one pass of the keywords and one more round with yours, the date window grows to ${widerDays(plan.days)} days.` : ''}`));
  const lr = plan.lastRound;
  const ask = widenOf(s.widen, 'auto') === 'ask';
  console.log(agentLine(opts, `DATE WINDOW: posts from the last ${plan.days} days${lr ? ` (the last round: ${lr.fresh} new post${lr.fresh === 1 ? '' : 's'}, ${lr.old} older one${lr.old === 1 ? '' : 's'} left out)` : ''}.`
    + (plan.days >= 365 ? ' That is a year, the most.' : ask
      ? ' The user wants to be asked before it looks further back. If you judge that older posts would bring more leads (many left out as too old, sparse platforms, a subject people ask about rarely), add --suggest-days N (up to 365) --days-why "one short sentence for the user" to the same report command; the form asks the user during the next round.'
      : ' It looks further back by itself once the keywords have had their pass (or after a round with nothing new but older posts). If you judge it should sooner, add --suggest-days N (up to 365) to the same report command.')
    + (g.daysAsk?.status === 'declined' ? ` (The user said no to ${g.daysAsk.days} days in round ${g.daysAsk.round}.)` : '')));
}

/**
 * What the form shows when a search or a round ends: a title, what happened (one line per
 * platform), and what happens next, so the page says what was really done.
 */
/** Why a round looks further back than the one before: who chose it, and their reason. */
export function widenReason({ g = {}, ask = null, allowed = null, dry = false, days = 30 } = {}) {
  if (ask?.status === 'allowed' || ask?.status === 'used') return `you allowed it${ask.by === 'agent' ? ', as your AI agent suggested' : ''}${ask.why ? `: ${ask.why}` : ''}`;
  if (allowed && g.allowDays) return `your AI agent chose it${g.allowWhy ? `: ${g.allowWhy}` : ''}`;
  return dry ? `the last round found no new posts from the last ${days} days, only older ones` : `the keywords had their pass in the last ${days} days`;
}

export function roundSummary({ result, review, goal = null, round = 1, kept = 0, total = null, skipped = [], cancelled = false, widened = null, newPosts = null, newLeads = null, widenWhy = '' }) {
  const posts = newPosts ?? result.total; const leads = newLeads ?? result.leads.length;
  const nP = `${posts} new post${posts === 1 ? '' : 's'}`; const nL = `${leads} possible lead${leads === 1 ? '' : 's'} in their comments`;
  const title = cancelled ? 'Stopped' : goal ? `Round ${round} finished` : 'Search finished';
  const lead = [`Found ${nP} and ${nL}${review === 'agent' && (posts || leads) ? ', before your AI agent\'s check' : ''}.${widened ? ` This round looked back ${widened} days, further than before (${widenWhy || 'the keywords had their pass in the shorter window'}).` : ''}`];
  const bullets = [...(result.lines || []), ...(skipped.length ? [`Skipped: ${names(skipped)}`] : [])];
  // the same lines grouped by round, each platform a bullet and its notes under it
  const report = reportGroups(bullets);
  const groups = (result.groupsFound || []).map((g) => ({ url: g.url, name: g.name, meta: g.meta || '', ...(g.join ? { join: g.join } : {}), searched: (result.jobs || []).filter((j) => j.group === g.url && !j.hidden).length }));
  const until = goal ? new Date((Date.parse(goal.startedAt) || Date.now()) + (goal.maxHours || 4) * 3600000).toISOString() : null;
  const next = [];
  if (cancelled) next.push('What was found so far is kept.' + (review === 'agent' && (posts || leads) ? ' Your AI agent checks it, then the Search results and Leads in comments pages open here, in new tabs.' : ''));
  else if (review === 'agent' && goal) {
    next.push(posts || leads ? `Your AI agent now checks these against what you promote and keeps the real leads (${kept} of ${goal.target} kept so far).`
      : `Nothing new to check this time (${kept} of ${goal.target} leads kept so far).`);
    next.push('While there are fewer leads than your goal, your AI agent adds keywords that fit what you promote, and the next round starts on this page by itself: '
      + 'first the searches not done yet, then ' + (goal.search?.widen === 'ask' ? 'posts from further back, if you allow it when this page asks.' : 'posts from further back, once every keyword has been searched.'));
    next.push(`It stops when the goal is reached or at {until}; then the Search results and Leads in comments pages open here, in new tabs.`);
  } else if (goal) {
    next.push(`Leads so far: ${total ?? kept} of ${goal.target}. While there are fewer, the next round starts on this page by itself: first the searches not done yet, then posts from further back${goal.search?.widen === 'ask' ? ', if you allow it when this page asks' : ''}.`);
    next.push('It stops when the goal is reached or at {until}; then the Search results and Leads in comments pages open here, in new tabs.');
  } else if (review === 'agent') {
    next.push(posts || leads ? 'Your AI agent now checks them against what you promote. Then the Search results and Leads in comments pages open here, in new tabs.'
      : 'Nothing was found, so there is nothing to check. Ask your AI agent to search again with other keywords or a longer date window.');
  } else next.push('The Search results and Leads in comments pages open in new tabs of this window.');
  const asked = groups.filter((g) => g.join === 'questions');
  if (asked.length) next.push(`${asked.length === 1 ? 'One new group asks' : `${asked.length} new groups ask`} a few questions before you can join, so ${asked.length === 1 ? 'it was' : 'they were'} not joined for you: ${asked.map((g) => g.name).join(', ')}. If you like, open ${asked.length === 1 ? 'it' : 'them'} on Facebook, answer and press Join yourself. ${asked.length === 1 ? 'It is' : 'They are'} public, so ${asked.length === 1 ? 'it is' : 'they are'} searched anyway; the next search form lists ${asked.length === 1 ? 'it' : 'them'} so you can keep ${asked.length === 1 ? 'it' : 'them'} searched or take ${asked.length === 1 ? 'it' : 'them'} out.`);
  return { title, lead, bullets, report, groups: groups.map((g) => ({ ...g, label: groupSearchedLabel(g) })), groupsHead: groups.length ? groupsHead(groups) : '', groupsNote: groups.length ? GROUPS_NOTE : '', next, until };
}

/** Closes every tab of the window except `keep` (the search tab, a leftover page). */
/**
 * The end of a round that the AI agent (or the local Llama) checks before the pages open: nothing
 * for the user to do yet, so the window stays minimized (live test 18: it came up in front of the
 * user at each check). The pages bring it into view when they open; a window the user is watching
 * is left where they have it.
 */
export async function awayForCheck(tab, review, opts = {}) {
  if (!tab || tab.isClosed?.() || review === 'none' || !review || opts['no-minimize']) return;
  await setWindow(tab, 'minimized');
}
async function closeOtherTabs(browser, keep) {
  windowWatch.ownAt = Date.now(); // the tab left shows and takes the focus: that is not the user
  if (!browser || !isConnected(browser)) return;
  for (const t of await browser.pages().catch(() => [])) if (t !== keep && !t.isClosed()) await t.close().catch(() => {});
}

/** What the user promotes and the leads they want, printed for the AI agent before its check. */
function printReviewContext() {
  const ctx = reviewContext(readConfig());
  console.log(ctx ? `\n${ctx}` : '\nWHAT THE USER PROMOTES: not described yet (ask them, then: setup.js init --description "..." --lead "...").');
}

/** Keyword ideas the AI agent wrote before (shown on the form until it asks for new ones). */
function earlierIdeas() {
  const list = readIdeas(IDEAS_FILE());
  if (!list?.length) return null;
  let at = new Date().toISOString(); try { at = fs.statSync(IDEAS_FILE()).mtime.toISOString(); } catch { /* none */ }
  return { status: 'ready', at, list, earlier: true };
}

async function closeWindow(browser, opts) {
  if (opts['keep-open']) browser.disconnect();
  else { await browser.close().catch(() => {}); fs.rmSync(STATE, { force: true }); }
}

/**
 * What the form starts with for a platform: Search when it was searched last time (or named on the
 * command), "Not this time" when the user chose that last time, web search when it is set to that,
 * otherwise "Not this time".
 */
export function firstChoice(p, { pre = [], skip = [], allowed = [], acceptRisk = false, fromCommand = false, last = {}, source, saved = true }) {
  if (pre.includes(p) && !skip.includes(p) && (!BROWSER_RISKY.includes(p) || allowed.includes(p) || acceptRisk)) return 'search';
  if (!fromCommand && Array.isArray(last.notThisTime) && last.notThisTime.includes(p)) return 'skip';
  return source === 'web' && saved ? 'web' : 'skip';
}

/**
 * The settings of the last search (the form's or --no-form's), kept in config.json so the next run
 * starts from them: lastSearch {platforms, notThisTime, keywords, days, pace, perPlatform, idleMinutes}. The
 * keywords also join the saved keywords (ranking uses those) and the days become maxAgeDays.
 */
export function saveLastSearch(last, { groups = null, keep = [], file = path.join(DIR, 'config.json') } = {}) {
  const cur = readJson(file, {});
  // the form's list: keywords removed there are gone, new ones are kept. `keep`: saved keywords that
  // were not on show (a search with --keywords, or --no-form's first few), so not removed by anyone
  cur.keywords = [...new Set([...last.keywords, ...(keep || [])])];
  cur.maxAgeDays = last.days;
  if (groups) { cur.facebookGroups = groups; if (typeof last.subject === 'string') cur.facebookGroupsSubject = last.subject; }
  cur.lastSearch = { ...last, at: new Date().toISOString() };
  writeJson(file, cur);
}

// how alike two descriptions are: the share of the shorter one's content words found in the other (as on the form)
const descWords = (t) => new Set(String(t || '').toLowerCase().replace(/-/g, '').replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter((w) => w.length > 3));
export function descAlike(a, b) { const x = descWords(a); const y = descWords(b); if (!x.size || !y.size) return 0; let n = 0; for (const w of x) if (y.has(w)) n++; return n / Math.min(x.size, y.size); }
/**
 * Saved Facebook groups that belong to an earlier subject: all of them when they were saved for a
 * description unlike today's; for groups saved before that was noted, the ones whose address names
 * something (not a number) and shares no word with what is promoted now.
 */
export function groupsOffSubject(groups = [], cfg = {}, subject = '') {
  if (!groups.length || !subject) return [];
  if (typeof cfg.facebookGroupsSubject === 'string') return descAlike(cfg.facebookGroupsSubject, subject) < 1 / 3 ? [...groups] : [];
  const stop = new Set('best good cheap sale sell selling help with from your that this near quality online shop store group groups people service services'.split(' '));
  const words = [...new Set(`${subject} ${(cfg.offerings || []).join(' ')}`.toLowerCase().replace(/-/g, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !stop.has(w)))];
  return groups.filter((g) => { const slug = (String(g).match(/\/groups\/([^/?#]+)/) || [])[1] || ''; return slug && !/^\d+$/.test(slug) && !words.some((w) => slug.toLowerCase().replace(/[-_.]/g, '').includes(w)); });
}

/** The desk's Llama line: an installed Ollama that is not running is started first (no download). */
async function deskLlama(s, start = true) {
  const st = await llamaStatus(s);
  if (st.status === 'ready' || st.status === 'no-model') await adoptServer(); // left by an ended run: stopped with this desk
  return start && st.status === 'not-running' && (await startInstalled(s)) ? llamaStatus(s) : st;
}

/**
 * A line for the AI agent that runs this skill. With the local Llama as the AI, Llama answers it in
 * this same process, so the line says so and carries no marker an AI agent would act on.
 */
export function agentLine(opts, line) {
  if (!agentIsLlama(opts)) return line;
  return line.replace(/^(\s*)(REVIEW NEEDED|KEYWORDS NEEDED|LEAD GOAL):/, (m, sp, k) => `${sp}For the local Llama (it answers this itself; nothing for you to do), ${k.toLowerCase()}:`);
}

/** `search`: the form in the window by default; `--no-form` runs straight from the options. */
async function search(opts) {
  if (!opts['no-form']) return searchWithForm(opts);
  const cfg = readConfig();
  const last = cfg.lastSearch || {};
  const { platforms, refused, skipped: left } = planPlatforms(cfg, opts);
  if (refused.length) console.log(`Skipping ${refused.join(', ')}: browsing them needs the user's OK (setup.js init --browser-ok ${refused.join(',')}). Use web search for them instead.`);
  if (!platforms.length && left.length) return console.log(`Nothing to search: every platform was left out (--skip ${left.join(',')}).`);
  if (!platforms.length) throw new Error('No platforms to search in the browser. Pass --platforms, or set them with setup.js init.');
  const keywords = (list(opts.keywords).length ? list(opts.keywords) : Array.isArray(last.keywords) && last.keywords.length ? last.keywords : cfg.keywords || []).slice(0, Number(opts['max-keywords'] || 5));
  if (!keywords.length) throw new Error('No keywords: pass --keywords "a,b" or set keywords with setup.js init');
  const days = Number(opts.days || last.days || cfg.maxAgeDays || 30);
  const scrolls = Number(opts.scrolls || 4);
  const paceName = PACES[opts.pace] ? opts.pace : PACES[last.pace] ? last.pace : 'normal';
  const pace = PACES[paceName];
  const target = targetOf(opts['per-platform'], targetOf(last.perPlatform));
  const idleMin = idleOf(opts['idle-minutes'], idleOf(last.idleMinutes));
  const withComments = opts['no-comments'] ? false : opts.comments ? true : last.comments !== false;
  const { sweepId, done } = doneSet(opts);
  const area = typeof opts.area === 'string' && opts.area.trim() ? { place: opts.area.trim(), mode: opts['area-only'] ? 'only' : 'first' } : null;
  const leadTarget = goalOf(opts['lead-target']);
  // with a lead goal every search counts (the run skips the posts it already has), not the sweep's list
  const jobs = jobsFor(platforms, area && opts['area-search'] ? withArea(keywords, area.place) : keywords, cfg, opts).filter((j) => leadTarget || !done.has(jobKey(j)));
  if (!jobs.length) return console.log('Every search for this sweep is already done. Next: rank.js ingest (or --restart to search again).');
  if (opts['lead-target'] !== undefined && !leadTarget) throw new Error(`--lead-target: a number from 1 to ${GOAL_MAX}`);
  if (leadTarget && !withComments) throw new Error('--lead-target counts the leads in comments: leave out --no-comments.');
  const goal = leadTarget ? { target: leadTarget, maxHours: hoursOf(opts['max-hours']), startedAt: new Date().toISOString(), search: { platforms, keywords, userKeywords: [...keywords], groups: list(opts.groups).length ? list(opts.groups) : cfg.facebookGroups || [],
    days, pace: paceName, perPlatform: 0, idleMinutes: idleMin, scrolls, area: area?.place, areaSearch: !!(area && opts['area-search']) } } : null;
  const deadline = goal ? Date.parse(goal.startedAt) + goal.maxHours * 3600000 : 0;

  notice([...new Set(jobs.map((j) => j.p))], jobs.length, scrolls, pace, await windowNote(opts), { target, idleMin, comments: withComments });
  saveLastSearch({ platforms, keywords, days, pace: paceName, perPlatform: target, idleMinutes: idleMin, comments: withComments }, { keep: cfg.keywords });
  const { browser, page } = await openWindow(opts, { quiet: true });
  const logins = await ensureLogins(browser, page, [...new Set(jobs.map((j) => j.p))], opts, pace);
  const skipped = [...logins.skipped];
  if (!logins.platforms.length) {
    browser.disconnect();
    console.log('Nothing to search: none of these platforms is logged in.');
    return skippedNote(skipped);
  }
  if (!opts['no-minimize']) await setWindow(page, 'minimized');
  let result;
  try {
    result = await runJobs({ browser, page, jobs: jobs.filter((j) => logins.platforms.includes(j.p)), days, scrolls, pace, opts, done, sweepId, skipped,
      ui: interactive(opts) ? ttyUi : null, deadline, target: goal ? 0 : target, idleMin, terms: topicTerms(readConfig(), keywords), withComments, cfg: readConfig() });
  } finally { if (!result) await closeWindow(browser, opts); }
  if (goal) goal.plan = firstPlan(days, result.jobs, keywords);
  await finishRun(result, skipped, opts, browser, goal, area);
}

/** Facebook groups the form's list keeps, at most (live test 12: a cut at 20 dropped 19 of 39 without a word). */
export const GROUPS_LIST_MAX = 100;
/** New public Facebook groups a search finds when it starts (0 to GROUPS_MAX; 5 unless the user said otherwise). */
export const groupsOf = (v, fb = GROUPS_PER_TURN) => { const n = Math.round(Number(v)); return v !== '' && v != null && Number.isFinite(n) && n >= 0 ? Math.min(GROUPS_MAX, n) : fb; };

/**
 * Finds up to `want` new public Facebook groups about what the user promotes with Facebook's own
 * group search (search engines hardly list Facebook groups), in `page`, slowly: the most relevant,
 * busiest and biggest first; none the user belongs to or already searches (`exclude`). It only
 * reads (joinGroups joins afterwards, when allowed). Returns {groups, wall}: wall 'login' | 'check' when Facebook stopped it.
 */
export async function findPublicGroups(page, { keywords = [], profile = {}, area = '', exclude = [], want = GROUPS_PER_TURN, pace, wallOf: wallFn = tabWall, searches = [] } = {}) {
  if (!want) return { groups: [], wall: null };
  const phrases = subjectPhrases(profile.description);
  // the AI agent's searches name the communities where the leads gather: they come first
  const terms = [...searches, ...keywords, ...(profile.offerings || []), ...phrases];
  const cards = [];
  const best = (n = want) => rankGroups(cards, { terms, subject: [...keywords, ...(profile.offerings || []), ...phrases], area, exclude, max: n });
  const queries = groupQueries(keywords, area, Math.min(16, searches.length + 3 + Math.ceil(want / 3)), phrases, searches);
  for (const [i, q] of queries.entries()) {
    if (i) await wait(pace.between.map((x) => x / 4));
    await page.goto(`https://www.facebook.com/search/groups/?q=${encodeURIComponent(q)}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await wait(pace.load);
    const w = await wallFn(page);
    if (w) return { groups: best(), wall: w };
    await humanScroll(page, 3, pace);
    cards.push(...(await evalIn(page, facebookGroupCards).catch(() => [])).map((c) => ({ ...c, name: decodeHtml(c.name), ...(c.meta ? { meta: decodeHtml(c.meta) } : {}) })));
    if (best().filter((g) => g.members >= MIN_MEMBERS).length >= want) break;
  }
  return { groups: best(), wall: null };
}

/**
 * A group whose joining had any problem is never tried again by the search: it asks questions, Join
 * did not seem to work, there was no Join button, or Facebook showed a login or a check (then the
 * groups after it are not tried either). It is listed at the end for the user to join themselves.
 */
export const JOIN_PROBLEM = new Set(['questions', 'unknown', 'no-button', 'wall', 'not-tried']);
export const JOIN_PROBLEM_LABEL = { questions: 'asks questions first', unknown: 'Join may not have worked', 'no-button': 'no Join button showed', wall: 'Facebook showed a login or a check', 'not-tried': 'not tried: Facebook showed a login or a check before it' };
/** What joining gave, kept in config.json: each group's state, and the groups with a join problem (listed at the end and on the next form). */
function keepJoins(joined = []) {
  if (!joined.length) return;
  const file = path.join(DIR, 'config.json'); const cur = readJson(file, {});
  const joins = { ...(cur.facebookGroupJoins || {}) };
  for (const j of joined) joins[j.url] = { join: j.join, name: j.name || null, at: j.at || new Date().toISOString() };
  const asked = [...(cur.facebookGroupsToJoin || []).filter((x) => !joined.some((j) => j.url === x.url)), ...joined.filter((j) => JOIN_PROBLEM.has(j.join)).map((j) => ({ url: j.url, name: j.name || null, why: j.join }))];
  writeJson(file, { ...cur, facebookGroupJoins: joins, facebookGroupsToJoin: asked });
}
/** The form's answer about the groups that ask questions: unticked ones leave that list (and the groups list). */
function saveToJoin(toJoin = []) {
  const drop = new Set(toJoin.filter((x) => x.search === false || x.joined || x.forget).map((x) => x.url));
  if (!drop.size) return;
  const file = path.join(DIR, 'config.json'); const cur = readJson(file, {});
  const joins = { ...(cur.facebookGroupJoins || {}) };
  for (const x of toJoin) if (x.joined) joins[x.url] = { ...(joins[x.url] || {}), join: 'joined-by-you', at: new Date().toISOString() };
  writeJson(file, { ...cur, facebookGroupJoins: joins, facebookGroupsToJoin: (cur.facebookGroupsToJoin || []).filter((x) => !drop.has(x.url)) });
}
/** At most this many new groups are joined in one search (the form's number; 3 unless the user says otherwise). */
export const JOIN_MAX = 5;
export const JOIN_DEFAULT = 3;
/** In the page: the group's join button and membership, from its buttons' labels. */
export function groupJoinState() {
  const label = (b) => (b.getAttribute('aria-label') || b.innerText || '').trim().replace(/\s+/g, ' ');
  const btns = [...document.querySelectorAll('[role="button"], button')].filter((b) => b.getClientRects().length && !b.closest('[role="dialog"]'));
  const has = (re) => btns.some((b) => re.test(label(b)));
  return { join: has(/^join( group)?$/i), pending: has(/^(cancel request|pending|request sent|requested)$/i), member: has(/^(joined|leave group|member)$/i) };
}
/** In the page: clicks the group's own Join button (one click, as a person would). True when found. */
export function clickJoin() {
  const label = (b) => (b.getAttribute('aria-label') || b.innerText || '').trim().replace(/\s+/g, ' ');
  const b = [...document.querySelectorAll('[role="button"], button')].find((x) => x.getClientRects().length && !x.closest('[role="dialog"]') && /^join( group)?$/i.test(label(x)));
  if (!b) return false;
  b.scrollIntoView({ block: 'center' }); b.click(); return true;
}
/**
 * In the page: the dialog Facebook shows after Join when the group wants something first (membership
 * questions, rules to agree to, a form): its first words, or null. Such a group is not joined.
 */
export function joinDialog() {
  for (const d of document.querySelectorAll('[role="dialog"]')) {
    if (!d.getClientRects().length) continue;
    const t = (d.innerText || '').trim();
    if (d.querySelector('textarea, input[type="text"], input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"], [role="textbox"], [contenteditable="true"]')
      || /\b(questions?|answer|rules|agree|participant|membership|submit)\b/i.test(t)) return t.slice(0, 160) || 'a form';
  }
  return null;
}
/** In the page: closes that dialog without sending anything (its Close button). */
export function closeJoinDialog() {
  for (const d of document.querySelectorAll('[role="dialog"]')) {
    const c = d.querySelector('[aria-label="Close"], [aria-label="Cancel"], [aria-label="Close dialog"]');
    if (c) { c.click(); return true; }
  }
  return false;
}
/**
 * Joins the most relevant new groups, carefully: one at a time, minutes apart at random (longer at a
 * slower pace), at most `max`. A group whose Join opens questions, rules or a form is not joined:
 * the dialog is closed unanswered and the group stays in the list (it is public, so it is searched
 * anyway); the user can answer and join it themselves. Returns [{url, name, join}], join being
 * 'joined' | 'requested' (an admin approves) | 'member' (already) | 'questions' | 'no-button' | 'wall'.
 */
/** The pauses around one Join, in seconds: the page opening, looking at the group, the answer, closing a dialog. */
export const JOIN_WAITS = { open: [2, 5], look: [3, 8], settle: [3, 6], close: [1.5, 3] };
export async function joinGroups(page, groups, { max = JOIN_DEFAULT, pace, wallOf: wallFn = wallOf, gap = null, waits = JOIN_WAITS, log = console.log } = {}) {
  const out = [];
  for (const [i, g] of groups.slice(0, max).entries()) {
    if (halted) break;
    if (i) await pause(gap || [pace.between[0] * 1.5, pace.between[1] * 2]);
    if (halted) break;
    await page.goto(g.url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await wait(pace.load); await wait(waits.open);
    const w = await wallFn(page);
    if (w) { out.push({ ...g, join: 'wall' }); log(`  ${g.name}: Facebook ${w === 'login' ? 'asked for a login' : 'showed a check'}; no more groups are joined this time`); break; }
    const before = await evalIn(page, groupJoinState).catch(() => ({}));
    let join = before.member ? 'member' : before.pending ? 'requested' : !before.join ? 'no-button' : null;
    if (!join) {
      await wait(waits.look); // a person looks at the group before pressing Join
      if (!await evalIn(page, clickJoin).catch(() => false)) join = 'no-button';
      else {
        await wait(waits.settle);
        let dlg = await evalIn(page, joinDialog).catch(() => null);
        let after = dlg ? {} : await evalIn(page, groupJoinState).catch(() => ({}));
        // Facebook can be slow to show the answer: it is awaited for up to waits.confirm seconds (live
        // test 14 read "Join group" 3-6 s after the click and saved a group the account had joined as 'no-button')
        const until = Date.now() + (waits.confirm ?? 15) * 1000;
        while (!dlg && !after.member && !after.pending && Date.now() < until && !halted) {
          await sleep(1500);
          dlg = await evalIn(page, joinDialog).catch(() => null);
          if (!dlg) after = await evalIn(page, groupJoinState).catch(() => ({}));
        }
        if (dlg) {
          join = 'questions';
          await wait(waits.close);
          if (!await evalIn(page, closeJoinDialog).catch(() => false)) await page.keyboard.press('Escape').catch(() => {});
          await wait(waits.close);
          // a "discard?" question after closing: leave it unsent
          if (await evalIn(page, joinDialog).catch(() => null)) await page.keyboard.press('Escape').catch(() => {});
        } else {
          // still "Join": the page is read once more after a reload (nothing is clicked again)
          if (!after.member && !after.pending && after.join) {
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
            await wait(pace.load);
            after = await evalIn(page, groupJoinState).catch(() => ({}));
          }
          join = after.member ? 'joined' : after.pending ? 'requested' : after.join ? 'unknown' : 'joined';
        }
      }
    }
    out.push({ ...g, join, at: new Date().toISOString() });
    log(`  ${g.name}: ${JOIN_SAID[join]}`);
  }
  return out;
}
export const JOIN_SAID = { joined: 'joined', requested: 'asked to join (an admin of the group approves)', member: 'you are already a member', questions: 'not joined: it asks questions (or rules to agree to) first; you can answer them and join it yourself',
  'no-button': 'not joined: no Join button showed', unknown: 'Join was pressed, but the page still shows Join: it may not have worked (check the group yourself)', wall: 'not joined: Facebook stopped it' };
/** The groups to join: the most relevant first, then the busiest (rankGroups' order breaks ties). */
export const joinOrder = (groups = []) => groups.map((g, i) => ({ g, i })).sort((a, b) => ((b.g.relevance || 0) - (a.g.relevance || 0)) || a.i - b.i).map((x) => x.g);

/**
 * The form flow: the window opens on a local form that shows every platform's login, and the
 * user picks what to search this time. Then it opens the login page of each chosen platform that
 * is not logged in, waits while the user logs in, minimizes the window and searches.
 */
/**
 * The search with the form. Stop (during the logins or the search) ends the search at once, closes
 * its tabs and shows the form again, with the choices just made, for a new search: what was found
 * so far is left unchecked (its raw files stay in leadfinder/raw). Closing the window ends it all.
 */
async function searchWithForm(opts) {
  for (let o = opts; ;) {
    if (await searchWithFormOnce(o) !== 'again') return;
    o = { ...opts, _again: true };
  }
}
/** Ends the search at once (Stop): every wait ends, and the search tabs close (the form tab stays). */
async function stopSearch(browser, formTab) {
  setHalted(true);
  if (browser && isConnected(browser)) await closeOtherTabs(browser, formTab).catch(() => {});
}
/** The options a new search after Stop keeps from the command that ran (not the AI agent's decisions). */
const searchOpts = (opts) => Object.fromEntries(Object.entries(opts).filter(([k]) => !DECISIONS.includes(k) && !['days-why', 'restart'].includes(k)));
export const STOPPED_LINE = 'STOPPED by the user: the search tabs are closed and the form is open again in the Social Lead Finder window for a new search (what was found so far is not checked: nothing for you to do until the user presses Start).';

async function searchWithFormOnce(opts) {
  setHalted(false);
  const cfg = readConfig();
  // saved keywords and products in a seller's words ("selling ...", "best selling ...") find other
  // sellers' adverts, not people who want one: the form shows the thing itself instead, and says so
  const kwFix = list(opts.keywords).length ? { list: list(opts.keywords), changed: [] } : sellerlessList(cfg.keywords || []);
  const prodFix = sellerlessList(profileOf(cfg).offerings || []);
  const allKw = kwFix.list;
  const kwMap = new Map(kwFix.changed);
  if (!allKw.length) throw new Error('No keywords: pass --keywords "a,b" or set keywords with setup.js init');
  const by = sourcesFor({ ...cfg, platforms: PLATFORMS, sources: { ...(cfg.sources || {}), api: null } });
  const chosenCfg = cfg.platforms || PLATFORMS;
  const allowed = cfg.sources?.browser ?? BROWSER_DEFAULT;
  const skip = list(opts.skip).map((p) => platformName(p) || p);
  // the form starts from the settings of the last search (options passed now win)
  const last = cfg.lastSearch || {};
  const pre = list(opts.platforms).length ? list(opts.platforms).map((p) => platformName(p) || p)
    : Array.isArray(last.platforms) ? last.platforms.filter((p) => SITES[p]) : chosenCfg.filter((p) => by[p] === 'browser');
  const lastKw0 = Array.isArray(last.keywords) ? [...new Set(last.keywords.map((k) => (kwMap.has(k) ? kwMap.get(k) : k)))].filter((k) => k && allKw.includes(k)) : [];
  // keywords and groups kept from a search about something else: taken out on the form (Undo there)
  const subjectNow = profileOf(cfg).description || '';
  const oldSubject = typeof last.subject === 'string' && !!subjectNow && descAlike(last.subject, subjectNow) < 1 / 3;
  const lastKw = oldSubject ? [] : lastKw0;
  const savedGroups = list(opts.groups).length ? list(opts.groups) : Array.isArray(cfg.facebookGroups) ? cfg.facebookGroups : [];
  // groups saved for another subject, and buy-and-sell groups or ones that gave nothing in many searches (with why)
  const groupsWhy = list(opts.groups).length ? [] : staleGroups(savedGroups, { names: cfg.facebookGroupNames || {}, yields: cfg.facebookGroupYield || {} });
  const staleGroupsNow = list(opts.groups).length ? [] : [...new Set([...groupsOffSubject(savedGroups, cfg, subjectNow), ...groupsWhy.map((g) => g.url)])];
  const pace0 = PACES[opts.pace] ? opts.pace : PACES[last.pace] ? last.pace : 'normal';
  const formMinutes = Number(opts['form-timeout'] || 30);
  const loginMinutes = Number(opts['login-timeout'] || 30);
  const state = {
    phase: 'checking',
    platforms: PLATFORMS.map((p) => ({
      id: p, name: SITES[p].name, loggedIn: null, risky: BROWSER_RISKY.includes(p), riskAccepted: allowed.includes(p) || !!opts['accept-risk'], source: by[p],
      choice: firstChoice(p, { pre, skip, allowed, acceptRisk: !!opts['accept-risk'], fromCommand: list(opts.platforms).length > 0, last, source: by[p], saved: chosenCfg.includes(p) }),
      note: by[p] === 'web' && chosenCfg.includes(p) ? 'Set to free web search (your AI agent runs it). Choose Search to use this window this time.' : !chosenCfg.includes(p) ? 'Not in your saved platforms.' : '',
    })),
    keywords: allKw, selectedKeywords: list(opts.keywords).length || !lastKw.length ? allKw.slice(0, Number(opts['max-keywords'] || 5)) : lastKw,
    days: Number(opts.days || last.days || cfg.maxAgeDays || 30), pace: pace0, paces: PACES, scrolls: Number(opts.scrolls || 4),
    perPlatform: targetOf(opts['per-platform'], targetOf(last.perPlatform)), idleMinutes: idleOf(opts['idle-minutes'], idleOf(last.idleMinutes)),
    idleBy: opts['idle-minutes'] !== undefined ? Object.fromEntries(PLATFORMS.map((p) => [p, idleOf(opts['idle-minutes'])])) : idleByOf(last.idleBy, IDLE_DEFAULT),
    widenMode: widenOf(last.widen), quoraAnswers: last.quoraAnswers !== false,
    keywordsCleared: oldSubject && lastKw0.length ? lastKw0 : null, groupsCleared: staleGroupsNow.length ? staleGroupsNow : null,
    groupsClearedWhy: groupsWhy.length ? { sale: groupsWhy.filter((g) => g.why === 'sale').length, nothing: groupsWhy.filter((g) => g.why === 'nothing').length, tips: groupsWhy.filter((g) => g.why === 'tips').length } : null,
    sellerWords: kwFix.changed.length || prodFix.changed.length ? { keywords: kwFix.changed, products: prodFix.changed } : null,
    comments: opts['no-comments'] ? false : last.comments !== false,
    leadTarget: opts['lead-target'] !== undefined ? goalOf(opts['lead-target']) : goalOf(last.leadTarget), maxHours: hoursOf(opts['max-hours'], hoursOf(last.maxHours)),
    limits: { perPlatformMax: TARGET_MAX, idleMax: IDLE_MAX, goalMax: GOAL_MAX, hoursMax: HOURS_MAX },
    groups: savedGroups.filter((g) => !staleGroupsNow.includes(g)),
    // an area only when the user typed one in the form (or passed --area): the search stays area-agnostic otherwise
    area: typeof opts.area === 'string' ? opts.area : typeof last.area === 'string' ? last.area : '',
    orderMode: last.orderMode === 'mine' ? 'mine' : 'yield', platformOrder: orderOf(last.platformOrder), platformYield: cfg.platformYield || {},
    areaMode: last.areaMode === 'only' ? 'only' : 'first', areaSearch: !!last.areaSearch, fbGroups: null, loginCheck: null, groupsToFind: groupsOf(last.groupsToFind), goalRoundPosts: GOAL_ROUND_POSTS,
    joinGroups: last.joinGroups !== false, joinMax: Math.min(JOIN_MAX, Math.max(1, Number(last.joinMax) || JOIN_DEFAULT)), joinLimit: JOIN_MAX,
    toJoin: (cfg.facebookGroupsToJoin || []).map((x) => ({ url: x.url, name: x.name || x.url })),
    profile: { ...profileOf(cfg), offerings: prodFix.list }, profileLimits: PROFILE_LIMITS, ideas: earlierIdeas(), promoNote: PROMO_NOTE,
    login: {}, progress: {}, wall: null, skipped: [], message: '',
    // who checks the leads and picks keywords: the user's AI agent, or the free Llama on this computer
    ai: { choice: agentIsLlama(opts) ? 'llama' : 'agent', llama: { status: 'checking' }, setup: { status: 'idle' } },
  };
  const P = (id) => state.platforms.find((p) => p.id === id);
  // the AI chosen in the form: the local Llama checks every search before the pages open
  const useAi = (ai) => {
    state.ai.choice = ai === 'llama' ? 'llama' : 'agent';
    opts.agent = ai === 'llama' ? 'llama' : 'host';
    if (ai === 'llama' && !opts['review-first']) { opts['review-first'] = true; opts._llamaReview = true; }
    if (ai !== 'llama' && opts._llamaReview) { delete opts['review-first']; delete opts._llamaReview; }
  };
  const llamaS = () => loadSettings(opts);
  const llamaStop = new AbortController(); // the form is cancelled or closed: a running setup stops (it resumes next time)
  async function refreshLlama() {
    state.ai.llama = await llamaSetupStatus(llamaS()).catch((e) => ({ status: 'error', reason: e.message }));
    return state.ai.llama;
  }
  // the setup the user agreed to in the form's popup (or an installed Ollama that only needs starting)
  async function runLlamaSetup() {
    if (state.ai.setup.status === 'running') return;
    state.ai.setup = { status: 'running', step: 'check', text: 'Checking this computer', pct: null };
    console.log('LLAMA SETUP: the user chose the free local Llama as their AI; this tool downloads, installs and starts it (nothing for you to do; the form waits).');
    const ok = await setupLlama(llamaS(), { job: state.ai.setup, signal: llamaStop.signal });
    if (llamaStop.signal.aborted) return;
    await refreshLlama();
    // still chosen (the user may have gone back to their AI agent meanwhile): kept as their AI
    if (ok && state.ai.choice === 'llama') {
      const file = path.join(DIR, 'config.json'); const cur = readJson(file, {});
      cur.agent = 'llama'; writeJson(file, cur);
      useAi('llama');
    }
  }
  let resolveChoice; const choiceP = new Promise((r) => { resolveChoice = r; });
  let cancelled = false; let stopped = false; let closed = false; const skipReq = new Set();
  let browser; let work; let formTab; const loginTabs = {};

  const form = await startForm(state, {
    onSubmit(c) {
      if (state.phase !== 'choose') return { error: 'Please wait until the logins have been checked.' };
      const choice = c?.choice || {};
      const search = PLATFORMS.filter((p) => choice[p] === 'search');
      const web = PLATFORMS.filter((p) => choice[p] === 'web');
      const notNow = PLATFORMS.filter((p) => choice[p] === 'skip');
      const keywords = [...new Set((Array.isArray(c.keywords) ? c.keywords : []).map((k) => String(k).trim()).filter(Boolean))].slice(0, 25);
      if (!search.length) return { error: 'Choose at least one platform to search.' };
      if (!keywords.length) return { error: 'Choose at least one keyword.' };
      const risky = search.filter((p) => BROWSER_RISKY.includes(p) && !P(p).riskAccepted);
      if (risky.length && !c.acceptRisk) return { error: `Tick the account-risk box to search ${names(risky)}.` };
      const days = Math.min(365, Math.max(1, Math.round(Number(c.days) || state.days)));
      const listed = [...new Set((Array.isArray(c.groups) ? c.groups : []).map((g) => String(g).trim()).filter((g) => /^https:\/\/(www\.|m\.)?facebook\.com\/groups\//i.test(g)))];
      // groups that asked questions when they were to be joined: the user keeps them searched or not
      const toJoin = Array.isArray(c.toJoin) ? c.toJoin.filter((x) => x && typeof x.url === 'string') : [];
      const dropAsked = new Set(toJoin.filter((x) => x.search === false).map((x) => x.url));
      const keepAsked = toJoin.filter((x) => x.search !== false).map((x) => x.url);
      const groups = [...new Set([...listed.filter((u) => !dropAsked.has(u)), ...keepAsked])].slice(0, GROUPS_LIST_MAX);
      if (listed.length > GROUPS_LIST_MAX) console.log(`Facebook groups: the first ${GROUPS_LIST_MAX} of the ${listed.length} listed are kept.`);
      const joinMax = c.joinGroups === false ? 0 : Math.min(JOIN_MAX, Math.max(1, Math.round(Number(c.joinMax) || JOIN_DEFAULT)));
      saveToJoin(toJoin);
      const n = Number(c.perPlatform);
      if (!(n >= 1 && n <= TARGET_MAX)) return { error: `Results per platform: choose a number from 1 to ${TARGET_MAX}.` };
      // minutes without a new result, one number per platform (the old single number for the others)
      const given = c.idleBy && typeof c.idleBy === 'object' ? c.idleBy : {};
      const badIdle = search.find((p) => given[p] !== undefined && !(Number(given[p]) >= 1 && Number(given[p]) <= IDLE_MAX && Number.isInteger(Number(given[p]))));
      if (badIdle) return { error: `Minutes without a new result on ${SITES[badIdle].name}: choose a whole number from 1 to ${IDLE_MAX}.` };
      const m = c.idleMinutes !== undefined ? Number(c.idleMinutes) : IDLE_DEFAULT;
      if (!(m >= 1 && m <= IDLE_MAX)) return { error: `Minutes without new results: choose a number from 1 to ${IDLE_MAX}.` };
      const idleBy = idleByOf({ ...state.idleBy, ...given }, m);
      const area = String(c.area || '').trim().slice(0, 120); const areaMode = c.areaMode === 'only' ? 'only' : 'first';
      if (areaMode === 'only' && !area) return { error: 'Only posts from your area: type your city, state or country first.' };
      const leadTarget = c.leadTarget ? goalOf(c.leadTarget) : 0; const maxHours = hoursOf(c.maxHours, 0);
      if (c.leadTarget && !leadTarget) return { error: `Lead goal: choose a number from 1 to ${GOAL_MAX}.` };
      if (leadTarget && !maxHours) return { error: `Stop the lead goal after: choose a number of hours from 1 to ${HOURS_MAX}.` };
      if (leadTarget && c.comments === false) return { error: 'The lead goal counts the leads in comments: tick "Also read the comments".' };
      const pr = checkProfile(c.profile || {});
      if (pr.error) return { error: pr.error };
      const ai = c.ai === 'llama' ? 'llama' : 'agent';
      const groupsToFind = groupsOf(c.groupsToFind, 0);
      const orderMode = c.orderMode === 'mine' ? 'mine' : 'yield'; const platformOrder = orderOf(c.platformOrder);
      if (ai === 'llama' && state.ai.llama.status !== 'ready' && state.ai.setup.status !== 'done') return { error: state.ai.setup.status === 'running' ? 'Your local Llama is still being set up; Start works when it is done.' : 'Your local Llama is not set up yet: choose it again to set it up, or choose your AI agent.' };
      useAi(ai);
      // the user goes on with their AI agent: a Llama download still running stops (it resumes another time)
      if (ai === 'agent' && state.ai.setup.status === 'running') llamaStop.abort();
      state.phase = 'starting';
      resolveChoice({ search, web, notNow, keywords, days, pace: PACES[c.pace] ? c.pace : 'normal', groups, acceptRisk: !!c.acceptRisk, restart: !!c.restart, perPlatform: targetOf(n), idleMinutes: idleOf(m), comments: c.comments !== false, leadTarget, maxHours: maxHours || 4,
        area, areaMode, areaSearch: !!c.areaSearch && !!area, startedAt: new Date().toISOString(), profile: pr.profile, ai, groupsToFind, orderMode, platformOrder,
        idleBy, widen: widenOf(c.widen), quoraAnswers: c.quoraAnswers !== false, joinMax });
      return { ok: true };
    },
    async onAction(a) {
      if (a?.type === 'cancel') {
        cancelled = true; resolveChoice(null);
        // Stop during the logins or the search: at once, then the form again (see searchWithForm)
        if (['login', 'search', 'wall'].includes(state.phase)) { stopped = true; state.phase = 'stopping'; state.message = 'Stopping…'; await stopSearch(browser, formTab); }
        return;
      }
      // the AI can be chosen while the logins are still being checked (it needs no browser)
      if (a?.type === 'ai' && ['checking', 'choose'].includes(state.phase)) { useAi(a.ai); return; }
      if (a?.type === 'llama-setup' && ['checking', 'choose'].includes(state.phase)) { useAi('llama'); runLlamaSetup(); return { ok: true }; }
      if (a?.type === 'skip' && SITES[a.platform]) { skipReq.add(a.platform); return; }
      if (a?.type === 'refresh' && browser && state.phase === 'choose') {
        if (state.loginCheck === 'checking') return;
        state.loginCheck = 'checking';
        for (const p of state.platforms) p.loggedIn = null;
        try { await refreshLogins(); } finally { state.loginCheck = new Date().toISOString(); }
        return;
      }
      if (a?.type === 'fb-groups' && browser && state.phase === 'choose') { await findGroups(); return; }
      if (a?.type === 'quick-ideas') {
        const p = a.profile || {};
        return { ideas: quickIdeas({ description: String(p.description || ''), leads: String(p.leads || ''), offerings: Array.isArray(p.offerings) ? p.offerings.map(String) : [],
          keywords: Array.isArray(a.keywords) ? a.keywords.map(String) : [], area: String(a.area || '') }) };
      }
      if (a?.type === 'ideas' && state.phase === 'choose') return askIdeas(a);
      if (a?.type === 'reopen' && SITES[a.platform] && browser) {
        let t = loginTabs[a.platform];
        if (!t || t.isClosed()) { t = loginTabs[a.platform] = await browser.newPage(); await t.goto(SITES[a.platform].login, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {}); }
        await t.bringToFront().catch(() => {});
      }
    },
  });
  const pace = () => PACES[state.pace] || PACES.normal;
  // from the cookies only: no tab is opened next to the form to check a login
  async function refreshLogins() {
    const cookies = await getCookies(browser);
    for (const p of state.platforms) { const s = hasLogin(cookies, p.id); if (s !== null) p.loggedIn = s; }
  }
  // Keyword ideas from the user's AI agent: the form leaves a brief, the agent (which watches this
  // script's output) writes leadfinder/keyword-ideas.json, and the form shows the ideas as they come.
  let ideasTimer = null;
  function askIdeas(a) {
    const pr = checkProfile(a.profile || {});
    if (pr.error) return { error: pr.error };
    const requestId = crypto.randomBytes(4).toString('hex');
    const keywords = (Array.isArray(a.keywords) ? a.keywords : []).map(String).slice(0, 30);
    const platforms = (Array.isArray(a.platforms) ? a.platforms : []).filter((p) => SITES[p]);
    const brief = ideasBrief({ profile: pr.profile, keywords, area: String(a.area || '').slice(0, 120), platforms, requestId });
    writeJson(IDEAS_BRIEF(), brief);
    const since = Date.now();
    if (agentIsLlama(opts) && state.ai.llama.status !== 'ready') return { error: 'Your local Llama is not ready yet. The quick ideas below work meanwhile.' };
    state.ideas = { status: 'waiting', requestId, at: new Date().toISOString(), list: state.ideas?.list || [] };
    if (agentIsLlama(opts)) {
      // the local Llama answers the same brief and writes the same file
      console.log('Keyword ideas: asking the local Llama...');
      const s = loadSettings(opts);
      llamaIdeas(s, brief).then((ideas) => writeJson(IDEAS_FILE(), { requestId, ideas }))
        .catch((e) => console.log(`Llama gave no keyword ideas (${e.message.split('\n')[0]}).`));
    } else console.log(`\nKEYWORD IDEAS NEEDED: the user pressed "Ask my AI agent for keyword ideas" in the form. Read leadfinder/keyword-ideas-needed.json and write leadfinder/keyword-ideas.json as it says, with "requestId": "${requestId}". The form shows the ideas as soon as the file is saved; the search waits for the user to press Start.`);
    clearInterval(ideasTimer);
    const until = Date.now() + 5 * 60000;
    ideasTimer = setInterval(() => {
      const list = readIdeas(IDEAS_FILE(), { requestId, since });
      if (list?.length) { state.ideas = { status: 'ready', requestId, at: new Date().toISOString(), list }; clearInterval(ideasTimer); console.log(`Keyword ideas from the AI agent are on the form: ${list.length}.`); }
      else if (Date.now() > until || state.phase !== 'choose') { if (state.ideas?.status === 'waiting') state.ideas = { ...state.ideas, status: 'timeout' }; clearInterval(ideasTimer); }
    }, 2000);
    return { ok: true };
  }
  // "Find my groups": reads the list of Facebook groups the user belongs to, in a tab that closes again
  async function findGroups() {
    if (state.fbGroups?.status === 'looking') return;
    state.fbGroups = { status: 'looking', list: [] };
    const t = await browser.newPage();
    try {
      await t.goto('https://www.facebook.com/groups/joins/?nav_source=tab', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      await wait(pace().load);
      let w = await tabWall(t);
      if (w === 'check') w = await showCheck(P('facebook'), t);
      if (w === 'login' || w === 'check') { state.fbGroups = { status: w, list: [] }; return; }
      const found = new Map();
      for (let i = 0; i < 8; i++) {
        const before = found.size;
        for (const g of await evalIn(t, facebookGroupList).catch(() => [])) if (!found.has(g.url)) found.set(g.url, g);
        if (i > 1 && found.size === before) break;
        await humanScroll(t, 1, pace());
      }
      state.fbGroups = { status: found.size ? 'found' : 'none', list: [...found.values()].slice(0, 200) };
      console.log(`Facebook groups found: ${found.size}.`);
    } finally { await t.close().catch(() => {}); await formTab?.bringToFront().catch(() => {}); }
  }
  // A security check on a page the user can't see: the window comes up on that tab, the form
  // says what to do, and when it is done the form tab is shown again.
  async function showCheck(p, tab) {
    state.notice = `${p.name} is showing a verification check (for example "verify you are human") in the other tab of this window. Please complete it there; this page continues by itself.`;
    console.log(`CHECK NEEDED: ${p.name}. The window shows it; the user completes it there.`);
    await setWindow(tab, 'normal'); await tab.bringToFront().catch(() => {});
    const until = Date.now() + loginMinutes * 60000;
    let w = 'check';
    while (Date.now() < until && !cancelled && w === 'check') { await sleep(3000); w = await tabWall(tab); }
    state.notice = null;
    await formTab.bringToFront().catch(() => {});
    return w;
  }

  console.log(`${await windowNote(opts)} It has its own profile (leadfinder/browser-profile); your everyday browser profile is not used.`);
  console.log('It opens on a form: choose there which platforms to search this time (one or several, logged in or not), the keywords and the date window.');
  console.log(`Platforms you choose that are not logged in get their login page, and you log in yourself. Then the window is minimized (restore it from the taskbar any time to watch; it comes back by itself when you are needed; while Facebook, LinkedIn or X is searched it is moved completely off the screen instead, as they show nothing in a minimized window) and it searches slowly. Waiting up to ${formMinutes} minutes for the form.`);
  let result = null; let skipped = []; let timer; let goal = null; let area = null;
  try {
    // a new search starts in a new window whose only tab is this form
    // after Stop the same window and its form tab are used again
    ({ browser, page: formTab } = await openWindow(opts, { quiet: true, fresh: !opts._again }));
    browser.on('disconnected', () => { cancelled = true; closed = true; resolveChoice(null); });
    for (const t of await browser.pages()) if (t !== formTab) await t.close().catch(() => {}); // one tab: the form
    await formTab.goto(form.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await setWindow(formTab, 'normal');
    await refreshLogins();
    await formTab.bringToFront().catch(() => {});
    state.phase = 'choose';
    timer = setInterval(() => { if (state.phase === 'choose') refreshLogins().catch(() => {}); }, 8000);
    // where the local Llama stands; an installed one that only needs starting is started at once
    refreshLlama().then((l) => { if (state.ai.choice === 'llama' && l.status === 'not-running' && !l.downloadGb) runLlamaSetup(); }).catch(() => {});
    // the form waits formMinutes, counted again from the end of a Llama setup (a long download)
    let formUntil = Date.now() + formMinutes * 60000;
    const timeout = setInterval(() => {
      if (state.ai.setup.status === 'running') formUntil = Math.max(formUntil, Date.now() + formMinutes * 60000);
      if (Date.now() > formUntil) resolveChoice('timeout');
    }, 5000);
    const c = await choiceP;
    clearInterval(timeout); clearInterval(timer);
    if (!c || c === 'timeout' || cancelled) llamaStop.abort();
    if (c && c !== 'timeout') console.log(`AI: ${c.ai === 'llama' ? 'the free local Llama checks the leads and picks the keywords (no REVIEW NEEDED for you)' : 'your AI agent (you) checks the leads'}.`);
    if (c === 'timeout') {
      state.phase = 'cancelled'; state.message = `Nothing was chosen within ${formMinutes} minutes, so nothing was searched.`;
      console.log(`FORM NOT SUBMITTED: ${state.message} Run the search again when you're ready.`);
      await sleep(1500); process.exitCode = EXIT_FORM; return;
    }
    if (!c || cancelled) { state.phase = 'cancelled'; state.message = 'Cancelled. Nothing was searched.'; console.log('Cancelled in the form. Nothing was searched.'); await sleep(1500); return; }
    state.pace = c.pace; state.perPlatform = c.perPlatform; state.idleMinutes = c.idleMinutes; state.idleBy = c.idleBy;
    const idleSaid = (ps) => { const v = [...new Set(ps.map((p) => c.idleBy[p]))]; return v.length === 1 ? `${v[0]} minute${v[0] === 1 ? '' : 's'}` : ps.map((p) => `${SITES[p].name} ${c.idleBy[p]}`).join(', ') + ' minutes'; };
    clearInterval(ideasTimer);
    console.log(`Promoting: ${c.profile.description.slice(0, 160)}${c.profile.leads ? ` | Good leads: ${c.profile.leads.slice(0, 120)}` : ''}`);
    console.log(`Chosen: search ${names(c.search)}; keywords: ${c.keywords.join(', ')}; last ${c.days} days; speed ${PACE_NAMES[c.pace] || c.pace}; ${c.leadTarget ? `lead goal ${c.leadTarget} leads within ${c.maxHours} hour${c.maxHours === 1 ? '' : 's'}, each platform until ${idleSaid(c.search)} pass without a new post, then the next; a wider date window ${c.widen === 'ask' ? 'only with your OK on the form' : 'by itself when needed'}` : `${c.perPlatform} posts per platform, each stops after ${idleSaid(c.search)} without a new one`}${c.search.includes('quora') && c.comments ? `; Quora answers ${c.quoraAnswers ? 'count' : 'do not count'} as leads` : ''}${c.area ? `; area ${c.area} (${c.areaMode === 'only' ? 'only posts from there' : 'posts from there first'}${c.areaSearch ? ', also searched with the area added' : ''})` : ''}.`);

    // what the user asked to change for the future
    const toWeb = c.web.filter((p) => by[p] !== 'web' || !chosenCfg.includes(p));
    if (toWeb.length) {
      switchToWeb(toWeb);
      const file = path.join(DIR, 'config.json'); const cur = readJson(file, {});
      cur.platforms = [...new Set([...(cur.platforms || PLATFORMS), ...toWeb])];
      writeJson(file, cur);
      console.log(`Web search from now on: ${names(toWeb)} (your AI agent runs those searches).`);
    }
    // these choices are always kept: the next search starts from them
    {
      const file = path.join(DIR, 'config.json'); const cur = readJson(file, {});
      applyProfile(cur, c.profile); // what they promote: the checks, the drafts and the next form use it
      if (c.ai === 'llama') cur.agent = 'llama'; else delete cur.agent; // the AI chosen: kept for the next search
      cur.platforms = [...new Set([...(cur.platforms || PLATFORMS), ...c.search, ...c.web])];
      cur.sources = { ...(cur.sources || {}) };
      cur.sources.browser = [...new Set([...(cur.sources.browser ?? BROWSER_DEFAULT), ...c.search])];
      cur.sources.web = (cur.sources.web || []).filter((p) => !c.search.includes(p));
      writeJson(file, cur);
      saveLastSearch({ platforms: c.search, notThisTime: c.notNow, leadTarget: c.leadTarget, maxHours: c.maxHours, area: c.area, areaMode: c.areaMode, areaSearch: c.areaSearch, keywords: c.keywords, days: c.days, pace: c.pace, perPlatform: c.perPlatform, idleMinutes: c.idleMinutes, comments: c.comments,
        groupsToFind: c.groupsToFind, orderMode: c.orderMode, platformOrder: c.platformOrder, idleBy: c.idleBy, widen: c.widen, quoraAnswers: c.quoraAnswers, subject: c.profile.description,
        joinGroups: c.joinMax > 0, joinMax: c.joinMax || JOIN_DEFAULT },
        { groups: c.search.includes('facebook') ? c.groups : null, keep: list(opts.keywords).length ? cfg.keywords : [] });
      console.log('Saved these choices; the next search starts from them.');
    }
    // GROUP SEARCHES NEEDED: the AI names the kinds of communities where the leads gather; the group
    // finder (after the logins) waits for its answer up to two minutes from now
    let groupAsk = null;
    if (c.search.includes('facebook') && c.groupsToFind) {
      const requestId = crypto.randomBytes(4).toString('hex'); const since = Date.now();
      const brief = groupSearchesBrief({ profile: c.profile, keywords: c.keywords, area: c.area, requestId });
      writeJson(GROUP_SEARCHES_BRIEF(), brief);
      groupAsk = { requestId, since, until: since + GROUP_SEARCHES_WAIT_MS, list: null };
      if (c.ai === 'llama') llamaGroupSearches(loadSettings(opts), brief, { ask: chat }).then((l) => { groupAsk.list = l; }).catch(() => { groupAsk.list = []; });
      else console.log(`\nGROUP SEARCHES NEEDED: name the kinds of Facebook groups where people who could become leads gather (their hobby, problem or trade, not the product's name alone). Read leadfinder/group-searches-needed.json and write leadfinder/group-searches.json as it says, with "requestId": "${requestId}", within two minutes; after that the group finder uses the keywords alone.`);
    }

    // logins: one tab per chosen platform that is not logged in; the user logs in themselves
    const need = c.search.filter((p) => !P(p).loggedIn);
    if (need.length) {
      state.login = Object.fromEntries(need.map((p) => [p, 'waiting']));
      state.phase = 'login';
      console.log(`LOGIN NEEDED: ${names(need)}. Their login pages are open in the Social Lead Finder window; please log in yourself.`);
      for (const p of need) { const t = loginTabs[p] = await browser.newPage(); await t.goto(SITES[p].login, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {}); }
      await loginTabs[need[0]].bringToFront().catch(() => {});
      const until = Date.now() + loginMinutes * 60000;
      const waiting = () => need.filter((p) => state.login[p] === 'waiting');
      while (waiting().length && !cancelled && Date.now() < until) {
        await sleep(3000);
        const cookies = await getCookies(browser);
        for (const p of waiting()) {
          if (skipReq.has(p)) { state.login[p] = 'skipped'; console.log(`  skipped: ${SITES[p].name}`); continue; }
          const ok = SITES[p].cookies ? hasLogin(cookies, p) : (await tabWall(loginTabs[p])) === null;
          if (!ok) continue;
          state.login[p] = 'done'; P(p).loggedIn = true;
          console.log(`  logged in: ${SITES[p].name}`);
          await sleep(1500);
          await loginTabs[p]?.close().catch(() => {});
          const next = waiting()[0];
          await (next ? loginTabs[next] : formTab).bringToFront().catch(() => {});
        }
      }
      for (const p of waiting()) { state.login[p] = 'skipped'; console.log(`  not logged in after ${loginMinutes} minutes, skipped: ${SITES[p].name}`); }
      for (const t of Object.values(loginTabs)) await t.close().catch(() => {});
      skipped = need.filter((p) => state.login[p] === 'skipped');
      state.skipped = [...skipped];
      if (stopped && !closed) { console.log(STOPPED_LINE); return 'again'; }
      if (cancelled) { state.phase = 'cancelled'; state.message = 'Stopped. Nothing was searched.'; console.log('Stopped in the form. Nothing was searched.'); await sleep(1500); return; }
    }

    // the search, minimized: the platforms in the order chosen (the ones with the most results
    // first, unless the user set their own)
    const yieldBefore = cfg.platformYield || {};
    const ready = orderPlatforms(c.search.filter((p) => !skipped.includes(p)), { mode: c.orderMode, order: c.platformOrder, before: yieldBefore });
    const perRound = c.leadTarget ? 0 : c.perPlatform; // with a lead goal there is no number per platform
    if (!ready.length) { state.phase = 'cancelled'; state.message = 'None of the chosen platforms is logged in, so nothing was searched.'; console.log(state.message); skippedNote(skipped); await sleep(1500); return; }
    console.log(`Platform order: ${names(ready)} (${ORDER_NOTE[c.orderMode]}${c.orderMode === 'yield' && Object.keys(yieldBefore).length ? `; last time: ${ready.map((p) => `${SITES[p].name} ${p in yieldBefore ? Number(yieldBefore[p]) || 0 : 'not searched'}`).join(', ')}` : ''}).`);
    state.phase = 'search'; state.progress = { target: perRound, idleMinutes: c.idleMinutes, current: null, platforms: Object.fromEntries(ready.map((p) => [p, { found: 0, offTopic: 0, status: 'waiting' }])) };
    work = await browser.newPage(); // the search tab, from now on
    await work.bringToFront().catch(() => {});
    if (!opts['no-minimize']) await setWindow(work, 'minimized');
    // new public Facebook groups about this, found now with the window minimized and searched too;
    // the most relevant are joined for the user when the form allows it (never one that asks questions)
    let groupsFound = []; let toJoinLater = null;
    if (ready.includes('facebook') && c.groupsToFind) {
      state.progress.current = 'Facebook: finding public groups about this';
      console.log(`Facebook groups: looking for ${c.groupsToFind} new public group${c.groupsToFind === 1 ? '' : 's'} about this with Facebook's own group search...`);
      let searches = [];
      if (groupAsk) {
        state.progress.current = 'Facebook: waiting for your AI\'s group searches (up to two minutes)';
        for (;;) {
          const got = groupAsk.list ?? readGroupSearches(GROUP_SEARCHES_FILE(), { requestId: groupAsk.requestId, since: groupAsk.since });
          if (got) { searches = got; break; }
          if (Date.now() > groupAsk.until || cancelled) break;
          await sleep(2000);
        }
        console.log(searches.length ? `Facebook group searches from your AI: ${searches.join(', ')}.` : 'Facebook group searches: none from your AI, so the keywords are used.');
        state.progress.current = 'Facebook: finding public groups about this';
      }
      const r = await findPublicGroups(work, { keywords: c.keywords, profile: c.profile, area: c.area, exclude: c.groups, want: c.groupsToFind, pace: pace(), wallOf, searches }).catch((e) => { if (!stopped) throw e; return { groups: [] }; });
      if (stopped && !closed) { console.log(STOPPED_LINE); return 'again'; }
      groupsFound = r.groups;
      console.log(groupsFound.length ? `Facebook groups found (searched in turn with the others, first in line): ${groupsFound.length}: ${groupsFound.map((g) => `${g.name}${g.meta ? ` (${g.meta})` : ''}`).join('; ')}.`
        : `Facebook groups: no new public groups about this were found${r.wall ? ` (Facebook ${r.wall === 'login' ? 'asked for a login' : 'showed a check'})` : ''}.`);
      // the most relevant ones are joined for the user (the form's choice), carefully, minutes apart
      if (groupsFound.length && c.joinMax > 0 && !r.wall) {
        // only a group whose name is clearly about this is joined: it names what is promoted, or it is a
        // help group that matched a whole community search ("pc help"), never one matched by a word or two
        const pick = joinOrder(groupsFound.filter((g) => g.joinable !== false)).slice(0, c.joinMax);
        const notClear = groupsFound.filter((g) => g.joinable === false);
        if (notClear.length) console.log(`Facebook: not joined, as their names are not clearly about this (searched all the same): ${notClear.map((g) => decodeHtml(g.name)).join('; ')}.`);
        // joined at Facebook's turn, when the window is on screen for its search anyway: the window is
        // never brought up just to join (Facebook shows its Join buttons only in a window on screen)
        if (pick.length) {
          toJoinLater = pick;
          console.log(`Facebook: the ${pick.length} most relevant new group${pick.length === 1 ? '' : 's'} ${pick.length === 1 ? 'is' : 'are'} joined at Facebook's turn, a few minutes apart (a group that asks questions first is left for you: the results page lists those, to join together at the end if you like): ${pick.map((g) => g.name).join('; ')}.`);
        }
      }
      if (groupsFound.length) {
        // the new groups first: they are about this search's subject (the old ones may not be)
        c.groups = [...groupsFound.map((g) => g.url), ...c.groups.filter((u) => !groupsFound.some((g) => g.url === u))];
        const file = path.join(DIR, 'config.json'); const cur = readJson(file, {});
        writeJson(file, { ...cur, facebookGroups: c.groups, facebookGroupsSubject: c.profile.description }); // listed on the next form, to keep or take out
      }
      state.progress.current = null;
    }
    if (c.leadTarget) goal = { target: c.leadTarget, maxHours: c.maxHours, startedAt: c.startedAt, search: { platforms: ready, keywords: c.keywords, userKeywords: [...c.keywords], groups: c.groups, days: c.days, pace: c.pace, perPlatform: perRound, idleMinutes: c.idleMinutes, idleBy: c.idleBy, scrolls: state.scrolls, area: c.area, areaSearch: c.areaSearch,
      orderMode: c.orderMode, order: c.platformOrder, yieldBefore, widen: c.widen } };
    area = c.area ? { place: c.area, mode: c.areaMode } : null;
    const deadline = c.leadTarget ? Date.parse(c.startedAt) + c.maxHours * 3600000 : 0;
    const searchKws = c.areaSearch ? withArea(c.keywords, c.area) : c.keywords;
    const runOpts = { ...opts, restart: c.restart, 'accept-risk': c.acceptRisk || opts['accept-risk'], widenAuto: c.leadTarget ? c.widen : null };
    const { sweepId, done } = doneSet(runOpts);
    // with a lead goal every search counts (the run skips the posts it already has), not the sweep's list
    const jobs = jobsFor(ready, searchKws, { ...cfg, facebookGroups: c.groups }, {}).filter((j) => c.leadTarget || !done.has(jobKey(j)));
    if (!jobs.length) {
      state.phase = 'done'; state.message = 'Every chosen search was already done in this sweep. Tick "Repeat searches already done in this sweep" to search again.';
      console.log('Every chosen search is already done for this sweep (the form has a "repeat" option). Next: rank.js ingest');
      await sleep(1500); return;
    }
    console.log(deadline ? `Searching ${names(ready)} for the lead goal: ${jobs.length} searches to start with; each platform until ${idleSaid(ready)} pass without a new post, then the next, round after round until ${c.leadTarget} leads are kept or ${clockOf(deadline)} (the ${c.maxHours}-hour limit). ${minimizeMode ? (ready.some((p) => ON_SCREEN.has(p)) ? 'The window is minimized, except while Facebook is searched (it shows posts only in a window on screen).' : 'The window is minimized.') : ready.some((p) => ON_SCREEN.has(p)) ? `The window is minimized, except while ${names(ready.filter((p) => ON_SCREEN.has(p)))} ${ready.filter((p) => ON_SCREEN.has(p)).length > 1 ? 'are' : 'is'} searched: then it is moved completely off the screen (they show nothing in a minimized window), and minimized again after.` : 'The window is minimized.'}`
      : `Searching ${names(ready)}: ${jobs.length} searches, about ${estimateMinutes(jobs.length, ready.length, state.scrolls, pace(), perRound, c.comments)} minutes, with the window minimized.`);
    state.goal = c.leadTarget ? { target: c.leadTarget, kept: 0, round: 1, until: new Date(deadline).toISOString(), days: c.days } : null;
    state.review = opts['review-first'] ? 'agent' : 'none';
    const ui = {
      progress: (g) => { state.progress = g; },
      stopped: () => cancelled,
      skipped: (p) => skipReq.has(p),
      // the window is on screen for a step other than Facebook's search: the form says so while it lasts
      note: (t) => { if (!/^Facebook\b/.test(state.progress?.current || '')) { state.screenNote = t; state.screenNoteFor = state.progress?.current || ''; } },
      // at Facebook's turn (the window on screen for it already): the groups picked above are joined first
      async beforePlatform(p, page) {
        if (p !== 'facebook' || !toJoinLater?.length || !c.joinMax) return;
        const pick = toJoinLater; toJoinLater = null;
        state.progress.current = `Facebook: joining ${pick.length} of the new groups, a few minutes apart`;
        console.log(`  Facebook: joining the ${pick.length} most relevant new group${pick.length === 1 ? '' : 's'} first, a few minutes apart:`);
        const tried = await joinGroups(page, pick, { max: c.joinMax, pace: pace(), wallOf }).catch((e) => { if (!cancelled) console.warn(`  joining stopped: ${e.message.split('\n')[0]}`); return []; });
        // the groups not tried after a login or a check: on the list for the user too
        const stopped = tried.some((jn) => jn.join === 'wall');
        const joined = [...tried, ...(stopped ? pick.slice(0, c.joinMax).filter((g) => !tried.some((jn) => jn.url === g.url)).map((g) => ({ ...g, join: 'not-tried', at: new Date().toISOString() })) : [])];
        for (const jn of joined) { const g = groupsFound.find((x) => x.url === jn.url); if (g) g.join = jn.join; }
        keepJoins(joined);
        const asked = joined.filter((jn) => JOIN_PROBLEM.has(jn.join));
        if (asked.length) console.log(`  Facebook groups not joined, with a problem (never tried again by the search; the results page lists them for the user to join together at the end, if they like; still searched): ${asked.map((jn) => `${jn.name} (${JOIN_PROBLEM_LABEL[jn.join]})`).join('; ')}.`);
        state.progress.current = null;
      },
      async wall(p, kind, page) {
        state.wall = { platform: p, name: SITES[p].name, kind }; state.phase = 'wall';
        console.log(`${kind === 'login' ? 'LOGIN NEEDED' : 'CHECK NEEDED'}: ${SITES[p].name}. The window is restored; the user sorts it out there or skips it in the form.`);
        await setWindow(page, 'normal'); await page.bringToFront().catch(() => {});
        const until2 = Date.now() + loginMinutes * 60000;
        let answer = 'skip';
        while (Date.now() < until2 && !cancelled) {
          await sleep(4000);
          if (skipReq.has(p)) break;
          if ((await tabWall(page)) === null) { answer = 'retry'; break; }
        }
        state.wall = null; state.phase = 'search';
        return answer;
      },
    };
    result = await runJobs({ browser, page: work, jobs, days: c.days, scrolls: state.scrolls, pace: pace(), opts: runOpts, done, sweepId, skipped, ui, deadline,
      target: perRound, idleMin: c.idleMinutes, idleBy: c.idleBy, terms: topicTerms(readConfig(), c.keywords), withComments: c.comments, cfg: readConfig(), platformOrder: ready });
    if (stopped && !closed && isConnected(browser)) { keepGroupYields(result.jobs); result = null; console.log(STOPPED_LINE); return 'again'; }
    if (toJoinLater?.length) console.log(`Facebook: not joined, as the search ended before Facebook's turn: ${toJoinLater.map((g) => g.name).join('; ')}.`);
    if (groupsFound.length) result.groupsFound = groupsFound;
    state.skipped = [...new Set(skipped)];
    if (goal) { goal.plan = firstPlan(c.days, result.jobs, c.keywords); goal.minutes = addMinutes({}, result.minutes); }
    keepGroupYields(result.jobs);
    state.phase = 'done'; state.review = opts['review-first'] ? 'agent' : 'none';
    state.summary = roundSummary({ result, review: state.review, goal: goal && !cancelled ? goal : null, round: 1, kept: 0, total: leadCount(makeRun(result, { area: c.area ? { place: c.area, mode: c.areaMode } : null })), skipped: state.skipped, cancelled });
    await closeOtherTabs(browser, formTab); // only the form tab stays while the AI agent checks
    await awayForCheck(formTab, state.review, opts);
    await sleep(2500); // the form shows the final page before its server stops
  } finally {
    clearInterval(timer);
    await form.close().catch(() => {});
    // without results (cancelled, or an error) the window closes; with them it stays for the pages;
    // after Stop it stays for the form of the new search
    if (!result && !(stopped && !closed) && browser && isConnected(browser)) await closeWindow(browser, opts);
    // after Stop the next search connects to this window again: this connection lets go of it
    else if (stopped && !closed && !result) browser?.disconnect();
  }
  if (result) return finishRun(result, [...new Set(skipped)], opts, browser, cancelled ? null : goal, area);
}
/** Stop pressed during a later round (run by `report`): the form opens again for a new search. */
function againAfterStop(opts, run) {
  console.log(STOPPED_LINE);
  return searchWithForm({ ...searchOpts(opts), 'review-first': opts['review-first'] || run.review === 'agent' || undefined, _again: true });
}

/**
 * One more round toward the lead goal: the same platforms and keywords as the first round, deeper
 * (every post already in the run, kept or dropped, is skipped), with the comments read. The
 * window shows its progress on the form tab, minimized while it searches, like the first round.
 */
export async function goalRound(run, opts, { browser = null, pace: paceNow = null } = {}) {
  const g = run.goal; const s = g.search || {}; const round = (g.rounds || 1) + 1;
  const cfg = readConfig();
  // what this round searches: what has not been searched yet; after a pass of the keywords and one
  // more round, or when everything has been searched, a wider date window
  const kws = goalKeywords(s);
  // the platform that gave the most so far first (unless the user set their own order)
  const plats = orderPlatforms(s.platforms, { mode: s.orderMode, order: s.order, now: runYield(run), before: s.yieldBefore, minutes: g.minutes || null });
  // a group that gave only tips, tutorials or adverts so far is not searched in the next rounds
  const fy = cfg.facebookGroupYield || {};
  const all = jobsFor(plats, kws, { ...cfg, facebookGroups: (s.groups || []).filter((u) => !junkGroup(fy[u])) }, {});
  const start = g.plan || { days: s.days, jobs: {}, base: s.userKeywords || s.keywords, baseDoneAt: null };
  const inUse = new Set(s.keywords.map(kwKey));
  const baseJobs = start.base ? jobsFor(plats, goalKeywords(s, start.base.filter((k) => inUse.has(kwKey(k)))), { ...cfg, facebookGroups: s.groups || [] }, {}) : all;
  // a wider date window: by itself ('auto'), or once the user allows it on the form ('ask'; the AI
  // agent's --suggest-days, or the plan's own suggestion); the AI agent's choice in auto mode: allowDays
  const widen = widenOf(s.widen, 'auto');
  const allowed = g.daysAsk?.status === 'allowed' ? g.daysAsk.days : g.allowDays || null;
  let rp = roundPlan({ all, baseJobs, plan: start, round, keywords: s.keywords, widen, allowed });
  const ask = widen === 'ask' ? widenQuestion(g, { suggest: rp.suggest, dry: rp.dry, days: rp.plan.days, round }) : null;
  const daysAskAfter = () => (ask || (allowed && g.daysAsk ? { ...g.daysAsk, status: 'used' } : g.daysAsk || null));
  if (rp.exhausted && !ask) {
    console.log(`Round ${round}: nothing left to search: every keyword was searched on every platform, back to ${rp.plan.days} days. More keywords would help (--add-keywords).`);
    return { run: { ...run, goal: { ...g, plan: rp.plan, exhausted: true, allowDays: null, daysAsk: daysAskAfter() } }, posts: [], leads: [] };
  }
  if (!browser || !isConnected(browser)) ({ browser } = await openWindow(opts, { quiet: true }));
  const pace = paceNow || PACES[s.pace] || PACES.normal;
  const loginMinutes = Number(opts['login-timeout'] || 30);
  const state = { phase: 'search', platforms: PLATFORMS.map((p) => ({ id: p, name: SITES[p].name })), review: run.review,
    goal: { target: g.target, kept: leadCount(run), round, until: new Date((Date.parse(g.startedAt) || Date.now()) + (g.maxHours || 4) * 3600000).toISOString() }, progress: { target: s.perPlatform, idleMinutes: s.idleMinutes, current: null, platforms: {} },
    wall: null, skipped: [], message: '', notice: null, paces: PACES, limits: {},
    widen: ask ? { days: ask.days, why: ask.why || '', by: ask.by, from: rp.plan.days, nothingLeft: rp.exhausted } : null };
  let cancelled = false; let userStop = false; const skipReq = new Set(); let work = null; let formTab = null;
  setHalted(false);
  let curDays = rp.plan.days;
  const answerWiden = (yes) => {
    if (!ask || ask.status !== 'asked') return;
    ask.status = yes ? 'allowed' : 'declined'; ask.round = round; ask.at = new Date().toISOString();
    if (yes) curDays = Math.min(365, Math.max(curDays, ask.days));
    state.widen = null;
    // answered: the search tab again, minimized (or on screen while Facebook is searched)
    windowHeldUntil = 0;
    if (work && !work.isClosed()) windowFor(work, /^Facebook\b/.test(state.progress?.current || '') ? 'facebook' : 'quora', opts).catch(() => {});
    state.notice = yes ? `Thank you: from the next search on it looks for posts from the last ${curDays} days.` : `OK: it keeps to the last ${rp.plan.days} days.`;
    console.log(yes ? `The user allowed a wider date window: ${curDays} days.` : `The user kept the date window at ${rp.plan.days} days (asked about ${ask.days}).`);
    setTimeout(() => { state.notice = null; }, 15000);
  };
  const form = await startForm(state, { onAction(a) {
    if (a?.type === 'cancel' && !cancelled) {
      // Stop: at once; the search tabs close and the form comes back for a new search (see report)
      cancelled = true; userStop = true; state.phase = 'stopping';
      stopSearch(browser, formTab).catch(() => {});
    }
    if (a?.type === 'skip' && SITES[a?.platform]) skipReq.add(a.platform);
    if (a?.type === 'widen-yes' || a?.type === 'widen-no') answerWiden(a.type === 'widen-yes');
  } });
  if (ask) console.log(`DATE WINDOW: the form asks the user whether to look back ${ask.days} days instead of ${rp.plan.days} (${ask.by === 'agent' ? 'your suggestion' : 'the plan\'s suggestion'}${ask.why ? `: ${ask.why}` : ''}).`);
  const tabs = await browser.pages();
  formTab = tabs.find((t) => /^http:\/\/127\.0\.0\.1:\d+\/\?t=/.test(t.url())) || await browser.newPage();
  await formTab.goto(form.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
  work = await browser.newPage();
  await work.bringToFront().catch(() => {});
  if (!opts['no-minimize']) await setWindow(work, 'minimized');
  // a question about a wider date window: the window comes up on the form tab so the user sees it
  if (ask?.status === 'asked' && !opts['no-minimize']) {
    windowHeldUntil = Date.now() + WIDEN_SHOW_MS;
    await setWindow(formTab, 'normal'); await formTab.bringToFront().catch(() => {});
  }
  const ui = {
    progress: (x) => { state.progress = x; },
    stopped: () => cancelled || !isConnected(browser),
    skipped: (p) => skipReq.has(p),
    async wall(p, kind, page) {
      state.wall = { platform: p, name: SITES[p].name, kind }; state.phase = 'wall';
      console.log(`${kind === 'login' ? 'LOGIN NEEDED' : 'CHECK NEEDED'}: ${SITES[p].name}. The window is restored; the user sorts it out there or skips it in the form.`);
      await setWindow(page, 'normal'); await page.bringToFront().catch(() => {});
      const until = Date.now() + loginMinutes * 60000;
      let answer = 'skip';
      while (Date.now() < until && !cancelled) {
        await sleep(4000);
        if (skipReq.has(p)) break;
        if ((await tabWall(page)) === null) { answer = 'retry'; break; }
      }
      state.wall = null; state.phase = 'search';
      return answer;
    },
  };
  // nothing left to search in this window: the round waits a while for the user's answer
  if (rp.exhausted) {
    state.progress.current = `Nothing left to search in the last ${rp.plan.days} days: waiting for your answer above (up to ${WIDEN_WAIT_MS / 60000} minutes)`;
    const until = Date.now() + WIDEN_WAIT_MS;
    while (ask.status === 'asked' && !cancelled && isConnected(browser) && Date.now() < until) await sleep(1500);
    if (ask.status === 'allowed') rp = roundPlan({ all, baseJobs, plan: start, round, keywords: s.keywords, widen, allowed: ask.days });
    if (rp.exhausted || ask.status !== 'allowed') {
      state.phase = 'done'; state.summary = { title: `Round ${round}: nothing left to search`, lead: [`Every keyword was searched on every platform in the last ${rp.plan.days} days${ask.status === 'asked' ? ', and there was no answer about looking further back' : ''}.`], bullets: [], next: ['Your AI agent can add keywords to search on.'] };
      await closeOtherTabs(browser, formTab); await sleep(2500); await form.close().catch(() => {});
      console.log(`Round ${round}: nothing left to search in ${rp.plan.days} days${ask.status === 'declined' ? ' (the user kept that window)' : ask.status === 'asked' ? ' (no answer about a wider window)' : ''}. More keywords would help (--add-keywords).`);
      return { run: { ...run, goal: { ...g, plan: rp.plan, exhausted: true, allowDays: null, daysAsk: ask } }, posts: [], leads: [] };
    }
    curDays = rp.plan.days; state.progress.current = null;
  }
  const { plan, pending, deeper, queue, widened } = rp;
  const widenWhy = widened ? widenReason({ g, ask, allowed: allowed || (ask?.status === 'allowed' ? ask.days : null), dry: rp.dry, days: start.days || s.days }) : '';
  const known = new Set([...run.posts, ...(run.droppedItems?.posts || [])].flatMap((p) => [p.url, normaliseUrl(p.url)]).filter(Boolean));
  for (const u of readJson(path.join(DIR, 'off-topic.json'), {}).posts || []) known.add(u);
  let merged = { run: { ...run, goal: { ...g, rounds: round, lastNew: 0, plan } }, posts: [], leads: [] };
  state.goal.days = plan.days;
  console.log(`Round ${round} of the lead goal (${leadCount(run)} of ${g.target} leads so far): ${names(plats)} (${ORDER_NOTE[s.orderMode === 'mine' ? 'mine' : 'yield']}); ${pending.length} search${pending.length === 1 ? '' : 'es'} not done yet${deeper.length ? `, then ${deeper.length} that found posts, deeper` : ''}; posts from the last ${plan.days} days${widened ? ` (a wider date window: ${widenWhy})` : ''}.`);
  try {
    const deadline = (Date.parse(g.startedAt) || Date.now()) + (g.maxHours || 4) * 3600000;
    const result = await runJobs({ browser, page: work, jobs: queue, days: () => curDays, scrolls: s.scrolls || 4,
      pace, opts: { ...opts, widenAuto: widen }, done: null, sweepId: null, skipped: [], ui, deadline, target: 0, idleMin: s.idleMinutes, idleBy: s.idleBy || null, terms: topicTerms(cfg, s.keywords), withComments: true, cfg, known, platformOrder: plats, unread: unreadComments(run) });
    merged = mergeRound(run, result, round);
    keepGroupYields(result.jobs);
    merged.run.goal = { ...merged.run.goal, minutes: addMinutes(g.minutes, result.minutes) };
    // the user allowed a wider window during the round: the plan goes on from it
    const basePlan = curDays > plan.days ? widenPlan(plan, curDays, s.keywords) : plan;
    merged.run.goal = { ...merged.run.goal, plan: planAfter(basePlan, result.jobs, curDays), allowDays: null,
      daysAsk: ask && ask.status === 'allowed' ? { ...ask, status: 'used' } : daysAskAfter() };
    state.summary = roundSummary({ result, review: run.review, goal: g, round, kept: leadCount(run), total: leadCount(merged.run), skipped: [], cancelled, widened: widened || (curDays > plan.days ? curDays : null), widenWhy: widened ? widenWhy : 'you allowed it during this round', newPosts: merged.posts.length, newLeads: merged.leads.length });
  } finally {
    if (cancelled) merged.run.goal = { ...merged.run.goal, stopped: true };
    if (!userStop) state.phase = 'done';
    if (!state.summary) state.summary = { title: cancelled ? 'Stopped' : `Round ${round} ended`, lead: [cancelled ? 'Stopped. What was found is kept.' : 'This round ended.'], bullets: [], next: [] };
    await closeOtherTabs(browser, formTab);
    if (!userStop && !cancelled) await awayForCheck(formTab, run.review, opts);
    if (!userStop) await sleep(2500);
    await form.close().catch(() => {});
  }
  // the user pressed Stop: the caller opens the form again for a new search
  if (userStop && isConnected(browser)) merged.stoppedByUser = true;
  return merged;
}

async function comments(opts) {
  const urls = list(opts.urls);
  const skipList = list(opts.skip).map((p) => platformName(p) || p);
  let posts = (urls.length
    ? urls.map((u) => ({ platform: /tiktok\.com/.test(u) ? 'tiktok' : 'instagram', url: u, caption: '', author: null }))
    : pickPosts({ platform: opts.platform, top: opts.top || 5, 'min-comments': opts['min-comments'] }))
    .filter((p) => !skipList.includes(p.platform));
  if (!posts.length) return console.log('No TikTok/Instagram posts waiting for a comment read. Run a search first.');
  const pace = PACES[opts.pace] || PACES.normal;
  const plats = [...new Set(posts.map((p) => p.platform))];
  notice(plats, posts.length, 3, pace, await windowNote(opts));
  const { browser, page } = await openWindow(opts, { quiet: true });
  const logins = await ensureLogins(browser, page, plats, opts, pace);
  const skipped = [...logins.skipped];
  posts = posts.filter((p) => logins.platforms.includes(p.platform));
  if (!posts.length) {
    browser.disconnect();
    console.log('Nothing to read: none of these platforms is logged in.');
    return skippedNote(skipped);
  }
  if (!opts['no-minimize']) await setWindow(page, 'minimized');
  const skipNow = new Set();
  let n = 0;
  try {
    for (const [i, post] of posts.entries()) {
      if (skipNow.has(post.platform)) continue;
      if (i) await wait(pace.between);
      const cap = capture(page, CAPTURE_COMMENTS[post.platform]);
      try {
        await page.goto(post.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await wait(pace.load);
        const wall = await wallOf(page);
        if (wall && opts['logged-in-only']) {
          console.log(`  ${SITES[post.platform].name} ${wall === 'login' ? 'asks for a login' : 'shows a security check'}: leaving it out of this run.`);
          skipNow.add(post.platform); skipped.push(post.platform);
          continue;
        }
        if (wall) {
          await setWindow(page, 'normal');
          console.log(`\n${wall === 'login' ? 'LOGIN NEEDED' : 'CHECK NEEDED'}: ${SITES[post.platform].name}. Please sort it out in the Social Lead Finder window, then run the same command again (or add --skip ${post.platform}).`);
          browser.disconnect();
          process.exit(wall === 'login' ? EXIT_LOGIN : EXIT_CHECK);
        }
        await openComments(page, post.platform);
        await scrollComments(page, post.platform, 3, pace);
        const dom = post.platform === 'tiktok' ? await evalIn(page, extractTikTokComments).catch(() => []) : [];
        const seen = new Set();
        const list2 = [...cap.items, ...dom].filter((c) => c.text && c.text !== post.caption && !seen.has(c.text) && seen.add(c.text));
        const file = saveRaw(`${post.platform}-comments-browser`, { commentsOf: { url: post.url, text: post.caption, author: post.author }, response: { comments: list2 } });
        console.log(`  ${post.url}: ${list2.length} comments -> ${path.basename(file)}`);
        n += list2.length;
      } finally { cap.stop(); }
    }
  } finally {
    if (opts['keep-open']) browser.disconnect();
    else { await browser.close().catch(() => {}); fs.rmSync(STATE, { force: true }); }
  }
  console.log(`Done: ${n} comments. Next: node scripts/rank.js ingest`);
  skippedNote(skipped);
}

function quoraUrlsFromRaw(fresh) {
  const urls = new Set();
  if (!fs.existsSync(RAW)) return [];
  let since = 0;
  if (fresh) { try { since = Date.parse(JSON.parse(fs.readFileSync(path.join(DIR, 'questions.json'), 'utf8')).sweep.startedAt) || 0; } catch { since = 0; } }
  for (const f of fs.readdirSync(RAW)) {
    if (!/\.(json|jsonl|ndjson)$/i.test(f) || /-browser-/.test(f)) continue;
    if (since && fs.statSync(path.join(RAW, f)).mtimeMs < since) continue;
    const src = fs.readFileSync(path.join(RAW, f), 'utf8');
    for (const m of src.matchAll(/https?:\/\/(?:www\.)?quora\.com\/(?:unanswered\/)?[A-Za-z0-9%][^\s"'<>?#/]*/g)) urls.add(m[0].replace(/^https?:\/\/quora/, 'https://www.quora'));
  }
  return [...urls].filter((u) => /-/.test(u.split('/').pop()) && !/\/(profile|topic|search|spaces?)\b/.test(u));
}

async function quoraPages(opts) {
  const seeds = list(opts.urls).length ? list(opts.urls) : opts['from-raw'] ? quoraUrlsFromRaw(!!opts.fresh) : [];
  if (!seeds.length) throw new Error('No Quora URLs: pass --urls "u1,u2", or save web-search results with Quora links in leadfinder/raw/ and use --from-raw');
  const maxPages = Number(opts['max-pages'] || 15);
  const pace = PACES[opts.pace] || PACES.normal;
  const terms = topicTerms(readConfig(), list(opts.keywords));
  const { browser, page } = await openWindow(opts);
  if (!opts['no-minimize']) await setWindow(page, 'minimized');
  const found = new Map();
  try {
    for (const [k, url] of seeds.slice(0, maxPages).entries()) {
      if (k) await wait([pace.between[0] / 3, pace.between[1] / 3]);
      console.log(`Quora page: ${url}`);
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await wait(pace.load);
        if (await wallOf(page) === 'check') { console.warn('  security check shown; skipping this page'); continue; }
        await humanScroll(page, 2, pace);
        const all = (await evalIn(page, extractQuora)).map(tidyCounts);
        const items = all.filter((it) => it.isPage || onTopic(it, terms)); // related questions that are off-topic are dropped
        let n = 0;
        for (const it of items) {
          const prev = found.get(it.url);
          if (!prev) { found.set(it.url, { ...it, foundVia: it.isPage ? 'seed' : `related to ${url}` }); n++; } else if (it.isPage) found.set(it.url, { ...prev, ...it, foundVia: 'seed' });
        }
        console.log(`  ${items.length} questions (${items.filter((i) => i.comments === 0).length} unanswered), ${n} new${all.length > items.length ? `; ${all.length - items.length} off-topic dropped` : ''}`);
      } catch (e) { console.warn(`  failed: ${e.message.split('\n')[0]}`); }
    }
  } finally { await browser.close().catch(() => {}); fs.rmSync(STATE, { force: true }); }
  const items = [...found.values()].map(({ isPage, ...it }) => it);
  console.log(`Saved ${items.length} Quora questions to ${saveRaw('quora-browser', { source: 'collect-browser', platform: 'quora', collectedAt: new Date().toISOString(), seeds: seeds.slice(0, maxPages), items })}`);
}

/**
 * Opens the window and checks the logins without searching. An AI agent gets a list (--json) to
 * show the user as a checklist; a person at a terminal ticks platforms here and can start the search.
 */
async function check(opts) {
  const cfg = readConfig();
  const { platforms, refused } = planPlatforms(cfg, opts);
  if (!platforms.length) throw new Error('No platforms are set to use the browser. Pass --platforms, or set them with setup.js init.');
  if (!opts.json) console.log(`${await windowNote(opts)} It only checks which platforms you are logged in to; nothing is searched yet.`);
  const pace = PACES[opts.pace] || PACES.normal;
  const { browser, page } = await openWindow(opts, { quiet: true });
  const states = await loginStates(browser, page, platforms, pace);
  const loggedIn = platforms.filter((p) => states[p]);
  const notLoggedIn = platforms.filter((p) => !states[p]);
  writeJson(path.join(DIR, 'login-check.json'), { checkedAt: new Date().toISOString(), loggedIn, notLoggedIn });
  if (opts.json) {
    browser.disconnect();
    return console.log(JSON.stringify({
      platforms: platforms.map((p) => ({ platform: p, name: SITES[p].name, loggedIn: states[p], accountRisk: BROWSER_RISKY.includes(p) })),
      loggedIn, notLoggedIn, notOffered: refused,
    }, null, 2));
  }
  console.log('\nLogins in the Social Lead Finder window:');
  platforms.forEach((p, i) => console.log(`  ${i + 1}. [${states[p] ? 'x' : ' '}] ${SITES[p].name.padEnd(10)} ${states[p] ? 'logged in' : 'not logged in'}`));
  if (refused.length) console.log(`  (not offered: ${names(refused)}; browsing them needs the user's OK about account risk)`);
  if (!interactive(opts)) {
    browser.disconnect();
    console.log('\nNext:');
    if (loggedIn.length) console.log(`- search the logged-in ones: node scripts/collect-browser.js search --platforms ${loggedIn.join(',')}`);
    if (notLoggedIn.length) {
      console.log(`- or log in to the others first (the user does it in the window): node scripts/collect-browser.js login --platforms ${notLoggedIn.join(',')}`);
      console.log(`- or switch them to free web search: node scripts/setup.js init --web ${notLoggedIn.join(',')}`);
    }
    return;
  }
  const answer = await ask(`\nWhich should I search? Numbers separated by commas${loggedIn.length ? ', Enter for the ticked ones' : ''}, q to stop: `);
  if (/^q/i.test(answer)) { browser.disconnect(); return console.log('OK, nothing searched. The window stays open; close it with: node scripts/collect-browser.js close'); }
  let chosen = answer ? [...new Set(answer.split(/[\s,]+/).map((n) => platforms[Number(n) - 1]).filter(Boolean))] : loggedIn;
  const missing = chosen.filter((p) => !states[p]);
  if (missing.length) {
    const r = await askAboutMissing(browser, page, missing);
    chosen = chosen.filter((p) => states[p] || r.ready.includes(p));
  }
  browser.disconnect();
  if (!chosen.length) return console.log('Nothing to search.');
  if (/^n/i.test(await ask(`Search ${names(chosen)} now? [Y/n] `))) return console.log(`OK. Later: node scripts/collect-browser.js search --platforms ${chosen.join(',')}`);
  await search({ ...opts, platforms: chosen.join(','), skip: undefined, 'no-form': true });
}

async function login(opts) {
  const cfg = readConfig();
  const platforms = list(opts.platforms).length ? list(opts.platforms).map((p) => platformName(p) || p) : planPlatforms(cfg, { ...opts, 'accept-risk': true }).platforms;
  const { browser, page } = await openWindow(opts);
  await setWindow(page, 'normal');
  const cookies = await getCookies(browser);
  const todo = platforms.filter((p) => SITES[p] && hasLogin(cookies, p) !== true);
  for (const [i, p] of todo.entries()) {
    const tab = i === 0 ? page : await browser.newPage();
    await tab.goto(SITES[p].login, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  }
  console.log(todo.length ? `Log in to ${todo.map((p) => SITES[p].name).join(', ')} in the Social Lead Finder window, then tell your agent to continue.` : 'Already logged in everywhere needed.');
  browser.disconnect();
}

async function status(opts) {
  const state = readJson(STATE, null);
  if (!(state?.port && await devtoolsUp(state.port))) return console.log('The Social Lead Finder window is not open. Run collect-browser.js check to open it and check the logins.');
  const { browser } = await openWindow(opts, { quiet: true });
  const cookies = await getCookies(browser);
  for (const p of Object.keys(SITES)) { const s = hasLogin(cookies, p); console.log(`  ${SITES[p].name.padEnd(10)} ${s === null ? 'checked on the page' : s ? 'logged in' : 'not logged in'}`); }
  browser.disconnect();
}

/** `show`: brings the search window back on screen (it searches out of sight). */
async function showWindow(opts) {
  const state = readJson(STATE, null);
  if (!(state?.port && await devtoolsUp(state.port))) return console.log('No search window is open.');
  const { browser, page } = await openWindow(opts, { quiet: true });
  const tabs = await browser.pages();
  const form = tabs.find((t) => /^http:\/\/127\.0\.0\.1:\d+\//.test(t.url())) || page;
  await setWindow(form, 'normal'); await form.bringToFront().catch(() => {});
  browser.disconnect();
  console.log('The window is on screen. The search goes on; it moves the window out of sight again at its next step.');
}

async function close(opts) {
  const state = readJson(STATE, null);
  if (state?.port && await devtoolsUp(state.port)) { const { browser } = await openWindow(opts, { quiet: true }); await browser.close().catch(() => {}); }
  fs.rmSync(STATE, { force: true });
  console.log('Closed.');
}

function plan(opts) {
  const cfg = readConfig();
  const { platforms, refused, skipped } = planPlatforms(cfg, opts);
  const keywords = (list(opts.keywords).length ? list(opts.keywords) : cfg.keywords || []).slice(0, Number(opts['max-keywords'] || 5));
  let note = null;
  try { note = chooseBrowser({ wanted: typeof opts.browser === 'string' ? opts.browser : undefined }).note; } catch (e) { note = e.message; }
  if (opts.json) return console.log(JSON.stringify({ platforms, refused, keywords, searches: jobsFor(platforms, keywords, cfg, opts).length, browser: note }, null, 2));
  if (!platforms.length) return console.log('No platforms are set to use the browser.');
  const last = cfg.lastSearch || {};
  notice(platforms, jobsFor(platforms, keywords, cfg, opts).length, Number(opts.scrolls || 4), PACES[opts.pace] || PACES[last.pace] || PACES.normal, note,
    { target: targetOf(opts['per-platform'], targetOf(last.perPlatform)), idleMin: idleOf(opts['idle-minutes'], idleOf(last.idleMinutes)) });
  if (refused.length) console.log(`- Not included (account risk not accepted): ${refused.join(', ')}.`);
  if (skipped.length) console.log(`- Left out this time (--skip): ${names(skipped)}.`);
}

async function main() {
  const { pos, opts } = parseArgs(process.argv.slice(2));
  minimizeMode = !!opts.minimize; // the old way: minimized while searching (see setWindow)
  const cmd = pos[0];
  // the local Llama is the AI agent: it checks every search's posts and leads before the pages open
  if (cmd === 'search' && agentIsLlama(opts) && !opts['review-first']) { opts['review-first'] = true; opts._llamaReview = true; }
  if (cmd === 'plan') plan(opts);
  else if (cmd === 'check') await check(opts);
  else if (cmd === 'search') await search(opts);
  else if (cmd === 'comments') await comments(opts);
  else if (cmd === 'quora-pages') await quoraPages(opts);
  else if (cmd === 'report') await reportCommand(opts);
  else if (cmd === 'login') await login(opts);
  else if (cmd === 'status') await status(opts);
  else if (cmd === 'close') await close(opts);
  else if (cmd === 'show') await showWindow(opts);
  else { console.error('Use: collect-browser.js plan | check | search | report | comments | quora-pages | login | status | close'); process.exitCode = 2; }
}

if (isMain()) main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
