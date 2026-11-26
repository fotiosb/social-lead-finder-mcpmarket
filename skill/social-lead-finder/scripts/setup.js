#!/usr/bin/env node
// social-lead-finder / setup.js - the settings file, the plan and date window of
// each sweep (first run or weekly), and which Instagram/TikTok posts to read
// comments from. Local files only: no network calls.
//
//   node setup.js init [--name --description --website --location --offerings --lead --subject
//                       --keywords --exclude --language --platforms all|a,b --drafting agent|llama
//                       --agent host|llama (who checks the leads and picks keywords: the AI agent running
//                       this skill, or a local Llama inside the search script)
//                       --source browser|web --browser a,b (alias --browser-ok) --web a,b --api scrapecreators|none]
//   node setup.js sweep [--days N] [--json]   start a sweep: how and since when to search each platform
//   node setup.js posts [--platform instagram|tiktok] [--top 5] [--min-comments 3] [--json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const isMain = () => !!process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();
const DIR = path.resolve('leadfinder');
const CONFIG = path.join(DIR, 'config.json');
const QUEUE = path.join(DIR, 'questions.json');
const RAW = path.join(DIR, 'raw');

export const PLATFORMS = ['facebook', 'quora', 'reddit', 'linkedin', 'x', 'instagram', 'tiktok'];
// Where each platform's posts come from: the user's own browser (their logins, a slow
// human pace), the agent's web search (free, no login, less detail), or an optional
// ScrapeCreators API key. X, Instagram and LinkedIn are quick to restrict accounts that
// browse automatically, so the browser is opt-in for them (--browser-ok).
export const BROWSER_DEFAULT = ['facebook', 'quora', 'reddit', 'tiktok'];
export const BROWSER_RISKY = ['x', 'instagram', 'linkedin'];
export const API_PLATFORMS = ['facebook', 'reddit', 'linkedin', 'x', 'instagram', 'tiktok'];
export const SITE_FILTERS = { facebook: 'site:facebook.com/groups', quora: 'site:quora.com', reddit: 'site:reddit.com',
  linkedin: 'site:linkedin.com/posts', x: 'site:x.com', instagram: 'site:instagram.com', tiktok: 'site:tiktok.com' };
const ALIASES = { fb: 'facebook', twitter: 'x', ig: 'instagram' };
export const platformName = (p) => { const s = String(p || '').toLowerCase().trim(); return ALIASES[s] || (PLATFORMS.includes(s) ? s : null); };

export const DEFAULT_CONFIG = {
  business: { name: '', description: '', website: '', location: '' },
  offerings: [],
  leadProfile: '',
  subjectMatter: '',
  keywords: [],
  platforms: [...PLATFORMS],
  drafting: 'agent',
  sources: { browser: [...BROWSER_DEFAULT], api: null },
  facebookGroups: [],
  intentPhrases: 'anyone recommend|recommendations|recommend a|looking for|where can i|where do i|how much|price|cost|how do i|how can i|is it worth|worth it|has anyone|have you tried|should i|any advice|need advice|need help|can someone help|please help|help me|what is the best|what\'s the best|best way|alternative to|alternatives| vs |which one|near me|first time|thinking about|considering|struggling'.split('|'),
  excludeAuthors: 'official|ltd|llc|inc|gmbh|plc|agency|store|shop|company|services|team|academy'.split('|'),
  promoPhrases: 'book now|dm us|dm me|call us|call now|% off|limited offer|special offer|link in bio|whatsapp|book your|we offer|promo code|discount code|order now|shop now|sign up today'.split('|'),
  minScore: 4,
  maxAgeDays: 45,
  reply: {
    tone: 'warm, knowledgeable and non-salesy',
    candidates: 2,
    maxWords: 150,
    language: 'English',
    mentionBusiness: 'never',
    disclosure: 'Full disclosure: I work at {name}.',
    allowLinks: false,
    examples: [],
  },
  llm: { baseUrl: 'http://localhost:11434/v1', model: 'llama3.1:8b', timeoutSec: 300 },
};

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n'); };
const csv = (v) => String(v).split(',').map((x) => x.trim()).filter(Boolean);

