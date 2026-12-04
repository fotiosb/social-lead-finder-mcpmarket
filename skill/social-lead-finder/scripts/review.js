#!/usr/bin/env node
// social-lead-finder / review.js - everything a person looks at or decides:
//   node review.js [--min-score 4] [--all] [--fresh]   write leadfinder/review.html + review.csv
//   node review.js --serve [--port 4477]              same page on http://localhost, saving
//                                                      "Mark posted"/"Skip" straight to the queue
//   node review.js list [--top 20] [--platform reddit] [--status new] [--fresh] [--json]
//   node review.js set <id...> --status posted|skipped|new|drafted|off-topic [--note "..."]
//                                     (off-topic: not about the business; hidden everywhere and never re-added)
//   node review.js set --import leadfinder-status.json   (statuses exported from the static page)
// Local only: the server listens on 127.0.0.1 and nothing is ever posted anywhere.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normaliseUrl, offTopicKey, collectRecords, normaliseRecord, onTopic, topicTerms, postAsks, needsCare, looksLikeHowTo, nobodyAsks } from './rank.js';
import { keyOf } from './llama-coach.js';

const isMain = () => !!process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();
const DIR = path.resolve('leadfinder');
const QUEUE = path.join(DIR, 'questions.json');
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n');
export const STATUSES = ['new', 'drafted', 'posted', 'skipped', 'off-topic'];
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

