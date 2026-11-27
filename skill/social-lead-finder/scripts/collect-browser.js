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
//                                   the AI agent fill them in (exit 6, DRAFTS NEEDED), post each yourself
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
import { onTopic, tidyCounts, topicTerms, scoreItem, parseWhen, keywordHits, normaliseUrl, ASKS, asksFor, showsInterest } from './rank.js';
import { makeRun, saveRun, loadRun, dropFromRun, runListing, writeReports, addWebResults, mergeRound, goalStatus, leadCount, markAsking, restoreInRun, restartGoal } from './review.js';
import { remember, rememberReply } from './llama-coach.js';
import { startDesk, deskItems, loadDesk, saveDesk, deskItem, mergeDrafts, findReplyBox, isDeskUrl, deskView, draftsNeededFile, ONE_LINE } from './desk.js';
import { loadSettings, llamaStatus, draftWithLlama, systemPrompt, cleanReply, flagReply, ANGLES, PLATFORM_NOTES } from './draft.js';
import { llamaReady, llamaReview, llamaKeywordStep, llamaIdeas } from './local-agent.js';
import { setupStatus as llamaSetupStatus, setupLlama, startInstalled, adoptServer } from './llama-setup.js';
import { profileOf, checkProfile, applyProfile, reviewContext, quickIdeas, ideasBrief, readIdeas, subjectPhrases, localWords, IDEAS_FILE, IDEAS_BRIEF, LIMITS as PROFILE_LIMITS } from './profile.js';
import { facebookGroupCards, facebookGroupPage, rankGroups, groupQueries, groupIdeasBrief, readGroupIdeas, GROUP_IDEAS_FILE, GROUP_IDEAS_BRIEF, GROUPS_PER_TURN, MIN_MEMBERS } from './groups.js';

const isMain = () => !!process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();
const DIR = path.resolve('leadfinder');
const PROFILE = path.join(DIR, 'browser-profile');
const RAW = path.join(DIR, 'raw');
const STATE = path.join(DIR, 'browser.json');
const PROGRESS = path.join(DIR, 'browser-progress.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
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
const wait = (range) => sleep(rand(range) * 1000);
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
    const btn = await page.$(spec.open).catch(() => null);
    if (!btn) return;
    await btn.click().catch(() => evalIn(page, (sel) => document.querySelector(sel)?.click(), spec.open));
    const ok = await page.waitForFunction((a, b) => !!(document.querySelector(a) || document.querySelector(b)), { timeout: waitMs }, spec.item, spec.panel).then(() => true).catch(() => false);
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
      await evalIn(page, (y) => window.scrollBy(0, y), dy);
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
  if (note && !quiet) console.log(note);
  return { browser, page };
}