export function applyInitOptions(cfg, opts) {
  cfg.business = cfg.business || {};
  for (const k of ['name', 'description', 'website', 'location']) if (typeof opts[k] === 'string') cfg.business[k] = opts[k];
  if (typeof opts.offerings === 'string') cfg.offerings = csv(opts.offerings);
  if (typeof opts.lead === 'string') cfg.leadProfile = opts.lead;
  if (typeof opts.subject === 'string') cfg.subjectMatter = opts.subject;
  if (typeof opts.keywords === 'string') cfg.keywords = [...new Set([...(cfg.keywords || []), ...csv(opts.keywords)])];
  if (typeof opts.exclude === 'string') cfg.excludeAuthors = [...new Set([...(cfg.excludeAuthors || []), ...csv(opts.exclude)])];
  if (typeof opts.language === 'string') cfg.reply = { ...(cfg.reply || {}), language: opts.language };
  if (typeof opts.platforms === 'string') {
    const names = opts.platforms.trim().toLowerCase() === 'all' ? [...PLATFORMS] : csv(opts.platforms).map((p) => platformName(p) || p);
    const bad = names.filter((p) => !PLATFORMS.includes(p));
    if (bad.length || !names.length) throw new Error(`Unknown platform(s): ${bad.join(', ') || '(none)'}. Use all, or some of: ${PLATFORMS.join(', ')}`);
    cfg.platforms = [...new Set(names)];
  }
  if (typeof opts.source === 'string') {
    if (!['browser', 'web'].includes(opts.source)) throw new Error('--source must be browser or web');
    cfg.sources = { ...(cfg.sources || {}), browser: opts.source === 'web' ? [] : [...BROWSER_DEFAULT], web: [] };
  }
  // --browser-ok / --browser: use the browser for these platforms (for X, Instagram and
  // LinkedIn this is the user accepting the account risk). --web: free web search for these.
  const names = (flag) => {
    const out = csv(opts[flag]).map((p) => platformName(p) || p);
    const bad = out.filter((p) => !PLATFORMS.includes(p));
    if (bad.length) throw new Error(`Unknown platform(s) in --${flag}: ${bad.join(', ')}`);
    return out;
  };
  for (const flag of ['browser-ok', 'browser']) {
    if (typeof opts[flag] !== 'string') continue;
    const add = names(flag);
    cfg.sources = { ...(cfg.sources || {}) };
    cfg.sources.browser = [...new Set([...(cfg.sources.browser ?? BROWSER_DEFAULT), ...add])];
    cfg.sources.web = (cfg.sources.web || []).filter((p) => !add.includes(p));
  }
  if (typeof opts.web === 'string') {
    const move = names('web');
    cfg.sources = { ...(cfg.sources || {}) };
    cfg.sources.browser = (cfg.sources.browser ?? BROWSER_DEFAULT).filter((p) => !move.includes(p));
    cfg.sources.web = [...new Set([...(cfg.sources.web || []), ...move])];
  }
  if (typeof opts.api === 'string') {
    if (!['scrapecreators', 'none'].includes(opts.api)) throw new Error('--api must be scrapecreators or none');
    cfg.sources = { ...(cfg.sources || {}), api: opts.api === 'none' ? null : opts.api };
  }
  if (typeof opts.agent === 'string') {
    if (!['host', 'llama'].includes(opts.agent)) throw new Error('--agent must be host (the AI agent running this skill) or llama (a local model)');
    if (opts.agent === 'llama') cfg.agent = 'llama'; else delete cfg.agent;
  }
  if (typeof opts.drafting === 'string') {
    if (!['agent', 'llama'].includes(opts.drafting)) throw new Error('--drafting must be agent or llama');
    cfg.drafting = opts.drafting;
  }
  return cfg;
}

const day = (t) => new Date(t).toISOString().slice(0, 10);

/** How each chosen platform is searched: 'web' (asked for), 'api' (key set up), 'browser' (opted in) or 'web'. */
export function sourcesFor(cfg) {
  const src = cfg.sources || {};
  const browser = src.browser ?? BROWSER_DEFAULT;
  const web = src.web || [];
  return Object.fromEntries((cfg.platforms || PLATFORMS).map((p) => [p,
    web.includes(p) ? 'web' : src.api && API_PLATFORMS.includes(p) ? 'api' : browser.includes(p) ? 'browser' : 'web']));
}