// ------------------------------------------------------- search results ----
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const httpUrl = (u) => (typeof u === 'string' && /^https?:\/\/[^\s"'<>]+$/i.test(u) ? u : null);

/**
 * The page of one search's results, before ranking: every post found, grouped by platform, each
 * with a link that opens the post. `found` is {platform: [items]}; `meta` {generated, lines, title}.
 * Static HTML; every scraped value is escaped and only http(s) links become links.
 */
/**
 * A date as YYYY-MM-DD: an ISO date, or epoch seconds or milliseconds (TikTok gives "1793720520"),
 * as a number or a string; '' when there is none. Other text ("3 days ago") is shown as it is.
 */
export function dateOf(s) {
  if (s === null || s === undefined || s === '') return '';
  const str = String(s).trim();
  if (/^\d{9,13}$/.test(str)) { const n = Number(str); return new Date(n < 1e12 ? n * 1000 : n).toISOString().slice(0, 10); }
  const t = Date.parse(str);
  return Number.isNaN(t) ? str.slice(0, 30) : new Date(t).toISOString().slice(0, 10);
}

/**
 * The search's own report lines, grouped: [{title, items: [{head, text, notes}]}], one group per
 * round ("Round 2: Facebook: ..." goes under "Round 2"), each line split into its platform, what
 * it found and the notes after it ("5 off-topic left out").
 */
export function reportGroups(lines = []) {
  const groups = [];
  for (const raw of lines || []) {
    const m = String(raw).match(/^Round (\d+):\s*(.*)$/s);
    const title = m ? `Round ${m[1]}` : 'Round 1';
    const line = m ? m[2] : String(raw);
    let g = groups.find((x) => x.title === title);
    if (!g) { g = { title, items: [] }; groups.push(g); }
    const h = line.match(/^([^:]{1,40}):\s*(.*)$/s);
    const [first, ...notes] = (h ? h[2] : line).split(/;\s+/);
    // "TikTok: comments read on ..." reads as its own bullet: "TikTok comments: read on ..."
    const cm = h && first.match(/^comments (read .*)$/s);
    g.items.push({ head: h ? (cm ? `${h[1]} comments` : h[1]) : '', text: cm ? cm[1] : first, notes });
  }
  if (groups.length === 1 && groups[0].title === 'Round 1') groups[0].title = '';
  return groups;
}
/** The grouped report as HTML lists (bullets per platform, notes as sub-bullets). */
export function reportHtml(lines = []) {
  return reportGroups(lines).map((g) => `${g.title ? `<p class="rt"><b>${escHtml(g.title)}</b></p>` : ''}<ul class="rl">${g.items.map((it) => `<li>${it.head ? `<b>${escHtml(it.head)}:</b> ` : ''}${escHtml(it.text)}${it.notes.length ? `<ul>${it.notes.map((n) => `<li>${escHtml(n)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</ul>`).join('');
}

export function resultsHtml(found, meta = {}) {
  const groups = Object.entries(found).filter(([, items]) => items?.length);
  const total = groups.reduce((n, [, items]) => n + items.length, 0);
  const when = dateOf;
  const card = (p, it) => {
    const url = httpUrl(it.url);
    const text = String(it.text || '').replace(/\s+/g, ' ').trim() || '(no text)';
    const short = text.length > 320 ? `${text.slice(0, 320)}…` : text;
    const replies = typeof it.comments === 'number' ? `${it.comments} ${p === 'quora' ? (it.comments === 1 ? 'answer' : 'answers') : (it.comments === 1 ? 'reply' : 'replies')}` : '';
    const bits = [it.replied ? repliedLabel(it.replied).toUpperCase() : '', replies, typeof it.views === 'number' ? `${it.views.toLocaleString('en')} views` : '', when(it.postedAt), it.author ? `by ${it.author}` : '', it.group || '', it.foundVia ? `keyword: ${it.foundVia}` : '']
      .filter(Boolean).map((b) => `<span>${escHtml(b)}</span>`).join('');
    return `<li class="item" data-p="${escHtml(p)}" data-t="${escHtml(text.toLowerCase())}">${url ? `<a href="${escHtml(url)}" target="_blank" rel="noopener noreferrer">${escHtml(short)}</a>` : `<span>${escHtml(short)}</span>`}`
      + `<div class="meta">${bits}${url ? `<span class="host">${escHtml(new URL(url).hostname.replace(/^www\./, ''))}</span>` : ''}</div></li>`;
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Search Results</title>
<style>
:root{--bg:#f6f5f2;--card:#fff;--ink:#1d1d1b;--muted:#6b6a65;--line:#e3e1db;--accent:#2f5d8a;--chip:#eeece6}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--card:#20201e;--ink:#ecebe6;--muted:#a3a29b;--line:#34332f;--accent:#7fb0e0;--chip:#2b2a27}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.wrap{max-width:860px;margin:0 auto;padding:20px 16px 60px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:26px 0 8px}
.sub{color:var(--muted);font-size:13px;margin:0 0 4px}.lines{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin:14px 0}
.lines p{margin:2px 0;font-size:14px}.muted{color:var(--muted)}.lines ul.rl{margin:2px 0 8px;padding-left:20px;list-style:disc;font-size:14px}.lines ul.rl ul{list-style:circle;padding-left:18px;color:var(--muted);font-size:13px}.lines .rt{margin-top:8px}.bar{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
input,select{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:5px 9px}input{flex:1;min-width:180px}
ul{list-style:none;margin:0;padding:0}.item{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin:0 0 8px}
.item a{color:var(--accent);text-decoration:none;font-weight:500}.item a:hover{text-decoration:underline}
.meta{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;color:var(--muted);margin-top:4px}.host{margin-left:auto}
.empty{color:var(--muted);padding:30px 0;text-align:center}[hidden]{display:none!important}
.dropped{margin:30px 0 0;opacity:.8}.dropped summary{cursor:pointer;font-weight:600}
</style></head><body><div class="wrap">
<h1>${escHtml(meta.title || 'Search results')}</h1>
<p class="sub">${escHtml(String(meta.generated || new Date().toISOString()).replace('T', ' ').slice(0, 16))} UTC · ${total} post${total === 1 ? '' : 's'} found, off-topic ones already dropped. Click a post to open it in a new tab. Nothing is posted automatically.</p>
<p class="sub">These are the raw finds, before ranking. Your AI agent ranks them next and drafts replies for the best ones.</p>
${groupsFoundHtml(meta.groupsFound)}
${meta.lines?.length ? `<div class="lines"><p><b>What the search found${meta.review === 'agent' ? `, before ${meta.checkedBy === 'llama' ? "Llama's" : "your AI agent's"} check` : ''}:</b></p>${reportHtml(meta.lines)}${meta.dropped ? `<p><b>Shown here:</b> ${meta.shown} post${meta.shown === 1 ? '' : 's'}; ${meta.checkedBy === 'llama' ? 'Llama' : 'your AI agent'} dropped ${meta.dropped} that were not really about your business.</p>` : ''}</div>` : ''}
${total ? `<div class="bar"><input id="q" type="search" placeholder="Filter by words…" aria-label="Filter by words"><select id="p" aria-label="Platform"><option value="">All platforms</option>${groups.map(([p]) => `<option value="${escHtml(p)}">${escHtml(LABELS[p] || p)}</option>`).join('')}</select></div>` : ''}
${meta.goal ? `<p class="sub"><b>${escHtml(meta.goal)}</b></p>` : ''}
${groups.map(([p, items]) => `<section data-p="${escHtml(p)}"><h2>${escHtml(LABELS[p] || p)} · ${items.length}</h2><ul>${items.map((it) => card(p, it)).join('')}</ul></section>`).join('\n')}
${leftOutHtml(meta.droppedItems || [], meta.checkedBy, card)}
<p class="empty" id="none"${total ? ' hidden' : ''}>${total ? 'No post matches the filter.' : 'Nothing was found this time.'}</p>
</div><script>
const q=document.getElementById('q'),p=document.getElementById('p');
function f(){if(!q)return;const w=q.value.trim().toLowerCase(),pl=p.value;let n=0;
for(const li of document.querySelectorAll('.item')){const ok=(!pl||li.dataset.p===pl)&&(!w||li.dataset.t.includes(w));li.hidden=!ok;n+=ok}
for(const s of document.querySelectorAll('section')){s.hidden=![...s.querySelectorAll('.item')].some((li)=>!li.hidden)}
document.getElementById('none').hidden=n>0}
if(q){q.addEventListener('input',f);p.addEventListener('change',f)}
</script></body></html>
`;
}

/**
 * The results page's "Left out" list: other sellers' posts (adverts; the people asking in their
 * comments stay leads) apart from the posts that were not real leads, each by platform.
 */
export function leftOutHtml(items = [], checkedBy = 'agent', card = (p, it) => `<li>${escHtml(it.text || '')}</li>`) {
  if (!items.length) return '';
  const byP = (list) => Object.entries(list.reduce((o, it) => ({ ...o, [it.platform]: [...(o[it.platform] || []), it] }), {}));
  const sellers = items.filter((it) => it.why === 'seller'); const rest = items.filter((it) => it.why !== 'seller');
  const s = (n) => `${n} other seller${n === 1 ? "'s post" : "s' posts"}`;
  const head = `Left out: ${items.length} post${items.length === 1 ? '' : 's'} (${byP(items).map(([p, l]) => `${LABELS[p] || p} ${l.length}`).join(', ')})${sellers.length ? `: ${s(sellers.length)}${rest.length ? `, ${rest.length} not real leads` : ''}` : ''}`;
  const who = checkedBy === 'llama' ? 'Llama' : 'your AI agent';
  const part = (title, list) => (list.length ? `${sellers.length && rest.length ? `<h2>${escHtml(title)} · ${list.length}</h2>` : ''}${byP(list).map(([p, l]) => `<h3>${escHtml(LABELS[p] || p)} · ${l.length} dropped</h3><ul>${l.map((it) => card(p, it)).join('')}</ul>`).join('')}` : '');
  return `<details class="dropped"><summary>${escHtml(head)}</summary><p class="sub">${sellers.length ? `${escHtml(s(sellers.length))} (adverts): the people asking in their comments are kept as leads. ` : ''}${rest.length ? `${rest.length} dropped by ${who} as not real leads for what you promote (off-topic or too far away), or not naming your area when you asked for posts from there only. ` : ''}Shown here so you can see what was left out.</p>${part("Other sellers' posts", sellers)}${part('Not real leads', rest)}</details>`;
}

// ------------------------------------------------------------ a search run ----
// leadfinder/last-run.json: what the last search found, with short ids the AI agent uses to drop
// off-topic items (p1.. posts, c1.. comment leads) before the pages are shown.
const here = () => path.resolve('leadfinder'); // resolved when used, from the folder the script runs in
export const RUN_FILE = () => path.join(here(), 'last-run.json');
export const OFF_TOPIC_FILE = () => path.join(here(), 'off-topic.json');
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== '').map((k) => [k, o[k]]));

/** Builds the run record from the search loop's result ({found, leads, lines}). */
const COUNTRIES = { uk: ['UK', 'United Kingdom', 'Britain', 'England', 'Scotland', 'Wales', 'Northern Ireland'], us: ['USA', 'United States', 'America'] };
COUNTRIES['united kingdom'] = COUNTRIES.uk; COUNTRIES.usa = COUNTRIES.us; COUNTRIES['united states'] = COUNTRIES.us;
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words that name an area: "Leeds, UK" -> Leeds, UK, United Kingdom, Britain, England, ... */
export function areaTerms(place) {
  const parts = String(place || '').split(/[,;/]/).map((s) => s.trim()).filter((s) => s.length >= 2);
  return [...new Set(parts.flatMap((p) => [p, ...(COUNTRIES[p.toLowerCase()] || [])]))];
}

/** True when the text names the area (short codes such as "UK" only in capitals). */
export function namesArea(text, place) {
  const t = String(text || '');
  return areaTerms(place).some((term) => (term.length <= 3 && term === term.toUpperCase()
    ? new RegExp(`\\b${reEsc(term)}\\b`).test(t) : new RegExp(`\\b${reEsc(term)}\\b`, 'i').test(t)));
}

/**
 * Marks the posts and leads that name the run's area (`local`). In "only my area" mode, posts that
 * do not (and none of whose leads do) are left out, with the leads on them, as `why: 'area'`.
 */
function applyArea(area, posts, leads) {
  if (!area?.place) return { posts, leads, outPosts: [], outLeads: [] };
  for (const p of posts) if (namesArea(`${p.text || ''} ${p.group || ''}`, area.place)) p.local = true;
  for (const l of leads) if (namesArea(l.text, area.place) || posts.find((p) => p.id === l.postId)?.local) l.local = true;
  if (area.mode !== 'only') return { posts, leads, outPosts: [], outLeads: [] };
  const keep = (p) => p.local || leads.some((l) => l.postId === p.id && l.local);
  const outPosts = posts.filter((p) => !keep(p)).map((p) => ({ ...p, why: 'area' }));
  const out = new Set(outPosts.map((p) => p.id));
  const outLeads = leads.filter((l) => out.has(l.postId) || !l.local).map((l) => ({ ...l, why: 'area' }));
  const outL = new Set(outLeads.map((l) => l.id));
  return { posts: posts.filter((p) => !out.has(p.id)), leads: leads.filter((l) => !outL.has(l.id)), outPosts, outLeads };
}

/**
 * A post whose comments were to be read but were not (the time ran out, or the round's share of
 * comment pages was used up): marked, so the next round reads them, even when the post itself was
 * dropped as another seller's (its buyers may be in the comments).
 */
/** A post or comment with words about self-harm: marked for the reply desk (see needsCare). */
const careMark = (text) => (needsCare(text) ? { care: true } : {});
// a how-to, tip or news post (a group admin's "Try these 6 fixes!"): nobody asks in it, so it is no lead itself
// an advert or a shop's post (a price, WhatsApp, "best price", a video that sells): nobody asks in it either
const howToMark = (text, platform) => (looksLikeHowTo(text, platform) ? { howTo: true } : nobodyAsks(text, platform) ? { ad: true } : {});
const unreadMark = (result, it) => (result.withComments && it.comments !== 0 && !(result.commentsDone || []).includes(it.url) ? { commentsUnread: true } : {});
/** The posts of a run whose comments are still to be read, the dropped sellers' posts included. */
export const unreadComments = (run) => [...(run?.posts || []), ...(run?.droppedItems?.posts || []).filter((p) => p.why === 'seller')].filter((p) => p.commentsUnread);
const commentKey = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 400);

export function makeRun(result = {}, { review = 'none', title = 'Search results', goal = null, area = null } = {}) {
  const { found = {}, leads = [], lines = [], commentsRead = 0, commentsFound = 0, groupsFound = [] } = result;
  const posts = []; const idOf = new Map();
  for (const [platform, items] of Object.entries(found)) {
    for (const it of items || []) {
      const id = `p${posts.length + 1}`;
      idOf.set(it.url, id);
      posts.push({ id, platform, ...pick(it, POST_KEYS), ...(postAsks(it.text, platform) ? { asks: true } : {}), ...howToMark(it.text, platform), ...unreadMark(result, it), ...careMark(it.text) });
    }
  }
  const outLeads = leads.map((l, i) => ({ id: `c${i + 1}`, postId: idOf.get(l.post.url) || null, platform: l.platform,
    ...pick(l.comment, LEAD_KEYS), ...careMark(l.comment?.text) })).filter((l) => l.postId);
  const a = applyArea(area, posts, outLeads);
  return { at: new Date().toISOString(), title, review, reviewed: review !== 'agent', lines, commentsRead, commentsFound, posts: a.posts, leads: a.leads,
    dropped: { posts: a.outPosts.map((p) => p.id), leads: a.outLeads.map((l) => l.id) }, droppedItems: { posts: a.outPosts, leads: a.outLeads },
    ...(area?.place ? { area } : {}), ...(goal?.target ? { goal: { rounds: 1, startedAt: new Date().toISOString(), ...goal } } : {}),
    ...(result.searched ? { searched: result.searched } : {}),
    ...(groupsFound?.length ? { groupsFound: groupsFound.map((g) => ({ ...pick(g, ['url', 'name', 'meta', 'join']), searched: groupSearches(result.jobs, g.url) })) } : {}) };
}
/** How many of a group's searches (its feed and its keyword searches) were done, with its page showing. */
const groupSearches = (jobs = [], url) => (jobs || []).filter((j) => j.group === url && !j.hidden).length;
/** The new groups' search counts after another round. */
export const groupsSearched = (groups = [], jobs = []) => groups.map((g) => ({ ...g, searched: (g.searched || 0) + groupSearches(jobs, g.url) }));

/** The new public Facebook groups the search found and searched (with what joining gave), as HTML. */
export const GROUPS_NOTE = 'Found with Facebook\'s own group search when this search started, and searched in turn with your other groups: each shows how many of its searches were done so far, and the rest come in the next rounds or the next search. A few whose names are clearly about your subject were joined for you, if you chose that on the form (a few minutes apart, a few per search). A group that asks questions before joining is left for you: open it, answer and press Join yourself if you like; it is public, so it is searched anyway. To reply in a group you must be a member. They stay in the groups list of the form for next time; take out the ones you don\'t want there.';
/** "New Facebook groups found this time (20; 9 searched so far, the rest in the next rounds or the next search)". */
export function groupsHead(groups = []) {
  const n = groups.length; const known = groups.some((g) => typeof g.searched === 'number'); const s = groups.filter((g) => g.searched > 0).length;
  return `New Facebook groups found this time (${n}${known ? `; ${s} searched so far${s < n ? ', the rest in the next rounds or the next search' : ''}` : ''})`;
}
/** One group's line: how many of its searches were done. */
export const JOIN_LABEL = { joined: 'joined for you', requested: 'asked to join for you (an admin approves)', member: 'you are a member', questions: 'asks questions before you can join: join it yourself if you like', 'joined-by-you': 'joined by you', unknown: 'Join was pressed for you, but it may not have worked: check it' };
export const groupSearchedLabel = (g) => [g?.join && JOIN_LABEL[g.join] ? JOIN_LABEL[g.join] : '', typeof g?.searched !== 'number' ? '' : g.searched ? `searched (${g.searched} search${g.searched === 1 ? '' : 'es'})` : 'not searched yet'].filter(Boolean).join(' · ');
export function groupsFoundHtml(groups = []) {
  if (!groups?.length) return '';
  return `<div class="lines gfound"><p><b>${escHtml(groupsHead(groups))}:</b></p><ul class="rl">${groups.map((g) => { const u = httpUrl(g.url);
    return `<li>${u ? `<a href="${escHtml(u)}" target="_blank" rel="noopener noreferrer">${escHtml(g.name || u)}</a>` : escHtml(g.name || '')}${g.meta ? ` <span class="muted">${escHtml(g.meta)}</span>` : ''}${groupSearchedLabel(g) ? ` <span class="muted">· ${escHtml(groupSearchedLabel(g))}</span>` : ''}</li>`; }).join('')}</ul><p class="sub">${escHtml(GROUPS_NOTE)}</p></div>`;
}

const POST_KEYS = ['url', 'text', 'comments', 'views', 'postedAt', 'author', 'group', 'foundVia', 'anyDate', 'bodyRead'];
const LEAD_KEYS = ['url', 'text', 'author', 'postedAt', 'comments', 'score', 'reasons'];
const highest = (ids, letter) => Math.max(0, ...ids.filter((id) => String(id).startsWith(letter)).map((id) => Number(String(id).slice(1)) || 0));

/**
 * Adds one more round of the search (the lead goal) to the run: new posts and leads get the next
 * ids (p32, c4, ...), never reused even when earlier ones were dropped.
 */
export function mergeRound(run, result, round) {
  let n = highest([...run.posts.map((p) => p.id), ...(run.dropped?.posts || [])], 'p');
  let m = highest([...run.leads.map((l) => l.id), ...(run.dropped?.leads || [])], 'c');
  const posts = []; const idOf = new Map();
  for (const [platform, items] of Object.entries(result.found || {})) {
    for (const it of items || []) { const id = `p${++n}`; idOf.set(it.url, id); posts.push({ id, platform, round, ...pick(it, POST_KEYS), ...(postAsks(it.text, platform) ? { asks: true } : {}), ...howToMark(it.text, platform), ...unreadMark(result, it), ...careMark(it.text) }); }
  }
  // comments read now on posts of earlier rounds (kept ones, or other sellers' posts dropped before)
  const older = new Map([...run.posts, ...(run.droppedItems?.posts || []).filter((p) => p.why === 'seller')].map((p) => [p.url, p]));
  const sellerPost = new Set((run.droppedItems?.posts || []).filter((p) => p.why === 'seller').map((p) => p.id));
  // the same comment text as a lead already kept (an answer pasted under two questions) is left out
  const seen = new Set([...run.leads, ...(run.droppedItems?.leads || [])].map((l) => commentKey(l.text)));
  const leads = (result.leads || []).filter((l) => idOf.has(l.post.url) || older.has(l.post.url))
    .filter((l) => { const k = commentKey(l.comment?.text); if (!k || seen.has(k)) return false; seen.add(k); return true; })
    .map((l) => { const postId = idOf.get(l.post.url) || older.get(l.post.url).id;
      return { id: `c${++m}`, postId, platform: l.platform, round, ...pick(l.comment, LEAD_KEYS), ...(sellerPost.has(postId) ? { onSeller: true } : {}), ...careMark(l.comment?.text) }; });
  const a = applyArea(run.area, posts, leads);
  const read = new Set(result.commentsDone || []);
  const clear = (p) => { if (!p.commentsUnread || !read.has(p.url)) return p; const { commentsUnread, ...rest } = p; return rest; };
  const next = { ...run, posts: [...run.posts.map(clear), ...a.posts], leads: [...run.leads, ...a.leads],
    dropped: { posts: [...(run.dropped?.posts || []), ...a.outPosts.map((p) => p.id)], leads: [...(run.dropped?.leads || []), ...a.outLeads.map((l) => l.id)] },
    droppedItems: { posts: [...(run.droppedItems?.posts || []).map(clear), ...a.outPosts], leads: [...(run.droppedItems?.leads || []), ...a.outLeads] },
    ...(run.groupsFound?.length ? { groupsFound: groupsSearched(run.groupsFound, result.jobs) } : {}),
    searched: [...new Set([...(run.searched || []), ...(result.searched || [])])],
    lines: [...(run.lines || []), ...(result.lines || []).map((l) => `Round ${round}: ${l}`)],
    commentsRead: (run.commentsRead || 0) + (result.commentsRead || 0), commentsFound: (run.commentsFound || 0) + (result.commentsFound || 0),
    goal: { ...run.goal, rounds: round, lastNew: posts.length, emptyRounds: posts.length || leads.length ? 0 : (run.goal?.emptyRounds || 0) + 1 } };
  return { run: next, posts: a.posts, leads: a.leads, outside: a.outPosts };
}

export const GOAL_MAX_ROUNDS = 40;

/** "Search again": the goal gets a new time window from now, counting rounds afresh. */
export function restartGoal(run, now = Date.now()) {
  if (!run?.goal?.target) throw new Error('This search has no lead goal.');
  // a new time window, and every search again from the user's own date window (new posts may be there)
  return { ...run, goal: { ...run.goal, startedAt: new Date(now).toISOString(), stopped: false, exhausted: false, emptyRounds: 0, lastNew: null, awaiting: true, roundBase: run.goal.rounds || 1,
    plan: { days: run.goal.search?.days || run.goal.plan?.days || 30, jobs: {}, widened: [], base: [...(run.goal.search?.keywords || [])], baseDoneAt: null } } };
}

/** Leads in a run: posts that ask for something themselves, plus the comments that do. */
// a post or comment the user replied to in an earlier search is no new lead: it is not counted
export const leadCount = (run) => run.posts.filter((p) => p.asks && !p.replied).length + run.leads.filter((l) => !l.replied).length;

/** The AI agent's correction of which posts ask for something (`report --asking p3 --not-asking p7`). */
export function markAsking(run, yes = [], no = []) {
  const unknown = [...yes, ...no].filter((id) => !run.posts.some((p) => p.id === id));
  if (unknown.length) throw new Error(`Unknown post id(s): ${unknown.join(', ')} (see report --list)`);
  return { ...run, posts: run.posts.map(({ asks, ...p }) => (no.includes(p.id) ? p : yes.includes(p.id) || asks ? { ...p, asks: true } : p)) };
}

/**
 * Where the lead goal stands: leads kept (after the AI agent's check, when it checks) against the
 * target. It stays open until the target is reached, the time limit passes, nothing is left to
 * search back to a year (`exhausted`), GOAL_MAX_ROUNDS rounds were searched, or it is stopped.
 */
export function goalStatus(run, now = Date.now(), { beforeCheck = false } = {}) {
  const g = run?.goal;
  if (!g?.target) return null;
  const kept = leadCount(run); const round = g.rounds || 1;
  const asking = run.posts.filter((p) => p.asks && !p.replied).length;
  const inComments = run.leads.filter((l) => !l.replied).length;
  const repliedN = run.posts.filter((p) => p.asks && p.replied).length + run.leads.filter((l) => l.replied).length;
  const why = kept >= g.target ? 'reached' : g.stopped ? 'stopped'
    : now - (Date.parse(g.startedAt) || now) > (g.maxHours || 4) * 3600000 ? 'time'
      : g.exhausted ? 'exhausted' : round - (g.roundBase || 0) >= GOAL_MAX_ROUNDS ? 'rounds' : null;
  const said = { reached: '', stopped: 'stopped by you', time: `stopped: the ${g.maxHours || 4}-hour limit was reached`,
    exhausted: `stopped: every keyword was searched on every platform, back to ${g.plan?.days || 365} days (more keywords would help)`, rounds: `stopped after ${GOAL_MAX_ROUNDS} rounds` }[why];
  // before the AI agent's check the count is only of possible leads: "reached" would be premature
  const before = beforeCheck && run.review === 'agent';
  const checked = run.review === 'agent' ? (before ? ' before your AI agent\'s check' : ' kept after your AI agent\'s check') : '';
  return { target: g.target, kept, round, open: !why, why,
    text: `${why === 'reached' && !before ? `Lead goal reached: ${kept} lead${kept === 1 ? '' : 's'}${checked}, goal ${g.target}`
      : why === 'reached' ? `Lead goal: ${kept} possible lead${kept === 1 ? '' : 's'}${checked}, goal ${g.target}` : `Lead goal: ${kept} of ${g.target} lead${g.target === 1 ? '' : 's'}${checked}`}`
      + ` (${asking} asking post${asking === 1 ? '' : 's'}, ${inComments} in comments${repliedN ? `; ${repliedN} more you replied to before, not counted` : ''}), after ${round} round${round === 1 ? '' : 's'}${said ? ` (${said})` : ''}.` };
}

const WEB_FILE = /^[a-z]+-web-.*\.json$/i;

/**
 * Adds the web search results your AI agent saved (raw/<platform>-web-<n>.json, SKILL.md step 4b)
 * to the run, so they get ids, go through the same check and appear on the Search results page and
 * in the reply desk like the browser's. Files from up to a day before the run count; each file is
 * read once; posts already in the run, dropped as off-topic, not on topic, or older than the date
 * window are left out. With the agent's check, new posts are `unchecked` until it has seen them.
 */
export function addWebResults(run, { now = Date.now() } = {}) {
  const raw = path.join(here(), 'raw');
  if (!run || !fs.existsSync(raw)) return { run, added: [] };
  const since = (Date.parse(run.at) || now) - 24 * 3600000;
  const done = new Set(run.webFiles || []);
  const cfg = readJson(path.join(here(), 'config.json'), {});
  const terms = topicTerms(cfg, cfg.lastSearch?.keywords || []);
  const days = Number(cfg.lastSearch?.days || cfg.maxAgeDays || 0);
  const off = new Set(readJson(OFF_TOPIC_FILE(), {}).posts || []);
  const known = new Set(run.posts.map((p) => normaliseUrl(p.url) || p.url));
  let n = Math.max(0, ...[...run.posts.map((p) => p.id), ...(run.dropped?.posts || [])].map((id) => Number(String(id).slice(1)) || 0));
  const added = []; const files = [];
  for (const f of fs.readdirSync(raw).sort()) {
    const full = path.join(raw, f);
    if (!WEB_FILE.test(f) || done.has(f) || fs.statSync(full).mtimeMs < since) continue;
    let data; try { data = JSON.parse(fs.readFileSync(full, 'utf8')); } catch { continue; }
    files.push(f);
    for (const r of collectRecords(data)) {
      const it = normaliseRecord(r, f);
      if (it.kind !== 'post' || !it.url || known.has(it.url) || off.has(it.url) || !onTopic(it, terms)) continue;
      const when = Date.parse(it.postedAt || '');
      if (days && when && now - when > days * 86400000) continue;
      known.add(it.url);
      added.push({ id: `p${++n}`, platform: it.platform, url: it.url, text: it.text, comments: it.comments, views: it.views, postedAt: it.postedAt,
        author: it.author, group: it.group, foundVia: 'web search', ...(postAsks(it.text, it.platform) ? { asks: true } : {}), ...(run.review === 'agent' ? { unchecked: true } : {}) });
    }
  }
  if (!files.length) return { run, added };
  const per = {};
  for (const p of added) per[p.platform] = (per[p.platform] || 0) + 1;
  const line = `Web search by your AI agent: ${added.length ? Object.entries(per).map(([p, k]) => `${LABELS[p] || p} ${k}`).join(', ') : 'nothing new on topic'}`;
  const a = applyArea(run.area, added, []);
  return { run: { ...run, webFiles: [...done, ...files], posts: [...run.posts, ...a.posts], lines: [...(run.lines || []), line],
    dropped: { posts: [...(run.dropped?.posts || []), ...a.outPosts.map((p) => p.id)], leads: run.dropped?.leads || [] },
    droppedItems: { posts: [...(run.droppedItems?.posts || []), ...a.outPosts], leads: run.droppedItems?.leads || [] } }, added: a.posts };
}

export const saveRun = (run) => { fs.mkdirSync(here(), { recursive: true }); run = markReplied(run); writeJson(RUN_FILE(), run); return run; };

// ------------------------------------------------ what the user replied to before ----
// The posts and comments the user answered in an earlier search (marked posted on the reply desk, or
// put in the platform's reply box there) come back in later searches: they are marked so everywhere
// (the AI agent's list, the Search results and Leads pages, the reply desk) and are not counted for
// the lead goal. leadfinder/replied.json holds them for good; the replies remembered for drafting
// (llama-memory.json) count too, so replies from before this file existed are known as well.
export const REPLIED_FILE = () => path.join(here(), 'replied.json');
const repliedKeys = ({ kind, url, text }) => (kind === 'comment' ? [keyOf({ text })] : [url && keyOf({ url }), text && keyOf({ text })].filter(Boolean));
/** Remembers that the user replied to a post or comment: how 'posted' (marked so) or 'sent' (put in the reply box). */
export function rememberReplied({ kind = 'post', url, text, platform, how = 'posted' }, { dir = here(), now = new Date().toISOString() } = {}) {
  const keys = repliedKeys({ kind, url, text });
  if (!keys.length) return false;
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'replied.json');
  const old = readJson(f, {}).items || [];
  const prev = old.find((r) => keys.includes(r.key));
  // a reply marked posted stays so when it is only put in the box again
  const h = prev?.how === 'posted' && how !== 'posted' ? 'posted' : how;
  const add = keys.map((key) => ({ key, kind, platform: platform || '', how: h, at: now, ...(url && kind !== 'comment' ? { url: String(url).slice(0, 300) } : {}) }));
  writeJson(f, { items: [...add, ...old.filter((r) => !keys.includes(r.key))].slice(0, 5000) });
  return true;
}
/** Every reply known: key -> {at, how}. */
export function repliedBefore(dir = here()) {
  const m = new Map();
  const put = (key, at, how) => { if (!key || !at) return; const o = m.get(key); if (!o || (how === 'posted' && o.how !== 'posted') || (how === o.how && String(at) > String(o.at))) m.set(key, { at: String(at), how }); };
  for (const r of readJson(path.join(dir, 'llama-memory.json'), {}).replies || []) put(r.key, r.at, 'posted');
  for (const r of readJson(path.join(dir, 'replied.json'), {}).items || []) put(r.key, r.at, r.how === 'sent' ? 'sent' : 'posted');
  return m;
}
/** Marks the run's posts and comment leads the user replied to before this search began: {replied: {at: '2026-12-02', how}}. */
export function markReplied(run, dir = here()) {
  if (!run?.posts) return run;
  const m = repliedBefore(dir);
  if (!m.size) return run;
  const since = Date.parse(run.at) || Infinity;
  const mark = (x, kind) => {
    if (x.replied) return x;
    for (const k of repliedKeys({ kind, url: x.url, text: x.text })) {
      const r = m.get(k);
      if (r && (Date.parse(r.at) || 0) < since) return { ...x, replied: { at: r.at.slice(0, 10), how: r.how } };
    }
    return x;
  };
  const d = run.droppedItems || {};
  return { ...run, posts: run.posts.map((p) => mark(p, 'post')), leads: (run.leads || []).map((l) => mark(l, 'comment')),
    ...(run.droppedItems ? { droppedItems: { ...d, posts: (d.posts || []).map((p) => mark(p, 'post')), leads: (d.leads || []).map((l) => mark(l, 'comment')) } } : {}) };
}
/** " (you replied on 2026-12-02)" for a list line. */
export const repliedLabel = (r) => (!r ? '' : r.how === 'posted' ? `you replied before (${r.at})` : `you put a reply in its box before (${r.at}; maybe posted)`);
export const loadRun = () => readJson(RUN_FILE(), null);

/**
 * Drops the posts and leads the agent judged off-topic (ids like p3, c7; a dropped post takes its
 * leads with it), and remembers them in off-topic.json so rank.js never brings them back.
 * `sellers`: posts by another seller (an advert, a shop's post): the post is dropped but the
 * people asking in its comments stay leads, marked as on another seller's post.
 */
/** `remember`: false for the local Llama's drops: left out of this run only, never hidden for good (it can be wrong). */
export function dropFromRun(run, ids, { remember = true, sellers = [] } = {}) {
  const plain = new Set(ids.map((x) => String(x).trim()).filter(Boolean));
  const sell = new Set(sellers.map((x) => String(x).trim()).filter((x) => x && !plain.has(x)));
  const want = new Set([...plain, ...sell]);
  const unknown = [...want].filter((id) => !run.posts.some((p) => p.id === id) && !run.leads.some((l) => l.id === id));
  if (unknown.length) throw new Error(`Unknown id(s): ${unknown.join(', ')} (see report --list)`);
  const notPost = [...sell].filter((id) => !run.posts.some((p) => p.id === id));
  if (notPost.length) throw new Error(`--sellers takes post ids (p3), not ${notPost.join(', ')}`);
  const postsOut = run.posts.filter((p) => want.has(p.id));
  // a seller's post keeps its leads (unless a lead itself is dropped); a post dropped as off-topic takes them along
  const leadsOut = run.leads.filter((l) => want.has(l.id) || plain.has(l.postId));
  const onSeller = sell;
  const off = readJson(OFF_TOPIC_FILE(), { posts: [], comments: [] });
  const urlOf = (id) => run.posts.find((p) => p.id === id)?.url;
  off.posts = [...new Set([...(off.posts || []), ...postsOut.map((p) => normaliseUrl(p.url)).filter(Boolean)])];
  off.comments = [...new Set([...(off.comments || []), ...leadsOut.filter((l) => !postsOut.some((p) => p.id === l.postId)).map((l) => offTopicKey(urlOf(l.postId), l.text))])];
  if (remember) writeJson(OFF_TOPIC_FILE(), off);
  return { ...run, posts: run.posts.filter((p) => !want.has(p.id)),
    leads: run.leads.filter((l) => !leadsOut.includes(l)).map((l) => (onSeller.has(l.postId) ? { ...l, onSeller: true } : l)),
    dropped: { posts: [...run.dropped.posts, ...postsOut.map((p) => p.id)], leads: [...run.dropped.leads, ...leadsOut.map((l) => l.id)] },
    droppedItems: { posts: [...(run.droppedItems?.posts || []), ...postsOut.map((p) => ({ ...p, why: onSeller.has(p.id) ? 'seller' : 'agent' }))],
      leads: [...(run.droppedItems?.leads || []), ...leadsOut.map((l) => ({ ...l, why: 'agent' }))] } };
}

/**
 * Brings dropped posts and leads back (the user's Restore button, or `report --restore p3,c2`):
 * a post comes back with its leads, a lead only when its post is in the run. They are taken off
 * leadfinder/off-topic.json so ranking shows them again; one left out for its area counts as local.
 */
export function restoreInRun(run, ids) {
  const want = new Set(ids.map((x) => String(x).trim()).filter(Boolean));
  const di = run.droppedItems || { posts: [], leads: [] };
  const unknown = [...want].filter((id) => !di.posts.some((p) => p.id === id) && !di.leads.some((l) => l.id === id));
  if (unknown.length) throw new Error(`Not among the dropped: ${unknown.join(', ')}`);
  const back = (x) => { const { why, ...rest } = x; return why === 'area' ? { ...rest, local: true } : rest; };
  const posts = di.posts.filter((p) => want.has(p.id));
  const postIds = new Set([...run.posts.map((p) => p.id), ...posts.map((p) => p.id), ...di.posts.filter((p) => p.why === 'seller').map((p) => p.id)]);
  const leads = di.leads.filter((l) => (want.has(l.id) || posts.some((p) => p.id === l.postId)) && postIds.has(l.postId));
  const off = readJson(OFF_TOPIC_FILE(), { posts: [], comments: [] });
  const urls = new Set(posts.map((p) => normaliseUrl(p.url) || p.url));
  const urlOf = (id) => [...run.posts, ...posts].find((p) => p.id === id)?.url;
  const keys = new Set(leads.map((l) => offTopicKey(urlOf(l.postId), l.text)));
  off.posts = (off.posts || []).filter((u) => !urls.has(u));
  off.comments = (off.comments || []).filter((k) => !keys.has(k));
  if (fs.existsSync(OFF_TOPIC_FILE())) writeJson(OFF_TOPIC_FILE(), off);
  const gone = new Set([...posts.map((p) => p.id), ...leads.map((l) => l.id)]);
  const backOn = new Set(posts.map((p) => p.id));
  const unmark = (l) => { if (!backOn.has(l.postId) || !l.onSeller) return l; const { onSeller, ...rest } = l; return rest; };
  const stillSeller = new Set(di.posts.filter((p) => p.why === 'seller' && !backOn.has(p.id)).map((p) => p.id));
  return { ...run, posts: [...run.posts, ...posts.map(back)], leads: [...run.leads.map(unmark), ...leads.map(back).map((l) => (stillSeller.has(l.postId) ? { ...l, onSeller: true } : l))],
    dropped: { posts: run.dropped.posts.filter((id) => !gone.has(id)), leads: run.dropped.leads.filter((id) => !gone.has(id)) },
    droppedItems: { posts: di.posts.filter((p) => !gone.has(p.id)), leads: di.leads.filter((l) => !gone.has(l.id)) },
    restored: [...gone] };
}

/** The run as text for the AI agent: every post and comment lead with its id, text and link. */
export function runListing(run, log = console.log) {
  const byP = {};
  for (const p of run.posts) (byP[p.platform] ||= []).push(p);
  log(`RESULTS (${run.posts.length} posts; "asks" marks a post asking for something itself, which counts as a lead):`);
  for (const [platform, posts] of Object.entries(byP)) {
    log(`${LABELS[platform] || platform}:`);
    for (const p of posts) log(`  ${p.id} [${typeof p.comments === 'number' ? `${p.comments} repl${p.comments === 1 ? 'y' : 'ies'}` : '? replies'}${p.foundVia === 'web search' ? ', web search' : ''}${p.asks ? ', asks' : ''}${p.howTo ? ', how-to or news post: nobody asks in it' : ''}${p.ad ? ', advert or shop post: nobody asks in it' : ''}${p.care ? ', TAKE CARE: mentions self-harm' : ''}${p.replied ? `, ${repliedLabel(p.replied).toUpperCase()}: not counted as a new lead` : ''}${p.commentsUnread ? ', comments not read yet' : ''}${p.anyDate ? ', date not known (found without the date filter: check it is recent)' : ''}${p.local ? ', names your area' : ''}] ${clip(p.text, 140)} ${httpUrl(p.url) || ''}`.trimEnd());
  }
  const outside = (run.droppedItems?.posts || []).filter((p) => p.why === 'area');
  if (outside.length) {
    log(`LEFT OUT, NOT NAMING ${String(run.area?.place || 'YOUR AREA').toUpperCase()} (${outside.length}; bring one back with report --restore p3 when it is from there after all):`);
    for (const p of outside) log(`  ${p.id} [${LABELS[p.platform] || p.platform}] ${clip(p.text, 120)} ${httpUrl(p.url) || ''}`.trimEnd());
  }
  log(`LEADS IN COMMENTS (${run.leads.length}):`);
  for (const l of run.leads) {
    const p = postOf(run, l.postId);
    log(`  ${l.id} on ${l.postId} [${LABELS[l.platform] || l.platform}, score ${l.score}${l.onSeller ? ", on another seller's post" : ''}${l.care ? ', TAKE CARE: mentions self-harm' : ''}${l.replied ? `, ${repliedLabel(l.replied).toUpperCase()}: not counted as a new lead` : ''}] ${l.author ? `${l.author}: ` : ''}${clip(l.text, 160)}${p ? `  (post: ${clip(p.text, 60)})` : ''}`);
  }
}

/** A post of the run by id: shown, or dropped as another seller's post (its comment leads stay). */
export const postOf = (run, id) => (run.posts || []).find((p) => p.id === id) || (run.droppedItems?.posts || []).find((p) => p.id === id && p.why === 'seller') || null;
/** The note shown with leads on another seller's post. */
/** Shown wherever replies are written: answer and help, never pitch. */
export const PROMO_NOTE = "Never promote directly in your replies. Answer the question and share useful information and insight; people who are interested will contact you through the contact details on your profile, so make sure your profile shows them. Direct promotion on these platforms usually gets posts taken down and accounts blocked.";
/** TikTok limits how often a comment can be posted. */
export const TIKTOK_NOTE = "TikTok limits how often you can comment, more so on new accounts, and holds back replies that look alike. If it won't post a reply, wait a while (often 10 minutes or more) before the next one, and keep each reply different.";
export const SELLER_NOTE = "On another seller's post (an advert or a shop's post): people asking there are leads too, but the seller and their audience see your reply and the seller may delete it. A short, helpful answer works best; make sure the platform's rules allow it.";

/** The "Leads in comments" page: one foldable section per post that has potential leads. */
export function leadsHtml(run) {
  const byPost = new Map();
  for (const l of run.leads) { if (!byPost.has(l.postId)) byPost.set(l.postId, []); byPost.get(l.postId).push(l); }
  const posts = [...byPost.keys()].map((id) => postOf(run, id)).filter(Boolean);
  const plats = [...new Set(posts.map((p) => p.platform))];
  const section = (p) => {
    const ls = byPost.get(p.id);
    const url = httpUrl(p.url);
    const seller = p.why === 'seller';
    return `<details class="post" data-p="${escHtml(p.platform)}"><summary><span class="plat">${escHtml(LABELS[p.platform] || p.platform)}</span> <b>${ls.length}</b> potential lead${ls.length === 1 ? '' : 's'}${seller ? " · <i>on another seller's post</i>" : ''} · ${escHtml(clip(p.text, 160) || '(post)')}</summary>`
      + `<div class="in">${seller ? `<p class="open note">${escHtml(SELLER_NOTE)}</p>` : ''}<p class="open">${url ? `<a href="${escHtml(url)}" target="_blank" rel="noopener noreferrer">Open the post</a> to reply under these comments.` : ''}</p><ul>`
      + ls.map((l) => `<li><div class="who">${escHtml(l.author || 'someone')}${typeof l.comments === 'number' && l.comments ? ` · ${l.comments} repl${l.comments === 1 ? 'y' : 'ies'}` : ''}${l.postedAt ? ` · ${escHtml(dateOf(l.postedAt))}` : ''}${l.replied ? ` · <b>${escHtml(repliedLabel(l.replied))}</b>` : ''}</div>`
        + `<div class="txt">${escHtml(clip(l.text, 1200))}</div><div class="why">${(l.reasons || []).map((r) => `<span>${escHtml(r)}</span>`).join('')}</div></li>`).join('')
      + '</ul></div></details>';
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Leads in Comments</title>
<style>
:root{--bg:#f6f5f2;--card:#fff;--ink:#1d1d1b;--muted:#6b6a65;--line:#e3e1db;--accent:#2f5d8a;--chip:#eeece6}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--card:#20201e;--ink:#ecebe6;--muted:#a3a29b;--line:#34332f;--accent:#7fb0e0;--chip:#2b2a27}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.wrap{max-width:860px;margin:0 auto;padding:20px 16px 60px}h1{font-size:22px;margin:0 0 4px}.sub{color:var(--muted);font-size:13px;margin:0 0 4px}
.bar{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}button,select{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:5px 10px;cursor:pointer}
.post{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:0 0 8px}.post summary{cursor:pointer;padding:10px 14px;list-style-position:outside}
.post[open] summary{border-bottom:1px solid var(--line)}.plat{display:inline-block;font-size:12px;font-weight:600;background:var(--chip);border-radius:99px;padding:0 8px;margin-right:4px}
.in{padding:4px 14px 10px}.open{font-size:13px;margin:6px 0}.open a{color:var(--accent)}ul{list-style:none;margin:0;padding:0}
li{border-top:1px dashed var(--line);padding:8px 0}li:first-child{border-top:0}.who{font-size:13px;font-weight:600}.txt{white-space:pre-wrap;margin:2px 0 4px}
.why{display:flex;flex-wrap:wrap;gap:4px}.why span{font-size:11px;background:var(--chip);border-radius:4px;padding:0 6px;color:var(--muted)}
.empty{color:var(--muted);padding:30px 0;text-align:center}[hidden]{display:none!important}
</style></head><body><div class="wrap">
<h1>Leads in comments</h1>
<p class="sub">${escHtml(String(run.at || '').replace('T', ' ').slice(0, 16))} UTC · ${run.leads.length} potential lead${run.leads.length === 1 ? '' : 's'} in the comments of ${posts.length} post${posts.length === 1 ? '' : 's'} (comments read on ${run.commentsRead || 0}). People in the comments asking for what you offer. Open a post to reply yourself; nothing is posted automatically.</p>
${posts.length ? `<div class="bar"><button id="all">Open all</button><button id="none">Close all</button><select id="p" aria-label="Platform"><option value="">All platforms</option>${plats.map((p) => `<option value="${escHtml(p)}">${escHtml(LABELS[p] || p)}</option>`).join('')}</select></div>` : ''}
${posts.map(section).join('\n')}
<p class="empty"${posts.length ? ' hidden' : ''}>No potential leads in the comments this time.</p>
</div><script>
const ds=()=>document.querySelectorAll('details.post');
const a=document.getElementById('all');if(a){a.onclick=()=>ds().forEach((d)=>{if(!d.hidden)d.open=true});document.getElementById('none').onclick=()=>ds().forEach((d)=>d.open=false);
document.getElementById('p').onchange=(e)=>ds().forEach((d)=>{d.hidden=!!e.target.value&&d.dataset.p!==e.target.value})}
</script></body></html>
`;
}

/** Writes results.html and leads.html for the run; returns both paths. */
export function writeReports(run) {
  const DIR = here();
  fs.mkdirSync(DIR, { recursive: true });
  const found = {};
  for (const p of run.posts) (found[p.platform] ||= []).push(p);
  const results = path.join(DIR, 'results.html');
  const leads = path.join(DIR, 'leads.html');
  fs.writeFileSync(results, resultsHtml(found, { generated: run.at, lines: run.lines, title: run.title, review: run.review, checkedBy: run.checkedBy, dropped: run.dropped?.posts?.length || 0, shown: run.posts.length,
    droppedItems: run.droppedItems?.posts || [], goal: goalStatus(run)?.text || '', groupsFound: run.groupsFound || [] }));
  fs.writeFileSync(leads, leadsHtml(run));
  return { results, leads };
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
    && (i.status !== 'off-topic' || opts.status === 'off-topic')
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
