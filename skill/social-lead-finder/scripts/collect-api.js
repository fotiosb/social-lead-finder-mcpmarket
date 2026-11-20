#!/usr/bin/env node
// social-lead-finder / collect-api.js - OPTIONAL. Searches with the user's own
// ScrapeCreators API key (pay-as-you-go, about 1 credit per call; see scrapecreators.com).
// Faster and more complete than the browser, and no logins, but it costs credits.
//
// The key is read from the SCRAPECREATORS_API_KEY environment variable (or the
// variable named by --key-env). This script never writes the key anywhere.
// Network: api.scrapecreators.com only.
//
//   node collect-api.js plan     [--platforms a,b] [--keywords "a,b"] [--days N]   calls and credits (no network)
//   node collect-api.js search   [--platforms a,b] [--keywords "a,b"] [--days N] [--max-keywords 5] --confirm
//                                lists the posts found (ids p1..) and writes leadfinder/results.html; collect-browser.js report shows it
//   node collect-api.js comments [--platform tiktok|instagram] [--top 5] [--urls "u1,u2"] --confirm
//   node collect-api.js credits                                                     remaining credits
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourcesFor, API_PLATFORMS, pickPosts, platformName, PLATFORMS } from './setup.js';
import { onTopic, tidyCounts, topicTerms } from './rank.js';
import { makeRun, saveRun, runListing, writeReports } from './review.js';

