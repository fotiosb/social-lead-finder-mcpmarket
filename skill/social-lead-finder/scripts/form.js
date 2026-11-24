// social-lead-finder / form.js
// The search form shown in the Social Lead Finder window before every browser search.
// The user picks the platforms (one or several, logged in or not), the keywords, the
// date window, the pace, how many posts to find per platform and how many minutes a platform
// may go without a new post before it stops; the page then follows the logins and the search.
// It opens with the last search's settings.
// The server listens on 127.0.0.1 only, and every request needs the run's one-time token.
import http from 'node:http';
import crypto from 'node:crypto';

/**
 * Starts the form server. `state` is a plain object the caller keeps up to date (the page reads
 * it every second or so). `onSubmit(choices)` returns {ok:true} or {error}; `onAction(action)`
 * handles {type: 'cancel' | 'refresh' | 'skip' | 'reopen', platform?}.
 */
export function startForm(state, { onSubmit, onAction } = {}) {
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
    if (req.method === 'GET' && u.pathname === '/') return send(res, 200, PAGE, 'text/html; charset=utf-8');
    if (req.method === 'GET' && u.pathname === '/state') return send(res, 200, state);
    if (req.method !== 'POST') return send(res, 404, { error: 'not found' });
    if (req.headers.origin && req.headers.origin !== `http://127.0.0.1:${port}`) return send(res, 403, { error: 'wrong origin' });
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'JSON only' });
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 65536) req.destroy(); });
    req.on('end', async () => {
      let data;
      try { data = JSON.parse(body || '{}'); } catch { return send(res, 400, { error: 'bad JSON' }); }
      try {
        if (u.pathname === '/submit') return send(res, 200, (await onSubmit?.(data)) || { ok: true });
        if (u.pathname === '/action') return send(res, 200, (await onAction?.(data)) || { ok: true });
        return send(res, 404, { error: 'not found' });
      } catch (e) { return send(res, 500, { error: e.message }); }
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      resolve({ url: `http://127.0.0.1:${port}/?t=${token}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) });
    });
  });
}

const PAGE = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Social Lead Finder</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--ink:#1b1f24;--muted:#5d6672;--line:#e3e6ea;--accent:#2563eb;--accent-ink:#fff;--ok:#15803d;--ok-bg:#e8f6ed;--warn:#a16207;--warn-bg:#fdf6e3;--bad:#b91c1c;--bad-bg:#fdecec;--chip:#eef2f7}
@media (prefers-color-scheme:dark){:root{--bg:#111418;--card:#1a1f25;--ink:#e8ebef;--muted:#9aa4b0;--line:#2b323b;--accent:#5b8def;--accent-ink:#0b0d10;--ok:#4ade80;--ok-bg:#13291b;--warn:#facc15;--warn-bg:#2b2610;--bad:#f87171;--bad-bg:#2d1414;--chip:#232a33}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:760px;margin:0 auto;padding:24px 16px 120px}h1{font-size:22px;margin:0 0 4px}h2{font-size:15px;margin:0 0 10px}
p{margin:0 0 8px}.muted{color:var(--muted)}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin:14px 0}
.row{display:grid;grid-template-columns:1fr auto;gap:6px 12px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}.row:first-of-type{border-top:0}
.name{font-weight:600}.badge{display:inline-block;font-size:12px;font-weight:600;padding:1px 8px;border-radius:99px;margin-left:6px;vertical-align:1px}
.b-ok{background:var(--ok-bg);color:var(--ok)}.b-no{background:var(--warn-bg);color:var(--warn)}.b-risk{background:var(--bad-bg);color:var(--bad)}.b-wait{background:var(--chip);color:var(--muted)}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}.seg label{padding:5px 10px;cursor:pointer;font-size:13px;border-left:1px solid var(--line)}.seg label:first-child{border-left:0}
.seg input{position:absolute;opacity:0;pointer-events:none}.seg label:has(input:checked){background:var(--accent);color:var(--accent-ink)}.seg label:has(input:focus-visible){outline:2px solid var(--accent);outline-offset:-2px}
.sub{grid-column:1/-1;font-size:13px;color:var(--muted)}.tools{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px}
button{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;padding:6px 12px;cursor:pointer}button:hover{border-color:var(--accent)}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink);font-weight:600;padding:8px 18px}button:disabled{opacity:.5;cursor:default}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chip{display:inline-flex;gap:6px;align-items:center;background:var(--chip);border-radius:99px;padding:4px 12px;font-size:14px;cursor:pointer}
input[type=text],input[type=number],textarea{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:6px 10px;width:100%}
input[type=number]{width:90px}textarea{min-height:70px}.opts{display:grid;gap:10px}.inline{display:flex;gap:16px;flex-wrap:wrap;align-items:center}
input:disabled{opacity:.45;cursor:not-allowed}
#riskbox{display:flex;gap:10px;align-items:flex-start;margin-top:12px}#riskbox[hidden]{display:none}#riskbox input{margin-top:4px;flex:none}
#fblist{max-height:260px;overflow:auto;margin:8px 0}#fblist label{display:flex;gap:8px;align-items:center;padding:3px 0}.lc{font-size:13px;margin-left:8px}
.goal{margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}.goal input[type=number]{width:5em}
.warn{background:var(--warn-bg);color:var(--ink);border-radius:8px;padding:10px 12px;margin-top:10px}.err{background:var(--bad-bg);color:var(--bad);border-radius:8px;padding:10px 12px;margin:10px 0}
footer{position:fixed;left:0;right:0;bottom:0;background:var(--card);border-top:1px solid var(--line)}footer .in{max-width:760px;margin:0 auto;padding:12px 16px;display:flex;gap:12px;align-items:center}
footer .sum{flex:1;font-size:13px;color:var(--muted)}.bar{height:8px;background:var(--chip);border-radius:99px;overflow:hidden;margin:10px 0}.bar i{display:block;height:100%;background:var(--accent);transition:width .4s}
[hidden]{display:none!important}
@media (max-width:560px){.row{grid-template-columns:1fr}footer .in{flex-wrap:wrap}}
#notice{position:sticky;top:0;z-index:5;margin:0 0 10px}
</style></head><body><div id="notice" class="warn" role="alert" hidden></div><main id="app"><p class="muted">Loading…</p></main><footer id="foot" hidden><div class="in"><div class="sum" id="sum"></div><span id="fbtns"></span></div></footer>
<script>
const T = new URLSearchParams(location.search).get('t');
const api = (p, body) => fetch(p + '?t=' + T, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}).then((r) => r.json());
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const app = $('#app'); const foot = $('#foot');
let S = null; let view = null; let draft = null; let lost = 0;

function viewOf(s) { return s.phase === 'checking' || s.phase === 'choose' ? 'choose' : s.phase; }
function statusBadge(p) {
  if (p.loggedIn === null || p.loggedIn === undefined) return '<span class="badge b-wait">checking…</span>';
  return p.loggedIn ? '<span class="badge b-ok">logged in</span>' : '<span class="badge b-no">not logged in</span>';
}

// ---------------------------------------------------------------- choose
function renderChoose() {
  draft = { choice: Object.fromEntries(S.platforms.map((p) => [p.id, p.choice])), keywords: [...S.selectedKeywords], extra: '', days: S.days, pace: S.pace, groups: (S.groups || []).join('\n'), acceptRisk: false, restart: false, perPlatform: S.perPlatform, idleMinutes: S.idleMinutes, comments: S.comments !== false, goalOn: S.leadTarget > 0, leadTarget: S.leadTarget || 10, maxHours: S.maxHours || 4, area: S.area || '', areaMode: S.areaMode || 'first', areaSearch: !!S.areaSearch };
  app.innerHTML = '<h1>Social Lead Finder</h1><p class="muted">Choose what to search this time' + (S.business ? ' for <b>' + esc(S.business) + '</b>' : '') + '. It only reads: it never posts, likes, follows or messages anyone.</p>'
    + '<div id="error" class="err" hidden></div>'
    + '<section class="card"><h2>Platforms</h2><div class="tools"><button data-q="logged">Logged-in only</button><button data-q="all">All</button><button data-q="none">None</button><button id="refresh">Check logins again</button><span class="lc muted" id="lc"></span></div>'
    + S.platforms.map((p) => '<div class="row"><div><span class="name">' + esc(p.name) + '</span><span id="st-' + p.id + '">' + statusBadge(p) + '</span>'
      + (p.risky ? '<span class="badge b-risk">account risk</span>' : '') + '</div>'
      + '<div class="seg" role="radiogroup" aria-label="' + esc(p.name) + '">'
      + ['search', 'skip', 'web'].map((c) => '<label><input type="radio" name="c-' + p.id + '" value="' + c + '"' + (draft.choice[p.id] === c ? ' checked' : '') + '>' + ({ search: 'Search', skip: 'Not this time', web: 'Web search' })[c] + '</label>').join('')
      + '</div>' + (p.note ? '<div class="sub">' + esc(p.note) + '</div>' : '') + '</div>').join('')
    + '<p class="sub" style="margin-top:8px">Not logged in? Choose <b>Search</b> anyway: after you press Start, its login page opens in this window and you log in yourself (this tool never sees your password). <b>Web search</b> moves a platform to free web search, which your AI agent runs, from now on.</p>'
    + '<label class="warn" id="riskbox" hidden><input type="checkbox" id="risk"><span>I understand that <span id="risknames"></span> can restrict accounts that browse automatically, and I want to search them in this window anyway.</span></label></section>'
    + '<section class="card"><h2>Keywords</h2><div class="chips" id="kws">' + S.keywords.map((k, i) => (draft.keywords.includes(k) ? '<label class="chip"><input type="checkbox" data-kw="' + i + '" checked>' + esc(k) + '</label>' : '')).join('') + '</div><p class="sub" id="kwremoved" hidden>Removed: <span id="kwlast"></span> · <a href="#" id="kwundo">Undo</a> (untick a keyword to remove it; removed keywords are not kept for next time)</p><div>' + '</div>'
    + '<p class="sub" style="margin-top:10px">Add more (comma separated):</p><input type="text" id="extra" placeholder="e.g. kitchen fitter recommendation, new kitchen cost"></section>'
    + '<section class="card" id="fbcard"><h2>Facebook groups</h2><p class="sub">One group link per line, from groups you belong to, for example local home and community groups. <b>Recommended:</b> Facebook search across all posts mostly returns ads and posts from far away; inside your groups you find your neighbours asking.</p><div class="tools"><button id="fbfind">Find my groups</button><span class="lc muted" id="fbnote">Reads the list of groups you belong to on Facebook (it only reads it).</span></div><div id="fblist"></div><textarea id="groups" placeholder="https://www.facebook.com/groups/...">' + esc(draft.groups) + '</textarea></section>'
    + '<section class="card opts"><h2>How many results</h2>'
    + '<div class="inline"><label>Find <input type="number" id="per" min="1" max="' + S.limits.perPlatformMax + '" value="' + esc(draft.perPlatform) + '"> on-topic posts per platform</label></div><p class="sub" id="pernote"></p>'
    + '<div class="inline"><label>Stop a platform after <input type="number" id="idle" min="1" max="' + S.limits.idleMax + '" value="' + esc(draft.idleMinutes) + '"> minutes without a new result (up to ' + S.limits.idleMax + ')</label></div>'
    + '<p class="sub">It keeps searching each platform, keyword after keyword, until it has that many posts. If no new post turns up for that many minutes, that platform stops and the next one starts. Posts that are not about your keywords are dropped and not counted.</p>'
    + '<label><input type="checkbox" id="comments"' + (draft.comments ? ' checked' : '') + '> Also read the comments of every post found (people asking there are leads too; takes longer)</label>'
    + '<div class="goal"><label><input type="checkbox" id="goalon"' + (draft.goalOn ? ' checked' : '') + '> Lead goal: keep searching until I have <input type="number" id="goaln" min="1" max="' + S.limits.goalMax + '" value="' + esc(draft.leadTarget) + '"> leads</label>'
    + '<div class="inline"><label>Stop anyway after <input type="number" id="goalh" min="1" max="' + S.limits.hoursMax + '" value="' + esc(draft.maxHours) + '"> hours</label></div>'
    + '<p class="sub">A lead is a post or a comment where someone asks for something (a price, a recommendation, where to get it, a question about the work) or shows interest in the subject: praise, a positive comment, wanting it. Only the leads your AI agent keeps after its check count. While there are fewer, it searches another round with the same keywords, further down the results, skipping everything already found. It stops when the goal is reached, when the hours are up, or when a round finds nothing new (more keywords help then), and says which.</p></div></section>'
    + '<section class="card opts"><h2>Options</h2><div class="inline"><label>Posts from the last <input type="number" id="days" min="1" max="365" value="' + esc(draft.days) + '"> days</label></div>'
    + '<div class="inline">Speed of navigation: ' + [['normal', 'Normal (Human Like)'], ['slow', 'Slower (Safer)', 'about twice as long'], ['slowest', 'Slowest (Safest)', 'about three times as long']].map(([v, l, n]) => '<label><input type="radio" name="pace" value="' + v + '"' + ((S.paces[draft.pace] ? draft.pace : 'normal') === v ? ' checked' : '') + '> ' + l + (n ? ' <span class="muted">(' + n + ')</span>' : '') + '</label>').join('') + '</div>'
    + '<div class="goal"><div class="inline"><label>Your area (optional): <input type="text" id="area" style="min-width:16em" placeholder="city, state or country, e.g. Leeds, West Yorkshire, UK" value="' + esc(draft.area) + '"></label></div>'
    + '<div class="inline"><label><input type="radio" name="areamode" value="first"' + (draft.areaMode !== 'only' ? ' checked' : '') + '> Posts from anywhere, the ones naming my area marked first</label></div>'
    + '<div class="inline"><label><input type="radio" name="areamode" value="only"' + (draft.areaMode === 'only' ? ' checked' : '') + '> Only posts and leads that name my area (the others are left out; you can bring them back)</label></div>'
    + '<label><input type="checkbox" id="areasearch"' + (draft.areaSearch ? ' checked' : '') + '> Also search each keyword with the area added (e.g. "kitchen fitter <span id="areaname">' + esc((draft.area || 'Leeds').split(',')[0].trim()) + '</span>"; more searches)</label>'
    + '<p class="sub">A post names your area when its text or its group mentions one of the places you type (separate them with commas). Most posts name no place, so "only" finds fewer but closer ones.</p></div>'
    + '<label><input type="checkbox" id="restart"> Repeat searches already done in this sweep</label>'
    + '<p class="sub">Your choices are saved when you press Start; next time this form opens with them.</p></section>';
  app.querySelectorAll('.seg input').forEach((r) => r.addEventListener('change', () => { draft.choice[r.name.slice(2)] = r.value; sync(); }));
  app.querySelectorAll('[data-kw]').forEach((c) => c.addEventListener('change', () => {
    const k = S.keywords[+c.dataset.kw];
    if (c.checked) { draft.keywords = [...new Set([...draft.keywords, k])]; sync(); return; }
    draft.keywords = draft.keywords.filter((x) => x !== k); removed.push(k);
    c.closest('.chip').remove(); showRemoved(); sync();
  }));
  $('#kwundo').addEventListener('click', (e) => {
    const k = removed.pop(); if (k === undefined) return; e.preventDefault();
    draft.keywords = [...new Set([...draft.keywords, k])];
    const i = S.keywords.indexOf(k);
    $('#kws').insertAdjacentHTML('beforeend', '<label class="chip"><input type="checkbox" data-kw="' + i + '" checked>' + esc(k) + '</label>');
    const c = $('#kws').lastElementChild.querySelector('input');
    c.addEventListener('change', () => { if (!c.checked) { draft.keywords = draft.keywords.filter((x) => x !== k); removed.push(k); c.closest('.chip').remove(); showRemoved(); sync(); } });
    showRemoved(); sync();
  });
  app.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
    for (const p of S.platforms) draft.choice[p.id] = b.dataset.q === 'all' ? 'search' : b.dataset.q === 'none' ? (draft.choice[p.id] === 'web' ? 'web' : 'skip') : (p.loggedIn ? 'search' : draft.choice[p.id] === 'web' ? 'web' : 'skip');
    app.querySelectorAll('.seg input').forEach((r) => { r.checked = draft.choice[r.name.slice(2)] === r.value; }); sync();
  }));
  $('#refresh').addEventListener('click', () => { $('#lc').textContent = 'Checking your logins…'; api('/action', { type: 'refresh' }); });
  $('#extra').addEventListener('input', (e) => { draft.extra = e.target.value; sync(); });
  $('#groups').addEventListener('input', (e) => { draft.groups = e.target.value; sync(); renderGroups(true); });
  $('#fbfind').addEventListener('click', () => { $('#fbnote').textContent = 'Looking in your Facebook groups list… (a tab opens and closes again)'; api('/action', { type: 'fb-groups' }); });
  $('#fblist').addEventListener('change', (e) => {
    const c = e.target.closest('input[data-g]'); if (!c) return;
    const have = draft.groups.split('\n').map((s) => s.trim()).filter(Boolean);
    const next = c.checked ? [...new Set([...have, c.dataset.g])] : have.filter((u) => u.replace(/\/$/, '') !== c.dataset.g.replace(/\/$/, ''));
    draft.groups = next.join('\n'); $('#groups').value = draft.groups; sync();
  });
  $('#area').addEventListener('input', (e) => { draft.area = e.target.value; $('#areaname').textContent = draft.area.split(',')[0].trim() || 'Leeds'; sync(); });
  app.querySelectorAll('input[name="areamode"]').forEach((r) => r.addEventListener('change', (e) => { draft.areaMode = e.target.value; sync(); }));
  $('#areasearch').addEventListener('change', (e) => { draft.areaSearch = e.target.checked; sync(); });
  $('#days').addEventListener('input', (e) => { draft.days = e.target.value; sync(); });
  $('#per').addEventListener('input', (e) => { draft.perPlatform = e.target.value; sync(); });
  $('#idle').addEventListener('input', (e) => { draft.idleMinutes = e.target.value; sync(); });
  $('#comments').addEventListener('change', (e) => { draft.comments = e.target.checked; sync(); });
  $('#goalon').addEventListener('change', (e) => { draft.goalOn = e.target.checked; sync(); });
  $('#goaln').addEventListener('input', (e) => { draft.leadTarget = e.target.value; sync(); });
  $('#goalh').addEventListener('input', (e) => { draft.maxHours = e.target.value; sync(); });
  app.querySelectorAll('[name=pace]').forEach((r) => r.addEventListener('change', () => { draft.pace = r.value; sync(); }));
  $('#risk').addEventListener('change', (e) => { draft.acceptRisk = e.target.checked; sync(); });
  $('#restart').addEventListener('change', (e) => { draft.restart = e.target.checked; });
  foot.hidden = false;
  $('#fbtns').innerHTML = '<button id="cancel">Cancel</button> <button class="primary" id="start">Start</button>';
  $('#cancel').addEventListener('click', () => api('/action', { type: 'cancel' }));
  $('#start').addEventListener('click', start);
  sync();
}
const removed = [];
function showRemoved() {
  const n = $('#kwremoved'); if (!n) return;
  n.hidden = !removed.length;
  $('#kwlast').textContent = removed.length ? removed[removed.length - 1] : '';
}
function allKeywords() { return [...new Set([...draft.keywords, ...draft.extra.split(',').map((s) => s.trim()).filter(Boolean)])]; }
function picked() { return S.platforms.filter((p) => draft.choice[p.id] === 'search'); }
// the same sum as estimateMinutes in collect-browser.js: about 5 new posts per round of scrolling
function minutes(searches, platforms, target) {
  const pace = S.paces[draft.pace] || S.paces.normal; const avg = ([a, b]) => (a + b) / 2;
  const batch = S.scrolls * (avg(pace.scroll) + pace.readChance * avg(pace.read)) + 1;
  const batches = Math.max(searches, target ? platforms * Math.ceil(target / 5) : searches);
  const perPost = avg(pace.load) + 3 * (avg(pace.scroll) + pace.readChance * avg(pace.read)) + avg(pace.between) / 3 + 1;
  const posts = draft.comments ? platforms * (target || 10) : 0;
  return Math.max(1, Math.round((batches * batch + searches * (avg(pace.load) + avg(pace.between)) + posts * perPost + platforms * (avg(pace.platform) + avg(pace.load))) / 60));
}
const intIn = (v, lo, hi) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi; };
function sync() {
  const ps = picked(); const kws = allKeywords();
  const groups = draft.groups.split('\n').map((s) => s.trim()).filter(Boolean);
  const searches = ps.reduce((n, p) => n + kws.length * (p.id === 'facebook' && groups.length ? groups.length : 1), 0);
  const risky = ps.filter((p) => p.risky && !p.riskAccepted);
  $('#riskbox').hidden = !risky.length; $('#risknames').textContent = risky.map((p) => p.name).join(', ');
  $('#fbcard').hidden = draft.choice.facebook !== 'search';
  const login = ps.filter((p) => p.loggedIn === false).map((p) => p.name);
  const web = S.platforms.filter((p) => draft.choice[p.id] === 'web' && p.source !== 'web').map((p) => p.name);
  const checking = S.phase === 'checking';
  let why = '';
  if (checking) why = 'Checking your logins…';
  else if (!ps.length) why = 'Choose at least one platform to search.';
  else if (!kws.length) why = 'Choose at least one keyword.';
  else if (risky.length && !draft.acceptRisk) why = 'Tick the account-risk box to include ' + risky.map((p) => p.name).join(', ') + '.';
  else if (draft.areaMode === 'only' && !draft.area.trim()) why = 'Only posts from your area: type your city, state or country.';
  else if (!draft.goalOn && !intIn(draft.perPlatform, 1, S.limits.perPlatformMax)) why = 'Posts per platform: a whole number from 1 to ' + S.limits.perPlatformMax + '.';
  else if (!intIn(draft.idleMinutes, 1, S.limits.idleMax)) why = 'Minutes without a new result: a whole number from 1 to ' + S.limits.idleMax + '.';
  else if (draft.goalOn && !intIn(draft.leadTarget, 1, S.limits.goalMax)) why = 'Lead goal: a whole number of leads from 1 to ' + S.limits.goalMax + '.';
  else if (draft.goalOn && !intIn(draft.maxHours, 1, S.limits.hoursMax)) why = 'Stop the lead goal after: a whole number of hours from 1 to ' + S.limits.hoursMax + '.';
  else if (draft.goalOn && !draft.comments) why = 'The lead goal counts the leads in comments: tick "Also read the comments".';
  $('#start').disabled = !!why;
  const per = draft.goalOn ? S.goalRoundPosts || 25 : Number(draft.perPlatform);
  $('#per').disabled = draft.goalOn;
  $('#pernote').textContent = draft.goalOn ? 'With a lead goal this number does not apply: each round takes up to ' + per + ' new posts per platform, and rounds go on until the goal is reached or the hours are up.' : '';
  const all = searches * (draft.areaSearch && draft.area.trim() ? 2 : 1);
  const first = minutes(all, ps.length, per); const hours = Number(draft.maxHours);
  $('#sum').innerHTML = why ? esc(why) : (login.length ? 'Log in first: <b>' + esc(login.join(', ')) + '</b>. Then ' : '')
    + (draft.goalOn ? 'search ' + esc(ps.map((p) => p.name).join(', ')) + ' in rounds of up to ' + per + ' posts each until ' + Number(draft.leadTarget) + ' leads are kept, for at most ' + hours + ' h from Start. The first round takes about ' + first + ' min.'
      + (first > hours * 60 ? ' <b>That is longer than your ' + hours + '-hour limit: the search stops at the limit.</b>' : '')
      : 'search ' + esc(ps.map((p) => p.name).join(', ')) + ' for ' + per + ' post' + (per === 1 ? '' : 's') + ' each: about ' + first + ' min, longer if results are sparse (a platform stops after ' + Number(draft.idleMinutes) + ' min without a new one).')
    + ' The window is minimized.' + (web.length ? ' Web search from now on: ' + esc(web.join(', ')) + '.' : '');
}
async function start() {
  $('#start').disabled = true;
  const r = await api('/submit', { choice: draft.choice, keywords: allKeywords(), days: Number(draft.days), pace: draft.pace, groups: draft.groups.split('\n').map((s) => s.trim()).filter(Boolean), acceptRisk: draft.acceptRisk, restart: draft.restart, perPlatform: Number(draft.perPlatform), idleMinutes: Number(draft.idleMinutes), comments: draft.comments, leadTarget: draft.goalOn ? Number(draft.leadTarget) : 0, maxHours: Number(draft.maxHours), area: draft.area.trim(), areaMode: draft.areaMode, areaSearch: draft.areaSearch }).catch(() => ({ error: 'The Social Lead Finder script is not answering.' }));
  if (r.error) { const e = $('#error'); e.textContent = r.error; e.hidden = false; window.scrollTo(0, 0); sync(); }
}
let groupsSeen = '';
function renderGroups(force) {
  const g = S.fbGroups; const key = JSON.stringify(g) + (force ? draft.groups : '');
  if (key === groupsSeen && !force) return; groupsSeen = key;
  const note = $('#fbnote'); const list = $('#fblist'); if (!note || !list) return;
  if (!g) return;
  note.textContent = g.status === 'looking' ? 'Looking in your Facebook groups list… (a tab opens and closes again)'
    : g.status === 'login' ? 'Log in to Facebook first (choose Search for Facebook and press Start, or log in in a tab of this window), then try again.'
      : g.status === 'check' ? 'Facebook showed a verification check; complete it and try again.'
        : g.status === 'none' ? 'No groups found in your Facebook groups list.' : g.list.length + ' groups you belong to. Tick the ones to search, local ones first.';
  const have = new Set(draft.groups.split('\n').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean));
  list.innerHTML = (g.list || []).map((x) => '<label><input type="checkbox" data-g="' + esc(x.url) + '"' + (have.has(x.url.replace(/\/$/, '')) ? ' checked' : '') + '> ' + esc(x.name) + '</label>').join('');
}
function updateChoose() {
  for (const p of S.platforms) { const el = document.getElementById('st-' + p.id); if (el) el.innerHTML = statusBadge(p); }
  const lc = $('#lc'); if (lc) lc.textContent = S.loginCheck === 'checking' ? 'Checking your logins…' : S.loginCheck ? 'Logins checked at ' + new Date(S.loginCheck).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  renderGroups(false);
  sync();
}

// ------------------------------------------------------------ the run
function renderRun() {
  foot.hidden = !['login', 'search', 'wall'].includes(S.phase);
  if (!foot.hidden) {
    $('#sum').textContent = S.phase === 'login' ? 'Waiting for your logins.' : 'Searching. The window is minimized; you can keep working.';
    if (!$('#cancel')) { $('#fbtns').innerHTML = '<button id="cancel">Stop</button>'; $('#cancel').addEventListener('click', () => { if (confirm('Stop now? What has been found so far is kept.')) api('/action', { type: 'cancel' }); }); }
  }
  let h = '';
  if (S.phase === 'login') {
    h = '<h1>Log in yourself</h1><p class="muted">The login pages opened in new tabs of this window. Log in on each one; this page notices by itself and then starts the search. This tool never sees your password.' + '</p><section class="card">'
      + Object.entries(S.login).map(([id, st]) => { const p = S.platforms.find((x) => x.id === id);
        return '<div class="row"><div><span class="name">' + esc(p.name) + '</span>' + (st === 'done' ? '<span class="badge b-ok">logged in</span>' : st === 'skipped' ? '<span class="badge b-wait">skipped</span>' : '<span class="badge b-no">waiting for you</span>') + '</div><div>'
          + (st === 'waiting' ? '<button data-a="reopen" data-p="' + id + '">Show login page</button> <button data-a="skip" data-p="' + id + '">Skip ' + esc(p.name) + '</button>' : '') + '</div></div>'; }).join('') + '</section>';
  } else if (S.phase === 'search' || S.phase === 'wall') {
    const g = S.progress || {}; const target = g.target || 1;
    const said = { waiting: 'waiting', searching: 'searching…', target: 'done: reached the number wanted', idle: 'stopped: no new post for ' + g.idleMinutes + ' min', end: 'done: no more results for these keywords', stopped: 'stopped', skipped: 'skipped', comments: 'reading comments…' };
    h = '<h1>Searching…' + (S.goal ? ' round ' + S.goal.round : '') + '</h1><p class="muted">The window is minimized and browses slowly, like a person. You can keep working; restore it any time to see this page.</p>'
      + (S.goal ? '<section class="card"><p><b>Lead goal: ' + S.goal.kept + ' of ' + S.goal.target + ' leads</b>' + (S.review === 'agent' ? ' kept after your AI agent&#39;s check' : '') + (S.goal.round > 1 ? ' before this round. This round searches the same keywords further down the results, skipping everything already found.' : ' so far (your AI agent checks them after this round).')
        + (S.goal.until ? ' The search stops at ' + new Date(S.goal.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' at the latest.' : '') + '</p></section>' : '')
      + (S.wall ? '<div class="warn"><b>' + esc(S.wall.name) + '</b> ' + (S.wall.kind === 'login' ? 'wants you to log in' : 'is showing a security check') + '. Please do it yourself in the ' + esc(S.wall.name) + ' tab of this window; the search continues by itself. <button data-a="skip" data-p="' + esc(S.wall.platform) + '">Skip ' + esc(S.wall.name) + '</button></div>' : '')
      + '<section class="card">' + (g.current ? '<p>Now: ' + esc(g.current) + '</p>' : '')
      + Object.entries(g.platforms || {}).map(([id, st]) => { const name = (S.platforms.find((x) => x.id === id) || {}).name || id;
        return '<div style="margin:12px 0"><div class="inline" style="justify-content:space-between"><span class="name">' + esc(name) + '</span><span class="muted">' + st.found + ' of ' + target + ' posts · ' + esc(said[st.status] || st.status) + '</span></div>'
          + '<div class="bar"><i style="width:' + Math.min(100, Math.round(100 * st.found / target)) + '%"></i></div>'
          + (st.offTopic ? '<p class="sub">' + st.offTopic + ' off-topic post' + (st.offTopic === 1 ? '' : 's') + ' dropped</p>' : '')
          + (st.tooOld ? '<p class="sub">' + st.tooOld + ' older than your date window, dropped</p>' : '')
          + (st.commentsTodo ? '<p class="sub">Comments read on ' + st.commentsRead + ' of ' + st.commentsTodo + ' posts · ' + st.leads + ' potential lead' + (st.leads === 1 ? '' : 's') + '</p>' : '') + '</div>'; }).join('')
      + '<p class="sub">Each platform stops at ' + target + ' posts, or after ' + g.idleMinutes + ' minutes without a new one.</p></section>'
      + (S.skipped?.length ? '<p class="muted">Skipped this time: ' + esc(S.skipped.map((id) => (S.platforms.find((x) => x.id === id) || {}).name || id).join(', ')) + '</p>' : '');
  } else if (S.phase === 'done') {
    h = '<h1>Done</h1><section class="card"><p>' + esc(S.message || '') + '</p>' + (S.lines || []).map((l) => '<p class="muted">' + esc(l) + '</p>').join('') + '</section>'
      + '<p class="muted">' + (S.review === 'agent' ? 'Your AI agent now checks that every post and lead is really about your business. Then the <b>Search results</b> and <b>Leads in comments</b> pages open here, in new tabs.'
        : 'The <b>Search results</b> and <b>Leads in comments</b> pages are open in new tabs of this window.') + ' Tick the ones you want to answer there, and choose how the replies get written. This tab stays open; you can close the window when you are done.</p>';
  } else {
    h = '<h1>' + (S.phase === 'cancelled' ? 'Stopped' : 'Finished') + '</h1><section class="card"><p>' + esc(S.message || '') + '</p></section><p class="muted">You can close this window.</p>';
  }
  app.innerHTML = h;
  app.querySelectorAll('[data-a]').forEach((b) => b.addEventListener('click', () => api('/action', { type: b.dataset.a, platform: b.dataset.p })));
}

async function poll() {
  try { S = await api('/state'); lost = 0; } catch {
    if (++lost > 3 && view !== 'gone') { view = 'gone'; foot.hidden = true; app.innerHTML = '<h1>Social Lead Finder</h1><section class="card"><p>The search script has finished or stopped. You can close this window.</p></section>'; }
    return setTimeout(poll, 2000);
  }
  const nt = document.getElementById('notice'); nt.hidden = !S.notice; nt.textContent = S.notice || '';
  const v = viewOf(S);
  if (v !== view) { view = v; foot.hidden = true; $('#fbtns').innerHTML = ''; v === 'choose' ? renderChoose() : renderRun(); }
  else if (v === 'choose') updateChoose(); else renderRun();
  if (S.phase === 'done' || S.phase === 'cancelled') return; // the final page stays as it is after the script ends
  setTimeout(poll, 1200);
}
poll();
</script></body></html>`;
