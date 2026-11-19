#!/usr/bin/env node
// social-lead-finder / review.js - everything a person looks at or decides:
//   node review.js [--min-score 4] [--all] [--fresh]   write leadfinder/review.html + review.csv
//   node review.js --serve [--port 4477]              same page on http://localhost, saving
//                                                      "Mark posted"/"Skip" straight to the queue
//   node review.js list [--top 20] [--platform reddit] [--status new] [--fresh] [--json]
//   node review.js set <id...> --status posted|skipped|new|drafted [--note "..."]
//   node review.js set --import leadfinder-status.json   (statuses exported from the static page)
// Local only: the server listens on 127.0.0.1 and nothing is ever posted anywhere.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const isMain = () => !!process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();
const DIR = path.resolve('leadfinder');
const QUEUE = path.join(DIR, 'questions.json');
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n');
export const STATUSES = ['new', 'drafted', 'posted', 'skipped'];
export const LABELS = { facebook: 'Facebook', quora: 'Quora', reddit: 'Reddit', linkedin: 'LinkedIn', x: 'X', instagram: 'Instagram', tiktok: 'TikTok' };
const platformName = (p) => ({ fb: 'facebook', twitter: 'x', ig: 'instagram' }[String(p).toLowerCase()] || String(p).toLowerCase());

const csvCell = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // keep spreadsheet apps from running formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(items) {
  const head = ['id', 'score', 'platform', 'kind', 'status', 'url', 'author', 'group', 'replies', 'posted_at', 'question', 'on_post', 'draft_1', 'draft_2', 'draft_3', 'reasons'];
  const rows = items.map((i) => [i.id, i.score, i.platform, i.kind || 'post', i.status, i.url, i.author, i.group, i.comments, i.postedAt, i.text, i.parentText,
    i.drafts?.[0]?.text, i.drafts?.[1]?.text, i.drafts?.[2]?.text, (i.reasons || []).join('; ')]);
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// JSON inside <script> must not be able to close the tag, so every "<" is escaped.
// (Line/paragraph separators are valid in JS strings since ES2019, so no other escaping is needed.)
export const safeJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

