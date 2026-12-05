// social-lead-finder / desk.js
// The reply desk, shown in the Social Lead Finder window after a search: the "Search results" and
// "Leads in comments" pages with a checkbox on every post and lead (and "select all" per platform
// and per post), then the user picks how the replies get written:
//   - by themselves (empty forms),
//   - by a free Llama 3.1 8B on their own computer (Ollama; offered for download if missing), or
//   - by their own AI agent (the one running this skill),
// and works through the "Reply desk": the selected items on the left, a reply form on the right.
// Its Reply/Post button puts the reply into that platform's own reply box, in a tab of the same
// window; the user checks it and presses the platform's own button. Nothing is posted by the tool.
// The server listens on 127.0.0.1 only, and every request needs the desk's one-time token.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { postOf, SELLER_NOTE, PROMO_NOTE, TIKTOK_NOTE } from './review.js';
import { needsCare, CARE_NOTE } from './rank.js';

const LABELS = { facebook: 'Facebook', quora: 'Quora', reddit: 'Reddit', linkedin: 'LinkedIn', x: 'X', tiktok: 'TikTok', instagram: 'Instagram' };
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };

/** The button on the reply form: what replying is called on each platform. */
export const ACTION = {
  facebook: { post: 'Comment on Facebook', comment: 'Reply on Facebook' },
  quora: { post: 'Answer on Quora', comment: 'Comment on Quora' },
  reddit: { post: 'Comment on Reddit', comment: 'Reply on Reddit' },
  linkedin: { post: 'Comment on LinkedIn', comment: 'Reply on LinkedIn' },
  x: { post: 'Reply on X', comment: 'Reply on X' },
  tiktok: { post: 'Comment on TikTok', comment: 'Reply on TikTok' },
  instagram: { post: 'Comment on Instagram', comment: 'Reply on Instagram' },
};
// one-line replies there: a line break could send the comment early
export const ONE_LINE = new Set(['tiktok', 'instagram']);
/** Platforms whose reply box takes the text only from key presses (typed key by key there). */
export const KEYED = new Set(['tiktok', 'instagram']);

export const deskFile = () => path.resolve('leadfinder', 'reply-desk.json');
export const draftsNeededFile = () => path.resolve('leadfinder', 'drafts-needed.json');
/** Where the AI agent saves the drafts while the reply desk waits for them. */
export const draftsFile = () => path.resolve('leadfinder', 'drafts.json');

/** Every post and lead of the run by id, with what a reply needs: where it goes and what it answers. */
export function deskItems(run) {
  const out = new Map();
  for (const p of run.posts || []) out.set(p.id, { id: p.id, kind: 'post', platform: p.platform, text: p.text || '', author: p.author || null, group: p.group || null, url: p.url, replyUrl: p.url, ...(p.anyDate ? { anyDate: true } : {}), ...(p.platform === 'reddit' && !p.bodyRead ? { titleOnly: true } : {}), ...(p.care || needsCare(p.text) ? { care: true } : {}), ...(p.replied ? { replied: p.replied } : {}) });
  for (const l of run.leads || []) {
    const post = postOf(run, l.postId) || {};
    // an X reply and a Quora answer have their own page; other comments are answered on the post
    const own = (l.platform === 'x' || l.platform === 'quora') && /^https?:\/\//.test(l.url || '') ? l.url : null;
    out.set(l.id, { id: l.id, kind: 'comment', platform: l.platform, text: l.text || '', author: l.author || null, url: post.url, replyUrl: own || post.url,
      postId: l.postId, parentText: post.text || '', parentAuthor: post.author || null, group: post.group || null, ...(l.onSeller ? { onSeller: true } : {}), ...(l.care || needsCare(l.text) ? { care: true } : {}), ...(l.replied ? { replied: l.replied } : {}) });
  }
  return out;
}

/** The desk saved for this run (leadfinder/reply-desk.json), or a new one. */
// noHost: the AI agent is the local Llama itself (--agent llama): there is no other agent to write replies
export function loadDesk(run, { ai = 'agent', noHost = false } = {}) {
  const d = readJson(deskFile(), null);
  if (d && d.runAt === run.at) return { ...d, ...(noHost ? { ai: 'llama' } : {}), noHost, agentWaiting: false, agentLate: false, llama: { status: 'unknown' }, pull: null };
  return { runAt: run.at, selected: [], mode: null, ai: noHost ? 'llama' : ai, noHost, items: {}, current: null, agentWaiting: false, agentLate: false, llama: { status: 'unknown' }, pull: null };
}
export function saveDesk(desk) {
  fs.mkdirSync(path.dirname(deskFile()), { recursive: true });
  const { llama, pull, agentWaiting, agentLate, agentIds, progress, ...keep } = desk;
  fs.writeFileSync(deskFile(), JSON.stringify(keep, null, 2) + '\n');
}
export const deskItem = (desk, id) => (desk.items[id] ||= { text: '', drafts: [], status: 'todo', flags: [] });

/** Drafts from a JSON file [{id, drafts: ["...", ...]}] (the AI agent's) into the desk. */
export function mergeDrafts(desk, rows, { model = 'your AI agent', clean = (t) => String(t || '').trim(), flags = () => [] } = {}) {
  if (!Array.isArray(rows)) throw new Error('The drafts file must be a JSON array of {"id": "p1", "drafts": ["...", "..."]}');
  let n = 0;
  for (const row of rows) {
    if (!row || !desk.selected.includes(row.id)) continue;
    const texts = (Array.isArray(row.drafts) ? row.drafts : [row.draft || row.text]).map((d) => clean(typeof d === 'string' ? d : d?.text)).filter(Boolean);
    if (!texts.length) continue;
    const it = deskItem(desk, row.id);
    it.drafts = texts.map((text, k) => ({ text, angle: `Draft ${k + 1}`, model, flags: flags(text, row.id) }));
    if (!it.text) it.text = texts[0];
    n++;
  }
  return n;
}

/**
 * Starts the desk server. `getState()` returns what the page shows; `onAction(action)` handles
 * {type, ...} and returns a JSON answer. Returns {url(view), close()}.
 */
export function startDesk(getState, onAction) {
  const token = crypto.randomBytes(18).toString('hex');
  let port = 0;
  const send = (res, code, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (req.headers.host !== `127.0.0.1:${port}`) return send(res, 403, { error: 'wrong host' });
    if (u.searchParams.get('t') !== token) return send(res, 403, { error: 'wrong token' });
    if (req.method === 'GET' && u.pathname === '/desk') return send(res, 200, PAGE, 'text/html; charset=utf-8');
    if (req.method === 'GET' && u.pathname === '/desk/state') return send(res, 200, getState());
    if (req.method !== 'POST' || u.pathname !== '/desk/action') return send(res, 404, { error: 'not found' });
    if (req.headers.origin && req.headers.origin !== `http://127.0.0.1:${port}`) return send(res, 403, { error: 'wrong origin' });
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'JSON only' });
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 262144) req.destroy(); });
    req.on('end', async () => {
      let data;
      try { data = JSON.parse(body || '{}'); } catch { return send(res, 400, { error: 'bad JSON' }); }
      try { send(res, 200, (await onAction(data)) || { ok: true }); } catch (e) { send(res, 200, { error: e.message }); }
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      resolve({ port, url: (view = 'results') => `http://127.0.0.1:${port}/desk?t=${token}&view=${view}`,
        close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) });
    });
  });
}

