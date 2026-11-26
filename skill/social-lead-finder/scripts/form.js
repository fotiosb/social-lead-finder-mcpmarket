// social-lead-finder / form.js
// The search form shown in the Social Lead Finder window before every browser search.
// The user says what they promote (saved in the settings), picks the platforms (one or several,
// logged in or not), the keywords (with ideas from their AI agent and quick ones), the
// date window, the speed, how many posts to find per platform and how many minutes a platform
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
ul.lines{margin:10px 0 0;padding-left:20px}ul.lines li{margin:5px 0;line-height:1.45}.glist{max-height:260px;overflow:auto;margin:8px 0}.glist label{display:flex;gap:8px;align-items:flex-start;padding:3px 0}.glist input{margin-top:4px;flex:none}.lc{font-size:13px;margin-left:8px}
.fld{display:block;margin:10px 0 0;font-weight:600;font-size:14px}.fld textarea,.fld input{margin-top:4px;font-weight:400}.req{font-size:12px;font-weight:600;color:var(--warn);margin-left:4px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}@media (max-width:560px){.two{grid-template-columns:1fr}}
.stack{border:0;padding:0;margin:0;display:grid;gap:4px}.stack legend{padding:0;margin-bottom:4px}.stack label{display:block}
.ideas{margin-top:12px;padding-top:10px;border-top:1px solid var(--line)}button.chip.idea{border:1px dashed var(--line);background:var(--card);font-size:13px;padding:3px 10px}button.chip.idea:hover{border-color:var(--accent)}
.goal{margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}.goal input[type=number]{width:5em}
.warn{background:var(--warn-bg);color:var(--ink);border-radius:8px;padding:10px 12px;margin-top:10px}.err{background:var(--bad-bg);color:var(--bad);border-radius:8px;padding:10px 12px;margin:10px 0}
footer{position:fixed;left:0;right:0;bottom:0;background:var(--card);border-top:1px solid var(--line)}footer .in{max-width:760px;margin:0 auto;padding:12px 16px;display:flex;gap:12px;align-items:center}
footer .sum{flex:1;font-size:13px;color:var(--muted)}.bar{height:8px;background:var(--chip);border-radius:99px;overflow:hidden;margin:10px 0}.bar i{display:block;height:100%;background:var(--accent);transition:width .4s}
a{color:var(--accent)}[hidden]{display:none!important}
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
  const pr = S.profile || {};
  draft = { choice: Object.fromEntries(S.platforms.map((p) => [p.id, p.choice])), keywords: [...S.selectedKeywords], extra: '', days: S.days, pace: S.pace, groups: (S.groups || []).join('\n'), acceptRisk: false, restart: false, perPlatform: S.perPlatform, idleMinutes: S.idleMinutes, comments: S.comments !== false, goalOn: S.leadTarget > 0, leadTarget: S.leadTarget || 10, maxHours: S.maxHours || 4, area: S.area || '', areaMode: S.areaMode || 'first', areaSearch: !!S.areaSearch,
    profile: { name: pr.name || '', description: pr.description || '', leads: pr.leads || '', offerings: (pr.offerings || []).join(', ') } };
  const kw1 = () => String(draft.keywords[0] || 'your keyword').replace(/["“”]/g, '');
  app.innerHTML = '<h1>Social Lead Finder</h1><p class="muted">Choose what to search this time. It only reads: it never posts, likes, follows, joins or messages anyone.</p>'
    + '<div id="error" class="err" hidden></div>'
    + '<section class="card" id="prof"><h2>What you are promoting</h2><p class="sub">Anything: a product, a service, a shop, an app, a course, a cause. Your AI agent uses this to judge which posts and comments are real leads and to write the replies. It is saved for next time.</p>'
    + '<label class="fld">What are you promoting? <span class="req">required</span><textarea id="pdesc" maxlength="' + S.profileLimits.description + '" placeholder="A sentence or two: what it is, who it is for, where you deliver or work. For example: Handmade leather sandals, sold online with delivery across Europe.">' + esc(draft.profile.description) + '</textarea></label>'
    + '<label class="fld">Who would be a good lead? <span class="muted">(optional)</span><textarea id="pleads" maxlength="' + S.profileLimits.leads + '" placeholder="For example: people asking where to buy comfortable sandals, comparing brands, or praising handmade footwear.">' + esc(draft.profile.leads) + '</textarea></label>'
    + '<div class="two"><label class="fld">Products or services <span class="muted">(comma separated, optional)</span><input type="text" id="poffer" value="' + esc(draft.profile.offerings) + '" placeholder="For example: leather sandals, custom sizing"></label>'
    + '<label class="fld">Name <span class="muted">(business, brand or product; optional)</span><input type="text" id="pname" maxlength="' + S.profileLimits.name + '" value="' + esc(draft.profile.name) + '"></label></div></section>'
    + '<section class="card"><h2>Platforms</h2><div class="tools"><button data-q="logged">Logged-in only</button><button data-q="all">All</button><button data-q="none">None</button><button id="refresh">Check logins again</button><span class="lc muted" id="lc"></span></div>'
    + S.platforms.map((p) => '<div class="row"><div><span class="name">' + esc(p.name) + '</span><span id="st-' + p.id + '">' + statusBadge(p) + '</span>'
      + (p.risky ? '<span class="badge b-risk">account risk</span>' : '') + '</div>'
      + '<div class="seg" role="radiogroup" aria-label="' + esc(p.name) + '">'
      + ['search', 'skip', 'web'].map((c) => '<label><input type="radio" name="c-' + p.id + '" value="' + c + '"' + (draft.choice[p.id] === c ? ' checked' : '') + '>' + ({ search: 'Search', skip: 'Not this time', web: 'Web search' })[c] + '</label>').join('')
      + '</div>' + (p.note ? '<div class="sub">' + esc(p.note) + '</div>' : '') + '</div>').join('')
    + '<p class="sub" style="margin-top:8px">Not logged in? Choose <b>Search</b> anyway: after you press Start, its login page opens in this window and you log in yourself (this tool never sees your password). <b>Web search</b> moves a platform to free web search, which your AI agent runs, from now on.</p>'
    + '<label class="warn" id="riskbox" hidden><input type="checkbox" id="risk"><span>I understand that <span id="risknames"></span> can restrict accounts that browse automatically, and I want to search them in this window anyway.</span></label></section>'
    + '<section class="card"><h2>Keywords</h2><p class="sub">Words and short phrases people would type when they ask about it or talk about it. Each one is searched on every chosen platform.</p>'
    + '<div class="chips" id="kws"></div><p class="sub" id="kwremoved" hidden>Removed: <span id="kwlast"></span> · <a href="#" id="kwundo">Undo</a> (untick a keyword to remove it; removed keywords are not kept for next time)</p>'
    + '<p class="sub" style="margin-top:10px">Add your own (separate them with commas; they go to the top of the list):</p><input type="text" id="extra" placeholder="">'
    + '<div class="ideas"><div class="tools"><button id="ideasbtn">Ask my AI agent for keyword ideas</button><span class="lc muted" id="ideasnote"></span></div>'
    + '<div id="agentideas"></div><div id="quickideas"></div></div></section>'
    + '<section class="card" id="fbcard"><h2>Facebook groups</h2><p class="sub">Searching inside groups finds people asking far better than Facebook&#39;s search across all posts, which mostly returns ads and posts from far away. Public groups can be searched without joining.</p>'
    + '<div class="tools"><button id="fbdisc">Find public groups about this</button><button id="fbfind">Groups I belong to</button></div>'
    + '<p class="sub" id="fbdnote"></p><div id="fbdlist" class="glist"></div>'
    + '<p class="sub" id="fbnote"></p><div id="fblist" class="glist"></div>'
    + '<p class="sub" style="margin-top:8px">Groups to search inside, one link per line:</p><textarea id="groups" placeholder="https://www.facebook.com/groups/...">' + esc(draft.groups) + '</textarea></section>'
    + '<section class="card opts"><h2>How many results</h2>'
    + '<div class="inline"><label>Find <input type="number" id="per" min="1" max="' + S.limits.perPlatformMax + '" value="' + esc(draft.perPlatform) + '"> on-topic posts per platform</label></div><p class="sub" id="pernote"></p>'
    + '<div class="inline"><label><span id="idlelabel">Stop a platform after</span> <input type="number" id="idle" min="1" max="' + S.limits.idleMax + '" value="' + esc(draft.idleMinutes) + '"> minutes without a new result (up to ' + S.limits.idleMax + ')</label></div>'
    + '<p class="sub" id="idlenote">It keeps searching each platform, keyword after keyword, until it has that many posts. If no new post turns up for that many minutes, that platform stops and the next one starts. Posts that are not about your keywords are dropped and not counted.</p>'
    + '<label><input type="checkbox" id="comments"' + (draft.comments ? ' checked' : '') + '> Also read the comments of every post found (people asking there are leads too; takes longer)</label>'
    + '<div class="goal"><label><input type="checkbox" id="goalon"' + (draft.goalOn ? ' checked' : '') + '> Lead goal: keep searching until I have <input type="number" id="goaln" min="1" max="' + S.limits.goalMax + '" value="' + esc(draft.leadTarget) + '"> leads</label>'
    + '<div class="inline"><label>Stop anyway after <input type="number" id="goalh" min="1" max="' + S.limits.hoursMax + '" value="' + esc(draft.maxHours) + '"> hours</label></div>'
    + '<p class="sub">A lead is a post or a comment where someone asks for something (a price, a recommendation, where to get it, how it works) or shows interest in the subject: praise, a positive comment, wanting it. Only the leads your AI agent keeps after its check count.</p>'
    + '<p class="sub">With a lead goal there is no number of posts per platform. Each platform is searched until the minutes above pass without a new post, then the next platform, and so on, round after round. After each round your AI agent checks what was found, adds keywords that fit what you promote where few were found, and the next round starts with the searches not done yet. Once every keyword has been searched, it looks further back in time (60, 120, 240 days, then a year). It stops when the goal is reached or the hours are up.</p></div></section>'
    + '<section class="card opts"><h2>Options</h2><div class="inline"><label>Posts from the last <input type="number" id="days" min="1" max="365" value="' + esc(draft.days) + '"> days</label></div>'
    + '<fieldset class="stack"><legend>Speed of navigation</legend>' + [['normal', 'Normal (Human Like)', ''], ['slow', 'Slower (Safer)', 'about twice as long'], ['slowest', 'Slowest (Safest)', 'about three times as long']].map(([v, l, n]) => '<label><input type="radio" name="pace" value="' + v + '"' + ((S.paces[draft.pace] ? draft.pace : 'normal') === v ? ' checked' : '') + '> ' + l + (n ? ' <span class="muted">(' + n + ')</span>' : '') + '</label>').join('') + '</fieldset>'
    + '<div class="goal"><div class="inline"><label>Your area (optional): <input type="text" id="area" style="min-width:16em" placeholder="city, region or country, for example: Austin, Texas, USA" value="' + esc(draft.area) + '"></label></div>'
    + '<div class="inline"><label><input type="radio" name="areamode" value="first"' + (draft.areaMode !== 'only' ? ' checked' : '') + '> Posts from anywhere, the ones naming my area marked first</label></div>'
    + '<div class="inline"><label><input type="radio" name="areamode" value="only"' + (draft.areaMode === 'only' ? ' checked' : '') + '> Only posts and leads that name my area (the others are left out; you can bring them back)</label></div>'
    + '<label><input type="checkbox" id="areasearch"' + (draft.areaSearch ? ' checked' : '') + '> Also search each keyword with the area added (for example "<span id="areaex"></span>"; more searches)</label>'
    + '<p class="sub">A post names your area when its text or its group mentions one of the places you type (separate them with commas). Most posts name no place, so "only" finds fewer but closer ones.</p></div>'
    + '<label><input type="checkbox" id="restart"> Repeat searches already done in this sweep</label>'
    + '<p class="sub">Your choices are saved when you press Start; next time this form opens with them.</p></section>';
  renderKeywords();
  const areaEx = () => { $('#areaex').textContent = kw1() + ' ' + (draft.area.split(',')[0].trim() || 'your town'); };
  const extraPh = () => { $('#extra').placeholder = 'for example: best ' + kw1() + ', ' + kw1() + ' recommendation'; };
  areaEx(); extraPh();
  app.querySelectorAll('.seg input').forEach((r) => r.addEventListener('change', () => { draft.choice[r.name.slice(2)] = r.value; sync(); }));
  $('#kws').addEventListener('change', (e) => {
    const c = e.target.closest('input[data-k]'); if (!c || c.checked) return;
    const k = c.dataset.k; draft.keywords = draft.keywords.filter((x) => x !== k); removed.push(k);
    renderKeywords(); showRemoved(); areaEx(); extraPh(); sync(); quickSoon();
  });
  $('#kwundo').addEventListener('click', (e) => {
    e.preventDefault(); const k = removed.pop(); if (k === undefined) return;
    addKeyword(k, true); showRemoved();
  });
  // a keyword idea: press it to add it to the keywords
  if (!app.dataset.ideas) {
    app.dataset.ideas = '1';
    app.addEventListener('click', (e) => {
      const b = e.target.closest('[data-idea]'); if (!b) return;
      e.preventDefault(); addKeyword(b.dataset.idea, false); b.remove();
    });
  }
  $('#ideasbtn').addEventListener('click', () => {
    $('#ideasnote').textContent = 'Asking your AI agent…';
    api('/action', { type: 'ideas', profile: profileNow(), keywords: allKeywords(), area: draft.area, platforms: picked().map((p) => p.id) }).then((r) => { if (r && r.error) $('#ideasnote').textContent = r.error; });
  });
  const prof = (k, el) => $(el).addEventListener('input', (e) => { draft.profile[k] = e.target.value; sync(); quickSoon(); });
  prof('description', '#pdesc'); prof('leads', '#pleads'); prof('offerings', '#poffer'); prof('name', '#pname');
  app.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
    for (const p of S.platforms) draft.choice[p.id] = b.dataset.q === 'all' ? 'search' : b.dataset.q === 'none' ? (draft.choice[p.id] === 'web' ? 'web' : 'skip') : (p.loggedIn ? 'search' : draft.choice[p.id] === 'web' ? 'web' : 'skip');
    app.querySelectorAll('.seg input').forEach((r) => { r.checked = draft.choice[r.name.slice(2)] === r.value; }); sync();
  }));
  $('#refresh').addEventListener('click', () => { $('#lc').textContent = 'Checking your logins…'; api('/action', { type: 'refresh' }); });
  // what the user types becomes keywords at the top of the list: on a comma, Enter, or leaving the box
  const typed = (all) => {
    const el = $('#extra'); const parts = el.value.split(',');
    const done = all ? parts : parts.slice(0, -1);
    if (!done.some((k) => k.trim())) return;
    addKeyword(done, true);
    el.value = all ? '' : parts[parts.length - 1]; draft.extra = el.value; sync();
  };
  $('#extra').addEventListener('input', (e) => { draft.extra = e.target.value; if (e.target.value.includes(',')) typed(false); sync(); quickSoon(); });
  $('#extra').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); typed(true); } });
  $('#extra').addEventListener('blur', () => typed(true));
  $('#groups').addEventListener('input', (e) => { draft.groups = e.target.value; sync(); renderGroups(true); });
  $('#fbfind').addEventListener('click', () => { $('#fbnote').textContent = 'Looking in your Facebook groups list… (a tab opens and closes again)'; api('/action', { type: 'fb-groups' }); });
  $('#fbdisc').addEventListener('click', () => { $('#fbdnote').textContent = 'Looking for public groups about this: Facebook\'s own group search, and your AI agent searches the web for the biggest groups (a tab opens and closes again; it takes a minute or two)'; api('/action', { type: 'fb-discover', keywords: allKeywords(), area: draft.area, profile: profileNow() }); });
  app.querySelectorAll('.glist').forEach((l) => l.addEventListener('change', (e) => {
    const c = e.target.closest('input[data-g]'); if (!c) return;
    const have = draft.groups.split('\n').map((s) => s.trim()).filter(Boolean);
    const next = c.checked ? [...new Set([...have, c.dataset.g])] : have.filter((u) => u.replace(/\/$/, '') !== c.dataset.g.replace(/\/$/, ''));
    draft.groups = next.join('\n'); $('#groups').value = draft.groups; sync(); renderGroups(true);
  }));
  $('#area').addEventListener('input', (e) => { draft.area = e.target.value; areaEx(); sync(); });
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
  sync(); quickSoon(0); renderIdeas(true);
}
const removed = [];
function showRemoved() {
  const n = $('#kwremoved'); if (!n) return;
  n.hidden = !removed.length;
  $('#kwlast').textContent = removed.join(', ');
  $('#kwundo').textContent = removed.length ? 'Undo "' + removed[removed.length - 1] + '"' : 'Undo';
}
function renderKeywords() {
  $('#kws').innerHTML = draft.keywords.map((k) => '<label class="chip"><input type="checkbox" data-k="' + esc(k) + '" checked>' + esc(k) + '</label>').join('') || '<span class="muted">No keywords yet: type some below (separate them with commas), or press a keyword idea.</span>';
}
const bareKw = (k) => String(k || '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
// one or more keywords: the ones the user types go to the top, ideas they press to the end; never twice
// (typed ones stay in the order typed, after the ones typed earlier)
const typedKw = [];
function addKeyword(ks, top) {
  const add = (Array.isArray(ks) ? ks : [ks]).map((k) => String(k || '').trim()).filter(Boolean);
  let next;
  if (top) {
    const rest = draft.keywords.filter((k) => !add.some((x) => bareKw(x) === bareKw(k)));
    let at = 0; while (at < rest.length && typedKw.includes(bareKw(rest[at]))) at++;
    next = [...rest.slice(0, at), ...add, ...rest.slice(at)];
    add.forEach((k) => typedKw.push(bareKw(k)));
  } else next = [...draft.keywords, ...add];
  draft.keywords = next.filter((k, i) => next.findIndex((x) => bareKw(x) === bareKw(k)) === i);
  renderKeywords(); sync(); renderIdeas(true); quickSoon();
}
function allKeywords() {
  const all = [...draft.keywords, ...draft.extra.split(',').map((s) => s.trim()).filter(Boolean)];
  return all.filter((k, i) => all.findIndex((x) => bareKw(x) === bareKw(k)) === i);
}
function profileNow() { return { name: draft.profile.name.trim(), description: draft.profile.description.trim(), leads: draft.profile.leads.trim(), offerings: draft.profile.offerings.split(',').map((s) => s.trim()).filter(Boolean) }; }
// keyword ideas: from the AI agent (when asked) and quick ones from simple rules, both left out once chosen
const ideaChip = (x) => '<button class="chip idea" data-idea="' + esc(x.keyword) + '"' + (x.why ? ' title="' + esc(x.why) + '"' : '') + '>+ ' + esc(x.keyword) + '</button>';
const fresh = (list) => (list || []).filter((x) => !allKeywords().some((k) => bareKw(k) === bareKw(x.keyword)));
let ideasSeen = '';
function renderIdeas(force) {
  const I = S.ideas || {}; const key = JSON.stringify(I) + (force ? allKeywords().join('|') : '');
  if (key === ideasSeen && !force) return; ideasSeen = key;
  const note = $('#ideasnote'); const box = $('#agentideas'); if (!note || !box) return;
  const ago = (t) => { const m = Math.round((Date.now() - Date.parse(t)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : 'earlier'; };
  note.textContent = I.status === 'waiting' ? 'Waiting for your AI agent… (it answers in the chat where it runs this tool, usually within a minute or two)'
    : I.status === 'timeout' ? 'Your AI agent has not answered. Ask it in its chat to write the keyword ideas the form asked for, or use the quick ideas below.'
      : I.status === 'ready' ? 'Ideas from your AI agent (' + ago(I.at) + '): press one to add it. Hover for why.' : '';
  const list = fresh(I.list);
  box.innerHTML = I.status === 'ready' ? (list.length ? '<div class="chips">' + list.map(ideaChip).join('') + '</div>' : '<p class="sub">All of your AI agent&#39;s ideas are in your keywords.</p>') : '';
  $('#ideasbtn').textContent = I.status === 'ready' ? 'Ask my AI agent for more ideas' : 'Ask my AI agent for keyword ideas';
  $('#ideasbtn').disabled = I.status === 'waiting';
}
let quickTimer = null;
function quickSoon(ms) {
  clearTimeout(quickTimer);
  quickTimer = setTimeout(async () => {
    const r = await api('/action', { type: 'quick-ideas', profile: profileNow(), keywords: allKeywords(), area: draft.area }).catch(() => null);
    const list = fresh(r && r.ideas); const box = $('#quickideas'); if (!box) return;
    box.innerHTML = list.length ? '<p class="sub" style="margin-top:8px">Quick ideas from your description (simple rules, no AI):</p><div class="chips">' + list.slice(0, 12).map(ideaChip).join('') + '</div>' : '';
  }, ms === undefined ? 700 : ms);
}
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
  else if (draft.profile.description.trim().length < 10) why = 'Describe what you are promoting (at the top of this page).';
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
  const per = draft.goalOn ? 0 : Number(draft.perPlatform);
  $('#per').disabled = draft.goalOn;
  $('#pernote').textContent = draft.goalOn ? 'With a lead goal this number does not apply: each platform is searched until nothing new turns up for the minutes below.' : '';
  $('#idlelabel').textContent = draft.goalOn ? 'Move on to the next platform after' : 'Stop a platform after';
  $('#idlenote').hidden = draft.goalOn;
  const all = searches * (draft.areaSearch && draft.area.trim() ? 2 : 1);
  const first = minutes(all, ps.length, per); const hours = Number(draft.maxHours);
  $('#sum').innerHTML = why ? esc(why) : (login.length ? 'Log in first: <b>' + esc(login.join(', ')) + '</b>. Then ' : '')
    + (draft.goalOn ? 'search ' + esc(ps.map((p) => p.name).join(', ')) + ', one platform after another, round after round, until ' + Number(draft.leadTarget) + ' leads are kept or ' + hours + ' h have passed.'
      : 'search ' + esc(ps.map((p) => p.name).join(', ')) + ' for ' + per + ' post' + (per === 1 ? '' : 's') + ' each: about ' + first + ' min, longer if results are sparse (a platform stops after ' + Number(draft.idleMinutes) + ' min without a new one).')
    + ' The window is minimized.' + (web.length ? ' Web search from now on: ' + esc(web.join(', ')) + '.' : '');
}
async function start() {
  $('#start').disabled = true;
  const r = await api('/submit', { choice: draft.choice, keywords: allKeywords(), days: Number(draft.days), pace: draft.pace, groups: draft.groups.split('\n').map((s) => s.trim()).filter(Boolean), acceptRisk: draft.acceptRisk, restart: draft.restart, perPlatform: Number(draft.perPlatform), idleMinutes: Number(draft.idleMinutes), comments: draft.comments, leadTarget: draft.goalOn ? Number(draft.leadTarget) : 0, maxHours: Number(draft.maxHours), area: draft.area.trim(), areaMode: draft.areaMode, areaSearch: draft.areaSearch, profile: profileNow() }).catch(() => ({ error: 'The Social Lead Finder script is not answering.' }));
  if (r.error) { const e = $('#error'); e.textContent = r.error; e.hidden = false; window.scrollTo(0, 0); sync(); }
}
const have = () => new Set(draft.groups.split('\n').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean));
const groupRow = (x, meta) => '<label><input type="checkbox" data-g="' + esc(x.url) + '"' + (have().has(x.url.replace(/\/$/, '')) ? ' checked' : '') + '> <span>' + esc(x.name)
  + (meta ? ' <span class="muted">' + esc(meta) + '</span>' : '') + ' <a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">open</a></span></label>';
let groupsSeen = '';
function renderGroups(force) {
  const g = S.fbGroups; const d = S.fbDiscover; const key = JSON.stringify([g, d]) + (force ? draft.groups : '');
  if (key === groupsSeen && !force) return; groupsSeen = key;
  const note = $('#fbnote'); const list = $('#fblist'); const dnote = $('#fbdnote'); const dlist = $('#fbdlist'); if (!note || !list) return;
  const said = (x, what) => x.status === 'login' ? 'Log in to Facebook first (choose Search for Facebook and press Start, or log in in a tab of this window), then try again.'
    : x.status === 'check' ? 'Facebook showed a verification check; complete it and try again.' : what;
  if (g) {
    note.textContent = g.status === 'looking' ? 'Looking in your Facebook groups list… (a tab opens and closes again)'
      : said(g, g.status === 'none' ? 'No groups found in your Facebook groups list.' : g.list.length + ' groups you belong to. Tick the ones to search, local ones first.');
    list.innerHTML = (g.list || []).map((x) => groupRow(x, '')).join('');
  }
  if (d) {
    dnote.innerHTML = d.status === 'looking' ? 'Looking for public groups about this: Facebook&#39;s own group search, and your AI agent searches the web for the biggest groups (a tab opens and closes again; it takes a minute or two)'
      : esc(said(d, d.status === 'none' && !d.list.length ? 'No public groups about this were found. Try other keywords, or ask your AI agent in its chat.'
        : (d.status === 'none' ? 'No new public groups this time. ' : '') + d.list.length + ' public group' + (d.list.length === 1 ? '' : 's') + ' about this, the biggest and busiest first. Tick the ones to search inside (no need to join). '
          + 'To post replies in a group, open it and press Join yourself on Facebook; some groups ask a few questions or an admin approves you first. This tool never joins for you.'));
    dlist.innerHTML = (d.list || []).map((x) => groupRow(x, [x.meta, x.via === 'web' ? 'found by your AI agent on the web' : ''].filter(Boolean).join(' · '))).join('');
    const b = $('#fbdisc'); b.disabled = d.status === 'looking'; b.textContent = d.list && d.list.length ? 'Find 5 more groups' : 'Find public groups about this';
  }
}
function updateChoose() {
  for (const p of S.platforms) { const el = document.getElementById('st-' + p.id); if (el) el.innerHTML = statusBadge(p); }
  const lc = $('#lc'); if (lc) lc.textContent = S.loginCheck === 'checking' ? 'Checking your logins…' : S.loginCheck ? 'Logins checked at ' + new Date(S.loginCheck).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  renderGroups(false); renderIdeas(false);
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
    const g = S.progress || {}; const target = g.target || 0;
    const said = { waiting: 'waiting', searching: 'searching…', target: 'done: reached the number wanted', idle: (target ? 'stopped' : 'moved on') + ': no new post for ' + g.idleMinutes + ' min', end: 'done: all its searches done', stopped: 'stopped', skipped: 'skipped', comments: 'reading comments…', time: 'stopped: time limit' };
    h = '<h1>Searching…' + (S.goal ? ' round ' + S.goal.round : '') + '</h1><p class="muted">The window is minimized and browses slowly, like a person. You can keep working; restore it any time to see this page.</p>'
      + (S.goal ? '<section class="card"><p><b>Lead goal: ' + S.goal.kept + ' of ' + S.goal.target + ' leads</b>' + (S.review === 'agent' ? ' kept after your AI agent&#39;s check' : '') + (S.goal.round > 1 ? ' before this round. This round does the searches not done yet first, skipping every post already found' + (S.goal.days ? '; posts from the last ' + S.goal.days + ' days' : '') + '.' : ' so far (your AI agent checks them after this round).')
        + (S.goal.until ? ' The search stops at ' + new Date(S.goal.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' at the latest.' : '') + '</p></section>' : '')
      + (S.wall ? '<div class="warn"><b>' + esc(S.wall.name) + '</b> ' + (S.wall.kind === 'login' ? 'wants you to log in' : 'is showing a security check') + '. Please do it yourself in the ' + esc(S.wall.name) + ' tab of this window; the search continues by itself. <button data-a="skip" data-p="' + esc(S.wall.platform) + '">Skip ' + esc(S.wall.name) + '</button></div>' : '')
      + '<section class="card">' + (g.current ? '<p>Now: ' + esc(g.current) + '</p>' : '')
      + Object.entries(g.platforms || {}).map(([id, st]) => { const name = (S.platforms.find((x) => x.id === id) || {}).name || id;
        return '<div style="margin:12px 0"><div class="inline" style="justify-content:space-between"><span class="name">' + esc(name) + '</span><span class="muted">'
          + (target ? st.found + ' of ' + target + ' posts' : st.found + ' new post' + (st.found === 1 ? '' : 's')) + (st.of ? ' · ' + (st.searches || 0) + ' of ' + st.of + ' searches' : '') + ' · ' + esc(said[st.status] || st.status) + '</span></div>'
          + (target ? '<div class="bar"><i style="width:' + Math.min(100, Math.round(100 * st.found / target)) + '%"></i></div>' : '')
          + (st.offTopic ? '<p class="sub">' + st.offTopic + ' off-topic post' + (st.offTopic === 1 ? '' : 's') + ' dropped</p>' : '')
          + (st.tooOld ? '<p class="sub">' + st.tooOld + ' older than your date window, dropped</p>' : '')
          + (st.commentsTodo ? '<p class="sub">Comments read on ' + st.commentsRead + ' of ' + st.commentsTodo + ' posts · ' + st.leads + ' potential lead' + (st.leads === 1 ? '' : 's') + '</p>' : '') + '</div>'; }).join('')
      + '<p class="sub">' + (target ? 'Each platform stops at ' + target + ' posts, or after ' + g.idleMinutes + ' minutes without a new one.' : 'Each platform is searched until ' + g.idleMinutes + ' minutes pass without a new post; then the next platform starts.') + '</p></section>'
      + (S.skipped?.length ? '<p class="muted">Skipped this time: ' + esc(S.skipped.map((id) => (S.platforms.find((x) => x.id === id) || {}).name || id).join(', ')) + '</p>' : '');
  } else if (S.phase === 'done' && S.summary) {
    const m = S.summary;
    const until = m.until ? new Date(m.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    const fill = (t) => esc(String(t).split('{until}').join(until));
    h = '<h1>' + esc(m.title) + '</h1><section class="card">' + (m.lead || []).map((t) => '<p>' + fill(t) + '</p>').join('')
      + (m.bullets && m.bullets.length ? '<ul class="lines">' + m.bullets.map((t) => '<li>' + fill(t) + '</li>').join('') + '</ul>' : '') + '</section>'
      + (m.next && m.next.length ? '<section class="card"><h2>What happens next</h2>' + m.next.map((t) => '<p>' + fill(t) + '</p>').join('') + '</section>' : '');
  } else if (S.phase === 'done') {
    h = '<h1>Done</h1><section class="card"><p>' + esc(S.message || '') + '</p>' + (S.lines || []).map((l) => '<p class="muted">' + esc(l) + '</p>').join('') + '</section>';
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