export function toHtml(items, meta) {
  const data = items.map((i) => ({
    id: i.id, score: i.score, platform: i.platform, kind: i.kind || 'post', status: i.status, url: /^https?:\/\//.test(i.url || '') ? i.url : null,
    author: i.author, group: i.group, comments: i.comments, postedAt: i.postedAt, text: i.text, parentText: i.parentText || null, parentAuthor: i.parentAuthor || null,
    reasons: i.reasons || [], drafts: (i.drafts || []).map((d) => ({ text: d.text, angle: d.angle, model: d.model, flags: d.flags || [] })),
  }));
  const plats = [...new Set(data.map((d) => d.platform))].filter((p) => LABELS[p]);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lead Reply Queue</title>
<style>
:root{--bg:#f6f5f2;--card:#fff;--ink:#1d1d1b;--muted:#6b6a65;--line:#e3e1db;--accent:#2f5d8a;--accent-ink:#fff;--ok:#2e7d4f;--warn:#a45a00;--chip:#eeece6;--facebook:#3b5b9a;--quora:#a82400;--reddit:#c43d00;--linkedin:#0a66c2;--x:#1d1d1b;--instagram:#b1306a;--tiktok:#0f7c78}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--card:#20201e;--ink:#ecebe6;--muted:#a3a29b;--line:#34332f;--accent:#7fb0e0;--accent-ink:#0d1b29;--ok:#6fcf97;--warn:#f2b45a;--chip:#2b2a27;--facebook:#8fa8dd;--quora:#f08a6c;--reddit:#ff8a5c;--linkedin:#70b5f9;--x:#ecebe6;--instagram:#f08ab8;--tiktok:#5fd4cf}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);padding:12px 16px}
.wrap{max-width:900px;margin:0 auto}h1{font-size:18px;margin:0 0 2px}.sub{color:var(--muted);font-size:13px}
.bar{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;align-items:center}
select,input,button,textarea{font:inherit;color:inherit}select,input{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:4px 8px}
button{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:5px 10px;cursor:pointer}button:hover{border-color:var(--accent)}
button.primary{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}
main{padding:16px}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:0 0 14px}
.card.done{opacity:.55}.meta{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;font-size:13px;color:var(--muted)}
.badge{font-weight:600;font-size:12px;padding:1px 8px;border-radius:99px;background:var(--chip)}
${Object.keys(LABELS).map((p) => `.p-${p}{color:var(--${p})}`).join('')}
.score{font-weight:700;color:var(--ink)}.q-text{white-space:pre-wrap;margin:10px 0;max-height:16em;overflow:auto}
.parent{font-size:13px;color:var(--muted);border-left:3px solid var(--line);padding:2px 10px;margin:10px 0 0;white-space:pre-wrap;max-height:6em;overflow:auto}
.reasons{display:flex;flex-wrap:wrap;gap:4px}.reasons span{font-size:12px;background:var(--chip);border-radius:4px;padding:0 6px}
.draft{border-top:1px dashed var(--line);margin-top:10px;padding-top:10px}.draft-h{display:flex;justify-content:space-between;gap:8px;font-size:13px;color:var(--muted);flex-wrap:wrap}
textarea{width:100%;min-height:7em;margin:6px 0;padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);resize:vertical}
.flag{color:var(--warn);font-size:12px}.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;align-items:center}.status{font-weight:600}.status.posted{color:var(--ok)}
.empty{color:var(--muted);text-align:center;padding:40px 0}a{color:var(--accent)}.note{font-size:12px;color:var(--muted)}
</style></head><body>
<header><div class="wrap"><h1>Lead Reply Queue</h1>
<div class="sub">Generated ${meta.generated.replace('T', ' ').slice(0, 16)} UTC · ${items.length} questions. Nothing is posted automatically: open the post, adapt a draft, post it yourself, then mark it.${meta.live ? ' Your marks are saved to the queue as you click.' : ''}</div>
<div class="bar"><label>Platform <select id="fPlat"><option value="">All</option>${plats.map((p) => `<option value="${p}">${LABELS[p]}</option>`).join('')}</select></label>
<label>Min score <input id="fScore" type="number" value="${Number(meta.minScore) || 0}" style="width:5em"></label>
<label><input id="fDone" type="checkbox"> Show posted/skipped</label>
<span style="flex:1"></span><span id="saveMsg" class="note"></span><button id="exp" class="${meta.live ? '' : 'primary'}">${meta.live ? 'Export status (backup)' : 'Export status'}</button></div></div></header>
<main><div class="wrap" id="list"></div></main>
<script>
const DATA=${safeJson(data)};
const KEY='leadfinder-status-v1';const LIVE=${meta.live ? 'true' : 'false'};const LABELS=${safeJson(LABELS)};
const $=id=>document.getElementById(id);const fPlat=$('fPlat'),fScore=$('fScore'),fDone=$('fDone');
let st={};try{st=JSON.parse(localStorage.getItem(KEY)||'{}')}catch(e){}
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(st))}catch(e){}};
const el=(t,c,txt)=>{const e=document.createElement(t);if(c)e.className=c;if(txt!=null)e.textContent=txt;return e};
const ago=s=>{if(!s)return'';const d=(Date.now()-Date.parse(s))/864e5;return d<1?Math.max(1,Math.round(d*24))+'h ago':Math.round(d)+'d ago'};
const fit=t=>{t.style.height='auto';t.style.height=(t.scrollHeight+4)+'px'};
const statusOf=i=>(st[i.id]&&st[i.id].status)||i.status;
async function push(i,e){if(!LIVE)return;const m=$('saveMsg');try{const r=await fetch('/api/status',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:i.id,status:e.status,at:e.at,finalText:e.finalText})});
  if(!r.ok)throw new Error(await r.text());m.textContent='Saved '+new Date().toLocaleTimeString()}catch(err){m.textContent='Not saved ('+err.message+'). Use Export status.'}}
