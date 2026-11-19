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
//   4. Once the logins are there it minimizes the window and keeps going.
//   By default `search` starts with a form in that window (form.js, served on 127.0.0.1 only):
//   every platform with its login status, and the user's choice of what to search this time.
//
// Needs `npm i puppeteer-core` in the user's project folder (it drives the browser
// that is already installed; nothing else is downloaded).
//
//   node collect-browser.js plan    [--platforms a,b] [--skip a,b] [--keywords "a,b"]   what will happen (no browser)
//   node collect-browser.js check   [--platforms a,b] [--json]   which are logged in (no search); at a terminal, pick and start
//   node collect-browser.js search  opens the search form in the window (the default): the user picks the
//                                   platforms (logged in or not), keywords, days and pace; logs in; then it searches.
//                                   [--platforms a,b] pre-ticks; [--form-timeout 30] [--login-timeout 30] minutes
//   node collect-browser.js search --no-form  runs straight from the options (fallback):
//                                   [--platforms a,b] [--skip a,b] [--logged-in-only] [--keywords "a,b"] [--days N]
//                                   [--max-keywords 5] [--scrolls 4] [--pace normal|slow] [--wait-for-login M]
//                                   [--no-minimize] [--keep-open] [--restart] [--accept-risk] [--no-prompt]
//   node collect-browser.js comments [--platform tiktok|instagram] [--top 5] [--urls "u1,u2"] [--skip a] [--logged-in-only]
//   node collect-browser.js quora-pages --from-raw [--fresh] | --urls "u1,u2"   (no login needed)
//   node collect-browser.js login   [--platforms a,b]    open the login pages and leave the window open
//   node collect-browser.js status                        which platforms are logged in
//   node collect-browser.js close                         close the Social Lead Finder window
//   common: [--browser chrome|edge|brave|chromium|vivaldi|<path to the browser>]
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startForm } from './form.js';
import { sourcesFor, BROWSER_RISKY, BROWSER_DEFAULT, pickPosts, platformName, PLATFORMS, applyInitOptions } from './setup.js';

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
  quora: { name: 'Quora', domain: 'quora.com', home: 'https://www.quora.com/', login: 'https://www.quora.com/', cookies: null },
  reddit: { name: 'Reddit', domain: 'reddit.com', home: 'https://www.reddit.com/', login: 'https://www.reddit.com/login/', cookies: ['reddit_session'] },
  tiktok: { name: 'TikTok', domain: 'tiktok.com', home: 'https://www.tiktok.com/', login: 'https://www.tiktok.com/login', cookies: ['sessionid', 'sid_tt'] },
  x: { name: 'X', domain: 'x.com', home: 'https://x.com/home', login: 'https://x.com/i/flow/login', cookies: ['auth_token'] },
  instagram: { name: 'Instagram', domain: 'instagram.com', home: 'https://www.instagram.com/', login: 'https://www.instagram.com/accounts/login/', cookies: ['sessionid'] },
  linkedin: { name: 'LinkedIn', domain: 'linkedin.com', home: 'https://www.linkedin.com/feed/', login: 'https://www.linkedin.com/login', cookies: ['li_at'] },
};

// ---------------------------------------------------------------- pace ----
// Seconds. Everything is randomised inside these ranges; 'slow' stretches them.
export const PACES = {
  normal: { load: [4, 8], scroll: [2.5, 6], read: [8, 16], readChance: 0.2, between: [25, 70], platform: [40, 90] },
  slow: { load: [6, 12], scroll: [4, 9], read: [12, 25], readChance: 0.3, between: [50, 120], platform: [70, 150] },
  quick: { load: [3, 5], scroll: [1.5, 3], read: [3, 6], readChance: 0.1, between: [6, 12], platform: [8, 15] }, // for testing
};
const rand = ([a, b]) => a + Math.random() * (b - a);
const wait = (range) => sleep(rand(range) * 1000);
const avg = ([a, b]) => (a + b) / 2;