/** The sweep plan: what to run (or search) for each source, covering `since` until now. */
export function sweepPlan(cfg, sinceMs, now = Date.now()) {
  const days = Math.max(1, Math.ceil((now - sinceMs) / 86400000));
  const by = sourcesFor(cfg);
  const of = (s) => Object.keys(by).filter((p) => by[p] === s);
  const plan = { since: day(sinceMs), days, sources: by, steps: [] };
  if (of('api').length) plan.steps.push({ source: 'api', platforms: of('api'), run: `node scripts/collect-api.js search --platforms ${of('api').join(',')} --days ${days}` });
  if (of('browser').length) plan.steps.push({ source: 'browser', platforms: of('browser'), run: `node scripts/collect-browser.js search --review-first --platforms ${of('browser').join(',')} --days ${days}` });
  if (of('web').length) plan.steps.push({ source: 'web', platforms: of('web'), queries: of('web').map((p) => ({ platform: p, query: `${SITE_FILTERS[p]} "<keyword>" after:${day(sinceMs)}` })) });
  return plan;
}

function sweep(opts, now = Date.now()) {
  const cfg = { ...DEFAULT_CONFIG, ...readJson(CONFIG, {}) };
  const queue = readJson(QUEUE, { version: 1, items: [] });
  const last = queue.sweep?.startedAt ? Date.parse(queue.sweep.startedAt) : null;
  // a repeat sweep overlaps the previous one by a day so nothing falls between them
  const since = opts.days ? now - Number(opts.days) * 86400000 : last ? last - 86400000 : now - cfg.maxAgeDays * 86400000;
  queue.sweep = { startedAt: new Date(now).toISOString(), since: new Date(since).toISOString(), previous: queue.sweep?.startedAt || null };
  writeJson(QUEUE, queue);
  const plan = sweepPlan(cfg, since, now);
  if (opts.json) return console.log(JSON.stringify(plan, null, 2));
  console.log(`${last ? 'Repeat' : 'First'} sweep: posts since ${plan.since} (${plan.days} day${plan.days === 1 ? '' : 's'}).`);
  for (const st of plan.steps) {
    if (st.source === 'web') {
      console.log(`Web search (free, no login) for ${st.platforms.join(', ')}. One search per keyword, e.g.:`);
      for (const q of st.queries) console.log(`  ${q.platform.padEnd(9)} ${q.query}`);
      console.log('  Save each result list to leadfinder/raw/<platform>-web-<n>.json (see SKILL.md).');
    } else console.log(`${st.source === 'api' ? 'ScrapeCreators API' : 'Your browser (your logins, slow pace)'} for ${st.platforms.join(', ')}:\n  ${st.run}`);
  }
  console.log('Then: rank.js ingest, and review.js list --fresh for what this sweep found.');
}