function render(){
  const plat=fPlat.value,min=Number(fScore.value||0),showDone=fDone.checked;const list=$('list');list.textContent='';
  const rows=DATA.filter(i=>(!plat||i.platform===plat)&&i.score>=min&&(showDone||!['posted','skipped'].includes(statusOf(i))));
  if(!rows.length){list.append(el('div','empty','Nothing to review with these filters.'));return}
  for(const i of rows){
    const s=statusOf(i);const c=el('article','card'+(['posted','skipped'].includes(s)?' done':''));
    const m=el('div','meta');m.append(el('span','badge p-'+i.platform,(LABELS[i.platform]||i.platform)+(i.kind==='comment'?' comment':'')),el('span','score','Score '+i.score));
    if(i.group)m.append(el('span',null,i.group));if(i.author)m.append(el('span',null,'by '+i.author));
    if(i.comments!=null)m.append(el('span',null,i.comments+(i.platform==='quora'?(i.comments===1?' answer':' answers'):(i.comments===1?' reply':' replies'))));if(i.postedAt)m.append(el('span',null,ago(i.postedAt)));
    m.append(el('span','status '+s,s));c.append(m);
    if(i.kind==='comment'&&i.parentText)c.append(el('div','parent','On '+(i.parentAuthor?'@'+i.parentAuthor+"'s":'the')+' post: '+i.parentText));
    c.append(el('div','q-text',i.text));
    const r=el('div','reasons');(i.reasons||[]).forEach(x=>r.append(el('span',null,x)));c.append(r);
    const saved=st[i.id]||{};
    if(!i.drafts.length)c.append(el('p','sub','No drafts yet. Ask your agent for drafts, or write your own reply.'));
    i.drafts.forEach((d,k)=>{const w=el('div','draft');const h=el('div','draft-h');h.append(el('span',null,'Draft '+(k+1)+' · '+(d.angle||'')+' · '+(d.model||'')));
      const cnt=el('span');h.append(cnt);const ta=el('textarea');ta.value=(saved.edits&&saved.edits[k])||d.text;ta.rows=5;
      const upd=()=>{const v=ta.value.trim();cnt.textContent=v.split(/\\s+/).filter(Boolean).length+' words · '+v.length+' chars'};upd();
      ta.oninput=()=>{upd();fit(ta);st[i.id]=st[i.id]||{};st[i.id].edits=st[i.id].edits||{};st[i.id].edits[k]=ta.value;save()};
      w.append(h,ta);(d.flags||[]).forEach(f=>w.append(el('div','flag','⚠ '+f)));
      const b=el('button',null,'Copy draft '+(k+1));b.onclick=async()=>{try{await navigator.clipboard.writeText(ta.value)}catch(e){ta.select();document.execCommand('copy')}
        st[i.id]=Object.assign(st[i.id]||{},{copied:k});save();b.textContent='Copied';setTimeout(()=>b.textContent='Copy draft '+(k+1),1500)};w.append(b);c.append(w)});
    const a=el('div','actions');
    if(i.url){const o=el('a',null,i.kind==='comment'?'Open post ↗ (reply to '+(i.author||'the comment')+')':'Open post ↗');o.href=i.url;o.target='_blank';o.rel='noopener noreferrer';a.append(o)}
    const base=i.status==='posted'||i.status==='skipped'?(i.drafts.length?'drafted':'new'):i.status;
    const mk=(lab,val)=>{const b=el('button',null,lab);b.onclick=()=>{const e=st[i.id]||{};e.status=val;e.at=new Date().toISOString();
      if(val==='posted'){const k=e.copied!=null?e.copied:0;e.finalText=(e.edits&&e.edits[k])||(i.drafts[k]&&i.drafts[k].text)||''}st[i.id]=e;save();push(i,e);render()};return b};
    a.append(mk('Mark posted','posted'),mk('Skip','skipped'));if(['posted','skipped'].includes(s))a.append(mk('Undo',base));
    c.append(a);list.append(c);c.querySelectorAll('textarea').forEach(fit)}}
$('exp').onclick=()=>{const out={exported:new Date().toISOString(),statuses:{}};
  for(const[id,v]of Object.entries(st))if(v.status)out.statuses[id]={status:v.status,at:v.at,finalText:v.finalText};
  const u=URL.createObjectURL(new Blob([JSON.stringify(out,null,2)],{type:'application/json'}));const l=el('a');l.href=u;l.download='leadfinder-status.json';document.body.append(l);l.click();l.remove()};