/** True for a tab showing a desk page (from this run or an earlier one). */
export const isDeskUrl = (u) => /^http:\/\/127\.0\.0\.1:\d+\/desk\?/.test(String(u || ''));
export const deskView = (u) => { try { return new URL(u).searchParams.get('view') || 'results'; } catch { return 'results'; } };

/**
 * In the platform's page (page-only code): finds the box to reply in and puts the cursor at its
 * end. For a comment it looks for that comment by its text and presses its own Reply button
 * first; otherwise, or if that fails, it takes the post's comment/answer box. A box that already
 * holds this reply is emptied, so pressing the button twice doesn't add it twice. Never submits.
 */
export async function findReplyBox({ kind, platform, snippet, replyStart }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const EDIT = '[contenteditable="true"], [contenteditable="plaintext-only"], textarea';
  const deep = (sel, root = document) => {
    const out = [...root.querySelectorAll(sel)];
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) out.push(...deep(sel, el.shadowRoot));
    return out;
  };
  const shown = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 4 && r.height > 4 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const editables = () => deep(EDIT).filter((e) => shown(e) && !e.closest('[aria-hidden="true"]') && !e.readOnly);
  const label = (e) => [e.getAttribute('aria-label'), e.getAttribute('placeholder'), e.getAttribute('aria-placeholder'), e.getAttribute('data-placeholder'), e.getAttribute('name')].filter(Boolean).join(' ');
  const textOf = (b) => (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim();
  const buttons = (root, re) => deep('button, [role="button"], a[role="button"], div[tabindex], span[tabindex]', root).filter((b) => shown(b) && (re.test(textOf(b)) || re.test(b.getAttribute('aria-label') || '')));
  const active = () => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; };
  const BOX = /comment|reply|answer|conversation|write|post your|add a|post text/i;
  const pick = (list) => list.find((e) => e === active()) || list.find((e) => BOX.test(label(e))) || list[0];
  const take = (e, how) => {
    e.scrollIntoView({ block: 'center' });
    e.focus();
    const start = String(replyStart || '').slice(0, 30);
    if (e.tagName === 'TEXTAREA') {
      if (start && e.value.includes(start)) { e.select(); document.execCommand('delete'); }
      e.setSelectionRange(e.value.length, e.value.length);
    } else {
      const sel = getSelection(); const r = document.createRange(); r.selectNodeContents(e);
      if (start && (e.innerText || '').includes(start)) { sel.removeAllRanges(); sel.addRange(r); document.execCommand('delete'); } else { r.collapse(false); sel.removeAllRanges(); sel.addRange(r); }
    }
    return { ok: true, how };
  };
  // fresh: only a box that appears after the click counts (a platform with its own reply box
  // under each comment); the click is tried twice, as a click right after loading can be missed
  const openBy = async (btn, how, fresh0 = false) => {
    if (fresh0) {
      for (let t = 0; t < 2; t++) {
        const before = new Set(editables());
        btn.scrollIntoView({ block: 'center' });
        btn.click();
        for (let k = 0; k < 20; k++) {
          await sleep(250);
          const fresh = editables().filter((e) => !before.has(e));
          if (fresh.length) { await sleep(300); return take(pick(fresh), how); }
        }
      }
      return null;
    }
    const before = new Set(editables());
    btn.scrollIntoView({ block: 'center' });
    btn.click();
    // a box that appears after the click is the one it opened (TikTok's "Add a reply" under the
    // comment), even when the page also focuses its main box for a moment; then the focused box
    let focused = null;
    for (let k = 0; k < 24; k++) {
      await sleep(250);
      const fresh = editables().filter((e) => !before.has(e));
      if (fresh.length) { await sleep(300); return take(pick(fresh), how); }
      const a = active();
      if (a && a.matches && a.matches(EDIT) && shown(a)) { if (!focused) focused = a; if (k >= 6) return take(a, how); }
    }
    return focused ? take(focused, how) : null;
  };
  if (kind === 'comment' && snippet) {
    const key = String(snippet).replace(/\s+/g, ' ').trim().slice(0, 50).toLowerCase();
    const holder = deep('p, span, div').filter((e) => e.childElementCount < 8 && textOf(e).toLowerCase().includes(key)).sort((a, b) => textOf(a).length - textOf(b).length)[0];
    if (holder) {
      holder.scrollIntoView({ block: 'center' });
      await sleep(500);
      const REPLY = platform === 'quora' ? /^(comment|add comment|reply)$/i : /^reply$/i;
      // where a platform marks a comment's Reply link (TikTok's is plain text, not a button)
      const MARK = { tiktok: '[data-e2e^="comment-reply"]' };
      let box = holder;
      for (let i = 0; i < 12 && box; i++) {
        const btn = (MARK[platform] && box.querySelector && [...box.querySelectorAll(MARK[platform])].find(shown)) || buttons(box, REPLY)[0];
        if (btn) { const r = await openBy(btn, 'comment', !!MARK[platform]); if (r) return r; break; }
        box = box.parentElement || (box.getRootNode && box.getRootNode().host) || null;
      }
    }
  }
  // the post's own reply box, where a platform marks it (TikTok's comment box has no label)
  const OWN = { tiktok: '[data-e2e="comment-input"] [contenteditable="true"]' };
  // on a Quora answer's own page, its "Add a comment" box is the reply under that answer
  const where = () => (platform === 'quora' && kind === 'comment' && /\/answer\//.test(location.pathname) ? 'comment' : 'post');
  const own = OWN[platform] && deep(OWN[platform]).filter(shown)[0];
  if (own) return take(own, where());
  // Quora: "Answer · 2" (with the count), or "You have an answer draft. Click here to continue"
  const OPEN = { quora: /^answer\b|answer draft/i, reddit: /join the conversation|add a comment/i, linkedin: /^comment$/i, facebook: /^(leave a )?comment$/i, tiktok: /add comment/i, instagram: /^comment$/i, x: /^reply$/i };
  let list = editables().filter((e) => platform === 'x' || BOX.test(label(e)));
  if (!list.length) {
    const btn = buttons(document, OPEN[platform] || /^(comment|reply|answer)$/i)[0];
    if (btn) { const r = await openBy(btn, 'post'); if (r) return r; }
    list = editables().filter((e) => !/search/i.test(label(e)));
  }
  return list.length ? take(pick(list), where()) : { ok: false };
}

/**
 * In the platform's page, just before typing: the box that has the focus now. Reddit's "Join the
 * conversation" is only a stand-in that turns into the real editor once clicked, so the text typed
 * into the box found first went nowhere (live test 14: an empty Reddit comment box). It waits a
 * little for the page to settle, then puts the caret at the end of the focused box, or focuses the
 * reply box that is there now.
 */
export async function focusReplyBox() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const EDIT = '[contenteditable="true"], [contenteditable="plaintext-only"], textarea';
  const deep = (sel, root = document) => {
    const out = [...root.querySelectorAll(sel)];
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) out.push(...deep(sel, el.shadowRoot));
    return out;
  };
  const shown = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 4 && r.height > 4 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const active = () => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; };
  const label = (e) => [e.getAttribute('aria-label'), e.getAttribute('placeholder'), e.getAttribute('aria-placeholder'), e.getAttribute('data-placeholder'), e.getAttribute('name')].filter(Boolean).join(' ');
  const atEnd = (e) => {
    e.focus();
    if (e.tagName === 'TEXTAREA') { e.setSelectionRange(e.value.length, e.value.length); return; }
    const sel = getSelection(); const r = document.createRange(); r.selectNodeContents(e); r.collapse(false); sel.removeAllRanges(); sel.addRange(r);
  };
  for (let k = 0; k < 12; k++) {
    await sleep(250);
    const a = active();
    if (a && a.matches && a.matches(EDIT) && shown(a) && !a.readOnly) { if (k >= 2) { atEnd(a); return { ok: true, how: 'focused' }; } continue; }
  }
  const list = deep(EDIT).filter((e) => shown(e) && !e.readOnly && !/search/i.test(label(e)));
  const box = list.find((e) => /comment|reply|answer|conversation|write/i.test(label(e))) || list[0];
  if (!box) return { ok: false };
  box.scrollIntoView({ block: 'center' }); atEnd(box);
  return { ok: true, how: 'found' };
}