async function setWindow(page, state) {
  try {
    const s = await page.createCDPSession();
    const { windowId } = await s.send('Browser.getWindowForTarget');
    await s.send('Browser.setWindowBounds', { windowId, bounds: { windowState: state } });
    await s.detach();
    if (state === 'normal') await page.bringToFront();
  } catch { /* window control is best effort */ }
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

const names = (ps) => ps.map((p) => SITES[p]?.name || p).join(', ');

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

export function searchUrl(platform, keyword, days = 30, { group = null, now = Date.now() } = {}) {
  // Facebook, TikTok and Instagram find almost nothing for an exact phrase in quotes
  if (['facebook', 'tiktok', 'instagram'].includes(platform)) keyword = bareKeyword(keyword);
  const q = encodeURIComponent(keyword);
  switch (platform) {
    case 'reddit': return `https://www.reddit.com/search/?q=${q}&type=posts&sort=new&t=${bucket(days, [[1, 'day'], [7, 'week'], [31, 'month'], [366, 'year'], [Infinity, 'all']])}`;
    case 'quora': { const t = bucket(days, [[1, 'day'], [7, 'week'], [31, 'month'], [366, 'year'], [Infinity, null]]); return `https://www.quora.com/search?q=${q}&type=question${t ? `&time=${t}` : ''}`; }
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

const CAPTURE = {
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
    try { items.push(...parse(jsonOf(await r.text()))); } catch { /* not JSON, or not ours */ }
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
  const out = []; const seen = new Set();
  for (const art of document.querySelectorAll('article')) {
    const links = [...art.querySelectorAll('a[href*="/status/"]')];
    const link = links.find((a) => a.querySelector('time')) || links[0];
    if (!link) continue;
    const m = new URL(link.getAttribute('href'), location.href).pathname.match(/^\/([^/]+)\/status\/(\d+)/);
    if (!m || seen.has(m[2])) continue;
    const text = (art.querySelector('[data-testid="tweetText"]')?.innerText || '').trim();
    if (!text) continue;
    seen.add(m[2]);
    const rep = art.querySelector('[data-testid="reply"]');
    const rc = (rep?.getAttribute('aria-label') || rep?.innerText || '').match(/(\d[\d,.]*\s*[KkMm]?)/);
    const vw = art.querySelector('a[href$="/analytics"]')?.getAttribute('aria-label')?.match(/(\d[\d,.]*\s*[KkMm]?)/);
    out.push({ platform: 'x', url: `https://x.com/${m[1]}/status/${m[2]}`, text, author: m[1], comments: rc ? rc[1].trim() : 0,
      views: vw ? vw[1].trim() : null, postedAt: link.querySelector('time')?.getAttribute('datetime') || null });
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
    const prof = box.querySelector('a[href*="/profile/"]');
    const link = [...box.querySelectorAll('a[href*="/answer/"]')].map((a) => a.href.split('?')[0])[0] || null;
    const up = (box.innerText || '').match(/(\d[\d,.]*\s*[KkMm]?)\s+comments?\b/i);
    out.push({ id: link || `${prof?.innerText || 'anon'}:${text.slice(0, 40)}`, url: link, text: text.slice(0, 3000), author: (prof?.innerText || '').trim().split('\n')[0] || null, comments: up ? up[1] : null });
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
  console.log(`- It browses slowly, like a person: ${searches} search${searches === 1 ? '' : 'es'}, about ${mins} minute${mins === 1 ? '' : 's'}. After the logins are confirmed the window is minimized; leave it running.`);
  if (target) console.log(`- It keeps searching each platform until it has ${target} on-topic posts, or until ${idleMin} minute${idleMin === 1 ? '' : 's'} pass without a new one. Off-topic posts are dropped.`);
  if (comments) console.log('- Then it opens each post found that has replies and reads the comments, where people asking are leads too.');
  console.log('- It only reads and scrolls. It never posts, likes, follows or messages anyone.');
  const risky = platforms.filter((p) => BROWSER_RISKY.includes(p));
  if (risky.length) console.log(`- ${risky.map((p) => SITES[p].name).join(', ')} can restrict accounts that browse automatically. You chose to include them.`);
}

// one platform after another; on Facebook with groups, each keyword in every group before the
// next keyword, so the groups take turns
export function jobsFor(platforms, keywords, cfg, opts = {}) {
  const groups = list(opts.groups).length ? list(opts.groups) : list(Array.isArray(cfg.facebookGroups) ? cfg.facebookGroups.join(',') : '');
  return platforms.flatMap((p) => (p === 'facebook' && groups.length ? keywords.flatMap((kw) => groups.map((g) => ({ p, kw, group: g })))
    : keywords.map((kw) => ({ p, kw, group: null }))));
}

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
    const r = next.jobs[j.key]; const same = r && r.days === days;
    next.jobs[j.key] = { p: j.p, kw: j.kw, group: j.group || null, days, found: (same ? r.found : 0) + (j.fresh || 0), last: j.fresh || 0,
      searches: (same ? r.searches : 0) + 1, end: j.why === 'end' };
  }
  return next;
}

/**
 * The next round's searches in the current date window: first the ones not done in it yet (never
 * searched at all first, in the order of the keywords; then the ones searched in a shorter window,
 * those that found posts there first), then, deeper, the ones whose last run found posts and
 * still had more results (one that found nothing new is not searched deeper again).
 */
export function planQueue(all, plan) {
  const rec = (j) => plan?.jobs?.[jobKey(j)];
  const here = (r) => r && r.days === plan.days;
  const notHere = all.filter((j) => !here(rec(j)));
  const earlier = notHere.filter((j) => rec(j));
  const pending = [...notHere.filter((j) => !rec(j)), ...earlier.filter((j) => rec(j).found > 0).sort((a, b) => rec(b).found - rec(a).found),
    ...earlier.filter((j) => !(rec(j).found > 0))];
  const deeper = all.filter((j) => { const r = rec(j); return here(r) && (r.last ?? r.found) > 0 && !r.end; })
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
export function roundPlan({ all, baseJobs = all, plan, round, keywords = [] }) {
  let p = { ...plan };
  const searchedHere = (j) => p.jobs?.[jobKey(j)]?.days === p.days;
  if (p.baseDoneAt == null && baseJobs.every(searchedHere)) p.baseDoneAt = round;
  let q = planQueue(all, p);
  let widened = null;
  const passesDone = p.baseDoneAt != null && round > p.baseDoneAt;
  if ((!q.pending.length || passesDone) && widerDays(p.days)) {
    widened = widerDays(p.days);
    p = { ...p, days: widened, widened: [...(p.widened || []), widened], base: [...keywords], baseDoneAt: null };
    q = planQueue(all, p);
  }
  const queue = [...q.pending, ...q.deeper];
  return { plan: p, pending: q.pending, deeper: q.deeper, queue, widened, exhausted: !queue.length };
}

/** For the AI agent: what each keyword found on each platform (in the current date window, or the last one it was searched in). */
export function keywordReport(plan, keywords, platforms) {
  if (!plan) return [];
  const rows = Object.values(plan.jobs || {});
  return keywords.map((kw) => {
    const per = platforms.map((p) => {
      const all = rows.filter((x) => x.kw === kw && x.p === p);
      const here = all.filter((x) => x.days === plan.days);
      const r = here.length ? here : all.filter((x) => x.days === Math.max(...all.map((y) => y.days)));
      if (!r.length) return `${SITES[p]?.name || p} not searched yet`;
      const n = r.reduce((t, x) => t + x.found, 0);
      return `${SITES[p]?.name || p} ${n}${r.length > 1 ? ` (${r.length} groups)` : ''}${here.length ? '' : ` (in ${r[0].days} days; not yet in ${plan.days})`}`;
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
const scrollState = (page) => evalIn(page, () => [document.documentElement.scrollHeight, window.scrollY + window.innerHeight]).catch(() => null);

export const TARGET_DEFAULT = 25;
export const TARGET_MAX = 500;
export const IDLE_DEFAULT = 10;
export const IDLE_MAX = 60;
// the lead goal: keep searching, round after round, until this many leads are kept
export const GOAL_MAX = 100;
export const HOURS_MAX = 24;
// with a lead goal, each round takes up to this many new posts per platform
export const GOAL_ROUND_POSTS = 25;
/** "kitchen fitter" -> also "kitchen fitter Leeds" (the first part of the area), when asked for. */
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
 * One search: opens it, then keeps scrolling and reading until the platform has `need` posts,
 * nothing new has turned up for `idleMs`, or the results run out. Returns why it stopped:
 * 'enough' | 'idle' | 'end' | 'skip' (the page wanted a login or check and the user skipped it).
 */
async function searchOne({ browser, page, j, days, scrolls, pace, opts, ui, plat, need, idleMs, terms, saveNow }) {
  const url = searchUrl(j.p, j.kw, days, { group: j.group });
  const cap = capture(page, CAPTURE[j.p]);
  j.result = { fresh: 0, off: 0 };
  try {
    await gotoPage(page, url);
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
    if (hadWall && !opts['no-minimize']) { await page.bringToFront().catch(() => {}); await setWindow(page, 'minimized'); }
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
    for (let batch = 0; batch < 200; batch++) {
      if (ui?.stopped?.() || ui?.skipped?.(j.p)) return ui?.stopped?.() ? 'stopped' : 'skip';
      await humanScroll(page, scrolls, pace);
      const midWall = await wallOf(page);
      if (midWall && ui?.wall && !opts['logged-in-only']) {
        if (await ui.wall(j.p, midWall, page) !== 'retry') return 'skip';
        plat.lastNew = Date.now();
        if (!opts['no-minimize']) { await page.bringToFront().catch(() => {}); await setWindow(page, 'minimized'); }
      } else if (midWall) return 'skip';
      const dom = await evalIn(page, EXTRACT[j.p]).catch(() => []);
      const data = PAGE_DATA[j.p] ? PAGE_DATA[j.p][1](await evalIn(page, PAGE_DATA[j.p][0]).catch(() => [])) : [];
      let added = 0;
      for (const raw of mergeItems([...cap.items, ...data, ...dom])) {
        if (plat.found.size >= plat.target) break; // exactly the number wanted, no more
        if (plat.found.has(raw.url) || plat.off.has(raw.url)) continue;
        if (plat.known && (plat.known.has(raw.url) || plat.known.has(normaliseUrl(raw.url)))) continue; // found in an earlier round
        // older than the date window: not counted (Facebook's search has no date filter)
        const when = Date.parse(parseWhen(raw.postedAt) || '');
        if (when && Date.now() - when > days * 86400000) { plat.off.add(raw.url); plat.old.add(raw.url); j.result.old = (j.result.old || 0) + 1; continue; }
        const it = tidyCounts({ ...raw, foundVia: j.kw, ...(j.group ? { groupUrl: j.group } : {}) });
        if (!onTopic(it, terms, { loose: !!opts?.['review-first'] })) { plat.off.add(raw.url); j.result.off++; continue; }
        plat.found.set(raw.url, it); added++;
      }
      if (added) { j.result.fresh += added; plat.lastNew = Date.now(); plat.onNew(); }
      if (plat.found.size >= need) return 'enough';
      if (Date.now() - plat.lastNew >= idleMs) return 'idle';
      // the bottom of the results: the page stopped growing and nothing new came in, twice
      const s = await scrollState(page);
      if (s && s[1] >= s[0] - 300 && s[0] === lastHeight && !added) { if (++still >= 2) return 'end'; } else still = 0;
      lastHeight = s ? s[0] : lastHeight;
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

/**
 * The comments of one post that could be leads: scored like ranking does (rank.js scoreItem, the
 * post as context), so the post author's own replies, businesses and plain chatter drop out.
 */
export { ASKS };

/**
 * The comments of one post that could be leads: the commenter asks for something, the comment is
 * about the topic on its own (or is a short ask under the post, like "how much was it?"), and it
 * scores like ranking does (rank.js scoreItem, the post as context), so the post author's own
 * replies, businesses and plain chatter drop out.
 */
export function commentLeads(platform, post, comments, cfg, now = Date.now()) {
  const minScore = Number(cfg.minScore ?? 4);
  const terms = [...(cfg.keywords || []), ...(cfg.offerings || [])];
  return comments.map((c) => {
    const text = String(c.text || '');
    const asks = asksFor(text); const keen = showsInterest(text);
    const topical = keywordHits(text, terms).length > 0;
    // a long comment (a Quora answer, a story) must be about the topic itself, not only its post
    if (!(asks || keen || topical) || !(topical || text.length <= 280)) return null;
    const item = { platform, kind: 'comment', text, author: c.author || null, parentText: String(post.text || ''), parentAuthor: post.author || null,
      comments: typeof c.comments === 'number' ? c.comments : null, postedAt: parseWhen(c.postedAt, now) };
    const s = scoreItem(item, { ...cfg, keywords: cfg.keywords || [], offerings: cfg.offerings || [] }, now);
    return s.excluded || s.score < minScore ? null : { ...c, score: s.score, reasons: s.reasons };
  }).filter(Boolean).sort((a, b) => b.score - a.score);
}

/**
 * Reads the comments (Quora: the answers) of each found post on its own page, slowly. Posts known to
 * have no replies are skipped. Stops for this platform if a page asks for a login or a check.
 * Returns {page, read: [{post, comments}]} (page: a new tab if the old one was closed).
 */
export async function readComments({ browser, page, p, posts, pace, opts, ui, onEach }) {
  const read = [];
  const todo = posts.filter((x) => x.comments !== 0);
  const gap = [pace.between[0] / 3, pace.between[1] / 3];
  for (const [i, post] of todo.entries()) {
    if (ui?.stopped?.() || ui?.skipped?.(p)) break;
    if (i) await wait(gap);
    const cap = capture(page, CAPTURE_COMMENTS[p]);
    try {
      await gotoPage(page, post.url);
      await wait(pace.load);
      let wall = await wallOf(page);
      if (wall && ui?.wall && !opts['logged-in-only']) {
        if (await ui.wall(p, wall, page) === 'retry') {
          await gotoPage(page, post.url); await wait(pace.load); wall = await wallOf(page);
          if (!opts['no-minimize']) { await page.bringToFront().catch(() => {}); await setWindow(page, 'minimized'); }
        }
      }
      if (wall) { console.log(`  ${SITES[p].name} ${wall === 'login' ? 'asks for a login' : 'shows a security check'} on a post page; its comments are skipped this time.`); break; }
      await openComments(page, p);
      await scrollComments(page, p, 3, pace);
      const dom = READ_COMMENTS[p] ? await evalIn(page, READ_COMMENTS[p]).catch(() => []) : [];
      const fromDom = p === 'x' ? dom.map((t) => ({ id: t.url.split('/').pop(), url: t.url, text: t.text, author: t.author, postedAt: t.postedAt, comments: t.comments })) : dom;
      const seen = new Set();
      const own = String(post.text || '').trim();
      const comments = [...cap.items, ...fromDom]
        .filter((c) => c?.text && c.text.trim() !== own && c.url !== post.url && !seen.has(c.text) && seen.add(c.text))
        .map((c) => ({ ...c, comments: tidyCounts(c).comments }));
      const empty = !comments.length && post.comments !== 0 && COMMENT_PANEL[p] ? await evalIn(page, emptyCommentsReason, COMMENT_PANEL[p]).catch(() => 'unknown') : null;
      read.push(empty ? { post, comments, empty } : { post, comments });
    } catch (e) {
      if (!isConnected(browser)) throw new Error('The Social Lead Finder window was closed. Run the command again to reopen it and continue.');
      if (page.isClosed()) { page = await browser.newPage(); await page.bringToFront().catch(() => {}); if (!opts['no-minimize']) await setWindow(page, 'minimized'); }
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
export async function runJobs({ browser, page, jobs, days, scrolls, pace, opts, done, sweepId, skipped, ui = null, target = TARGET_DEFAULT, idleMin = IDLE_DEFAULT, terms = [], withComments = false, cfg = {}, known = null, deadline = 0 }) {
  // a time limit (the lead goal's hours) stops the search like the Stop button, and says so
  const timeUp = () => !!deadline && Date.now() > deadline;
  const userUi = ui;
  const userStopped = () => !!userUi?.stopped?.();
  ui = { ...(userUi || {}), stopped: () => userStopped() || timeUp() };
  const skipNow = new Set(skipped);
  const order = [...new Set(jobs.map((j) => j.p))];
  // target 0: no number per platform (a lead goal): each platform until nothing new for idleMin
  const cap = target > 0 ? target : Infinity;
  const plats = Object.fromEntries(order.map((p) => [p, { found: new Map(), off: new Set(), old: new Set(), known, lastNew: 0, onNew: () => {}, status: 'waiting', target: cap, searches: 0 }]));
  const jobsDone = [];
  const saved = []; let current = null;
  const progress = () => Object.fromEntries(order.map((p) => [p, { found: plats[p].found.size, offTopic: plats[p].off.size - plats[p].old.size, tooOld: plats[p].old.size, status: plats[p].status,
    searches: plats[p].searches, of: jobs.filter((j) => j.p === p).length, days,
    commentsRead: plats[p].commentsRead || 0, commentsTodo: plats[p].commentsTodo || 0, leads: plats[p].leads?.length || 0 }]));
  const tell = () => ui?.progress?.({ target: cap === Infinity ? 0 : cap, idleMinutes: idleMin, current, platforms: progress() });
  const saveP = (p) => {
    const items = [...plats[p].found.values()];
    if (!items.length || plats[p].savedFile) return;
    plats[p].savedFile = saveRaw(`${p}-browser`, { source: 'collect-browser', platform: p, collectedAt: new Date().toISOString(), days, target, items });
    saved.push(plats[p].savedFile);
  };
  const markDone = (j) => { if (!done) return; done.add(jobKey(j)); writeJson(PROGRESS, { sweep: sweepId, done: [...done] }); };
  const idleMs = idleMin * 60000;
  const lines = [];
  for (const [n, p] of order.entries()) {
    const plat = plats[p];
    const pj = jobs.filter((j) => j.p === p);
    if (ui?.stopped?.()) { if (timeUp() && !userStopped()) lines.push(`${SITES[p].name}: not searched (the time limit was reached)`); continue; }
    if (skipNow.has(p) || ui?.skipped?.(p)) { if (!skipNow.has(p)) { skipNow.add(p); skipped.push(p); } plat.status = 'skipped'; tell(); continue; }
    if (n) await wait(pace.platform);
    plat.status = 'searching'; plat.lastNew = Date.now(); plat.onNew = tell;
    console.log(cap === Infinity ? `${SITES[p].name}: ${pj.length} search${pj.length === 1 ? '' : 'es'} to do; moves on to the next platform after ${idleMin} minute${idleMin === 1 ? '' : 's'} without a new post:`
      : `${SITES[p].name}: looking for ${target} posts (stops after ${idleMin} minute${idleMin === 1 ? '' : 's'} without a new one):`);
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
      if (k) await wait(pace.between);
      const need = cap === Infinity ? Infinity : plat.found.size + Math.ceil((cap - plat.found.size) / (queue.length - k));
      current = `${SITES[p].name}: "${j.kw}"${j.group ? ' (group)' : ''}`; tell();
      const one = () => searchOne({ browser, page, j, days, scrolls, pace, opts, ui: platUi, plat, need, idleMs, terms, saveNow: () => { saveP(p); return saved; } });
      why = await one();
      if (why === 'tab-closed') {
        console.log('  the search tab was closed; opening a new one and trying again');
        page = await browser.newPage();
        await page.bringToFront().catch(() => {});
        if (!opts['no-minimize']) await setWindow(page, 'minimized');
        why = await one();
        if (why === 'tab-closed') why = 'end';
      }
      console.log(`  ${quoted(j.kw)}${j.group ? ` in ${j.group}` : ''}${j.again ? ' (again, after the check)' : ''}: ${j.result.fresh} posts${j.result.off || j.result.old ? ` (${[j.result.off ? `${j.result.off} off-topic` : '', j.result.old ? `${j.result.old} older than ${days} days` : ''].filter(Boolean).join(', ')} dropped)` : ''}`);
      if (cleared) {
        cleared = false;
        const again = queue.slice(0, k).filter((e) => !e.again && e.result?.fresh === 0 && !queue.some((q) => q.again && q.kw === e.kw && q.group === e.group))
          .map((e) => ({ ...e, again: true, result: null }));
        if (again.length) { queue.push(...again); console.log(`  after the check, searching again: ${again.map((e) => `"${e.kw}"`).join(', ')}`); }
      }
      if (why === 'skip' || why === 'stopped') break;
      markDone(j); plat.searches++;
      jobsDone.push({ key: jobKey(j), p, kw: j.kw, group: j.group || null, fresh: j.result.fresh, why });
      if (plat.found.size >= cap) { why = 'enough'; break; }
      if (why === 'idle') break;
      why = 'end';
    }
    if (why === 'skip') {
      if (!skipNow.has(p)) { skipNow.add(p); skipped.push(p); }
      plat.status = 'skipped';
    } else {
      if (why === 'stopped' && timeUp() && !userStopped()) why = 'time';
      plat.status = { enough: 'target', idle: 'idle', stopped: 'stopped', time: 'time' }[why] || 'end';
      const mins = `${idleMin} minute${idleMin === 1 ? '' : 's'}`;
      const said = { target: `reached ${target}`, idle: cap === Infinity ? `moved on after ${mins} without a new post` : `stopped: no new post for ${mins}`,
        end: plat.searches >= pj.length ? 'all its searches done' : 'no more results', stopped: 'stopped by you', time: 'stopped: the time limit was reached' }[plat.status];
      const offN = plat.off.size - plat.old.size;
      const n = plat.found.size;
      lines.push(`${SITES[p].name}: ${cap === Infinity ? `${n} new post${n === 1 ? '' : 's'}` : `${n} of ${target} posts`} from ${plat.searches} of ${pj.length} search${pj.length === 1 ? '' : 'es'} (${said})`
        + `${offN ? `; ${offN} off-topic left out` : ''}${plat.old.size ? `; ${plat.old.size} older than ${days} days left out` : ''}`);
      console.log(`  ${lines.at(-1)}`);
    }
    saveP(p);
    tell();
    // then the comments of each post found: people asking there are leads too
    if (withComments && !['skipped', 'stopped', 'time'].includes(plat.status) && plat.found.size && !ui?.stopped?.()) {
      const after = plat.status;
      plat.status = 'comments'; current = `${SITES[p].name}: reading comments`; tell();
      await wait(pace.between);
      const r = await readComments({ browser, page, p, posts: [...plat.found.values()], pace, opts, ui,
        onEach: (n, of) => { plat.commentsRead = n; plat.commentsTodo = of; tell(); } });
      page = r.page;
      plat.comments = r.read;
      plat.leads = r.read.flatMap(({ post, comments }) => commentLeads(p, post, comments, cfg).map((c) => ({ platform: p, post, comment: c })));
      if (r.read.length) {
        saved.push(saveRaw(`${p}-comments-browser`, { source: 'collect-browser', platform: p, collectedAt: new Date().toISOString(),
          posts: r.read.map(({ post, comments, empty }) => ({ commentsOf: { url: post.url, text: String(post.text || '').slice(0, 600), author: post.author || null }, response: { comments }, ...(empty ? { empty } : {}) })) }));
      }
      const n = r.read.reduce((t, x) => t + x.comments.length, 0);
      const said = `${SITES[p].name}: comments read on ${r.read.length} of ${r.todo} posts with replies: ${n} comments, ${plat.leads.length} potential lead${plat.leads.length === 1 ? '' : 's'}${emptyNote(p, r.read)}`;
      lines.push(said); console.log(`  ${said}`);
      plat.status = ui?.stopped?.() ? 'stopped' : after;
      tell();
    }
  }
  current = null; tell();
  const searched = order.filter((p) => !skipNow.has(p) && plats[p].status !== 'waiting');
  const total = searched.reduce((t, p) => t + plats[p].found.size, 0);
  return { total, saved, searched, lines, page, jobs: jobsDone, days, found: Object.fromEntries(searched.map((p) => [p, [...plats[p].found.values()]])),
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
 * The reply desk (desk.js) in the Social Lead Finder window, after a search: the "Search results"
 * and "Leads in comments" pages with checkboxes, then the "Reply desk" where the user writes,
 * or has Llama / their own AI agent fill in, a reply to each selected post or comment. Its button
 * puts the reply into the platform's own reply box in a tab of this window; the user posts it there
 * with the platform's own button. The search tab closes; the form tab stays.
 * Ends when the user closes the desk or the window: 'finished' | 'closed' | 'idle', or 'agent'
 * when the user picked their own AI agent (DRAFTS NEEDED, exit 6; `report --drafts <file>` goes on).
 */
export async function runDesk({ browser, run, opts = {}, draftsFile = null }) {
  const s = loadSettings();
  const cfg = readConfig();
  const items = deskItems(run);
  const llamaOnly = agentIsLlama(opts);
  const desk = loadDesk(run, { ai: llamaOnly || cfg.replyAi === 'llama' ? 'llama' : 'agent', noHost: llamaOnly });
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const promptItem = (it) => ({ platform: it.platform, kind: it.kind, text: it.text, author: it.author, group: it.group, parentText: it.parentText, parentAuthor: it.parentAuthor });
  let views = ['results', 'leads'];
  if (draftsFile) {
    const rows = readJson(path.resolve(draftsFile), null);
    const n = mergeDrafts(desk, rows, { clean: cleanReply, flags: (t, id) => flagReply(t, s, promptItem(items.get(id))) });
    desk.mode = 'agent';
    console.log(`Drafts from your AI agent: ${n} of ${desk.selected.length} replies filled in.`);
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
    try {
      for (;;) {
        if (desk.mode !== 'llama' || desk.llama?.status !== 'ready') break;
        const todo = desk.selected.filter((i) => { const q = deskItem(desk, i); return q.status === 'todo' && !q.drafts.length && !q.failed; });
        if (!todo.length) break;
        const id = todo[0]; const q = deskItem(desk, id);
        q.drafting = true;
        desk.drafting = `Llama is filling in the replies on this computer: ${todo.length} to go. You can start on the ready ones.`;
        try {
          q.drafts = await draftWithLlama(s, promptItem(items.get(id)));
          if (!q.text && q.drafts[0]) q.text = q.drafts[0].text;
          if (!q.drafts.length) q.failed = 'no text came back';
        } catch (e) {
          q.failed = e.message.split('\n')[0];
          if (/cannot reach|ECONNREFUSED|fetch failed|ECONNRESET/i.test(e.message)) desk.llama = await deskLlama(s);
        } finally { q.drafting = false; save(); }
      }
    } finally { looping = false; desk.drafting = null; }
  };
  const agentBrief = (ids) => ({
    instructions: `Write ${s.reply.candidates} candidate replies for each item, following "guidelines" and the item's "platformNote", one per angle. A comment's reply goes under that comment; "onPost" is the post it was left on. Save them as a JSON file [{"id": "p1", "drafts": ["...", "..."]}] and run, in the background: node scripts/collect-browser.js report --drafts <that file>. The drafts then appear in the reply desk, where the user checks and posts each one.`,
    guidelines: systemPrompt(s),
    angles: ANGLES.slice(0, s.reply.candidates),
    items: ids.map((i) => { const it = items.get(i); return { id: i, platform: it.platform, kind: it.kind, platformNote: PLATFORM_NOTES[it.platform] || null, group: it.group, author: it.author, text: it.text,
      ...(it.kind === 'comment' ? { onPost: it.parentText, postAuthor: it.parentAuthor } : {}) }; }),
  });

  const sendReply = async (id, text) => {
    const it = items.get(id);
    if (!it || !text.trim()) return { error: 'Write the reply first.' };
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
      if (r?.ok) {
        const lines = ONE_LINE.has(it.platform) ? [text.replace(/\s*\n+\s*/g, ' ').trim()] : text.split(/\r?\n/);
        for (const [k, line] of lines.entries()) {
          // Shift+Enter: a new line; plain Enter could send the reply on some platforms
          if (k) { await replyTab.keyboard.down('Shift'); await replyTab.keyboard.press('Enter'); await replyTab.keyboard.up('Shift'); }
          if (line) await replyTab.keyboard.sendCharacter(line);
        }
      }
      await setWindow(replyTab, 'normal');
      await replyTab.bringToFront().catch(() => {});
      q.status = 'sent'; q.sentAt = new Date().toISOString(); save();
      if (!r?.ok) return { html: `The ${esc(name)} page is open in the next tab, but its reply box wasn't found. Your reply is copied: click ${esc(name)}'s reply box there, press Ctrl+V, and post it with ${esc(name)}'s own button.` };
      const under = it.kind === 'comment' && r.how === 'post'
        ? ` ${esc(it.author || 'Their')}'s comment had no Reply button that could be found, so it is in the post's main box; you may prefer to paste it under their comment instead (it is copied).` : '';
      // Quora saves an answer box's text as a draft at once: say where it stays if it is not posted
      const draftNote = it.platform === 'quora' && r.how === 'post'
        ? ' If you decide not to post it, Quora keeps it as an answer draft: discard it under Answer &gt; Drafts (quora.com/drafts).' : '';
      return { html: `Your reply is in ${esc(name)}'s reply box in the next tab (and copied).${under}${draftNote} Check it there and press ${esc(name)}'s own button to post it, then come back to this tab and press <b>Mark as posted</b>.` };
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
        if (mode === 'agent') {
          const todo = desk.selected.filter((i) => desk.items[i].status === 'todo' && !desk.items[i].drafts.length);
          if (todo.length) {
            fs.writeFileSync(draftsNeededFile(), JSON.stringify(agentBrief(todo), null, 2) + '\n');
            desk.agentWaiting = true;
            setTimeout(() => finish('agent'), 2500);
          }
        }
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
        if (a.status === 'posted') {
          q.postedAt = new Date().toISOString();
          const it = items.get(a.id); // the user answered it: a lead, and their reply a voice example
          if (it) { learn([learnRow(it, true, 'user')]); try { rememberReply({ url: it.postId ? undefined : it.url, post: it.text, reply: q.text, platform: it.platform }); } catch { /* a bonus */ } }
        }
        save(); return { ok: true };
      }
      case 'send': return sendReply(a.id, String(a.text ?? ''));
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

  let pub; let itemsObj;
  function publish() {
    pub = { at: run.at, review: run.review, checkedBy: run.checkedBy, lines: run.lines, commentsRead: run.commentsRead, commentsFound: run.commentsFound, dropped: run.dropped,
      droppedItems: run.droppedItems, goalText: goalStatus(run)?.text || '', area: run.area || null,
      goalShort: (() => { const g = goalStatus(run); return g && !g.open && g.why !== 'reached' ? run.goal.maxHours || 4 : 0; })(), posts: run.posts, leads: run.leads };
    itemsObj = Object.fromEntries(items);
  }
  publish();
  const server = await startDesk(() => { lastSeen = Date.now(); return { run: pub, items: itemsObj, desk, closed: !!desk.closed }; }, onAction);

  // the tabs: desk pages from an earlier desk are reused, the search tab and empty tabs close
  const tabs = await browser.pages();
  // a desk tab whose desk has stopped shows Chrome's error page; its target still has the desk address
  const urlOf = (t) => { const u = t.url(); return u.startsWith('chrome-error:') ? (t.target()?.url() || u) : u; };
  const old = tabs.filter((t) => isDeskUrl(urlOf(t)));
  const onPlatform = (u) => Object.values(SITES).some((x) => { try { return new URL(u).hostname.endsWith(x.domain); } catch { return false; } });
  for (const t of tabs) {
    if (old.includes(t)) continue;
    if (old.length && !replyTab && onPlatform(t.url())) { replyTab = t; continue; }
    if (t.url() === 'about:blank' || onPlatform(t.url())) await t.close().catch(() => {});
  }
  let front = null;
  const stale = tabs.filter((t) => !old.includes(t) && /^http:\/\/127\.0\.0\.1:\d+\/\?t=/.test(t.url()));
  const oldViews = new Map(old.map((t) => [t, deskView(urlOf(t))]));
  for (const t of old) { await t.goto(server.url(oldViews.get(t))).catch(() => {}); if (views.includes(oldViews.get(t)) && !front) front = t; }
  for (const v of views) {
    if (old.some((t) => oldViews.get(t) === v)) continue;
    const t = stale.shift() || await browser.newPage();
    await t.goto(server.url(v)).catch(() => {});
    front ||= t;
  }
  front ||= old[0];
  if (front) { await setWindow(front, 'normal'); await front.bringToFront().catch(() => {}); }
  console.log(`Reply desk open in the Social Lead Finder window (${views.includes('reply') ? 'Reply desk' : 'Search results and Leads in comments'}). It stays open until the user closes it there or closes the window.`);

  const onGone = () => finish('closed');
  browser.once('disconnected', onGone);
  const idle = setInterval(() => { if (Date.now() - lastSeen > 8 * 3600e3) finish('idle'); }, 60000);
  const why = await ended;
  deskStop.abort(); // a Llama setup still running stops with the desk (it resumes another time)
  clearInterval(idle);
  browser.off?.('disconnected', onGone);
  if (why !== 'agent' && why !== 'search-again') desk.closed = true;
  save();
  await server.close();
  const st = (k) => desk.selected.filter((i) => desk.items[i]?.status === k).length;
  console.log(`Reply desk closed: ${st('posted')} marked as posted, ${st('sent')} put in a reply box but not marked, ${st('skipped')} skipped, of ${desk.selected.length} selected. Record: leadfinder/reply-desk.json`);
  if (why === 'agent') {
    console.log('\nDRAFTS NEEDED: the user wants you, their AI agent, to fill in the replies. The brief is in leadfinder/drafts-needed.json:');
    console.log(fs.readFileSync(draftsNeededFile(), 'utf8'));
    console.log('Write the drafts as that file says, then run in the background: node scripts/collect-browser.js report --drafts <your file>');
    process.exitCode = 6;
  }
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
  console.log(`Done: ${result.total} on-topic posts from ${names(result.searched) || 'no platform'}, ${run.leads.length} potential lead${run.leads.length === 1 ? '' : 's'} in their comments.${result.saved.length ? ` Saved ${result.saved.map((f) => path.basename(f)).join(', ')}.` : ''}`);
  skippedNote(skipped);
  console.log('');
  runListing(run);
  if (review === 'agent') {
    browser?.disconnect(); // the window stays open for the pages
    printReviewContext();
    // Llama with nothing to check: no question line (the host's line stays: it may add web results)
    if (!(agentIsLlama(opts) && !run.goal && !run.posts.length && !run.leads.length)) {
      console.log(agentLine(opts, 'REVIEW NEEDED: check every post (p..) and lead (c..) above against what the user promotes (above). Drop the ones that are not real leads for it'
        + ' and open the pages: node scripts/collect-browser.js report --drop p3,c7 (or just `report` when all are fine).'));
    }
    if (run.goal) {
      saveRun({ ...run, goal: { ...run.goal, awaiting: true } });
      console.log(agentLine(opts, `LEAD GOAL: ${run.goal.target} leads kept after your check (stop after ${run.goal.maxHours} hours). When fewer are kept, \`report --drop\` searches the next round`
        + ' straight away: first what has not been searched yet, then, after a pass of the keywords and one more round, a wider date window. It prints the new posts and leads for you to check the same way.'));
      printKeywordStep(run, opts);
    }
    const need = asked({ posts: run.posts.map((p) => p.id), leads: run.leads.map((l) => l.id), keywords: !!run.goal });
    if (agentIsLlama(opts)) await llamaDrive(need, opts);
    return need;
  } else {
    if (run.goal) {
      while (goalStatus(run)?.open && browser && isConnected(browser)) run = saveRun((await goalRound(run, opts, { browser })).run);
      console.log(goalStatus(run).text);
    }
    const files = writeReports(run);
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
  // the AI agent's answer to its check: what it kept and dropped teaches the local Llama
  if (run.pending && !agentIsLlama(opts) && !opts.drafts) {
    const waiting = new Set([...(run.pending.posts || []), ...(run.pending.leads || [])]);
    learn([...run.posts, ...run.leads].filter((x) => waiting.has(x.id)).map((x) => learnRow(x, !drop.includes(x.id), 'agent')));
  }
  if (drop.length) {
    run = dropFromRun(run, drop, { remember: !agentIsLlama(opts) }); // Llama's drops: this run only
    console.log(`Dropped as off-topic: ${drop.join(', ')}. Now ${run.posts.length} posts and ${run.leads.length} leads.`);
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
  }
  if (typeof opts.asking === 'string' || typeof opts['not-asking'] === 'string') {
    run = markAsking(run, list(typeof opts.asking === 'string' ? opts.asking : ''), list(typeof opts['not-asking'] === 'string' ? opts['not-asking'] : ''));
    console.log(`Posts asking for something (they count as leads): ${run.posts.filter((p) => p.asks).map((p) => p.id).join(', ') || 'none'}.`);
  }
  if (run.goal && opts['stop-goal']) run = { ...run, goal: { ...run.goal, stopped: true, awaiting: false } };
  const gs = goalStatus(run);
  if (gs?.open && run.goal.awaiting && !opts.drafts) {
    run = saveRun({ ...run, reviewed: true, goal: { ...run.goal, awaiting: false } });
    while (goalStatus(run)?.open) {
    const before = goalStatus(run);
    console.log(`${before.text} Searching round ${before.round + 1}.`);
    const r = await goalRound(run, opts);
    run = saveRun(r.run);
    const now = goalStatus(run);
    if (run.review !== 'agent') continue; // nobody checks: the next round starts while the goal is open
    const fresh = r.posts.length || r.leads.length || (r.outside || []).length;
    if (!now.open && fresh) {
      // the goal ended (reached, the hours ran out, nothing left to search, or the user pressed
      // Stop) during a round that found something: the AI agent still checks it, as the form says;
      // the next `report` then opens the pages
      saveRun({ ...run, goal: { ...run.goal, awaiting: false } });
      console.log(`
Round ${now.round}: ${r.posts.length} new post${r.posts.length === 1 ? '' : 's'} and ${r.leads.length} new possible lead${r.leads.length === 1 ? '' : 's'}. ${now.text}`);
      runListing({ ...run, posts: r.posts, leads: r.leads, droppedItems: { posts: r.outside || [], leads: [] } });
      printReviewContext();
      console.log(agentLine(opts, 'REVIEW NEEDED: check the new posts and leads above the same way and run node scripts/collect-browser.js report --drop p40,c9 (or just `report`): it opens the pages.'));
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
const DECISIONS = ['drop', 'asking', 'not-asking', 'add-keywords', 'keywords-first', 'drop-keywords', 'restore', 'stop-goal', 'drafts', 'list'];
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
    let r = { drop: [], asking: [], notAsking: [], unclear: 0 };
    if (posts.length || leads.length) {
      console.log(`\nLlama (${s.llm.model}) checks ${posts.length} post${posts.length === 1 ? '' : 's'} and ${leads.length} lead${leads.length === 1 ? '' : 's'} against what the user promotes...`);
      r = await review(s, { context: reviewContext(readConfig()), posts, leads, postsById: Object.fromEntries(run.posts.map((p) => [p.id, p])) });
      console.log(`Llama: drops ${r.drop.join(', ') || 'none'}${r.asking.length ? `; asking: ${r.asking.join(', ')}` : ''}${r.notAsking.length ? `; not asking: ${r.notAsking.join(', ')}` : ''}${r.unclear ? `; ${r.unclear} without a clear answer, kept for the user to judge` : ''}.`);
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
    need = await next({ ...opts, drop: csv(r.drop), asking: csv(r.asking), 'not-asking': csv(r.notAsking), 'add-keywords': csv(k.add), 'keywords-first': csv(k.first),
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
  for (const k of [...first, ...keywords, ...add]) {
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
  console.log(agentLine(opts, `KEYWORDS NEEDED: ${leadCount(run)} of ${g.target} leads so far. Judge which keywords work for what the user promotes and, on the same report command,`
    + ` add 5 to 10 new ones that people who could become leads would type (their questions, problems, needs, comparisons, everyday names; ${local ? (s.area ? `adding "${String(s.area).split(',')[0].trim()}" to some is fine` : '"near me" on some is fine: the user works locally') : 'no "near me" and no places: the user named none'})`
    + ' with --add-keywords "a,b"; put the most promising first with --keywords-first "a,b"; drop ones that cannot work with --drop-keywords "x" (the user\'s own keywords stay unless they found nothing anywhere).'
    + ` ${left ? `${left} search${left === 1 ? ' is' : 'es are'} not done yet in this date window; they come first.` : 'Everything has been searched in this date window.'}`
    + `${widerDays(plan.days) ? ` After one pass of the keywords and one more round with yours, the date window grows to ${widerDays(plan.days)} days.` : ''}`));
}

/**
 * What the form shows when a search or a round ends: a title, what happened (one line per
 * platform), and what happens next, so the page says what was really done.
 */
export function roundSummary({ result, review, goal = null, round = 1, kept = 0, total = null, skipped = [], cancelled = false, widened = null, newPosts = null, newLeads = null }) {
  const posts = newPosts ?? result.total; const leads = newLeads ?? result.leads.length;
  const nP = `${posts} new post${posts === 1 ? '' : 's'}`; const nL = `${leads} possible lead${leads === 1 ? '' : 's'} in their comments`;
  const title = cancelled ? 'Stopped' : goal ? `Round ${round} finished` : 'Search finished';
  const lead = [`Found ${nP} and ${nL}${review === 'agent' && (posts || leads) ? ', before your AI agent\'s check' : ''}.${widened ? ` This round looked back ${widened} days, further than before: the keywords had their pass in the shorter window.` : ''}`];
  const bullets = [...(result.lines || []), ...(skipped.length ? [`Skipped: ${names(skipped)}`] : [])];
  const until = goal ? new Date((Date.parse(goal.startedAt) || Date.now()) + (goal.maxHours || 4) * 3600000).toISOString() : null;
  const next = [];
  if (cancelled) next.push('What was found so far is kept.' + (review === 'agent' && (posts || leads) ? ' Your AI agent checks it, then the Search results and Leads in comments pages open here, in new tabs.' : ''));
  else if (review === 'agent' && goal) {
    next.push(posts || leads ? `Your AI agent now checks these against what you promote and keeps the real leads (${kept} of ${goal.target} kept so far).`
      : `Nothing new to check this time (${kept} of ${goal.target} leads kept so far).`);
    next.push('While there are fewer leads than your goal, your AI agent adds keywords that fit what you promote, and the next round starts on this page by itself: '
      + 'first the searches not done yet, then, once every keyword has been searched, posts from further back.');
    next.push(`It stops when the goal is reached or at {until}; then the Search results and Leads in comments pages open here, in new tabs.`);
  } else if (goal) {
    next.push(`Leads so far: ${total ?? kept} of ${goal.target}. While there are fewer, the next round starts on this page by itself: first the searches not done yet, then posts from further back.`);
    next.push('It stops when the goal is reached or at {until}; then the Search results and Leads in comments pages open here, in new tabs.');
  } else if (review === 'agent') {
    next.push(posts || leads ? 'Your AI agent now checks them against what you promote. Then the Search results and Leads in comments pages open here, in new tabs.'
      : 'Nothing was found, so there is nothing to check. Ask your AI agent to search again with other keywords or a longer date window.');
  } else next.push('The Search results and Leads in comments pages open in new tabs of this window.');
  return { title, lead, bullets, next, until };
}

/** Closes every tab of the window except `keep` (the search tab, a leftover page). */
async function closeOtherTabs(browser, keep) {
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
  if (groups) cur.facebookGroups = groups;
  cur.lastSearch = { ...last, at: new Date().toISOString() };
  writeJson(file, cur);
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

/**
 * The form flow: the window opens on a local form that shows every platform's login, and the
 * user picks what to search this time. Then it opens the login page of each chosen platform that
 * is not logged in, waits while the user logs in, minimizes the window and searches.
 */
async function searchWithForm(opts) {
  const cfg = readConfig();
  const allKw = list(opts.keywords).length ? list(opts.keywords) : cfg.keywords || [];
  if (!allKw.length) throw new Error('No keywords: pass --keywords "a,b" or set keywords with setup.js init');
  const by = sourcesFor({ ...cfg, platforms: PLATFORMS, sources: { ...(cfg.sources || {}), api: null } });
  const chosenCfg = cfg.platforms || PLATFORMS;
  const allowed = cfg.sources?.browser ?? BROWSER_DEFAULT;
  const skip = list(opts.skip).map((p) => platformName(p) || p);
  // the form starts from the settings of the last search (options passed now win)
  const last = cfg.lastSearch || {};
  const pre = list(opts.platforms).length ? list(opts.platforms).map((p) => platformName(p) || p)
    : Array.isArray(last.platforms) ? last.platforms.filter((p) => SITES[p]) : chosenCfg.filter((p) => by[p] === 'browser');
  const lastKw = Array.isArray(last.keywords) ? last.keywords.filter((k) => allKw.includes(k)) : [];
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
    comments: opts['no-comments'] ? false : last.comments !== false,
    leadTarget: opts['lead-target'] !== undefined ? goalOf(opts['lead-target']) : goalOf(last.leadTarget), maxHours: hoursOf(opts['max-hours'], hoursOf(last.maxHours)),
    limits: { perPlatformMax: TARGET_MAX, idleMax: IDLE_MAX, goalMax: GOAL_MAX, hoursMax: HOURS_MAX },
    groups: list(opts.groups).length ? list(opts.groups) : Array.isArray(cfg.facebookGroups) ? cfg.facebookGroups : [],
    area: typeof opts.area === 'string' ? opts.area : typeof last.area === 'string' ? last.area : String(cfg.business?.location || ''),
    areaMode: last.areaMode === 'only' ? 'only' : 'first', areaSearch: !!last.areaSearch, fbGroups: null, fbDiscover: null, loginCheck: null, goalRoundPosts: GOAL_ROUND_POSTS,
    profile: profileOf(cfg), profileLimits: PROFILE_LIMITS, ideas: earlierIdeas(),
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
  let cancelled = false; const skipReq = new Set();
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
      const groups = (Array.isArray(c.groups) ? c.groups : []).map((g) => String(g).trim()).filter((g) => /^https:\/\/(www\.|m\.)?facebook\.com\/groups\//i.test(g)).slice(0, 20);
      const n = Number(c.perPlatform); const m = Number(c.idleMinutes);
      if (!(n >= 1 && n <= TARGET_MAX)) return { error: `Results per platform: choose a number from 1 to ${TARGET_MAX}.` };
      if (!(m >= 1 && m <= IDLE_MAX)) return { error: `Minutes without new results: choose a number from 1 to ${IDLE_MAX}.` };
      const area = String(c.area || '').trim().slice(0, 120); const areaMode = c.areaMode === 'only' ? 'only' : 'first';
      if (areaMode === 'only' && !area) return { error: 'Only posts from your area: type your city, state or country first.' };
      const leadTarget = c.leadTarget ? goalOf(c.leadTarget) : 0; const maxHours = hoursOf(c.maxHours, 0);
      if (c.leadTarget && !leadTarget) return { error: `Lead goal: choose a number from 1 to ${GOAL_MAX}.` };
      if (leadTarget && !maxHours) return { error: `Stop the lead goal after: choose a number of hours from 1 to ${HOURS_MAX}.` };
      if (leadTarget && c.comments === false) return { error: 'The lead goal counts the leads in comments: tick "Also read the comments".' };
      const pr = checkProfile(c.profile || {});
      if (pr.error) return { error: pr.error };
      const ai = c.ai === 'llama' ? 'llama' : 'agent';
      if (ai === 'llama' && state.ai.llama.status !== 'ready' && state.ai.setup.status !== 'done') return { error: state.ai.setup.status === 'running' ? 'Your local Llama is still being set up; Start works when it is done.' : 'Your local Llama is not set up yet: choose it again to set it up, or choose your AI agent.' };
      useAi(ai);
      // the user goes on with their AI agent: a Llama download still running stops (it resumes another time)
      if (ai === 'agent' && state.ai.setup.status === 'running') llamaStop.abort();
      state.phase = 'starting';
      resolveChoice({ search, web, notNow, keywords, days, pace: PACES[c.pace] ? c.pace : 'normal', groups, acceptRisk: !!c.acceptRisk, restart: !!c.restart, perPlatform: targetOf(n), idleMinutes: idleOf(m), comments: c.comments !== false, leadTarget, maxHours: maxHours || 4,
        area, areaMode, areaSearch: !!c.areaSearch && !!area, startedAt: new Date().toISOString(), profile: pr.profile, ai });
      return { ok: true };
    },
    async onAction(a) {
      if (a?.type === 'cancel') { cancelled = true; resolveChoice(null); return; }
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
      if (a?.type === 'fb-discover' && browser && state.phase === 'choose') { await discoverGroups(a); return; }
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
  // "Find public groups about this": Facebook's own group search for phrases about the subject, and
  // the groups the user's AI agent finds with a web search (each one's page is read to check it is
  // public and how big it is), in a tab that closes again. Up to 5 new public groups each time:
  // the groups already read come first, then new searches.
  const groupsSeen = { cards: [], queries: new Set(), web: null, webVisited: new Set() };
  async function discoverGroups(a) {
    if (state.fbDiscover?.status === 'looking') return;
    const prev = state.fbDiscover?.list || [];
    state.fbDiscover = { status: 'looking', list: prev, web: state.fbDiscover?.web ?? null };
    const keywords = (Array.isArray(a.keywords) && a.keywords.length ? a.keywords : state.selectedKeywords).map(String).slice(0, 20);
    const area = String(a.area ?? state.area ?? '');
    const pr = checkProfile(a.profile || {}).profile || state.profile || {};
    const phrases = subjectPhrases(pr.description);
    const terms = [...keywords, ...(pr.offerings || []), ...phrases];
    const exclude = () => [...(state.fbDiscover?.list || []).map((g) => g.url), ...(state.groups || []), ...(state.fbGroups?.list || []).map((g) => g.url)];
    const enough = () => rankGroups(groupsSeen.cards, { terms, area, exclude: exclude() }).filter((g) => g.members >= MIN_MEMBERS).length >= GROUPS_PER_TURN;
    // the AI agent searches the web for groups meanwhile (once; its list is used over the turns)
    let requestId = null; const since = Date.now();
    // an AI agent without web search (the local Llama, or --no-agent-web): Facebook's own search only
    if (!groupsSeen.web && (agentIsLlama(opts) || opts['no-agent-web'])) {
      groupsSeen.web = [];
      console.log('Groups: your AI agent has no web search here, so Facebook\'s own group search is used.');
    }
    if (!groupsSeen.web) {
      requestId = crypto.randomBytes(4).toString('hex');
      writeJson(GROUP_IDEAS_BRIEF(), groupIdeasBrief({ profile: pr, keywords, area, requestId, exclude: exclude() }));
      console.log(`\nGROUP IDEAS NEEDED: the user pressed "Find public groups about this" in the form. Read leadfinder/group-ideas-needed.json and write leadfinder/group-ideas.json as it says, with "requestId": "${requestId}" (use your web search; within two minutes).`);
    }
    const t = await browser.newPage();
    try {
      // Facebook's own group search, with phrases not searched yet
      if (!enough()) {
        for (const [i, q] of groupQueries(keywords, area, 12, phrases).filter((x) => !groupsSeen.queries.has(x)).slice(0, 3).entries()) {
          groupsSeen.queries.add(q);
          if (i) await wait(pace().between.map((x) => x / 4));
          await t.goto(`https://www.facebook.com/search/groups/?q=${encodeURIComponent(q)}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
          await wait(pace().load);
          let w = await tabWall(t);
          if (w === 'check') w = await showCheck(P('facebook'), t);
          if (w === 'login' || w === 'check') { state.fbDiscover = { status: w, list: prev }; return; }
          await humanScroll(t, 3, pace());
          groupsSeen.cards.push(...(await evalIn(t, facebookGroupCards).catch(() => [])).map((c) => ({ ...c, via: 'facebook' })));
          if (enough()) break;
        }
      }
      // the AI agent's groups from the web: each group's own page says whether it is public and how big
      if (requestId) {
        const until = Date.now() + 120000;
        while (!groupsSeen.web && Date.now() < until && state.phase === 'choose') { groupsSeen.web = readGroupIdeas(GROUP_IDEAS_FILE(), { requestId, since }); if (!groupsSeen.web) await sleep(2000); }
        if (!groupsSeen.web) { groupsSeen.web = []; console.log('No groups from the AI agent within two minutes; using Facebook search only.'); }
        else console.log(`Groups from the AI agent's web search: ${groupsSeen.web.length}.`);
      }
      const have = new Set([...groupsSeen.cards.map((c) => c.url), ...exclude()]);
      for (const g of (groupsSeen.web || []).filter((x) => !groupsSeen.webVisited.has(x.url) && !have.has(x.url)).slice(0, 6)) {
        if (enough()) break;
        groupsSeen.webVisited.add(g.url);
        await wait(pace().between.map((x) => x / 4));
        await t.goto(g.url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
        await wait(pace().load);
        if (await tabWall(t)) continue;
        const info = await evalIn(t, facebookGroupPage).catch(() => null);
        if (info?.name) groupsSeen.cards.push({ ...info, url: g.url, via: 'web' });
      }
      const found = rankGroups(groupsSeen.cards, { terms, area, exclude: exclude() });
      const fromWeb = found.filter((g) => g.via === 'web').length;
      state.fbDiscover = { status: found.length ? 'found' : 'none', list: [...prev, ...found], web: groupsSeen.web ? groupsSeen.web.length : null };
      console.log(`Public Facebook groups found about this: ${found.length} new${fromWeb ? ` (${fromWeb} from the AI agent's web search)` : ''}; ${groupsSeen.cards.length} groups read so far.`);
    } finally { await t.close().catch(() => {}); await formTab?.bringToFront().catch(() => {}); }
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
  console.log(`Platforms you choose that are not logged in get their login page, and you log in yourself. Then the window is minimized and it searches slowly. Waiting up to ${formMinutes} minutes for the form.`);
  let result = null; let skipped = []; let timer; let goal = null; let area = null;
  try {
    // a new search starts in a new window whose only tab is this form
    ({ browser, page: formTab } = await openWindow(opts, { quiet: true, fresh: true }));
    browser.on('disconnected', () => { cancelled = true; resolveChoice(null); });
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
    state.pace = c.pace; state.perPlatform = c.perPlatform; state.idleMinutes = c.idleMinutes;
    clearInterval(ideasTimer);
    console.log(`Promoting: ${c.profile.description.slice(0, 160)}${c.profile.leads ? ` | Good leads: ${c.profile.leads.slice(0, 120)}` : ''}`);
    console.log(`Chosen: search ${names(c.search)}; keywords: ${c.keywords.join(', ')}; last ${c.days} days; speed ${PACE_NAMES[c.pace] || c.pace}; ${c.leadTarget ? `lead goal ${c.leadTarget} leads within ${c.maxHours} hour${c.maxHours === 1 ? '' : 's'}, each platform until ${c.idleMinutes} minute${c.idleMinutes === 1 ? '' : 's'} pass without a new post, then the next` : `${c.perPlatform} posts per platform, each stops after ${c.idleMinutes} minute${c.idleMinutes === 1 ? '' : 's'} without a new one`}${c.area ? `; area ${c.area} (${c.areaMode === 'only' ? 'only posts from there' : 'posts from there first'}${c.areaSearch ? ', also searched with the area added' : ''})` : ''}.`);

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
      saveLastSearch({ platforms: c.search, notThisTime: c.notNow, leadTarget: c.leadTarget, maxHours: c.maxHours, area: c.area, areaMode: c.areaMode, areaSearch: c.areaSearch, keywords: c.keywords, days: c.days, pace: c.pace, perPlatform: c.perPlatform, idleMinutes: c.idleMinutes, comments: c.comments },
        { groups: c.search.includes('facebook') ? c.groups : null, keep: list(opts.keywords).length ? cfg.keywords : [] });
      console.log('Saved these choices; the next search starts from them.');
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
      if (cancelled) { state.phase = 'cancelled'; state.message = 'Stopped. Nothing was searched.'; console.log('Stopped in the form. Nothing was searched.'); await sleep(1500); return; }
    }

    // the search, minimized
    const ready = c.search.filter((p) => !skipped.includes(p));
    const perRound = c.leadTarget ? 0 : c.perPlatform; // with a lead goal there is no number per platform
    if (c.leadTarget) goal = { target: c.leadTarget, maxHours: c.maxHours, startedAt: c.startedAt, search: { platforms: ready, keywords: c.keywords, userKeywords: [...c.keywords], groups: c.groups, days: c.days, pace: c.pace, perPlatform: perRound, idleMinutes: c.idleMinutes, scrolls: state.scrolls, area: c.area, areaSearch: c.areaSearch } };
    area = c.area ? { place: c.area, mode: c.areaMode } : null;
    const deadline = c.leadTarget ? Date.parse(c.startedAt) + c.maxHours * 3600000 : 0;
    const searchKws = c.areaSearch ? withArea(c.keywords, c.area) : c.keywords;
    if (!ready.length) { state.phase = 'cancelled'; state.message = 'None of the chosen platforms is logged in, so nothing was searched.'; console.log(state.message); skippedNote(skipped); await sleep(1500); return; }
    const runOpts = { ...opts, restart: c.restart, 'accept-risk': c.acceptRisk || opts['accept-risk'] };
    const { sweepId, done } = doneSet(runOpts);
    // with a lead goal every search counts (the run skips the posts it already has), not the sweep's list
    const jobs = jobsFor(ready, searchKws, { ...cfg, facebookGroups: c.groups }, {}).filter((j) => c.leadTarget || !done.has(jobKey(j)));
    if (!jobs.length) {
      state.phase = 'done'; state.message = 'Every chosen search was already done in this sweep. Tick "Repeat searches already done in this sweep" to search again.';
      console.log('Every chosen search is already done for this sweep (the form has a "repeat" option). Next: rank.js ingest');
      await sleep(1500); return;
    }
    console.log(deadline ? `Searching ${names(ready)} for the lead goal: ${jobs.length} searches to start with; each platform until ${c.idleMinutes} minute${c.idleMinutes === 1 ? '' : 's'} pass without a new post, then the next, round after round until ${c.leadTarget} leads are kept or ${new Date(deadline).toISOString().slice(11, 16)} UTC (the ${c.maxHours}-hour limit). The window is minimized.`
      : `Searching ${names(ready)}: ${jobs.length} searches, about ${estimateMinutes(jobs.length, ready.length, state.scrolls, pace(), perRound, c.comments)} minutes, with the window minimized.`);
    state.goal = c.leadTarget ? { target: c.leadTarget, kept: 0, round: 1, until: new Date(deadline).toISOString(), days: c.days } : null;
    state.review = opts['review-first'] ? 'agent' : 'none';
    state.phase = 'search'; state.progress = { target: perRound, idleMinutes: c.idleMinutes, current: null, platforms: Object.fromEntries(ready.map((p) => [p, { found: 0, offTopic: 0, status: 'waiting' }])) };
    work = await browser.newPage(); // the search tab, from now on
    await work.bringToFront().catch(() => {});
    if (!opts['no-minimize']) await setWindow(work, 'minimized');
    const ui = {
      progress: (g) => { state.progress = g; },
      stopped: () => cancelled,
      skipped: (p) => skipReq.has(p),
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
      target: perRound, idleMin: c.idleMinutes, terms: topicTerms(readConfig(), c.keywords), withComments: c.comments, cfg: readConfig() });
    state.skipped = [...new Set(skipped)];
    if (goal) goal.plan = firstPlan(c.days, result.jobs, c.keywords);
    state.phase = 'done'; state.review = opts['review-first'] ? 'agent' : 'none';
    state.summary = roundSummary({ result, review: state.review, goal: goal && !cancelled ? goal : null, round: 1, kept: 0, total: leadCount(makeRun(result, { area: c.area ? { place: c.area, mode: c.areaMode } : null })), skipped: state.skipped, cancelled });
    await closeOtherTabs(browser, formTab); // only the form tab stays while the AI agent checks
    await sleep(2500); // the form shows the final page before its server stops
  } finally {
    clearInterval(timer);
    await form.close().catch(() => {});
    // without results (cancelled, or an error) the window closes; with them it stays for the pages
    if (!result && browser && isConnected(browser)) await closeWindow(browser, opts);
  }
  if (result) await finishRun(result, [...new Set(skipped)], opts, browser, cancelled ? null : goal, area);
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
  const all = jobsFor(s.platforms, kws, { ...cfg, facebookGroups: s.groups || [] }, {});
  const start = g.plan || { days: s.days, jobs: {}, base: s.userKeywords || s.keywords, baseDoneAt: null };
  const inUse = new Set(s.keywords.map(kwKey));
  const baseJobs = start.base ? jobsFor(s.platforms, goalKeywords(s, start.base.filter((k) => inUse.has(kwKey(k)))), { ...cfg, facebookGroups: s.groups || [] }, {}) : all;
  const { plan, pending, deeper, queue, widened, exhausted } = roundPlan({ all, baseJobs, plan: start, round, keywords: s.keywords });
  if (exhausted) {
    console.log(`Round ${round}: nothing left to search: every keyword was searched on every platform, back to ${plan.days} days. More keywords would help (--add-keywords).`);
    return { run: { ...run, goal: { ...g, plan, exhausted: true } }, posts: [], leads: [] };
  }
  if (!browser || !isConnected(browser)) ({ browser } = await openWindow(opts, { quiet: true }));
  const pace = paceNow || PACES[s.pace] || PACES.normal;
  const loginMinutes = Number(opts['login-timeout'] || 30);
  const state = { phase: 'search', platforms: PLATFORMS.map((p) => ({ id: p, name: SITES[p].name })), review: run.review,
    goal: { target: g.target, kept: leadCount(run), round, until: new Date((Date.parse(g.startedAt) || Date.now()) + (g.maxHours || 4) * 3600000).toISOString() }, progress: { target: s.perPlatform, idleMinutes: s.idleMinutes, current: null, platforms: {} },
    wall: null, skipped: [], message: '', notice: null, paces: PACES, limits: {} };
  let cancelled = false; const skipReq = new Set();
  const form = await startForm(state, { onAction(a) { if (a?.type === 'cancel') cancelled = true; if (a?.type === 'skip' && SITES[a?.platform]) skipReq.add(a.platform); } });
  const tabs = await browser.pages();
  const formTab = tabs.find((t) => /^http:\/\/127\.0\.0\.1:\d+\/\?t=/.test(t.url())) || await browser.newPage();
  await formTab.goto(form.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
  const work = await browser.newPage();
  await work.bringToFront().catch(() => {});
  if (!opts['no-minimize']) await setWindow(work, 'minimized');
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
  const known = new Set([...run.posts, ...(run.droppedItems?.posts || [])].flatMap((p) => [p.url, normaliseUrl(p.url)]).filter(Boolean));
  for (const u of readJson(path.join(DIR, 'off-topic.json'), {}).posts || []) known.add(u);
  let merged = { run: { ...run, goal: { ...g, rounds: round, lastNew: 0, plan } }, posts: [], leads: [] };
  state.goal.days = plan.days;
  console.log(`Round ${round} of the lead goal (${leadCount(run)} of ${g.target} leads so far): ${names(s.platforms)}; ${pending.length} search${pending.length === 1 ? '' : 'es'} not done yet${deeper.length ? `, then ${deeper.length} that found posts, deeper` : ''}; posts from the last ${plan.days} days${widened ? ' (a wider date window: the keywords had their pass in the shorter one)' : ''}.`);
  try {
    const deadline = (Date.parse(g.startedAt) || Date.now()) + (g.maxHours || 4) * 3600000;
    const result = await runJobs({ browser, page: work, jobs: queue, days: plan.days, scrolls: s.scrolls || 4,
      pace, opts, done: null, sweepId: null, skipped: [], ui, deadline, target: 0, idleMin: s.idleMinutes, terms: topicTerms(cfg, s.keywords), withComments: true, cfg, known });
    merged = mergeRound(run, result, round);
    merged.run.goal = { ...merged.run.goal, plan: planAfter(plan, result.jobs, plan.days) };
    state.summary = roundSummary({ result, review: run.review, goal: g, round, kept: leadCount(run), total: leadCount(merged.run), skipped: [], cancelled, widened, newPosts: merged.posts.length, newLeads: merged.leads.length });
  } finally {
    if (cancelled) merged.run.goal = { ...merged.run.goal, stopped: true };
    state.phase = 'done';
    if (!state.summary) state.summary = { title: cancelled ? 'Stopped' : `Round ${round} ended`, lead: [cancelled ? 'Stopped. What was found is kept.' : 'This round ended.'], bullets: [], next: [] };
    await closeOtherTabs(browser, formTab);
    await sleep(2500);
    await form.close().catch(() => {});
  }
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
  else { console.error('Use: collect-browser.js plan | check | search | report | comments | quora-pages | login | status | close'); process.exitCode = 2; }
}

if (isMain()) main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