/** Rough minutes a run takes, so the user knows what to expect. */
export function estimateMinutes(searches, platforms, scrolls, pace = PACES.normal) {
  const perSearch = avg(pace.load) + scrolls * (avg(pace.scroll) + pace.readChance * avg(pace.read)) + avg(pace.between);
  return Math.max(1, Math.round((searches * perSearch + platforms * (avg(pace.platform) + avg(pace.load))) / 60));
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

/** Opens the Social Lead Finder window (or reuses the one already open) and connects to it. */
async function openWindow(opts, { quiet = false } = {}) {
  const pp = loadPuppeteer();
  const state = readJson(STATE, null);
  let note = null;
  if (!(state?.port && await devtoolsUp(state.port))) {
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
      '--new-window', 'about:blank',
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

/** True when the cookies show a logged-in session for that platform (Quora is checked on the page). */
export function hasLogin(cookies, platform, now = Date.now()) {
  const site = SITES[platform];
  if (!site?.cookies) return null;
  return cookies.some((c) => site.cookies.includes(c.name) && String(c.domain).replace(/^\./, '').endsWith(site.domain) && c.value
    && !(c.expires > 0 && c.expires * 1000 < now));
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

export function searchUrl(platform, keyword, days = 30, { group = null, now = Date.now() } = {}) {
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
  tiktok: [/\/api\/search\/(item|general)\/full\//, tiktokFromJson],
  x: [/\/graphql\/[^/]+\/SearchTimeline/, tweetsFromJson],
  instagram: [/\/api\/v1\/(tags\/|fbsearch\/|feed\/tag)|\/graphql\/query|\/api\/graphql/, instagramFromJson],
};
const CAPTURE_COMMENTS = {
  tiktok: [/\/api\/comment\/list\//, tiktokCommentsFromJson],
  instagram: [/\/api\/v1\/media\/\d+\/comments|\/graphql\/query|\/api\/graphql/, instagramCommentsFromJson],
};

/** Collects matching JSON responses while the page loads and scrolls. */
function capture(page, spec) {
  const items = [];
  if (!spec) return { items, stop: () => {} };
  const [re, parse] = spec;
  const onResponse = async (r) => {
    if (!re.test(r.url())) return;
    try { items.push(...parse(await r.json())); } catch { /* not JSON, or not ours */ }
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

const EXTRACT = { quora: extractQuora, facebook: extractFacebook, reddit: extractReddit, x: extractX, linkedin: extractLinkedIn, tiktok: extractTikTok, instagram: extractInstagram };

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

function notice(platforms, searches, scrolls, pace, note) {
  const mins = estimateMinutes(searches, platforms.length, scrolls, pace);
  console.log('Before this starts:');
  if (note) console.log(`- ${note} It has its own profile (leadfinder/browser-profile); your everyday browser profile is not used.`);
  console.log(`- Your own login is needed on: ${platforms.map((p) => SITES[p].name).join(', ')}. If one is missing I'll stop, open its login page and ask you to log in yourself (or you can leave that platform out).`);
  console.log(`- It browses slowly, like a person: ${searches} search${searches === 1 ? '' : 'es'}, about ${mins} minute${mins === 1 ? '' : 's'}. After the logins are confirmed the window is minimized; leave it running.`);
  console.log('- It only reads and scrolls. It never posts, likes, follows or messages anyone.');
  const risky = platforms.filter((p) => BROWSER_RISKY.includes(p));
  if (risky.length) console.log(`- ${risky.map((p) => SITES[p].name).join(', ')} can restrict accounts that browse automatically. You chose to include them.`);
}

function jobsFor(platforms, keywords, cfg, opts = {}) {
  const groups = list(opts.groups).length ? list(opts.groups) : list(Array.isArray(cfg.facebookGroups) ? cfg.facebookGroups.join(',') : '');
  return platforms.flatMap((p) => (p === 'facebook' && groups.length ? groups.flatMap((g) => keywords.map((kw) => ({ p, kw, group: g })))
    : keywords.map((kw) => ({ p, kw, group: null }))));
}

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

/**
 * Runs the searches in `page`, slowly. `ui` (optional) is told the progress and asked what to do
 * when a page wants a login or shows a check: 'retry' (the user sorted it out) or 'skip'.
 * Without a ui it skips that platform (--logged-in-only) or stops with exit 3/4.
 */
async function runJobs({ browser, page, jobs, days, scrolls, pace, opts, done, sweepId, skipped, ui = null }) {
  const skipNow = new Set(skipped);
  const found = {}; const posts = {};
  const save = (p) => {
    if (!found[p]?.length) return null;
    const file = saveRaw(`${p}-browser`, { source: 'collect-browser', platform: p, collectedAt: new Date().toISOString(), days, items: mergeItems(found[p]) });
    found[p] = [];
    return file;
  };
  const markDone = (j) => { done.add(`${j.p}|${j.group || ''}|${j.kw}`); writeJson(PROGRESS, { sweep: sweepId, done: [...done] }); };
  const saved = []; let total = 0; let last = null; let finished = 0;
  const tell = (current) => ui?.progress?.({ index: finished, total: jobs.length, current, posts: { ...posts } });
  for (const [i, j] of jobs.entries()) {
    if (ui?.stopped?.()) break;
    if (skipNow.has(j.p) || ui?.skipped?.(j.p)) { if (!skipNow.has(j.p)) { skipNow.add(j.p); skipped.push(j.p); } finished++; continue; }
    tell(`${SITES[j.p].name}: "${j.kw}"`);
    if (j.p !== last) {
      if (last) { const f = save(last); if (f) saved.push(f); await wait(pace.platform); }
      last = j.p;
      console.log(`${SITES[j.p].name}:`);
      await page.goto(SITES[j.p].home, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      await wait(pace.load);
    } else if (i) await wait(pace.between);
    const url = searchUrl(j.p, j.kw, days, { group: j.group });
    const cap = capture(page, CAPTURE[j.p]);
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await wait(pace.load);
      let wall = await wallOf(page);
      const hadWall = !!wall;
      while (wall && !opts['logged-in-only'] && ui?.wall) {
        if (await ui.wall(j.p, wall, page) !== 'retry') { wall = 'skip'; break; }
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
        await wait(pace.load);
        wall = await wallOf(page);
      }
      if (hadWall && !opts['no-minimize']) await setWindow(page, 'minimized');
      if (wall && (opts['logged-in-only'] || wall === 'skip')) {
        console.log(`  ${SITES[j.p].name} ${wall === 'login' ? 'asks for a login' : wall === 'check' ? 'shows a security check' : 'skipped'}: leaving it out of this run.`);
        skipNow.add(j.p); skipped.push(j.p); finished++;
        continue;
      }
      if (wall) {
        cap.stop();
        const f = save(j.p); if (f) saved.push(f);
        await setWindow(page, 'normal');
        console.log(`\n${wall === 'login' ? 'LOGIN NEEDED' : 'CHECK NEEDED'}: ${SITES[j.p].name} ${wall === 'login' ? 'wants you to log in' : 'is showing a security check (for example a puzzle or "confirm it\'s you")'}.`);
        console.log(`The Social Lead Finder window shows it. Please ${wall === 'login' ? 'log in' : 'complete it'} yourself, then run the same command again: it continues where it stopped.`);
        console.log(`To leave ${SITES[j.p].name} out instead, run the same command with --skip ${j.p} (or --logged-in-only).`);
        if (saved.length) console.log(`Saved so far: ${saved.map((f) => path.basename(f)).join(', ')}`);
        browser.disconnect();
        process.exit(wall === 'login' ? EXIT_LOGIN : EXIT_CHECK);
      }
      await humanScroll(page, scrolls, pace);
      const dom = await evalIn(page, EXTRACT[j.p]).catch(() => []);
      const items = mergeItems([...cap.items, ...dom]).map((it) => ({ ...it, foundVia: j.kw, ...(j.group ? { groupUrl: j.group } : {}) }));
      (found[j.p] ||= []).push(...items);
      total += items.length; posts[j.p] = (posts[j.p] || 0) + items.length;
      console.log(`  "${j.kw}"${j.group ? ` in ${j.group}` : ''}: ${items.length} posts`);
      markDone(j);
    } catch (e) {
      if (/Target closed|Session closed|detached|disconnected/i.test(e.message)) throw new Error('The Social Lead Finder window was closed. Run the command again to reopen it and continue.');
      console.warn(`  "${j.kw}": failed (${e.message.split('\n')[0]}); moving on`);
    } finally { cap.stop(); }
    finished++;
    tell(null);
  }
  if (last) { const f = save(last); if (f) saved.push(f); }
  const searched = [...new Set(jobs.map((j) => j.p))].filter((p) => !skipNow.has(p));
  return { total, saved, searched };
}

function doneSet(opts) {
  const sweepId = readJson(path.join(DIR, 'questions.json'), {})?.sweep?.startedAt || 'manual';
  const prog = readJson(PROGRESS, {});
  return { sweepId, done: new Set(!opts.restart && prog.sweep === sweepId ? prog.done || [] : []) };
}
const jobKey = (j) => `${j.p}|${j.group || ''}|${j.kw}`;

function finishNote({ total, saved, searched }, skipped) {
  console.log(`Done: ${total} posts from ${names(searched) || 'no platform'}.${saved.length ? ` Saved ${saved.map((f) => path.basename(f)).join(', ')}.` : ''}`);
  skippedNote(skipped);
  console.log('Next: node scripts/rank.js ingest' + (searched.some((p) => p === 'tiktok' || p === 'instagram') ? ', then setup.js posts and collect-browser.js comments for TikTok/Instagram comments' : ''));
}

async function closeWindow(browser, opts) {
  if (opts['keep-open']) browser.disconnect();
  else { await browser.close().catch(() => {}); fs.rmSync(STATE, { force: true }); }
}

/** `search`: the form in the window by default; `--no-form` runs straight from the options. */
async function search(opts) {
  if (!opts['no-form']) return searchWithForm(opts);
  const cfg = readConfig();
  const { platforms, refused, skipped: left } = planPlatforms(cfg, opts);
  if (refused.length) console.log(`Skipping ${refused.join(', ')}: browsing them needs the user's OK (setup.js init --browser-ok ${refused.join(',')}). Use web search for them instead.`);
  if (!platforms.length && left.length) return console.log(`Nothing to search: every platform was left out (--skip ${left.join(',')}).`);
  if (!platforms.length) throw new Error('No platforms to search in the browser. Pass --platforms, or set them with setup.js init.');
  const keywords = (list(opts.keywords).length ? list(opts.keywords) : cfg.keywords || []).slice(0, Number(opts['max-keywords'] || 5));
  if (!keywords.length) throw new Error('No keywords: pass --keywords "a,b" or set keywords with setup.js init');
  const days = Number(opts.days || cfg.maxAgeDays || 30);
  const scrolls = Number(opts.scrolls || 4);
  const pace = PACES[opts.pace] || PACES.normal;
  const { sweepId, done } = doneSet(opts);
  const jobs = jobsFor(platforms, keywords, cfg, opts).filter((j) => !done.has(jobKey(j)));
  if (!jobs.length) return console.log('Every search for this sweep is already done. Next: rank.js ingest (or --restart to search again).');

  notice([...new Set(jobs.map((j) => j.p))], jobs.length, scrolls, pace, await windowNote(opts));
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
    result = await runJobs({ browser, page, jobs: jobs.filter((j) => logins.platforms.includes(j.p)), days, scrolls, pace, opts, done, sweepId, skipped, ui: interactive(opts) ? ttyUi : null });
  } finally { await closeWindow(browser, opts); }
  finishNote(result, skipped);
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
  const pre = list(opts.platforms).length ? list(opts.platforms).map((p) => platformName(p) || p) : chosenCfg.filter((p) => by[p] === 'browser');
  const pace0 = PACES[opts.pace] ? opts.pace : 'normal';
  const formMinutes = Number(opts['form-timeout'] || 30);
  const loginMinutes = Number(opts['login-timeout'] || 30);
  const state = {
    phase: 'checking', business: cfg.business?.name || cfg.name || '',
    platforms: PLATFORMS.map((p) => ({
      id: p, name: SITES[p].name, loggedIn: null, risky: BROWSER_RISKY.includes(p), riskAccepted: allowed.includes(p) || !!opts['accept-risk'], source: by[p],
      choice: pre.includes(p) && !skip.includes(p) && (!BROWSER_RISKY.includes(p) || allowed.includes(p) || opts['accept-risk']) ? 'search' : by[p] === 'web' && chosenCfg.includes(p) ? 'web' : 'skip',
      note: by[p] === 'web' && chosenCfg.includes(p) ? 'Set to free web search (your AI agent runs it). Choose Search to use this window this time.' : !chosenCfg.includes(p) ? 'Not in your saved platforms.' : '',
    })),
    keywords: allKw, selectedKeywords: allKw.slice(0, Number(opts['max-keywords'] || 5)),
    days: Number(opts.days || cfg.maxAgeDays || 30), pace: pace0, paces: PACES, scrolls: Number(opts.scrolls || 4),
    groups: list(opts.groups).length ? list(opts.groups) : Array.isArray(cfg.facebookGroups) ? cfg.facebookGroups : [],
    login: {}, progress: {}, wall: null, skipped: [], message: '',
  };
  const P = (id) => state.platforms.find((p) => p.id === id);
  let resolveChoice; const choiceP = new Promise((r) => { resolveChoice = r; });
  let cancelled = false; const skipReq = new Set();
  let browser; let work; let formTab; const loginTabs = {};

  const form = await startForm(state, {
    onSubmit(c) {
      if (state.phase !== 'choose') return { error: 'Please wait until the logins have been checked.' };
      const choice = c?.choice || {};
      const search = PLATFORMS.filter((p) => choice[p] === 'search');
      const web = PLATFORMS.filter((p) => choice[p] === 'web');
      const keywords = [...new Set((Array.isArray(c.keywords) ? c.keywords : []).map((k) => String(k).trim()).filter(Boolean))].slice(0, 25);
      if (!search.length) return { error: 'Choose at least one platform to search.' };
      if (!keywords.length) return { error: 'Choose at least one keyword.' };
      const risky = search.filter((p) => BROWSER_RISKY.includes(p) && !P(p).riskAccepted);
      if (risky.length && !c.acceptRisk) return { error: `Tick the account-risk box to search ${names(risky)}.` };
      const days = Math.min(365, Math.max(1, Math.round(Number(c.days) || state.days)));
      const groups = (Array.isArray(c.groups) ? c.groups : []).map((g) => String(g).trim()).filter((g) => /^https:\/\/(www\.|m\.)?facebook\.com\/groups\//i.test(g)).slice(0, 20);
      state.phase = 'starting';
      resolveChoice({ search, web, keywords, days, pace: PACES[c.pace] ? c.pace : 'normal', groups, acceptRisk: !!c.acceptRisk, remember: !!c.remember, restart: !!c.restart });
      return { ok: true };
    },
    async onAction(a) {
      if (a?.type === 'cancel') { cancelled = true; resolveChoice(null); return; }
      if (a?.type === 'skip' && SITES[a.platform]) { skipReq.add(a.platform); return; }
      if (a?.type === 'refresh' && browser && state.phase === 'choose') { await refreshLogins(true); return; }
      if (a?.type === 'reopen' && SITES[a.platform] && browser) {
        let t = loginTabs[a.platform];
        if (!t || t.isClosed()) { t = loginTabs[a.platform] = await browser.newPage(); await t.goto(SITES[a.platform].login, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {}); }
        await t.bringToFront().catch(() => {});
      }
    },
  });
  const pace = () => PACES[state.pace] || PACES.normal;
  async function refreshLogins(withQuora) {
    const cookies = await getCookies(browser);
    for (const p of state.platforms) {
      const s = hasLogin(cookies, p.id);
      if (s !== null) p.loggedIn = s;
      else if (withQuora) { await work.goto(SITES[p.id].home, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {}); await wait(pace().load); p.loggedIn = (await tabWall(work)) !== 'login'; }
    }
  }

  console.log(`${await windowNote(opts)} It has its own profile (leadfinder/browser-profile); your everyday browser profile is not used.`);
  console.log('It opens on a form: choose there which platforms to search this time (one or several, logged in or not), the keywords and the date window.');
  console.log(`Platforms you choose that are not logged in get their login page, and you log in yourself. Then the window is minimized and it searches slowly. Waiting up to ${formMinutes} minutes for the form.`);
  let result = null; let skipped = []; let timer;
  try {
    ({ browser, page: formTab } = await openWindow(opts, { quiet: true }));
    browser.on('disconnected', () => { cancelled = true; resolveChoice(null); });
    work = await browser.newPage();
    await formTab.goto(form.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await setWindow(formTab, 'normal');
    await refreshLogins(true);
    await formTab.bringToFront().catch(() => {});
    state.phase = 'choose';
    timer = setInterval(() => { if (state.phase === 'choose') refreshLogins(false).catch(() => {}); }, 8000);
    const timeout = setTimeout(() => resolveChoice('timeout'), formMinutes * 60000);
    const c = await choiceP;
    clearTimeout(timeout); clearInterval(timer);
    if (c === 'timeout') {
      state.phase = 'cancelled'; state.message = `Nothing was chosen within ${formMinutes} minutes, so nothing was searched.`;
      console.log(`FORM NOT SUBMITTED: ${state.message} Run the search again when you're ready.`);
      await sleep(1500); process.exitCode = EXIT_FORM; return;
    }
    if (!c || cancelled) { state.phase = 'cancelled'; state.message = 'Cancelled. Nothing was searched.'; console.log('Cancelled in the form. Nothing was searched.'); await sleep(1500); return; }
    state.pace = c.pace;
    console.log(`Chosen: search ${names(c.search)}; keywords: ${c.keywords.join(', ')}; last ${c.days} days; ${c.pace} pace.`);

    // what the user asked to change for the future
    const toWeb = c.web.filter((p) => by[p] !== 'web' || !chosenCfg.includes(p));
    if (toWeb.length) {
      switchToWeb(toWeb);
      const file = path.join(DIR, 'config.json'); const cur = readJson(file, {});
      cur.platforms = [...new Set([...(cur.platforms || PLATFORMS), ...toWeb])];
      writeJson(file, cur);
      console.log(`Web search from now on: ${names(toWeb)} (your AI agent runs those searches).`);
    }
    if (c.remember) {
      const file = path.join(DIR, 'config.json'); const cur = readJson(file, {});
      cur.platforms = [...new Set([...c.search, ...c.web])];
      cur.keywords = [...new Set([...c.keywords, ...(cur.keywords || [])])];
      cur.sources = { ...(cur.sources || {}) };
      cur.sources.browser = [...new Set([...(cur.sources.browser ?? BROWSER_DEFAULT), ...c.search])];
      cur.sources.web = (cur.sources.web || []).filter((p) => !c.search.includes(p));
      if (c.search.includes('facebook')) cur.facebookGroups = c.groups;
      writeJson(file, cur);
      console.log('Saved these platforms and keywords as the defaults.');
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
    if (!ready.length) { state.phase = 'cancelled'; state.message = 'None of the chosen platforms is logged in, so nothing was searched.'; console.log(state.message); skippedNote(skipped); await sleep(1500); return; }
    const runOpts = { ...opts, restart: c.restart, 'accept-risk': c.acceptRisk || opts['accept-risk'] };
    const { sweepId, done } = doneSet(runOpts);
    const jobs = jobsFor(ready, c.keywords, { ...cfg, facebookGroups: c.groups }, {}).filter((j) => !done.has(jobKey(j)));
    if (!jobs.length) {
      state.phase = 'done'; state.message = 'Every chosen search was already done in this sweep. Tick "Repeat searches already done in this sweep" to search again.';
      console.log('Every chosen search is already done for this sweep (the form has a "repeat" option). Next: rank.js ingest');
      await sleep(1500); return;
    }
    console.log(`Searching ${names(ready)}: ${jobs.length} searches, about ${estimateMinutes(jobs.length, ready.length, state.scrolls, pace())} minutes, with the window minimized.`);
    state.phase = 'search'; state.progress = { index: 0, total: jobs.length };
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
    result = await runJobs({ browser, page: work, jobs, days: c.days, scrolls: state.scrolls, pace: pace(), opts: runOpts, done, sweepId, skipped, ui });
    state.skipped = [...new Set(skipped)];
    state.phase = 'done';
    state.message = `Found ${result.total} posts on ${names(result.searched) || 'no platform'}.${state.skipped.length ? ` Skipped: ${names(state.skipped)}.` : ''}${cancelled ? ' Stopped early; what was found is kept.' : ''}`;
    await sleep(1500);
  } finally {
    clearInterval(timer);
    await form.close().catch(() => {});
    if (browser && (browser.connected ?? browser.isConnected?.())) await closeWindow(browser, opts);
  }
  if (result) finishNote(result, [...new Set(skipped)]);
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
        await humanScroll(page, 3, pace);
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
        const items = await evalIn(page, extractQuora);
        let n = 0;
        for (const it of items) {
          const prev = found.get(it.url);
          if (!prev) { found.set(it.url, { ...it, foundVia: it.isPage ? 'seed' : `related to ${url}` }); n++; } else if (it.isPage) found.set(it.url, { ...prev, ...it, foundVia: 'seed' });
        }
        console.log(`  ${items.length} questions (${items.filter((i) => i.comments === 0).length} unanswered), ${n} new`);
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
  notice(platforms, jobsFor(platforms, keywords, cfg, opts).length, Number(opts.scrolls || 4), PACES[opts.pace] || PACES.normal, note);
  if (refused.length) console.log(`- Not included (account risk not accepted): ${refused.join(', ')}.`);
  if (skipped.length) console.log(`- Left out this time (--skip): ${names(skipped)}.`);
}

async function main() {
  const { pos, opts } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];
  if (cmd === 'plan') plan(opts);
  else if (cmd === 'check') await check(opts);
  else if (cmd === 'search') await search(opts);
  else if (cmd === 'comments') await comments(opts);
  else if (cmd === 'quora-pages') await quoraPages(opts);
  else if (cmd === 'login') await login(opts);
  else if (cmd === 'status') await status(opts);
  else if (cmd === 'close') await close(opts);
  else { console.error('Use: collect-browser.js plan | check | search | comments | quora-pages | login | status | close'); process.exitCode = 2; }
}

if (isMain()) main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