/**
 * In the platform's page: whether its Post button is on (true), off (false), or not known (null).
 * TikTok's box can show the text while the button stays off (live test 16: pressing it did nothing).
 */
export function postButtonReady(platform) {
  if (platform !== 'tiktok') return null;
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
  const btn = [...document.querySelectorAll('[data-e2e="comment-post"]')].filter(shown).pop();
  if (!btn) return null;
  const off = btn.disabled || btn.getAttribute('aria-disabled') === 'true' || btn.getAttribute('data-disabled') === 'true'
    || /\bdisabled\b/i.test(String(btn.className)) || getComputedStyle(btn).cursor === 'not-allowed';
  return !off;
}

/**
 * In the platform's page: whether the start of the reply now shows outside any box (posted: a new
 * comment on the page), shadow parts included.
 */
export function replyPosted(start) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(start).slice(0, 30);
  if (want.length < 12) return false;
  const EDIT = '[contenteditable="true"], [contenteditable="plaintext-only"], textarea, input';
  const roots = [document];
  for (let i = 0; i < roots.length; i++) for (const el of roots[i].querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
  for (const root of roots) {
    for (const el of root.querySelectorAll('p, span, div, li')) {
      if (el.childElementCount > 6 || el.closest(EDIT) || el.querySelector(EDIT)) continue;
      if (norm(el.textContent).includes(want)) return true;
    }
  }
  return false;
}

/** In the platform's page: the platform says a reply was just sent (X: "Your post was sent"). */
export function postedToast() {
  return [...document.querySelectorAll('[data-testid="toast"], [role="alert"], [role="status"]')]
    .some((e) => /\b(your (post|reply|comment) was (sent|posted)|reply sent|comment posted)\b/i.test(e.textContent || ''));
}

/** In the platform's page: whether a box (its shadow parts included) now holds the start of the reply. */
export function replyBoxHas(start) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(start).slice(0, 24);
  if (!want) return true;
  const EDIT = '[contenteditable="true"], [contenteditable="plaintext-only"], textarea';
  const deep = (root = document) => {
    const out = [...root.querySelectorAll(EDIT)];
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) out.push(...deep(el.shadowRoot));
    return out;
  };
  return deep().some((e) => norm(e.tagName === 'TEXTAREA' ? e.value : e.innerText || e.textContent).includes(want));
}