const isMain = () => !!process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();
const DIR = path.resolve('leadfinder');
const RAW = path.join(DIR, 'raw');
const BASE = 'https://api.scrapecreators.com';
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const list = (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
const bucket = (days, opts) => opts.find(([d]) => days <= d)?.[1] ?? opts.at(-1)[1];
const LAST = [[1, 'last-day'], [7, 'last-week'], [31, 'last-month'], [Infinity, 'last-year']];

/** The API requests for one platform and keyword (Facebook: one per group, whatever the keyword). */
export function requestsFor(platform, keyword, days = 30, { groups = [] } = {}) {
  switch (platform) {
    case 'reddit': return [{ path: '/v1/reddit/search', params: { query: keyword, filter: 'posts', sort: 'new', timeframe: bucket(days, [[1, 'day'], [7, 'week'], [31, 'month'], [366, 'year'], [Infinity, 'all']]) } }];
    case 'tiktok': return [{ path: '/v1/tiktok/search/keyword', params: { query: keyword, sort_by: 'date-posted', date_posted: bucket(days, [[1, 'yesterday'], [7, 'this-week'], [31, 'this-month'], [92, 'last-3-months'], [183, 'last-6-months'], [Infinity, 'all-time']]) } }];
    case 'instagram': return [{ path: '/v1/instagram/search/hashtag', params: { hashtag: keyword.replace(/^#/, '').replace(/[^\p{L}\p{N}_]/gu, '').toLowerCase(), date_posted: bucket(days, LAST) } }];
    case 'x': return [{ path: '/v1/twitter/search/posts', params: { query: keyword } }];
    case 'linkedin': return [{ path: '/v1/linkedin/search/posts', params: { query: keyword, date_posted: bucket(days, LAST) } }];
    case 'facebook': return groups.map((g) => ({ path: '/v1/facebook/group/posts', params: { url: g, sort_by: 'CHRONOLOGICAL' } }));
    default: return [];
  }
}

const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

/** ScrapeCreators responses -> the same simple records the browser collector saves. */
export function mapResponse(platform, json, meta = {}) {
  const arr = (v) => (Array.isArray(v) ? v : []);
  switch (platform) {
    case 'reddit': return arr(json?.posts).filter((p) => p?.permalink || p?.url).map((p) => ({
      platform, url: p.permalink ? `https://www.reddit.com${p.permalink}` : p.url, text: [p.title, p.selftext].filter(Boolean).join('\n'),
      author: p.author || null, group: p.subreddit ? `r/${p.subreddit}` : null, comments: num(p.num_comments), postedAt: p.created_utc || p.created || null }));
    case 'tiktok': return arr(json?.search_item_list).map((x) => x?.aweme_info).filter((v) => v?.aweme_id && v.author?.unique_id).map((v) => ({
      platform, url: `https://www.tiktok.com/@${v.author.unique_id}/video/${v.aweme_id}`, text: v.desc || '', author: v.author.unique_id,
      comments: num(v.statistics?.comment_count), views: num(v.statistics?.play_count), postedAt: v.create_time || null }));
    case 'instagram': return arr(json?.posts).filter((p) => p?.url || p?.shortcode).map((p) => ({
      platform, url: p.url || `https://www.instagram.com/p/${p.shortcode}/`, text: typeof p.caption === 'string' ? p.caption : p.caption?.text || '',
      author: p.owner?.username || null, comments: num(p.comment_count), views: num(p.video_view_count ?? p.play_count), postedAt: p.taken_at || null }));
    case 'x': return arr(json?.posts).filter((p) => p?.url && p.legacy?.full_text).map((p) => ({
      platform, url: p.url, text: p.legacy.full_text, author: (p.url.match(/(?:x|twitter)\.com\/([^/]+)\/status/) || [])[1] || null,
      comments: num(p.legacy.reply_count), views: num(p.views?.count), postedAt: p.legacy.created_at || null }));
    case 'linkedin': return arr(json?.posts).filter((p) => p?.url && p.description).map((p) => ({
      platform, url: p.url, text: p.description, author: p.author?.name || null, authorUrl: p.author?.url || null,
      comments: num(p.commentCount), postedAt: p.datePublished || null }));
    case 'facebook': return arr(json?.posts).filter((p) => (p?.url || p?.permalink) && p.text).map((p) => ({
      platform, url: p.permalink || p.url, text: p.text, author: p.author?.name || null, group: meta.group || null,
      comments: num(p.commentCount), postedAt: p.publishTime || null }));
    default: return [];
  }
}

export function mapComments(platform, json) {
  const arr = Array.isArray(json?.comments) ? json.comments : [];
  if (platform === 'tiktok') return arr.filter((c) => c?.text).map((c) => ({ id: String(c.cid), text: c.text, author: c.user?.unique_id || c.user?.nickname || null, postedAt: c.create_time || null, comments: num(c.reply_comment_total) }));
  return arr.filter((c) => c?.text).map((c) => ({ id: String(c.id), text: c.text, author: c.user?.username || null, postedAt: c.created_at || null, comments: num(c.child_comment_count) }));
}

function apiKey(opts) {
  const name = typeof opts['key-env'] === 'string' ? opts['key-env'] : 'SCRAPECREATORS_API_KEY';
  const key = process.env[name];
  if (!key) throw new Error(`No API key. Set the ${name} environment variable to your ScrapeCreators key (get one at scrapecreators.com), then run this again.`);
  return key;
}

async function call(key, req) {
  const url = `${BASE}${req.path}?${new URLSearchParams(req.params)}`;
  const res = await fetch(url, { headers: { 'x-api-key': key }, signal: AbortSignal.timeout(60000) });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error('ScrapeCreators rejected the API key (check SCRAPECREATORS_API_KEY).'), { fatal: true });
  if (res.status === 402) throw Object.assign(new Error('Out of ScrapeCreators credits. Top up at scrapecreators.com.'), { fatal: true });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

function stamp() { return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13); }
function saveRaw(name, data) {
  fs.mkdirSync(RAW, { recursive: true });
  const file = path.join(RAW, `${name}-${stamp()}-${Math.random().toString(36).slice(2, 6)}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return file;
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

/** Every call a search would make, with the platforms the API can't do. */
export function searchPlan(cfg, opts = {}) {
  const by = sourcesFor({ ...cfg, sources: { ...(cfg.sources || {}), api: 'scrapecreators' } });
  let platforms = list(opts.platforms).length ? list(opts.platforms).map((p) => platformName(p) || p) : (cfg.platforms || PLATFORMS).filter((p) => by[p] === 'api');
  const skipped = platforms.filter((p) => !API_PLATFORMS.includes(p));
  platforms = platforms.filter((p) => API_PLATFORMS.includes(p));
  const keywords = (list(opts.keywords).length ? list(opts.keywords) : cfg.keywords || []).slice(0, Number(opts['max-keywords'] || 5));
  const days = Number(opts.days || cfg.maxAgeDays || 30);
  const groups = list(opts.groups).length ? list(opts.groups) : cfg.facebookGroups || [];
  const calls = platforms.flatMap((p) => (p === 'facebook' ? requestsFor(p, '', days, { groups }).map((r) => ({ platform: p, keyword: null, req: r }))
    : keywords.flatMap((kw) => requestsFor(p, kw, days).map((r) => ({ platform: p, keyword: kw, req: r })))));
  if (platforms.includes('facebook') && !groups.length) skipped.push('facebook (no groups set: the API reads Facebook groups by link)');
  return { platforms, keywords, days, calls, skipped };
}

async function search(opts) {
  const cfg = readJson(path.join(DIR, 'config.json'), {});
  const plan = searchPlan(cfg, opts);
  if (!plan.calls.length) throw new Error('Nothing to search: set keywords and platforms with setup.js init (or pass --platforms and --keywords).');
  console.log(`${plan.calls.length} ScrapeCreators call(s), about ${plan.calls.length} credit(s): ${[...new Set(plan.calls.map((c) => c.platform))].join(', ')} x ${plan.keywords.length} keyword(s), last ${plan.days} days.`);
  if (plan.skipped.length) console.log(`Not via the API: ${plan.skipped.join('; ')} (use the browser or web search).`);
  if (!opts.confirm) return console.log('Nothing was sent. Ask the user to approve the credits, then run again with --confirm.');
  const key = apiKey(opts);
  const found = {};
  const terms = topicTerms(cfg, plan.keywords);
  let ok = 0;
  for (const c of plan.calls) {
    try {
      const json = await call(key, c.req);
      const all = mapResponse(c.platform, json, { group: c.req.params.url }).map((it) => tidyCounts({ ...it, foundVia: c.keyword || 'group' }));
      const items = all.filter((it) => onTopic(it, terms)); // off-topic matches are dropped here
      (found[c.platform] ||= []).push(...items);
      ok++;
      console.log(`  ${c.platform.padEnd(9)} ${c.keyword ? `"${c.keyword}"` : c.req.params.url}: ${items.length} posts${all.length > items.length ? ` (${all.length - items.length} off-topic dropped)` : ''}`);
    } catch (e) {
      console.warn(`  ${c.platform.padEnd(9)} ${c.keyword || c.req.params.url}: failed (${e.message})`);
      if (e.fatal) break;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  const files = Object.entries(found).filter(([, v]) => v.length).map(([p, items]) => saveRaw(`${p}-scrapecreators`, { source: 'scrapecreators', platform: p, collectedAt: new Date().toISOString(), days: plan.days, items }));
  console.log(`Done: ${ok}/${plan.calls.length} calls worked.${files.length ? ` Saved ${files.map((f) => path.basename(f)).join(', ')}.` : ''}`);
  // the same run record and pages as a browser search; they open in the search window with collect-browser.js report
  const run = saveRun(makeRun({ found }, { review: 'agent', title: 'Search results (ScrapeCreators)' }));
  console.log('');
  runListing(run);
  const pages = writeReports(run);
  console.log(`Pages: ${pages.results}. Check the posts above, then show them: node scripts/collect-browser.js report [--drop p3,p7]`);
  console.log('Next: node scripts/rank.js ingest' + (found.tiktok?.length || found.instagram?.length ? ', then setup.js posts and collect-api.js comments for TikTok/Instagram comments' : ''));
}

async function comments(opts) {
  const urls = list(opts.urls);
  const posts = urls.length
    ? urls.map((u) => ({ platform: /tiktok\.com/.test(u) ? 'tiktok' : 'instagram', url: u, caption: '', author: null }))
    : pickPosts({ platform: opts.platform, top: opts.top || 5, 'min-comments': opts['min-comments'] });
  if (!posts.length) return console.log('No TikTok/Instagram posts waiting for a comment read. Run a search first.');
  console.log(`${posts.length} comment read(s): about ${posts.length} credit(s).`);
  if (!opts.confirm) return console.log('Nothing was sent. Ask the user to approve the credits, then run again with --confirm.');
  const key = apiKey(opts);
  let n = 0;
  for (const p of posts) {
    try {
      const json = await call(key, p.platform === 'tiktok' ? { path: '/v1/tiktok/video/comments', params: { url: p.url } } : { path: '/v2/instagram/post/comments', params: { url: p.url } });
      const list2 = mapComments(p.platform, json);
      const file = saveRaw(`${p.platform}-comments-scrapecreators`, { commentsOf: { url: p.url, text: p.caption, author: p.author }, response: { comments: list2 } });
      console.log(`  ${p.url}: ${list2.length} comments -> ${path.basename(file)}`);
      n += list2.length;
    } catch (e) {
      console.warn(`  ${p.url}: failed (${e.message})`);
      if (e.fatal) break;
    }
  }
  console.log(`Done: ${n} comments. Next: node scripts/rank.js ingest`);
}

async function main() {
  const { pos, opts } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];
  if (cmd === 'plan') {
    const plan = searchPlan(readJson(path.join(DIR, 'config.json'), {}), opts);
    console.log(JSON.stringify({ calls: plan.calls.length, credits: plan.calls.length, platforms: plan.platforms, keywords: plan.keywords, days: plan.days, skipped: plan.skipped }, null, 2));
  } else if (cmd === 'search') await search(opts);
  else if (cmd === 'comments') await comments(opts);
  else if (cmd === 'credits') console.log(JSON.stringify(await call(apiKey(opts), { path: '/v1/account/credit-balance', params: {} })));
  else { console.error('Use: collect-api.js plan | search | comments | credits'); process.exitCode = 2; }
}

if (isMain()) main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