// Instagram/TikTok: the people asking are in the comments. List the posts worth reading comments from.
const POST_URL = { instagram: /instagram\.com\/(p|reel|reels|tv)\/[\w-]+/i, tiktok: /tiktok\.com\/@[^/]+\/video\/\d+/i };
const canon = (u) => String(u).split(/[?#]/)[0].replace(/\/+$/, '').replace(/^https?:\/\/(www\.)?/, 'https://www.').replace(/\/reels\//, '/reel/');
const num = (v) => { const m = String(v ?? '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([kKmM])?/); return m ? Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6 }[String(m[2]).toLowerCase()] || 1)) : 0; };

function scanPosts(node, out, done, depth = 0) {
  if (depth > 8 || !node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) scanPosts(n, out, done, depth + 1); return; }
  if (node.commentsOf?.url) { done.add(canon(node.commentsOf.url)); return; }
  const url = typeof node.url === 'string' ? node.url : null;
  const platform = url && Object.keys(POST_URL).find((p) => POST_URL[p].test(url));
  if (platform) {
    const caption = [node.caption?.text, node.caption, node.desc, node.text, node.title].find((v) => typeof v === 'string') || '';
    const author = node.owner?.username || node.author?.uniqueId || node.author?.unique_id || (typeof node.author === 'string' ? node.author : null) || node.authorName || null;
    const c = node.comment_count ?? node.commentCount ?? node.comments_count ?? (typeof node.comments === 'number' || typeof node.comments === 'string' ? node.comments : node.stats?.commentCount);
    out.push({ platform, url: canon(url), comments: c === undefined || c === null ? null : num(c),
      views: num(node.views ?? node.video_view_count ?? node.play_count ?? node.playCount), author, caption: caption.slice(0, 300) });
    return;
  }
  for (const v of Object.values(node)) scanPosts(v, out, done, depth + 1);
}

export function pickPosts(opts = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...readJson(CONFIG, {}) };
  const posts = []; const done = new Set();
  if (fs.existsSync(RAW)) {
    for (const f of fs.readdirSync(RAW)) {
      if (!/\.json$/i.test(f)) continue;
      const data = readJson(path.join(RAW, f), null);
      if (data) scanPosts(data, posts, done);
    }
  }
  const terms = [...cfg.keywords, ...cfg.offerings].map((k) => String(k).toLowerCase());
  const relevant = (c) => { const t = c.toLowerCase(); const flat = t.replace(/[^\p{L}\p{N}]+/gu, ''); return terms.some((k) => t.includes(k) || flat.includes(k.replace(/[^\p{L}\p{N}]+/gu, ''))); };
  const seen = new Set();
  return posts
    .filter((p) => (!opts.platform || p.platform === platformName(opts.platform)) && !done.has(p.url) && !seen.has(p.url) && seen.add(p.url))
    .filter((p) => p.comments === null || p.comments >= Number(opts['min-comments'] ?? 3))
    .map((p) => ({ ...p, relevant: relevant(p.caption) }))
    .sort((a, b) => b.relevant - a.relevant || (b.comments ?? -1) - (a.comments ?? -1))
    .slice(0, Number(opts.top || 5));
}

function parseArgs(argv) {
  const pos = []; const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) opts[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    else pos.push(a);
  }
  return { pos, opts };
}

function main() {
  const { pos, opts } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];
  if (cmd === 'init') {
    fs.mkdirSync(RAW, { recursive: true });
    const existed = fs.existsSync(CONFIG) && !opts.force;
    const cfg = existed ? readJson(CONFIG, {}) : structuredClone(DEFAULT_CONFIG);
    applyInitOptions(cfg, opts);
    writeJson(CONFIG, cfg);
    console.log(`${existed ? 'Updated' : 'Wrote'} ${CONFIG}`);
    console.log(`Platforms: ${(cfg.platforms || PLATFORMS).join(', ')}. Drafting: ${cfg.drafting || 'agent'}. Checks and keywords: ${cfg.agent === 'llama' ? 'local Llama' : 'your AI agent'}.`);
    const by = sourcesFor(cfg);
    console.log(`Sources: ${Object.entries(by).map(([p, v]) => `${p}=${v}`).join(', ')}`);
    const risky = Object.keys(by).filter((p) => by[p] === 'browser' && BROWSER_RISKY.includes(p));
    if (risky.length) console.log(`Note: ${risky.join(', ')} restrict accounts that browse automatically; the user accepted this risk (--browser-ok).`);
    const missing = ['offerings', 'leadProfile', 'subjectMatter', 'keywords'].filter((k) => !cfg[k] || !cfg[k].length);
    if (missing.length) console.log(`Still to fill in: ${missing.join(', ')}`);
  } else if (cmd === 'sweep') sweep(opts);
  else if (cmd === 'posts') {
    const list = pickPosts(opts);
    if (opts.json) return console.log(JSON.stringify(list, null, 2));
    if (!list.length) return console.log('No Instagram/TikTok posts waiting for a comment read. Save hashtag or keyword search results to leadfinder/raw/ first.');
    console.log('Read the comments of these posts: collect-browser.js comments (or collect-api.js comments).');
    for (const p of list) console.log(`  ${p.platform.padEnd(9)} ${String(p.comments ?? '?').padStart(5)} comments  ${p.relevant ? 'match' : '     '}  ${p.url}  ${p.caption.replace(/\s+/g, ' ').slice(0, 60)}`);
  } else { console.error('Use: setup.js init | sweep | posts'); process.exitCode = 2; }
}

if (isMain()) {
  try { main(); } catch (e) { console.error(`Error: ${e.message}`); process.exit(1); }
}