// ------------------------------------------------------------------- the page ----
// Page code: no template literals or ${} in here (this is a String.raw).
const PAGE = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Reply Desk</title>
<style>
:root{--bg:#f6f5f2;--card:#fff;--ink:#1d1d1b;--muted:#6b6a65;--line:#e3e1db;--accent:#2f5d8a;--accent-ink:#fff;--chip:#eeece6;--ok:#2e7d4f;--warn:#9a5b00;--warnbg:#fff4e0;--sel:#eaf1f8}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#161615;--card:#20201e;--ink:#ecebe6;--muted:#a3a29b;--line:#34332f;--accent:#7fb0e0;--accent-ink:#0d1b28;--chip:#2b2a27;--ok:#6cc08f;--warn:#e7b25c;--warnbg:#33281a;--sel:#1f2a35}}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent)}.wrap{max-width:980px;margin:0 auto;padding:16px 16px 140px}
nav{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 14px}nav a{padding:6px 12px;border-radius:99px;text-decoration:none;color:var(--ink);background:var(--chip);font-size:14px}nav a.on{background:var(--accent);color:var(--accent-ink)}
h1{font-size:22px;margin:0 0 4px}.sub{color:var(--muted);font-size:13px;margin:0 0 10px}
.lines{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 14px;margin:10px 0;font-size:14px}.lines p{margin:2px 0}.lines .rt{margin-top:8px}.lines ul.rl{margin:2px 0 6px;padding-left:20px;list-style:disc}.lines ul.rl ul{list-style:circle;padding-left:18px;color:var(--muted);font-size:13px}
button{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:7px 12px;cursor:pointer}button:disabled{opacity:.5;cursor:default}
button.primary{background:var(--accent);color:var(--accent-ink);border-color:var(--accent);font-weight:600}
.sec{margin:18px 0 6px;display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap}.sec h2{font-size:17px;margin:0}
label.all{font-size:13px;color:var(--muted);display:flex;align-items:center;gap:6px;cursor:pointer}
.item{display:flex;gap:10px;align-items:flex-start;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:0 0 6px}
.item.sel{background:var(--sel);border-color:var(--accent)}.item input{margin-top:4px;flex:none;width:17px;height:17px}
.item .body{min-width:0;flex:1}.meta{font-size:12px;color:var(--muted)}.txt{white-space:pre-wrap;overflow-wrap:anywhere}
.rb,.thr{display:inline-block;font-size:12px;font-weight:700;border-radius:4px;padding:1px 7px;margin:0 6px 0 0;background:var(--warnbg);color:var(--warn);border:1px solid var(--warn)}.thr[hidden]{display:none}
.badge{display:inline-block;font-size:11px;font-weight:600;border-radius:4px;padding:0 6px;margin-left:6px;background:var(--chip);color:var(--muted)}.badge.posted{color:var(--ok)}
details.post{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:0 0 8px}details.post>summary{cursor:pointer;padding:10px 12px;display:flex;gap:10px;align-items:flex-start}
details.post>summary input{margin-top:4px;flex:none;width:17px;height:17px}details.post .in{padding:0 12px 8px}details.post .item{border-style:dashed}
.chip{display:inline-block;font-size:12px;font-weight:600;background:var(--chip);border-radius:99px;padding:0 8px;margin-right:4px}
.bar{position:fixed;left:0;right:0;bottom:0;background:var(--card);border-top:1px solid var(--line);box-shadow:0 -4px 16px rgba(0,0,0,.06)}
.bar .in{max-width:980px;margin:0 auto;padding:10px 16px;display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.bar .count{font-weight:600}.bar .acts{display:flex;gap:8px;flex-wrap:wrap;margin-left:auto}.ai{flex:1;min-width:260px;display:flex;flex-direction:column;gap:2px;font-size:13px}.ai label{display:flex;gap:6px;align-items:center;cursor:pointer}
.note{font-size:12px;color:var(--muted)}.warn{background:var(--warnbg);color:var(--warn);border-radius:8px;padding:8px 12px;margin:8px 0;font-size:14px}
.desk{display:grid;grid-template-columns:300px 1fr;gap:14px;align-items:start}
@media (max-width:760px){.desk{grid-template-columns:1fr}}
.list{background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden;position:sticky;top:10px;max-height:calc(100vh - 40px);overflow-y:auto}
.list button{display:block;width:100%;text-align:left;border:0;border-bottom:1px solid var(--line);border-radius:0;padding:9px 12px;background:none}
.list button.on{background:var(--sel)}.list .t{display:block;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--line);margin-right:6px}.dot.ready{background:var(--accent)}.dot.sent{background:var(--warn)}.dot.posted{background:var(--ok)}.dot.skipped{background:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.orig{border-left:3px solid var(--line);padding:2px 0 2px 10px;margin:8px 0}.orig.parent{color:var(--muted);font-size:13px}
textarea{width:100%;min-height:200px;font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px;resize:vertical}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}.drafts button{font-size:13px;padding:4px 10px}.drafts button.on{border-color:var(--accent);color:var(--accent)}
.flags span{font-size:12px;background:var(--warnbg);color:var(--warn);border-radius:4px;padding:1px 6px;margin-right:4px}
.msg{font-size:14px;margin:8px 0;padding:8px 12px;border-radius:8px;background:var(--sel)}
.empty{color:var(--muted);padding:30px 0;text-align:center}
.dropped{margin:30px 0 0}.dropped .drop button{font-size:12px;padding:2px 8px;margin-right:6px}.dropped summary{cursor:pointer;font-weight:600}.dropped .drop{padding:6px 0;border-bottom:1px solid var(--line);font-size:14px}
.goal{font-weight:600}
.prog{height:8px;background:var(--chip);border-radius:99px;overflow:hidden;margin:8px 0 2px}.prog>div{height:100%;background:var(--accent);border-radius:99px;transition:width 1s linear}
.card.busy textarea,.card.busy .row button{opacity:.45;cursor:not-allowed}.card.busy textarea{background:var(--chip)}
</style></head><body><div class="wrap" id="app"><p class="sub">Loading…</p></div><div class="bar" id="bar" hidden></div>
<script>
var Q = new URLSearchParams(location.search), T = Q.get('t'), VIEW = Q.get('view') || 'results';
var LABELS = {facebook:'Facebook',quora:'Quora',reddit:'Reddit',linkedin:'LinkedIn',x:'X',tiktok:'TikTok',instagram:'Instagram'};
var ACTION = __ACTION__;
var S = null, built = false, lost = 0, cur = null, dirty = false, msg = '', editTimer = null, skew = 0;
function day(v){if(v===null||v===undefined||v==='')return '';var s=String(v).trim();if(/^\d{9,13}$/.test(s)){var n=Number(s);return new Date(n<1e12?n*1000:n).toISOString().slice(0,10)}var t=Date.parse(s);return isNaN(t)?s.slice(0,30):new Date(t).toISOString().slice(0,10)}
function plural(n,one,many){return n+' '+(n===1?one:(many||one+'s'))}
function report(){var g=S.run.report||[];return g.map(function(r){return (r.title?'<p class="rt"><b>'+esc(r.title)+'</b></p>':'')+'<ul class="rl">'+r.items.map(function(it){return '<li>'+(it.head?'<b>'+esc(it.head)+':</b> ':'')+esc(it.text)+(it.notes.length?'<ul>'+it.notes.map(function(n){return '<li>'+esc(n)+'</li>'}).join('')+'</ul>':'')+'</li>'}).join('')+'</ul>'}).join('')}
var CARE_NOTE = ${JSON.stringify(CARE_NOTE)}, SELLER_NOTE = ${JSON.stringify(SELLER_NOTE)}, PROMO_NOTE = ${JSON.stringify(PROMO_NOTE)}, TIKTOK_NOTE = ${JSON.stringify(TIKTOK_NOTE)};
var app = document.getElementById('app'), bar = document.getElementById('bar');
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function link(u){return /^https?:\/\/[^\s"'<>]+$/i.test(u||'')?u:null}
function clip(s,n){s=String(s||'').replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,n-1)+'…':s}
function api(p,body){return fetch('/desk/'+p+'?t='+T,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{}).then(function(r){return r.json()})}
function act(a){return api('action',a).then(function(r){if(r&&r.error)alert(r.error);return r}).then(function(r){return poll(true).then(function(){return r})})}
function sel(){return new Set(S.desk.selected)}
function st(id){var it=S.desk.items[id];return it?it.status:null}
function badge(id){var s=st(id);if(!s||s==='todo')return '';var w={ready:'draft ready',sent:'in the reply box',posted:'posted',skipped:'skipped'}[s]||s;return '<span class="badge '+s+'">'+esc(w)+'</span>'}
// one thread, one place (live test 18: a LinkedIn post was on Search results and its comment lead on
// Leads in comments; the user almost replied twice in the same thread): a post that does not ask for
// anything itself but holds leads in its comments is listed only on Leads in comments, as their post
function leadPosts(){var o={};S.run.leads.forEach(function(l){o[l.postId]=1});return o}
function resultPosts(){var lp=leadPosts();return S.run.posts.filter(function(p){return p.asks||!lp[p.id]})}
// the thread of a post or comment (a comment's thread is its post), and the other picks in it
function threadOf(i){var y=S.items[i]||{};return y.kind==='comment'?y.postId:i}
function sameThread(id){var t=threadOf(id);return S.desk.selected.filter(function(i){return i!==id&&threadOf(i)===t})}
function repliedInThread(id){return sameThread(id).filter(function(i){var s=st(i);return s==='posted'||s==='sent'})}
function idsSaid(l){return l.map(function(i){var y=S.items[i]||{};return (y.kind==='comment'?'the comment by '+(y.author||'someone'):'the post'+(y.author?' by '+y.author:''))+' ('+i+')'}).join(', ')}
function nav(){var n=S.desk.selected.length;return '<nav>'+[['results','Search results ('+resultPosts().length+')'],['leads','Leads in comments ('+S.run.leads.length+')'],['reply','Reply desk'+(n?' ('+n+')':'')]].map(function(v){return '<a href="?t='+T+'&view='+v[0]+'" class="'+(v[0]===VIEW?'on':'')+'">'+esc(v[1])+'</a>'}).join('')+'</nav>'}
function groups(list){var g={};list.forEach(function(x){(g[x.platform]=g[x.platform]||[]).push(x)});return g}
function itemHtml(x,kind){var u=link(x.url);
  var meta=kind==='post'?[typeof x.comments==='number'?x.comments+(x.platform==='quora'?' answer':' repl')+(x.platform==='quora'?(x.comments===1?'':'s'):(x.comments===1?'y':'ies')):'',x.group||'',x.author?'by '+x.author:'',x.postedAt?day(x.postedAt):x.anyDate?'date not known: found without the date filter, check it is recent':'',x.foundVia?'“'+x.foundVia+'”':'',x.care?'take care: mentions self-harm':'',x.asks?'asks for something: a lead':'',x.local?'names '+((S.run.area||{}).place||'your area'):''].filter(Boolean).join(' · ')
    :[x.author||'someone',typeof x.score==='number'?'score '+x.score:'',x.postedAt?day(x.postedAt):'',x.care?'take care: mentions self-harm':'',x.onSeller?'on another seller’s post':'',x.local?'names '+((S.run.area||{}).place||'your area'):''].filter(Boolean).join(' · ');
  return '<label class="item" data-row="'+esc(x.id)+'"><input type="checkbox" data-id="'+esc(x.id)+'"><div class="body">'
    +(kind==='post'?(u?'<a class="txt" href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">'+esc(clip(x.text,400))+'</a>':'<span class="txt">'+esc(clip(x.text,400))+'</span>'):'<span class="txt">'+esc(clip(x.text,800))+'</span>')
    +'<div class="meta"><span class="thr" data-th="'+esc(x.id)+'" hidden></span>'+repliedHtml(x)+esc(meta)+'<span data-badge="'+esc(x.id)+'"></span>'+((x.reasons||[]).length?' · '+esc(x.reasons.join(', ')):'')+'</div></div></label>'}
// a post or comment the user replied to in an earlier search (marked posted, or put in the reply box)
function repliedText(r){return r.how==='posted'?'You replied to this before ('+r.at+')':'You put a reply in its box before ('+r.at+'): maybe posted'}
function repliedHtml(x){return x.replied?'<span class="rb">'+esc(repliedText(x.replied))+'</span>':''}
function who(cap){return S.run.checkedBy==='llama'?'Llama':(cap?'Your':'your')+' AI agent'}
// the Facebook groups that ask questions before joining: never answered for the user; listed here at the
// end, to open them all at once and join the ones they like themselves
var tjMsg='';
function toJoinHtml(){var l=S.run.toJoin||[];if(!l.length)return '';
  return '<div class="lines tojoin"><p><b>Facebook groups to join yourself ('+l.length+'):</b> joining '+(l.length===1?'it':'them')+' had a problem (questions to answer, a Join that did not work, a check), so the search left '+(l.length===1?'it':'them')+' for you and never tries again. If you like, open them all, answer any questions and press Join in each; they are searched either way.</p><ul class="rl">'
    +l.map(function(g){var u=link(g.url);return '<li>'+(u?'<a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">'+esc(g.name||u)+'</a>':esc(g.name||''))+(g.why?' <span class="note">'+esc(g.why)+'</span>':'')+' <button data-tj="group-joined" data-url="'+esc(g.url)+'">Joined ✓</button> <button data-tj="group-forget" data-url="'+esc(g.url)+'" title="Take it off this list (it is still searched)">Not for me</button></li>'}).join('')
    +'</ul><div class="row"><button class="primary" data-tj="open-groups">Open '+(l.length===1?'it':'all '+l.length)+' to join</button><span class="note" id="tjmsg">'+tjMsg+'</span></div></div>'}
function buildResults(){var dp=((S.run.droppedItems||{}).posts||[]).filter(function(x){return x.why!=='area'}).length,rp=resultPosts(),moved=S.run.posts.length-rp.length,g=groups(rp),h=nav()+'<h1>Search results</h1>'+((S.run.groupsFound||[]).length?'<div class="lines"><p><b>'+esc(S.run.groupsHead||('New Facebook groups found this time ('+S.run.groupsFound.length+')'))+':</b></p><ul class="rl">'+S.run.groupsFound.map(function(g){var u=link(g.url);return '<li>'+(u?'<a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">'+esc(g.name||u)+'</a>':esc(g.name||''))+(g.meta?' <span class="note">'+esc(g.meta)+'</span>':'')+(g.label?' <span class="note">· '+esc(g.label)+'</span>':'')+'</li>'}).join('')+'</ul><p class="note">'+esc(S.run.groupsNote||'')+'</p></div>':'')+toJoinHtml()+((S.run.report||[]).length?'<div class="lines"><p><b>'+(S.run.review==='agent'?'What the search found, before '+(S.run.checkedBy==='llama'?'Llama&#39;s':'your AI agent&#39;s')+' check:':'What the search found:')+'</b></p>'+report()+'</div>':'')+(dp?'<p class="sub">'+plural(rp.length,'post')+' shown. '+who(1)+' dropped '+dp+' that '+(dp===1?'was not a real lead':'were not real leads')+' for what you promote (off-topic, too far away, or ads and posts by other sellers).</p>':'')+(S.run.goalText?'<p class="sub goal">'+esc(S.run.goalText)+(S.run.goalShort?' <button data-a="search-again">Search again</button> <span class="note">another round, with a new '+S.run.goalShort+'-hour limit from now</span>':'')+'</p>':'')+(moved?'<p class="sub">'+plural(moved,'post')+' whose comments hold leads '+(moved===1?'is':'are')+' on the <a href="?t='+T+'&view=leads">Leads in comments</a> page with '+(moved===1?'its':'their')+' leads, so each thread is listed once.</p>':'')+'<p class="sub">Tick the posts you want to answer, then choose below how the replies get written. You check and post every reply yourself.</p>';
  Object.keys(g).forEach(function(p){h+='<div class="sec"><h2>'+esc(LABELS[p]||p)+' <span class="note">'+g[p].length+' post'+(g[p].length===1?'':'s')+'</span></h2><label class="all"><input type="checkbox" data-all="'+esc(g[p].map(function(x){return x.id}).join(','))+'"> Select all on '+esc(LABELS[p]||p)+'</label></div>'+g[p].map(function(x){return itemHtml(x,'post')}).join('')});
  if(!rp.length)h+='<p class="empty">'+(moved?'Every post left is on the Leads in comments page, with its leads.':'No posts left in this search.')+'</p>';
  var di=(S.run.droppedItems||{}).posts||[];
  if(di.length){var dg=groups(di);var na=di.filter(function(x){return x.why==='area'}).length;var ns=di.filter(function(x){return x.why==='seller'}).length,nr=di.length-na-ns;h+='<details class="dropped"><summary>Left out: '+di.length+' post'+(di.length===1?'':'s')+' ('+Object.keys(dg).map(function(p){return esc(LABELS[p]||p)+' '+dg[p].length}).join(', ')+')'+(ns?': '+ns+' other seller'+(ns===1?'&#39;s post':'s&#39; posts')+(nr?', '+nr+' not real leads':''):'')+'</summary><p class="sub">'+(ns?ns+' other seller'+(ns===1?'&#39;s post':'s&#39; posts')+' (adverts): the people asking in '+(ns===1?'its':'their')+' comments are kept as leads. ':'')+(nr?nr+' dropped by '+who()+' as not real leads for what you promote: off-topic or too far away. ':'')+(na?na+' not naming '+esc((S.run.area||{}).place||'your area')+'. ':'')+'Restore brings one back.</p>'
    +[['seller','Other sellers&#39; posts'],['other','Not real leads']].map(function(k){var part=di.filter(function(x){return k[0]==='seller'?x.why==='seller':x.why!=='seller'});if(!part.length)return '';var pg=groups(part);return (ns&&nr?'<h2>'+k[1]+' <span class="note">'+part.length+'</span></h2>':'')+Object.keys(pg).map(function(p){return '<h3>'+esc(LABELS[p]||p)+' <span class="note">'+pg[p].length+' dropped</span></h3>'+pg[p].map(dropHtml).join('')}).join('')}).join('')+'</details>'}
  app.innerHTML=h}
function dropHtml(x){var t=esc(String(x.text||'(no text)').replace(/\s+/g,' ').slice(0,220));
  return '<div class="drop"><button data-restore="'+esc(x.id)+'" title="Bring it back">Restore</button> '+(x.platform?'<span class="chip">'+esc(LABELS[x.platform]||x.platform)+'</span> ':'')+(/^https?:\/\//.test(x.url||'')?'<a href="'+esc(x.url)+'" target="_blank" rel="noopener noreferrer">'+t+'</a>':t)
    +' <span class="note">'+(x.why==='area'?'does not name '+esc((S.run.area||{}).place||'your area'):'dropped by '+who())+'</span></div>'}
function buildLeads(){var byPost={};S.run.leads.forEach(function(l){(byPost[l.postId]=byPost[l.postId]||[]).push(l)});
  var sellers=((S.run.droppedItems||{}).posts||[]).filter(function(p){return p.why==='seller'});
  var posts=S.run.posts.concat(sellers).filter(function(p){return byPost[p.id]}),g=groups(posts);
  var dl=((S.run.dropped||{}).leads||[]).length,cf=S.run.commentsFound;
  var h=nav()+'<h1>Leads in comments</h1><p class="sub">'+S.run.leads.length+' potential lead'+(S.run.leads.length===1?'':'s')+' in the comments of '+posts.length+' post'+(posts.length===1?'':'s')+'. Comments were read on '+plural(S.run.commentsRead||0,'post')+(typeof cf==='number'?' ('+plural(cf,'comment')+' in all)':'')+'.'+(dl?' '+dl+' dropped (listed at the bottom).':'')+(function(){var a=S.run.posts.filter(function(p){return p.asks}).length;return a?' Also counted as leads: <b>'+a+' post'+(a===1?'':'s')+' asking for something</b> themselves, on the Search results page (marked “asks for something”).':''})()+(S.run.goalText?'</p><p class="sub goal">'+esc(S.run.goalText):'')+'</p><p class="sub">A comment counts as a lead when the person asks for something: a price, a recommendation, where to get it. Tick the ones you want to answer; each post folds open and shut.</p>';
  if(posts.length)h+='<div class="row"><button data-fold="1">Open all</button><button data-fold="0">Close all</button></div>';
  Object.keys(g).forEach(function(p){var ids=[];g[p].forEach(function(x){byPost[x.id].forEach(function(l){ids.push(l.id)})});
    h+='<div class="sec"><h2>'+esc(LABELS[p]||p)+' <span class="note">'+ids.length+' lead'+(ids.length===1?'':'s')+'</span></h2><label class="all"><input type="checkbox" data-all="'+esc(ids.join(','))+'"> Select all on '+esc(LABELS[p]||p)+'</label></div>';
    g[p].forEach(function(x){var ls=byPost[x.id],u=link(x.url);
      h+='<details class="post"><summary><input type="checkbox" title="Select all leads under this post" data-all="'+esc(ls.map(function(l){return l.id}).join(','))+'"><span><span class="chip">'+ls.length+' lead'+(ls.length===1?'':'s')+'</span>'+(x.why==='seller'?'<span class="chip">on another seller’s post</span>':'')+esc(clip(x.text,180))+'</span></summary><div class="in">'
        +(x.why==='seller'?'<p class="note">'+esc(SELLER_NOTE)+'</p>':'')+(u?'<p class="note"><a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">Open the post</a></p>':'')+ls.map(function(l){return itemHtml(l,'comment')}).join('')+'</div></details>'})});
  if(!posts.length)h+='<p class="empty">No potential leads in the comments this time.</p>';
  var dli=((S.run.droppedItems||{}).leads||[]);
  if(dli.length)h+='<details class="dropped"><summary>Dropped: '+dli.length+' lead'+(dli.length===1?'':'s')+'</summary><p class="sub">Restore brings one back when its post is still in the results.</p>'+dli.map(dropHtml).join('')+'</details>';
  app.innerHTML=h}
function syncChecks(){var s=sel();
  app.querySelectorAll('[data-th]').forEach(function(e){var o=sameThread(e.dataset.th);e.hidden=!o.length;e.textContent=o.length?'Same thread as '+idsSaid(o)+', which you picked: one reply per thread is usually enough':''});
  app.querySelectorAll('input[data-id]').forEach(function(c){c.checked=s.has(c.dataset.id);c.closest('.item').classList.toggle('sel',c.checked)});
  app.querySelectorAll('input[data-all]').forEach(function(c){var ids=c.dataset.all.split(',').filter(Boolean),n=ids.filter(function(i){return s.has(i)}).length;c.checked=!!ids.length&&n===ids.length;c.indeterminate=n>0&&n<ids.length});
  app.querySelectorAll('[data-badge]').forEach(function(b){b.innerHTML=badge(b.dataset.badge)})}
var SETUP_ASK='Set up the free Llama AI on this computer?\n\nThis is a one-time download of up to about 7 GB: Ollama, the free program that runs Llama, and the Llama 3.1 model. On a typical home connection it takes 20 to 60 minutes.\n\nYou do not need to do anything: this tool downloads it, checks it, installs it just for you (no admin rights), starts it and tests it. Nothing opens and nothing is left running: Llama runs only while this tool needs it. This page says when Llama is ready.';
function llamaLine(){var l=S.desk.llama||{},p=S.desk.pull;
  if(p&&!p.done)return p.error?'<span class="note">Download stopped: '+esc(p.error)+'</span> <button data-a="llama-pull">Try again</button>':'<span class="note">'+esc(p.status||'Setting up Llama')+'… '+(p.pct!=null?p.pct+'%':'')+' (you can keep working; the replies can be filled in when it is done)</span>';
  if(l.status==='ready')return '<span class="note">ready on this computer</span>';
  if(l.status==='no-model')return '<span class="note">needs a one-time download (about 4.9 GB)</span> <button data-a="llama-pull">Download '+esc(l.model||'')+'</button>';
  if(l.status==='not-running')return '<span class="note">needs a one-time setup (free)</span> <button data-a="llama-pull" data-ask="setup">Set up Llama for me</button>'
  return '<span class="note">checking…</span>'}
function renderBar(){if(VIEW==='reply'){bar.hidden=true;return}
  var n=S.desk.selected.length,ai=S.desk.ai||'agent';bar.hidden=false;
  bar.innerHTML='<div class="in"><span class="count">'+n+' selected</span>'
    +'<div class="ai"><label><input type="radio" name="ai" value="llama"'+(ai==='llama'?' checked':'')+'> Llama 3.1 8B, free, on this computer'+(ai==='llama'?' — '+llamaLine():'')+'</label>'
    +(S.desk.noHost?'':'<label><input type="radio" name="ai" value="agent"'+(ai==='agent'?' checked':'')+'> My own AI agent (the one running Social Lead Finder)</label>')+'</div>'
    +'<div class="acts"><button data-start="manual"'+(n?'':' disabled')+'>Write the replies myself</button>'
    +'<button class="primary" data-start="ai"'+(n&&(ai==='agent'||(S.desk.llama||{}).status==='ready')?'':' disabled')+'>Fill in the replies with AI</button></div></div>';
  bar.querySelectorAll('input[name=ai]').forEach(function(r){r.onchange=function(){act({type:'ai',ai:r.value})}})}
function current(){var s=S.desk.selected;if(cur&&s.indexOf(cur)>=0)return cur;cur=S.desk.current&&s.indexOf(S.desk.current)>=0?S.desk.current:s[0]||null;return cur}
function noticeHtml(){var h='';if(S.desk.agentWaiting)h+='<div class="warn">'+(S.desk.agentLate?'Your AI agent has not sent the replies yet. If it stopped, ask it in its chat to fill in the replies on the reply desk; meanwhile you can write them yourself here. They still fill in by themselves if they come.':'Your AI agent is writing the replies. The reply boxes open when they are ready; the Search results and Leads in comments pages keep working meanwhile.')+'</div>';if(S.desk.drafting)h+='<div class="msg">'+esc(S.desk.drafting)+'</div>';return h+progressHtml()}
// the drafting's progress, under the notice: how far, the time passed and about how long is left
// (the AI agent sends all its replies at once, so its bar follows an estimate; Llama's counts replies)
function mmss(ms){var t=Math.max(0,Math.round(ms/1000));return Math.floor(t/60)+':'+('0'+t%60).slice(-2)}
function leftSaid(ms){return ms<60000?'less than a minute':'about '+Math.ceil(ms/60000)+' min'}
function progressHtml(){var p=S.desk.progress;if(!p||(p.by==='agent'&&S.desk.agentLate))return '';var now=Date.now()-skew,el=Math.max(0,now-p.startedAt),pct,left,txt;
  if(p.by==='llama'){var per=p.perMs||60000,cur=Math.min(per*0.95,Math.max(0,now-(p.itemStartedAt||now))),all=p.total*per,got=p.done*per+cur;pct=all?got/all:0;left=Math.max(0,all-got);txt=p.done+' of '+plural(p.total,'reply','replies')+' drafted'}
  else{var est=p.estimateMs||60000;pct=Math.min(0.95,el/est);left=est-el;txt='Drafting '+plural(p.total,'reply','replies')+' (they arrive together)'}
  var n=Math.round(pct*100);return '<div class="prog" role="progressbar" aria-label="Drafting the replies" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+n+'"><div style="width:'+n+'%"></div></div><p class="note">'+txt+' · '+mmss(el)+' passed · '+(left>0?leftSaid(left)+' left':'taking longer than estimated')+'</p>'}
// a reply the AI is still writing: its box stays grey and its buttons do nothing until the draft comes
function busy(id){var q=S.desk.items[id]||{},x=S.items[id]||{};if(!id||(q.drafts&&q.drafts.length)||q.failed||x.care||String(q.text||'').trim()||q.status!=='todo')return false;
  if(S.desk.agentWaiting)return !S.desk.agentLate&&(S.desk.agentIds||[]).indexOf(id)>=0;
  return S.desk.mode==='llama'&&!!S.desk.progress}
function renderReply(){var s=S.desk.selected,items=S.items;
  if(!s.length){app.innerHTML=nav()+'<h1>Reply desk</h1><p class="empty">Nothing selected yet. Tick posts in <a href="?t='+T+'&view=results">Search results</a> or comments in <a href="?t='+T+'&view=leads">Leads in comments</a>, then choose how to write the replies.</p>';return}
  var id=current(),x=items[id]||{},d=S.desk.items[id]||{text:'',drafts:[],status:'todo'};
  var done=s.filter(function(i){return st(i)==='posted'}).length;
  var h=nav()+'<h1>Reply desk</h1><p class="sub">'+done+' of '+s.length+' posted. '+(S.desk.mode==='llama'?'Llama fills in each reply as it goes. ':S.desk.mode==='agent'?'Drafts by your AI agent. ':'')+'Check and edit each reply, then press the button: the reply goes into the platform’s own reply box in another tab, and you post it there with the platform’s own button.</p>';
  h+='<div class="warn promo"><b>Answer, don’t advertise.</b> '+esc(PROMO_NOTE)+'</div>';
  h+='<div class="row"><button data-a="finish">I’m done: close the reply desk</button><span class="note">Tick more on the Search results or Leads in comments page (the links at the top) any time; they join this list.</span></div>';
  h+='<div id="notice">'+noticeHtml()+'</div>';
  h+='<div class="desk"><div class="list" id="list">'+s.map(function(i){var y=items[i]||{},q=S.desk.items[i]||{},k=q.status||'todo';var dk=k==='todo'&&q.drafts&&q.drafts.length?'ready':k;
    return '<button data-open="'+esc(i)+'" class="'+(i===id?'on':'')+'"><span class="meta"><span class="dot '+esc(dk)+'"></span>'+esc(LABELS[y.platform]||y.platform)+' · '+(y.kind==='comment'?'comment':'post')+'<span class="dr">'+(q.drafting||busy(i)?' · drafting…':'')+(sameThread(i).length?' · same thread':'')+'</span></span><span class="t">'+esc(clip(y.text,80))+'</span></button>'}).join('')+'</div>';
  h+='<div class="card" id="editor"></div></div>';
  app.innerHTML=h;var l=document.getElementById('list');if(l)l.dataset.sig=s.join();renderEditor(true)}
function renderEditor(force){var id=current(),x=S.items[id]||{},d=S.desk.items[id]||{text:'',drafts:[],status:'todo',flags:[]};var ed=document.getElementById('editor');if(!ed)return;
  var ta=document.getElementById('reply'),b=busy(id);
  if(!force&&ta&&ed.dataset.id===id&&ed.dataset.busy===String(b)){ if(!dirty&&document.activeElement!==ta&&d.text&&ta.value!==d.text){ta.value=d.text;count()} renderDraftButtons(d); return }
  ed.dataset.id=id;ed.dataset.busy=String(b);ed.classList.toggle('busy',b);dirty=false;var u=link(x.url),lbl=(ACTION[x.platform]||{})[x.kind]||'Reply';
  var h='<div class="meta"><span class="chip">'+esc(LABELS[x.platform]||x.platform)+'</span> '+(x.kind==='comment'?'Comment by '+esc(x.author||'someone')+' on a post':'Post'+(x.author?' by '+esc(x.author):''))+(x.group?' · '+esc(x.group):'')+(u?' · <a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">open it</a>':'')+'</div>';
  if(x.kind==='comment')h+='<div class="orig parent">'+esc(clip(x.parentText,400))+'</div>';
  if(x.care)h+='<div class="warn">'+esc(CARE_NOTE)+' No draft is written for it automatically.</div>';
  if(x.onSeller)h+='<div class="warn">'+esc(SELLER_NOTE)+'</div>';
  if(x.replied)h+='<div class="warn"><b>'+esc(repliedText(x.replied))+'.</b> Check your earlier reply there before writing another.</div>';
  var rt=repliedInThread(id),ot=sameThread(id);if(rt.length)h+='<div class="warn thread"><b>You already replied in this thread</b>: '+esc(idsSaid(rt))+'. A second reply in the same thread can look like spam: skip this one unless it answers something different.</div>';else if(ot.length)h+='<div class="note thread">Same thread as '+esc(idsSaid(ot))+', also on your list: one reply per thread is usually enough.</div>';
  if(x.platform==='tiktok'){var lt=lastOn('tiktok',id),ago=lt?Math.floor((Date.now()-lt)/60000):null;h+='<div class="note">'+esc(TIKTOK_NOTE)+(ago!==null&&ago<15?' <b>Your last TikTok reply went out '+(ago<1?'less than a minute':plural(ago,'minute'))+' ago.</b>':'')+'</div>'}
  h+='<div class="orig txt">'+esc(clip(x.text,2000))+'</div>';
  if(b)h+='<div class="note"><b>'+(S.desk.agentWaiting?'Your AI agent':'Llama')+' is writing this reply.</b> Its box opens when the draft is ready.</div>';
  h+='<div class="row drafts" id="drafts"></div><textarea id="reply"'+(b?' disabled placeholder="Being drafted…"':' placeholder="Write your reply…"')+'>'+esc(d.text||'')+'</textarea>';
  h+='<div class="row"><span class="note" id="count"></span><span class="flags" id="flags"></span></div>';
  var off=b?' disabled':'';h+='<div class="row"><button class="primary" id="send"'+off+'>'+esc(lbl)+'</button><button id="posted"'+off+'>Mark as posted ✓</button><button id="skip"'+off+'>Skip</button>'+(S.desk.mode==='llama'?'<button id="redraft">New Llama draft</button>':'')+'</div>';
  h+='<div class="note">The button puts the reply into '+esc(LABELS[x.platform]||'the platform')+'’s reply box (and copies it) in another tab of this window. You press '+esc(LABELS[x.platform]||'the platform')+'’s own button there, then come back here: once it shows on the page there, this desk marks it as posted by itself (or press <b>Mark as posted</b>).</div>';
  if(msg&&msg.id===id)h+='<div class="msg">'+msg.html+'</div>';
  ed.innerHTML=h;renderDraftButtons(d);count();
  var t=document.getElementById('reply');t.oninput=function(){dirty=true;count();clearTimeout(editTimer);editTimer=setTimeout(function(){api('action',{type:'edit',id:id,text:t.value}).then(function(){dirty=false})},600)};
  document.getElementById('send').onclick=function(){var text=t.value.trim();if(!text){alert('Write the reply first.');return}
    var rt2=repliedInThread(id);if(rt2.length&&!confirm('You already replied in this thread ('+idsSaid(rt2)+'). Put a second reply in the same thread anyway?'))return;
    if(navigator.clipboard)navigator.clipboard.writeText(text).catch(function(){});
    msg={id:id,html:'Opening '+esc(LABELS[x.platform]||'the platform')+'…'};renderEditor(true);
    api('action',{type:'send',id:id,text:text}).then(function(r){msg={id:id,html:r.error?esc(r.error):r.html||esc(r.message||'')};return poll(true)}).then(function(){renderEditor(true)})};
  document.getElementById('posted').onclick=function(){flush(id,t).then(function(){return act({type:'mark',id:id,status:'posted'})}).then(next)};
  document.getElementById('skip').onclick=function(){act({type:'mark',id:id,status:'skipped'}).then(next)};
  var rd=document.getElementById('redraft');if(rd)rd.onclick=function(){act({type:'redraft',id:id})}}
function lastOn(p,not){var t=0;S.desk.selected.forEach(function(i){var y=S.items[i]||{},q=S.desk.items[i]||{};if(i===not||y.platform!==p)return;var w=Date.parse(q.postedAt||q.sentAt||'')||0;if(w>t)t=w});return t}
function flush(id,t){clearTimeout(editTimer);return api('action',{type:'edit',id:id,text:t.value})}
function next(){var s=S.desk.selected,i=s.indexOf(cur);for(var k=1;k<=s.length;k++){var j=s[(i+k)%s.length];if(['posted','skipped'].indexOf(st(j))<0){open(j);return}}renderReply()}
function open(id){var t=document.getElementById('reply');var p=t&&cur?flush(cur,t):Promise.resolve();p.then(function(){cur=id;msg='';api('action',{type:'open',id:id});return poll(true)}).then(function(){renderReply()})}
function renderDraftButtons(d){var b=document.getElementById('drafts');if(!b)return;var t=document.getElementById('reply');
  b.innerHTML=(d.drafting?'<span class="note">Llama is writing a draft…</span>':'')+(d.failed?'<span class="note">Drafting failed: '+esc(d.failed)+'</span>':'')+(d.drafts||[]).map(function(x,k){return '<button data-d="'+k+'" class="'+(t&&t.value===x.text?'on':'')+'" title="'+esc(x.model||'')+'">'+esc(x.angle||('Draft '+(k+1)))+'</button>'}).join('');
  b.querySelectorAll('[data-d]').forEach(function(btn){btn.onclick=function(){var x=d.drafts[+btn.dataset.d];if(dirty&&t.value&&!confirm('Replace your edits with this draft?'))return;t.value=x.text;dirty=true;t.oninput()}});
  var f=document.getElementById('flags');if(f){var dr=(d.drafts||[]).filter(function(x){return t&&x.text===t.value})[0];f.innerHTML=dr&&dr.flags?dr.flags.map(function(z){return '<span>'+esc(z)+'</span>'}).join(''):''}}
function count(){var t=document.getElementById('reply'),c=document.getElementById('count');if(!t||!c)return;var w=t.value.trim()?t.value.trim().split(/\s+/).length:0;var x=S.items[current()]||{},lim={x:280,tiktok:150}[x.platform];c.textContent=w+' words · '+t.value.length+' characters'+(lim?' (limit '+lim+')':'')}
function wire(){
  app.onclick=function(e){var a=e.target.closest('[data-a]');if(a){e.preventDefault();if(a.dataset.ask&&!confirm(SETUP_ASK))return;act({type:a.dataset.a});return}
    var tj=e.target.closest('[data-tj]');if(tj){e.preventDefault();tj.disabled=true;api('action',{type:tj.dataset.tj,url:tj.dataset.url||''}).then(function(r){if(r&&r.error)alert(r.error);if(r&&r.html)tjMsg=r.html;return poll(true)}).then(function(){if(VIEW==='results'){buildResults();syncChecks()}});return}
    var rs=e.target.closest('[data-restore]');if(rs){e.preventDefault();rs.disabled=true;act({type:'restore',id:rs.dataset.restore});return}
    var f=e.target.closest('[data-fold]');if(f){app.querySelectorAll('details.post').forEach(function(d){d.open=f.dataset.fold==='1'});return}
    var o=e.target.closest('[data-open]');if(o){open(o.dataset.open)}};
  app.onchange=function(e){var c=e.target;if(c.dataset.id)act({type:'select',ids:[c.dataset.id],on:c.checked});else if(c.dataset.all)act({type:'select',ids:c.dataset.all.split(','),on:c.checked})};
  bar.onclick=function(e){var a=e.target.closest('[data-a]');if(a){e.preventDefault();if(a.dataset.ask&&!confirm(SETUP_ASK))return;act({type:a.dataset.a});return}
    var s=e.target.closest('[data-start]');if(!s)return;var mode=s.dataset.start==='manual'?'manual':(S.desk.ai||'agent');
    act({type:'start',mode:mode}).then(function(r){if(r&&r.ok)location.href='?t='+T+'&view=reply'})}}
function render(){if(VIEW==='reply'){if(!built){built=true;renderReply()}else{renderList();renderEditor(false)}}
  else{if(!built){built=true;VIEW==='leads'?buildLeads():buildResults()}syncChecks()}renderBar()}
function renderList(){var l=document.getElementById('list');if(!l||l.dataset.sig!==S.desk.selected.join()){renderReply();return}
  var nb=document.getElementById('notice'),nh=noticeHtml();if(nb&&nb.innerHTML!==nh)nb.innerHTML=nh;
  S.desk.selected.forEach(function(i){var q=S.desk.items[i]||{},k=q.status||'todo',dk=k==='todo'&&q.drafts&&q.drafts.length?'ready':k,b=l.querySelector('[data-open="'+i+'"] .dot');if(b)b.className='dot '+dk;var r=l.querySelector('[data-open="'+i+'"] .dr');if(r)r.textContent=(q.drafting||busy(i)?' · drafting…':'')+(sameThread(i).length?' · same thread':'')})}
function poll(once){return api('state').then(function(s){lost=0;var first=!S;S=s;if(s.now)skew=Date.now()-s.now;if(first)document.title={results:'Search Results',leads:'Leads in Comments',reply:'Reply Desk'}[VIEW]||'Reply Desk';
    if(first&&(S.desk.llama||{}).status==='unknown')api('action',{type:'llama-check'});render();if(S.closed){app.insertAdjacentHTML('afterbegin','<div class="warn">The reply desk is closed. You can close this window.</div>');bar.hidden=true;return}if(!once)setTimeout(poll,1500)})
  .catch(function(){if(once)return;if(++lost===3&&S&&!(S.desk&&S.desk.agentWaiting)){app.insertAdjacentHTML('afterbegin','<div class="warn">The reply desk has stopped. Your AI agent can open it again with: collect-browser.js report</div>');bar.hidden=true}setTimeout(poll,2000)})}
wire();poll();
</script></body></html>`.replace('__ACTION__', JSON.stringify(ACTION).replace(/</g, '\\u003c'));