[fPlat,fScore,fDone].forEach(x=>x.oninput=render);render();
</script></body></html>
`;
}

/** Applies {id: {status, note, finalText, at}} to the queue. Validates everything before changing anything. */
export function applyStatuses(queue, updates) {
  for (const u of Object.values(updates)) if (u?.status && !STATUSES.includes(u.status)) throw new Error(`Bad status ${u.status}`);
  let n = 0;
  for (const it of queue.items) {
    const u = updates[it.id];
    if (!u) continue;
    if (u.status) it.status = u.status;
    if (typeof u.note === 'string' && u.note) it.note = u.note.slice(0, 500);
    if (typeof u.finalText === 'string' && u.finalText) it.finalText = u.finalText.slice(0, 5000);
    if (u.status === 'posted') it.postedByHumanAt = typeof u.at === 'string' ? u.at.slice(0, 40) : new Date().toISOString();
    n++;
  }
  return n;
}

function loadQueue() {
  const q = readJson(QUEUE, null);
  if (!q) throw new Error('No queue yet: run `rank.js ingest` first.');
  return q;
}

function selectItems(q, cfg, opts) {
  const minScore = Number(opts['min-score'] ?? cfg.minScore ?? 4);
  const since = opts.fresh && q.sweep?.startedAt;
  return q.items.filter((i) => (opts.all || (i.score >= minScore && !i.excluded)) && (!since || (i.firstSeen || '') >= since)
    && (!opts.platform || i.platform === platformName(opts.platform)) && (!opts.status || i.status === opts.status));
}

function build(opts) {
  const q = loadQueue();
  const cfg = readJson(path.join(DIR, 'config.json'), {});
  const items = selectItems(q, cfg, opts);
  const meta = { generated: new Date().toISOString(), minScore: Number(opts['min-score'] ?? cfg.minScore ?? 4) };
  fs.writeFileSync(path.join(DIR, 'review.html'), toHtml(items, meta));
  fs.writeFileSync(path.join(DIR, 'review.csv'), '﻿' + toCsv(items));
  return { items, meta, cfg };
}

function list(opts) {
  const q = loadQueue();
  const items = selectItems(q, readJson(path.join(DIR, 'config.json'), {}), opts).slice(0, Number(opts.top || 20));
  if (opts.json) return console.log(JSON.stringify(items, null, 2));
  if (!items.length) return console.log('No questions match these filters.');
  const age = (s) => { if (!s) return '?'; const d = (Date.now() - Date.parse(s)) / 864e5; return d < 1 ? `${Math.max(1, Math.round(d * 24))}h` : `${Math.round(d)}d`; };
  console.log('score  platform   replies  age   status   id             question');
  for (const i of items) {
    const t = `${i.kind === 'comment' ? '[comment] ' : ''}${i.text.replace(/\s+/g, ' ')}`.slice(0, 70);
    console.log(`${String(i.score).padStart(5)}  ${i.platform.padEnd(9)}  ${String(i.comments ?? '?').padStart(7)}  ${age(i.postedAt).padEnd(4)}  ${i.status.padEnd(7)}  ${i.id.padEnd(13)}  ${t}`);
  }
}

function setStatus(ids, opts) {
  const q = loadQueue();
  const updates = {};
  if (opts.import) {
    const data = readJson(path.resolve(opts.import), null);
    if (!data) throw new Error(`Cannot read ${opts.import}`);
    Object.assign(updates, data.statuses || data);
  }
  for (const id of ids) updates[id] = { status: opts.status, note: opts.note };
  const n = applyStatuses(q, updates);
  writeJson(QUEUE, q);
  console.log(`Updated ${n} item(s).`);
}

/** Local review server: GET / serves the page, POST /api/status records a mark. */
export function serve(opts, onListen) {
  const port = Number(opts.port ?? 4477);
  const server = http.createServer((req, res) => {
    const addr = server.address();
    const hosts = [`127.0.0.1:${addr.port}`, `localhost:${addr.port}`];
    const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };
    if (!hosts.includes(req.headers.host)) return send(403, 'text/plain', 'Forbidden'); // blocks DNS-rebinding pages
    if (req.method === 'GET' && /^\/(\?.*)?$/.test(req.url)) {
      const { items, meta } = build(opts);
      return send(200, 'text/html; charset=utf-8', toHtml(items, { ...meta, live: true }));
    }
    if (req.method === 'POST' && req.url === '/api/status') {
      if (req.headers.origin && !hosts.map((h) => `http://${h}`).includes(req.headers.origin)) return send(403, 'text/plain', 'Forbidden origin');
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return send(415, 'text/plain', 'JSON only');
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 100000) req.destroy(); });
      req.on('end', () => {
        try {
          const u = JSON.parse(body);
          const q = loadQueue();
          if (typeof u.id !== 'string' || !q.items.some((i) => i.id === u.id)) return send(404, 'text/plain', 'Unknown id');
          applyStatuses(q, { [u.id]: { status: u.status, finalText: u.finalText, at: u.at } });
          writeJson(QUEUE, q);
          console.log(`  ${u.id}: ${u.status}`);
          send(200, 'application/json', '{"ok":true}');
        } catch (e) { send(400, 'text/plain', e.message); }
      });
      return;
    }
    send(404, 'text/plain', 'Not found');
  });
  server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is busy: use --port <another>` : e.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Review queue: http://localhost:${server.address().port}  (marks are saved to ${QUEUE}; Ctrl+C to stop)`);
    onListen?.(server);
  });
  return server;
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
  const cmd = pos.shift();
  if (cmd === 'list') return list(opts);
  if (cmd === 'set') return setStatus(pos, opts);
  if (cmd) { console.error(`Unknown command ${cmd}. Use: review.js [--serve] | list | set`); process.exitCode = 2; return; }
  const { items } = build(opts);
  const drafted = items.filter((i) => i.drafts?.length).length;
  console.log(`Wrote ${path.join(DIR, 'review.html')} and review.csv: ${items.length} questions, ${drafted} with drafts.`);
  if (opts.serve) serve(opts);
  else console.log('Statuses: run `review.js --serve` to save marks directly, or import an exported file with `review.js set --import <file>`.');
}

if (isMain()) {
  try { main(); } catch (e) { console.error(`Error: ${e.message}`); process.exit(1); }
}
