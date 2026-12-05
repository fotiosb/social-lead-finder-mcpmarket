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
button.mini{font-size:12px;padding:1px 8px;margin-left:4px}.idles label{margin-right:14px}.idles input{width:4.2em}.widenq{border-color:#c9a227}.porder-list{margin:4px 0 0 1.4em;padding:0;font-size:14px}.porder-list li{margin:2px 0}.porder-list.dim{opacity:.6}
button{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;padding:6px 12px;cursor:pointer}button:hover{border-color:var(--accent)}
button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink);font-weight:600;padding:8px 18px}button:disabled{opacity:.5;cursor:default}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chip{display:inline-flex;gap:6px;align-items:center;background:var(--chip);border-radius:99px;padding:4px 12px;font-size:14px;cursor:pointer}
input[type=text],input[type=number],textarea{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:6px 10px;width:100%}
input[type=number]{width:90px}textarea{min-height:70px}.opts{display:grid;gap:10px}.inline{display:flex;gap:16px;flex-wrap:wrap;align-items:center}
input:disabled{opacity:.45;cursor:not-allowed}
#riskbox{display:flex;gap:10px;align-items:flex-start;margin-top:12px}#riskbox[hidden]{display:none}#riskbox input{margin-top:4px;flex:none}
ul.lines{margin:10px 0 0;padding-left:20px}ul.lines li{margin:5px 0;line-height:1.45}ul.lines ul.notes{margin:2px 0 0;padding-left:18px;list-style:circle;color:var(--muted);font-size:13px}ul.lines ul.notes li{margin:1px 0}.rt{margin:12px 0 0}.glist{max-height:260px;overflow:auto;margin:8px 0}.glist label{display:flex;gap:8px;align-items:flex-start;padding:3px 0}.glist input{margin-top:4px;flex:none}.lc{font-size:13px;margin-left:8px}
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
label.pick{display:flex;gap:8px;align-items:flex-start;padding:6px 0}label.pick input{margin-top:5px;flex:none}
dialog#llamadlg{max-width:540px;width:calc(100% - 32px);border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);padding:20px 22px}dialog#llamadlg::backdrop{background:rgba(0,0,0,.45)}
dialog#llamadlg h2{font-size:18px;margin:0 0 12px}.dlgbtns{display:flex;gap:10px;justify-content:flex-end;margin-top:16px}
</style></head><body><div id="notice" class="warn" role="alert" hidden></div><dialog id="llamadlg" aria-labelledby="dlgh"><div id="dlgbody"></div></dialog><main id="app"><p class="muted">Loading…</p></main><footer id="foot" hidden><div class="in"><div class="sum" id="sum"></div><span id="fbtns"></span></div></footer>
<script>
const T = new URLSearchParams(location.search).get('t');
const api = (p, body) => fetch(p + '?t=' + T, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}).then((r) => r.json());
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const app = $('#app'); const foot = $('#foot');
// the fixed footer grows with its text: keep the page's bottom clear of it, however tall it gets
const clearFoot = () => { const h = foot.hidden ? 0 : foot.offsetHeight; app.style.paddingBottom = Math.max(120, h + 32) + 'px'; document.documentElement.style.scrollPaddingBottom = (h + 16) + 'px'; };
if (window.ResizeObserver) new ResizeObserver(clearFoot).observe(foot);
new MutationObserver(clearFoot).observe(foot, { attributes: true, childList: true, subtree: true, characterData: true });
window.addEventListener('resize', clearFoot);
let S = null; let view = null; let draft = null; let lost = 0;

function viewOf(s) { return s.phase === 'checking' || s.phase === 'choose' ? 'choose' : s.phase; }
function statusBadge(p) {
  if (p.loggedIn === null || p.loggedIn === undefined) return '<span class="badge b-wait">checking…</span>';
  return p.loggedIn ? '<span class="badge b-ok">logged in</span>' : '<span class="badge b-no">not logged in</span>';
}

// ---------------------------------------------------------------- choose
function renderChoose() {
  const pr = S.profile || {};
  draft = { choice: Object.fromEntries(S.platforms.map((p) => [p.id, p.choice])), keywords: [...S.selectedKeywords], extra: '', days: S.days, pace: S.pace, groups: (S.groups || []).join('\n'), acceptRisk: false, restart: false, perPlatform: S.perPlatform, idleMinutes: S.idleMinutes, comments: S.comments !== false, goalOn: S.leadTarget > 0, leadTarget: S.leadTarget || 10, maxHours: S.maxHours || 4, area: S.area || '', areaMode: S.areaMode || 'first', areaSearch: !!S.areaSearch, ai: (S.ai && S.ai.choice) || 'agent',
    groupsToFind: S.groupsToFind ?? 5, joinGroups: S.joinGroups !== false, joinMax: S.joinMax || 3,
    toJoin: (S.toJoin || []).map((g) => ({ url: g.url, name: g.name, search: true, joined: false })), orderMode: S.orderMode === 'mine' ? 'mine' : 'yield', platformOrder: (S.platformOrder || []).slice(), baseDesc: pr.description || '', clearedGroups: null,
    idleBy: Object.fromEntries(S.platforms.map((p) => [p.id, (S.idleBy && S.idleBy[p.id]) || (p.id === 'facebook' ? 20 : S.idleMinutes || 10)])), widen: S.widenMode === 'auto' ? 'auto' : 'ask', quoraAnswers: S.quoraAnswers !== false,
    profile: { name: pr.name || '', description: pr.description || '', leads: pr.leads || '', offerings: (pr.offerings || []).join(', ') } };
  const kw1 = () => String(draft.keywords[0] || 'your keyword').replace(/["“”]/g, '');
  app.innerHTML = '<h1>Social Lead Finder</h1><p class="muted">Enter below the particulars of your social media search and potential lead discovery. During searching, the tool only reads: it never posts, likes, follows, joins or messages anyone (the one exception: if you allow it below, it joins a few of the most relevant new Facebook groups for you). Messaging, customized to your preferences and fully controlled by you, is an option you get after the search, as specified, is complete.</p>'
    + '<div id="error" class="err" hidden></div>'
    + '<section class="card" id="prof"><h2>What you are promoting</h2><p class="sub">Describe what you want to promote: a product, a service, a shop, an app, a course or a cause. Your AI uses this description to decide which posts and comments are real leads and to write replies that fit. It is saved for your next search.</p>'
    + (S.promoNote ? '<p class="sub"><b>Answer, don&#39;t advertise:</b> ' + esc(S.promoNote) + '</p>' : '')
    + '<label class="fld">What are you promoting? <span class="req">required</span><textarea id="pdesc" maxlength="' + S.profileLimits.description + '" placeholder="A sentence or two: what it is, who it is for, where you deliver or work. For example: Handmade leather sandals, sold online with delivery across Europe.">' + esc(draft.profile.description) + '</textarea></label>'
    + '<label class="fld">Who would be a good lead? <span class="muted">(optional)</span><textarea id="pleads" maxlength="' + S.profileLimits.leads + '" placeholder="For example: people asking where to buy comfortable sandals, comparing brands, or praising handmade footwear.">' + esc(draft.profile.leads) + '</textarea></label>'
    + '<div class="two"><label class="fld">Products or services <span class="muted">(comma separated, optional)</span> <button type="button" class="mini" id="offerclear" title="Empty this box">Remove all</button><input type="text" id="poffer" value="' + esc(draft.profile.offerings) + '" placeholder="For example: leather sandals, custom sizing"></label>'
    + '<label class="fld">Name <span class="muted">(business, brand or product; optional)</span><input type="text" id="pname" maxlength="' + S.profileLimits.name + '" value="' + esc(draft.profile.name) + '"></label></div></section>'
    + aiCard()
    + '<section class="card"><h2>Platforms</h2><div class="tools"><button data-q="logged">Logged-in only</button><button data-q="all">All</button><button data-q="none">None</button><button id="refresh">Check logins again</button><span class="lc muted" id="lc"></span></div>'
    + S.platforms.map((p) => '<div class="row"><div><span class="name">' + esc(p.name) + '</span><span id="st-' + p.id + '">' + statusBadge(p) + '</span>'
      + (p.risky ? '<span class="badge b-risk">account risk</span>' : '') + '</div>'
      + '<div class="seg" role="radiogroup" aria-label="' + esc(p.name) + '">'
      + ['search', 'skip', 'web'].map((c) => '<label><input type="radio" name="c-' + p.id + '" value="' + c + '"' + (draft.choice[p.id] === c ? ' checked' : '') + '>' + ({ search: 'Search', skip: 'Not this time', web: 'Web search' })[c] + '</label>').join('')
      + '</div>' + (p.note ? '<div class="sub">' + esc(p.note) + '</div>' : '') + '</div>').join('')
    + '<div class="porder"><p class="sub" style="margin-top:10px"><b>Platform order</b> (saved for next time):</p>'
    + '<div class="inline"><label><input type="radio" name="ordermode" value="yield"' + (draft.orderMode !== 'mine' ? ' checked' : '') + '> Most results first: platforms that brought the most leads and posts last time are searched first (a platform not searched last time goes first, to be tried), and each new round starts with the platform that has brought the most so far</label></div>'
    + '<div class="inline"><label><input type="radio" name="ordermode" value="mine"' + (draft.orderMode === 'mine' ? ' checked' : '') + '> My order:</label></div><ol id="porder" class="porder-list"></ol></div>'
    + '<p class="sub" style="margin-top:8px">Not logged in to a platform? Choose <b>Search</b> anyway: after you press Start, its login page opens in this window and you log in yourself; the tool never sees your password. <b>Web search</b> hands a platform over to a free web search run by your AI agent, from now on.</p>'
    + '<label class="warn" id="riskbox" hidden><input type="checkbox" id="risk"><span>I understand that <span id="risknames"></span> can restrict accounts that browse automatically, and I want to search them in this window anyway.</span></label></section>'
    + '<section class="card"><h2>Keywords</h2><p class="sub">Enter the words and short phrases people type when they ask about, or talk about, what you promote. Every keyword is searched on every platform you chose. Short keywords (one to three words) find the most.</p>'
    + '<div class="tools"><button type="button" class="mini" id="kwclear">Remove all keywords</button></div><p class="sub" id="kwreset" hidden></p><p class="sub" id="sellernote" hidden></p>'
    + '<div class="chips" id="kws"></div><p class="sub" id="kwremoved" hidden>Removed: <span id="kwlast"></span> · <a href="#" id="kwundo">Undo</a> (untick a keyword to remove it; removed keywords are not kept for next time)</p>'
    + '<p class="sub" style="margin-top:10px">Add your own keywords, separated by commas (they go to the top of the list):</p><input type="text" id="extra" placeholder="">'
    + '<div class="ideas"><div class="tools"><button id="ideasbtn">Ask my AI agent for keyword ideas</button><span class="lc muted" id="ideasnote"></span></div>'
    + '<div id="agentideas"></div><div id="quickideas"></div></div></section>'
    + '<section class="card" id="fbcard"><h2>Facebook groups</h2><p class="sub">Searching inside Facebook groups finds people asking questions far better than Facebook&#39;s general search, which mostly returns adverts and posts from far away. Public groups can be searched without joining them.</p>'
    + '<div class="inline"><label>When the search starts, find <input type="number" id="gfind" min="0" max="20" value="' + esc(draft.groupsToFind) + '"> new public groups on your subject and search them as well (0 for none, up to 20).</label></div>'
    + '<div class="inline" id="gjoinrow"><label><input type="checkbox" id="gjoin"' + (draft.joinGroups ? ' checked' : '') + '> Join the most relevant of them for me: at most <input type="number" id="gjmax" min="1" max="' + esc(S.joinLimit || 5) + '" value="' + esc(draft.joinMax) + '"> per search</label></div>'
    + '<p class="sub">New groups are found with Facebook&#39;s own group search (web search engines hardly list Facebook groups): groups where members ask (help, support, problems) before the rest, the busiest and biggest first, leaving out groups you already search and groups where admins publish tips, tricks or news. To reply in a group you must be a member, so the most relevant ones can be joined for you: only groups whose names are clearly about your subject, one at a time, a few minutes apart. A group that asks questions (or wants you to agree to rules) before you can join is not joined: it is named at the end of the search, and you can join it yourself. Facebook may limit accounts that join many groups quickly, so keep this number small. The groups stay in the list below for your next search; remove any you don&#39;t want.</p>'
    + '<div id="tojoin"></div>'
    + '<p class="sub" id="greset" hidden></p>'
    + '<div class="tools"><button id="fbfind">Groups I belong to</button></div>'
    + '<p class="sub" id="fbnote"></p><div id="fblist" class="glist"></div>'
    + '<p class="sub" style="margin-top:8px">Groups to search, one link per line:</p><textarea id="groups" placeholder="https://www.facebook.com/groups/...">' + esc(draft.groups) + '</textarea></section>'
    + '<section class="card opts"><h2>How many results</h2>'
    + '<div class="inline"><label>Find <input type="number" id="per" min="1" max="' + S.limits.perPlatformMax + '" value="' + esc(draft.perPlatform) + '"> on-topic posts per platform</label></div><p class="sub" id="pernote"></p>'
    + '<p class="sub" style="margin-bottom:2px"><span id="idlelabel">Stop a platform after</span> this many minutes without a new result (1 to ' + S.limits.idleMax + ', one number per platform; Facebook is the slowest, so it gets 20 unless you change it):</p><div class="inline idles" id="idles"></div>'
    + '<p class="sub" id="idlenote">Each platform is searched keyword after keyword until it has that many posts, or until no new post has turned up for that many minutes; then the next platform starts. Posts that are not about your keywords are dropped and not counted.</p>'
    + '<label><input type="checkbox" id="comments"' + (draft.comments ? ' checked' : '') + '> Also read the comments of every post found: people asking there are leads too (this takes longer)</label>'
    + '<label id="quorabox"><input type="checkbox" id="quoraans"' + (draft.quoraAnswers ? ' checked' : '') + '> Count Quora answers as leads. On Quora the comments are answers; an answer counts only when its writer also asks something or has the same need. Answers giving advice, sellers&#39; answers and answers to related questions never count.</label>'
    + '<div class="goal"><label><input type="checkbox" id="goalon"' + (draft.goalOn ? ' checked' : '') + '> Lead goal: keep searching until I have <input type="number" id="goaln" min="1" max="' + S.limits.goalMax + '" value="' + esc(draft.leadTarget) + '"> leads</label>'
    + '<div class="inline"><label>Stop anyway after <input type="number" id="goalh" min="1" max="' + S.limits.hoursMax + '" value="' + esc(draft.maxHours) + '"> hours</label></div>'
    + '<p class="sub">A lead is a post or a comment in which someone asks for something (a price, a recommendation, where to get it, how it works) or shows interest in the subject (praise, a positive comment, wanting it). Only the leads your AI keeps after its check count.</p>'
    + '<p class="sub">With a lead goal there is no number of posts per platform. Each platform gets an equal share of the time left and moves on sooner if the minutes above pass without a new post; then the next platform starts, round after round. After each round your AI checks what was found and adds keywords that fit what you promote, and the next round starts with the searches not done yet. When few posts turn up, it can look further back in time (see below). The search stops when the goal is reached or the hours are up.</p>'
    + '<fieldset class="stack"><legend>Looking further back in time</legend>'
    + '<label><input type="radio" name="widen" value="ask"' + (draft.widen !== 'auto' ? ' checked' : '') + '> Ask me first: when your AI judges that older posts would bring more leads, this page asks you during the search (60, 120, 240 days, a year at most)</label>'
    + '<label><input type="radio" name="widen" value="auto"' + (draft.widen === 'auto' ? ' checked' : '') + '> By itself: after every keyword has been searched once, or straight away on a platform that finds mostly older posts (60, 120, 240 days, then a year)</label></fieldset></div></section>'
    + '<section class="card opts"><h2>Options</h2><div class="inline"><label>Posts from the last <input type="number" id="days" min="1" max="365" value="' + esc(draft.days) + '"> days</label></div>'
    + '<fieldset class="stack"><legend>Browsing speed</legend>' + [['normal', 'Normal (human-like)', ''], ['slow', 'Slower (safer)', 'takes about twice as long'], ['slowest', 'Slowest (safest)', 'takes about three times as long']].map(([v, l, n]) => '<label><input type="radio" name="pace" value="' + v + '"' + ((S.paces[draft.pace] ? draft.pace : 'normal') === v ? ' checked' : '') + '> ' + l + (n ? ' <span class="muted">(' + n + ')</span>' : '') + '</label>').join('') + '</fieldset>'
    + '<div class="goal"><div class="inline"><label>Your area (optional): <input type="text" id="area" style="min-width:16em" placeholder="city, region or country, for example: Austin, Texas, USA" value="' + esc(draft.area) + '"></label></div>'
    + '<div class="inline"><label><input type="radio" name="areamode" value="first"' + (draft.areaMode !== 'only' ? ' checked' : '') + '> Posts from anywhere, with those naming my area marked and listed first</label></div>'
    + '<div class="inline"><label><input type="radio" name="areamode" value="only"' + (draft.areaMode === 'only' ? ' checked' : '') + '> Only posts and leads that name my area (the others are set aside; you can bring them back)</label></div>'
    + '<label><input type="checkbox" id="areasearch"' + (draft.areaSearch ? ' checked' : '') + '> Also search each keyword with the area added (for example "<span id="areaex"></span>"; more searches)</label>'
    + '<p class="sub">A post names your area when its text or its group mentions one of the places you type (separate them with commas). Most posts name no place, so "only" finds fewer but closer ones.</p></div>'
    + '<label><input type="checkbox" id="restart"> Repeat searches already done in this sweep</label>'
    + '<p class="sub">Your choices are saved when you press Start, and this form opens with them next time.</p></section>';
  renderKeywords();
  const areaEx = () => { $('#areaex').textContent = kw1() + ' ' + (draft.area.split(',')[0].trim() || 'your town'); };
  const extraPh = () => { $('#extra').placeholder = 'for example: best ' + kw1() + ', ' + kw1() + ' recommendation'; };
  areaEx(); extraPh();
  app.querySelectorAll('.seg input').forEach((r) => r.addEventListener('change', () => { draft.choice[r.name.slice(2)] = r.value; sync(); renderOrder(); renderIdles(); }));
  $('#kws').addEventListener('change', (e) => {
    const c = e.target.closest('input[data-k]'); if (!c || c.checked) return;
    const k = c.dataset.k; draft.keywords = draft.keywords.filter((x) => x !== k); removed.push(k);
    renderKeywords(); showRemoved(); areaEx(); extraPh(); sync(); quickSoon();
  });
  $('#kwundo').addEventListener('click', (e) => {
    e.preventDefault(); const k = removed.pop(); if (k === undefined) return;
    addKeyword(k, true); showRemoved();
  });
  // Mine2: every keyword out at once (Undo brings them all back)
  $('#kwclear').addEventListener('click', () => { if (!draft.keywords.length) return; removed.push(draft.keywords.slice()); draft.keywords = []; renderKeywords(); showRemoved(); areaEx(); extraPh(); sync(); quickSoon(); renderIdeas(true); });
  // Mine1: empty the products or services
  $('#offerclear').addEventListener('click', () => { $('#poffer').value = ''; draft.profile.offerings = ''; sync(); quickSoon(); $('#poffer').focus(); });
  // items 1 and 4: a new description means a new subject: the keywords and groups of the last search are taken out (Undo brings them back)
  $('#pdesc').addEventListener('change', () => newSubject());
  $('#gfind').addEventListener('input', (e) => { draft.groupsToFind = e.target.value; sync(); });
  $('#gjoin').addEventListener('change', (e) => { draft.joinGroups = e.target.checked; sync(); });
  $('#gjmax').addEventListener('input', (e) => { draft.joinMax = e.target.value; sync(); });
  renderToJoin();
  app.querySelectorAll('input[name="ordermode"]').forEach((r) => r.addEventListener('change', (e) => { draft.orderMode = e.target.value; renderOrder(); }));
  $('#porder').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mv]'); if (!b) return; e.preventDefault();
    const id = b.dataset.id; const shown = orderShown(); const i = shown.indexOf(id); const j = i + Number(b.dataset.mv);
    if (i < 0 || j < 0 || j >= shown.length) return;
    [shown[i], shown[j]] = [shown[j], shown[i]];
    draft.platformOrder = [...shown, ...draft.platformOrder.filter((x) => !shown.includes(x))]; draft.orderMode = 'mine';
    app.querySelector('input[name="ordermode"][value="mine"]').checked = true; renderOrder();
  });
  $('#greset').addEventListener('click', (e) => {
    if (!e.target.closest('a')) return; e.preventDefault();
    if (draft.clearedGroups !== null) { draft.groups = draft.clearedGroups; draft.clearedGroups = null; $('#groups').value = draft.groups; $('#greset').hidden = true; sync(); renderGroups(true); }
  });
  // a keyword idea: press it to add it to the keywords
  if (!app.dataset.ideas) {
    app.dataset.ideas = '1';
    app.addEventListener('click', (e) => {
      const b = e.target.closest('[data-idea]'); if (!b) return;
      e.preventDefault(); addKeyword(b.dataset.idea, false); b.remove();
    });
  }
  app.querySelectorAll('input[name=ai]').forEach((r) => r.addEventListener('change', () => { if (r.checked) chooseAi(r.value); }));
  app.addEventListener('click', (e) => {
    const b = e.target.closest('#llamago,#llamaretry'); if (!b) return;
    e.preventDefault(); if (b.id === 'llamago') openDlg(); else { dlgMode = 'progress'; api('/action', { type: 'llama-setup' }); renderDlg(); if (!dlg().open) dlg().showModal(); }
  });
  $('#ideasbtn').addEventListener('click', () => {
    $('#ideasnote').textContent = draft.ai === 'llama' ? 'Asking Llama…' : 'Asking your AI agent…';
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
  $('#idles').addEventListener('input', (e) => { const i = e.target.closest('input[data-idle]'); if (!i) return; draft.idleBy[i.dataset.idle] = i.value; sync(); });
  $('#comments').addEventListener('change', (e) => { draft.comments = e.target.checked; sync(); });
  $('#quoraans').addEventListener('change', (e) => { draft.quoraAnswers = e.target.checked; });
  app.querySelectorAll('input[name="widen"]').forEach((r) => r.addEventListener('change', (e) => { draft.widen = e.target.value; }));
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
  renderIdles(); cleared();
  sync(); quickSoon(0); renderIdeas(true); renderOrder();
}
// minutes without a new result: one box per platform chosen
function renderIdles() {
  const box = $('#idles'); if (!box) return;
  const ps = picked();
  box.innerHTML = ps.length ? ps.map((p) => '<label>' + esc(p.name) + ' <input type="number" min="1" max="' + S.limits.idleMax + '" data-idle="' + p.id + '" value="' + esc(draft.idleBy[p.id]) + '"> min</label>').join('') : '<span class="muted">Choose a platform above.</span>';
}
// keywords and groups of a search about something else, taken out when the form opened (Undo brings them back)
function cleared() {
  if (S.keywordsCleared && S.keywordsCleared.length && !removed.length) {
    removed.push(S.keywordsCleared.slice()); showRemoved();
    const n = $('#kwreset'); n.hidden = false; n.textContent = 'What you promote changed since these keywords were chosen, so the ' + S.keywordsCleared.length + ' keyword' + (S.keywordsCleared.length === 1 ? '' : 's') + ' of that search ' + (S.keywordsCleared.length === 1 ? 'was' : 'were') + ' taken out (Undo below brings them back).';
  }
  if (S.groupsCleared && S.groupsCleared.length && draft.clearedGroups === null) {
    draft.clearedGroups = [draft.groups, ...S.groupsCleared].filter(Boolean).join('\n');
    const w = S.groupsClearedWhy || {}; const n = S.groupsCleared.length; const other = n - (w.sale || 0) - (w.nothing || 0) - (w.tips || 0);
    const why = [w.sale ? w.sale + ' for buying and selling (other sellers&#39; adverts)' : '', w.nothing ? w.nothing + ' that gave no post about this in many searches' : '', w.tips ? w.tips + ' whose posts were all tips, tutorials or adverts (nobody asks there)' : '', other > 0 ? other + ' from a search about something else' : ''].filter(Boolean).join(', ');
    const g = $('#greset'); g.hidden = false; g.innerHTML = n + ' Facebook group' + (n === 1 ? ' was' : 's were') + ' taken out of the list: ' + why + '. <a href="#">Undo</a>';
  }
  if (S.sellerWords && !$('#sellernote').dataset.shown) {
    const pairs = [...(S.sellerWords.keywords || []), ...(S.sellerWords.products || [])];
    const n = $('#sellernote'); n.hidden = false; n.dataset.shown = '1';
    // short: the changed ones, and how many were only duplicates of a word already there
    const changed = pairs.filter(([, b]) => b); const gone = pairs.length - changed.length;
    n.textContent = "Seller's words find other sellers' adverts, so they now name the thing itself: "
      + changed.map(([a, b]) => '"' + a + '" → "' + b + '"').join('; ') + (gone ? (changed.length ? '; ' : '') + gone + ' more removed (already in the list)' : '') + '.';
  }
}
// removed keywords, newest last: one keyword, or a list taken out at once (Remove all, a new subject)
const removed = [];
function showRemoved() {
  const n = $('#kwremoved'); if (!n) return;
  n.hidden = !removed.length;
  $('#kwlast').textContent = removed.flat().join(', ');
  const last = removed[removed.length - 1];
  $('#kwundo').textContent = !removed.length ? 'Undo' : Array.isArray(last) ? 'Undo: bring back ' + (last.length === 1 ? '"' + last[0] + '"' : 'those ' + last.length + ' keywords') : 'Undo "' + last + '"';
}
// how alike two descriptions are: the share of the shorter one's content words found in the other
const descWords = (t) => new Set(String(t || '').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').split(/\s+/).filter((w) => w.length > 3));
function alike(a, b) { const x = descWords(a), y = descWords(b); if (!x.size || !y.size) return 0; let n = 0; for (const w of x) if (y.has(w)) n++; return n / Math.min(x.size, y.size); }
/**
 * The description now says something else than the one the keywords and groups were for (fewer
 * than a third of its words in common): those keywords are unticked (taken out, Undo brings them
 * back) and the groups list emptied, so an old subject is not searched by mistake.
 */
function newSubject() {
  const now = draft.profile.description.trim(); const was = draft.baseDesc.trim();
  if (!was || now.length < 10 || alike(was, now) >= 1 / 3) return;
  draft.baseDesc = now;
  const old = draft.keywords.filter((k) => !typedKw.includes(bareKw(k)));
  if (old.length) {
    removed.push(old); draft.keywords = draft.keywords.filter((k) => !old.includes(k));
    renderKeywords(); showRemoved(); sync(); quickSoon(); renderIdeas(true);
    const n = $('#kwreset'); n.hidden = false; n.textContent = 'What you promote changed, so the ' + old.length + ' keyword' + (old.length === 1 ? '' : 's') + ' of your last search ' + (old.length === 1 ? 'was' : 'were') + ' taken out (Undo below brings them back). Type new ones or press an idea.';
  }
  if (draft.groups.trim()) {
    draft.clearedGroups = draft.groups; draft.groups = ''; $('#groups').value = ''; sync(); renderGroups(true);
    const g = $('#greset'); g.hidden = false; g.innerHTML = 'What you promote changed, so the Facebook groups of your last search were taken out of the list. <a href="#">Undo</a>';
  }
}
// the platforms chosen for this search in the user's order (the others keep their place after them)
function orderShown() {
  const ids = S.platforms.filter((p) => draft.choice[p.id] === 'search').map((p) => p.id);
  const order = [...draft.platformOrder.filter((x) => ids.includes(x)), ...ids.filter((x) => !draft.platformOrder.includes(x))];
  return order;
}
function renderOrder() {
  const ol = $('#porder'); if (!ol) return;
  const shown = orderShown(); const name = (id) => (S.platforms.find((p) => p.id === id) || {}).name || id;
  const y = S.platformYield || {}; const any = Object.keys(y).length;
  const mine = draft.orderMode === 'mine';
  ol.innerHTML = shown.map((id, i) => '<li>' + esc(name(id)) + (any ? ' <span class="muted">(' + (id in y ? (Number(y[id]) || 0) + ' last time' : 'not searched last time') + ')</span>' : '')
    + (mine ? ' <button type="button" class="mini" data-mv="-1" data-id="' + esc(id) + '"' + (i ? '' : ' disabled') + ' aria-label="Move up">↑</button><button type="button" class="mini" data-mv="1" data-id="' + esc(id) + '"' + (i < shown.length - 1 ? '' : ' disabled') + ' aria-label="Move down">↓</button>' : '') + '</li>').join('')
    || '<li class="muted">Choose platforms to search above.</li>';
  ol.classList.toggle('dim', !mine);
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
  const I = S.ideas || {}; const key = JSON.stringify(I) + draft.ai + (force ? allKeywords().join('|') : '');
  if (key === ideasSeen && !force) return; ideasSeen = key;
  const note = $('#ideasnote'); const box = $('#agentideas'); if (!note || !box) return;
  const ago = (t) => { const m = Math.round((Date.now() - Date.parse(t)) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : 'earlier'; };
  const lm = draft.ai === 'llama';
  note.textContent = lm ? (I.status === 'waiting' ? 'Llama is thinking of keyword ideas… (a minute or so)' : I.status === 'timeout' ? 'Llama gave no ideas this time. Try again, or use the quick ideas below.' : I.status === 'ready' ? 'Ideas from Llama (' + ago(I.at) + '): press one to add it. Hover for why.' : '')
    : I.status === 'waiting' ? 'Waiting for your AI agent… (it answers in the chat where it runs this tool, usually within a minute or two)'
    : I.status === 'timeout' ? 'Your AI agent has not answered. Ask it in its chat to write the keyword ideas the form asked for, or use the quick ideas below.'
      : I.status === 'ready' ? 'Ideas from your AI agent (' + ago(I.at) + '): press one to add it. Hover for why.' : '';
  const list = fresh(I.list);
  box.innerHTML = I.status === 'ready' ? (list.length ? '<div class="chips">' + list.map(ideaChip).join('') + '</div>' : '<p class="sub">All of your AI agent&#39;s ideas are in your keywords.</p>') : '';
  $('#ideasbtn').textContent = 'Ask ' + (lm ? 'Llama' : 'my AI agent') + (I.status === 'ready' ? ' for more ideas' : ' for keyword ideas');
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
  const gfind = draft.choice.facebook === 'search' && intIn(draft.groupsToFind, 0, 20) ? Number(draft.groupsToFind) : 0;
  // on Facebook with groups: each group's newest posts once, then every keyword in every group
  const searches = ps.reduce((n, p) => n + (p.id === 'facebook' && groups.length + gfind ? (kws.length + 1) * (groups.length + gfind) : kws.length), 0);
  const risky = ps.filter((p) => p.risky && !p.riskAccepted);
  $('#riskbox').hidden = !risky.length; $('#risknames').textContent = risky.map((p) => p.name).join(', ');
  $('#fbcard').hidden = draft.choice.facebook !== 'search';
  const login = ps.filter((p) => p.loggedIn === false).map((p) => p.name);
  const web = S.platforms.filter((p) => draft.choice[p.id] === 'web' && p.source !== 'web').map((p) => p.name);
  const checking = S.phase === 'checking';
  let why = '';
  if (checking) why = 'Checking your logins…';
  else if (draft.profile.description.trim().length < 10) why = 'Describe what you are promoting (at the top of this page).';
  else if (draft.ai === 'llama' && !llamaOk()) why = (L().status === 'custom' || L().status === 'unsupported') && J().status !== 'running' ? (L().reason || 'Llama cannot be set up here.') + ' Choose My AI agent.' : J().status === 'running' ? 'Setting up your local Llama: ' + (J().text || '') + (J().pct != null ? ' (' + J().pct + '%)' : '') + '. Start works when it is done.' : 'Your local Llama is not set up yet: press Set up Llama, or choose My AI agent.';
  else if (!ps.length) why = 'Choose at least one platform to search.';
  else if (!kws.length) why = 'Choose at least one keyword.';
  else if (risky.length && !draft.acceptRisk) why = 'Tick the account-risk box to include ' + risky.map((p) => p.name).join(', ') + '.';
  else if (draft.areaMode === 'only' && !draft.area.trim()) why = 'Only posts from your area: type your city, state or country.';
  else if (!draft.goalOn && !intIn(draft.perPlatform, 1, S.limits.perPlatformMax)) why = 'Posts per platform: a whole number from 1 to ' + S.limits.perPlatformMax + '.';
  else if (ps.some((p) => !intIn(draft.idleBy[p.id], 1, S.limits.idleMax))) why = 'Minutes without a new result on ' + ps.find((p) => !intIn(draft.idleBy[p.id], 1, S.limits.idleMax)).name + ': a whole number from 1 to ' + S.limits.idleMax + '.';
  else if (draft.goalOn && !intIn(draft.leadTarget, 1, S.limits.goalMax)) why = 'Lead goal: a whole number of leads from 1 to ' + S.limits.goalMax + '.';
  else if (draft.goalOn && !intIn(draft.maxHours, 1, S.limits.hoursMax)) why = 'Stop the lead goal after: a whole number of hours from 1 to ' + S.limits.hoursMax + '.';
  else if (draft.goalOn && !draft.comments) why = 'The lead goal counts the leads in comments: tick "Also read the comments".';
  else if (draft.choice.facebook === 'search' && !intIn(draft.groupsToFind, 0, 20)) why = 'New Facebook groups to find: a whole number from 0 to 20.';
  else if (draft.choice.facebook === 'search' && gfind && draft.joinGroups && !intIn(draft.joinMax, 1, S.joinLimit || 5)) why = 'Groups to join for you: a whole number from 1 to ' + (S.joinLimit || 5) + '.';
  $('#start').disabled = !!why;
  const per = draft.goalOn ? 0 : Number(draft.perPlatform);
  $('#per').disabled = draft.goalOn;
  $('#pernote').textContent = draft.goalOn ? 'With a lead goal this number does not apply: each platform gets its share of the time, and moves on sooner when nothing new turns up for the minutes below.' : '';
  $('#gjoinrow').hidden = !(Number(draft.groupsToFind) > 0);
  $('#gjmax').disabled = !draft.joinGroups;
  $('#idlelabel').textContent = draft.goalOn ? 'Move on to the next platform after' : 'Stop a platform after';
  $('#idlenote').hidden = draft.goalOn;
  $('#quorabox').hidden = draft.choice.quora !== 'search' || !draft.comments;
  const all = searches * (draft.areaSearch && draft.area.trim() ? 2 : 1);
  const first = minutes(all, ps.length, per); const hours = Number(draft.maxHours);
  const S1 = (t) => (login.length ? t : t.charAt(0).toUpperCase() + t.slice(1)); // "Search ..." at the start, "Then search ..." after the logins
  $('#sum').innerHTML = why ? esc(why) : (login.length ? 'Log in first: <b>' + esc(login.join(', ')) + '</b>. Then ' : '')
    + (draft.goalOn ? S1('search ') + esc(ps.map((p) => p.name).join(', ')) + ', one platform after another, round after round, until ' + Number(draft.leadTarget) + ' leads are kept or ' + hours + ' h have passed. Each platform gets an equal share of the time left and moves on sooner after ' + esc(idleText(ps)) + ' without a new post. '
        + (draft.widen === 'auto' ? 'It looks further back in time by itself when few posts turn up.' : 'It asks you before looking further back in time.')
      : S1('search ') + esc(ps.map((p) => p.name).join(', ')) + ' for ' + per + ' post' + (per === 1 ? '' : 's') + ' each: about ' + first + ' min, longer if results are sparse (a platform stops after ' + esc(idleText(ps)) + ' without a new one).')
    + (gfind ? ' First it finds ' + gfind + ' new public Facebook group' + (gfind === 1 ? '' : 's') + ' on your subject to search as well' + (draft.joinGroups ? ', and joins up to ' + Math.min(gfind, Number(draft.joinMax) || 3) + ' of them whose names are clearly about it, a few minutes apart.' : '.') : '')
    + ' The window is then minimized while it searches: restore it from the taskbar any time to watch. While Facebook, LinkedIn or X is searched it is moved completely off the screen instead (they show nothing in a minimized window), and minimized again after. It comes back by itself when you are needed.' + (web.length ? ' Web search from now on: ' + esc(web.join(', ')) + '.' : '');
}
// the groups that asked questions when they were to be joined: kept searched (or not), marked as joined by the user
function renderToJoin() {
  const box = $('#tojoin'); if (!box) return;
  if (!draft.toJoin.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<p class="sub" style="margin-top:8px"><b>Groups that ask questions before you can join</b> (they were not joined for you). Open one, answer its questions and press Join yourself if you like. They are public, so they are searched either way; untick one to stop searching it.</p><ul class="lines">'
    + draft.toJoin.map((g, i) => '<li><a href="' + esc(g.url) + '" target="_blank" rel="noopener noreferrer">' + esc(g.name || g.url) + '</a> '
      + '<label class="mini"><input type="checkbox" data-tj="search" data-i="' + i + '"' + (g.search ? ' checked' : '') + '> Search it</label> '
      + '<label class="mini"><input type="checkbox" data-tj="joined" data-i="' + i + '"' + (g.joined ? ' checked' : '') + '> I have joined it</label></li>').join('') + '</ul>';
  box.querySelectorAll('input[data-tj]').forEach((c) => c.addEventListener('change', () => { draft.toJoin[Number(c.dataset.i)][c.dataset.tj] = c.checked; }));
}
function idleText(ps) { const v = [...new Set(ps.map((p) => Number(draft.idleBy[p.id])))]; return v.length === 1 ? v[0] + ' min' : ps.map((p) => p.name + ' ' + Number(draft.idleBy[p.id])).join(', ') + ' min'; }
async function start() {
  $('#start').disabled = true;
  const ids = picked().map((p) => p.id); const idleBy = Object.fromEntries(ids.map((id) => [id, Number(draft.idleBy[id])]));
  const r = await api('/submit', { choice: draft.choice, keywords: allKeywords(), days: Number(draft.days), pace: draft.pace, groups: draft.groups.split('\n').map((s) => s.trim()).filter(Boolean), acceptRisk: draft.acceptRisk, restart: draft.restart, perPlatform: Number(draft.perPlatform), idleMinutes: Math.max(1, ...Object.values(idleBy)), idleBy, widen: draft.widen, quoraAnswers: draft.quoraAnswers, comments: draft.comments, leadTarget: draft.goalOn ? Number(draft.leadTarget) : 0, maxHours: Number(draft.maxHours), area: draft.area.trim(), areaMode: draft.areaMode, areaSearch: draft.areaSearch, profile: profileNow(), ai: draft.ai,
    groupsToFind: draft.choice.facebook === 'search' ? Number(draft.groupsToFind) : 0, joinGroups: draft.joinGroups, joinMax: Number(draft.joinMax), toJoin: draft.toJoin, orderMode: draft.orderMode, platformOrder: draft.orderMode === 'mine' ? [...orderShown(), ...draft.platformOrder.filter((x) => !orderShown().includes(x))] : draft.platformOrder }).catch(() => ({ error: 'The Social Lead Finder script is not answering.' }));
  if (r.error) { const e = $('#error'); e.textContent = r.error; e.hidden = false; window.scrollTo(0, 0); sync(); }
}
const have = () => new Set(draft.groups.split('\n').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean));
const groupRow = (x, meta) => '<label><input type="checkbox" data-g="' + esc(x.url) + '"' + (have().has(x.url.replace(/\/$/, '')) ? ' checked' : '') + '> <span>' + esc(x.name)
  + (meta ? ' <span class="muted">' + esc(meta) + '</span>' : '') + ' <a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">open</a></span></label>';
let groupsSeen = '';
function renderGroups(force) {
  const g = S.fbGroups; const key = JSON.stringify(g) + (force ? draft.groups : '');
  if (key === groupsSeen && !force) return; groupsSeen = key;
  const note = $('#fbnote'); const list = $('#fblist'); if (!note || !list) return;
  const said = (x, what) => x.status === 'login' ? 'Log in to Facebook first (choose Search for Facebook and press Start, or log in in a tab of this window), then try again.'
    : x.status === 'check' ? 'Facebook showed a verification check; complete it and try again.' : what;
  if (g) {
    note.textContent = g.status === 'looking' ? 'Looking in your Facebook groups list… (a tab opens and closes again)'
      : said(g, g.status === 'none' ? 'No groups found in your Facebook groups list.' : g.list.length + ' groups you belong to. Tick the ones to search, local ones first.');
    list.innerHTML = (g.list || []).map((x) => groupRow(x, '')).join('');
  }
}
function updateChoose() {
  for (const p of S.platforms) { const el = document.getElementById('st-' + p.id); if (el) el.innerHTML = statusBadge(p); }
  const lc = $('#lc'); if (lc) lc.textContent = S.loginCheck === 'checking' ? 'Checking your logins…' : S.loginCheck ? 'Logins checked at ' + new Date(S.loginCheck).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  renderGroups(false); renderIdeas(false); renderAi(false);
  sync();
}

// ------------------------------------------------------------ the AI
// the user's AI agent (default) or the free Llama on this computer; the first time Llama is chosen,
// a popup says what the setup downloads, and this tool does the rest while the form stays open
const L = () => (S.ai && S.ai.llama) || {};
const J = () => (S.ai && S.ai.setup) || {};
// ready: as checked, or the setup has just finished (the check after it follows a moment later)
const llamaOk = () => L().status === 'ready' || J().status === 'done';
const gbText = (n) => (Math.round(Number(n || 0) * 10) / 10) + ' GB';
const dlg = () => document.getElementById('llamadlg');
let dlgMode = null; let askWhenKnown = false; let jobWas = null; let aiSeen = '';
function aiCard() {
  return '<section class="card" id="aicard"><h2>Your AI</h2><p class="sub">Choose the AI that checks which posts and comments are real leads, suggests more keywords between the rounds of a lead goal, and helps you write replies.</p>'
    + '<label class="pick"><input type="radio" name="ai" value="agent"' + (draft.ai !== 'llama' ? ' checked' : '') + '><span><b>My AI agent</b> <span class="muted">(the default: the AI assistant that runs this tool, for example Claude)</span></span></label>'
    + '<label class="pick"><input type="radio" name="ai" value="llama"' + (draft.ai === 'llama' ? ' checked' : '') + '><span><b>A free Llama AI on this computer</b> <span class="muted">(Llama 3.1 8B: private, no account, nothing to pay; this tool sets it up the first time)</span> <span id="llamast"></span></span></label>'
    + '<div id="llamabox"></div></section>';
}
const needsDownload = () => L().downloadGb > 0 || L().status === 'not-installed' || L().status === 'no-model';
function chooseAi(v) {
  draft.ai = v === 'llama' ? 'llama' : 'agent';
  if (draft.ai === 'llama' && L().status === 'checking') { askWhenKnown = true; api('/action', { type: 'ai', ai: 'llama' }); }
  else if (draft.ai === 'llama' && !llamaOk() && J().status !== 'running') {
    if (needsDownload()) { api('/action', { type: 'ai', ai: 'llama' }); openDlg(); }
    else api('/action', { type: 'llama-setup' }); // installed: it only needs starting
  } else api('/action', { type: 'ai', ai: draft.ai });
  app.querySelectorAll('input[name=ai]').forEach((r) => { r.checked = r.value === draft.ai; });
  sync(); renderAi(true); renderIdeas(true);
}
function openDlg() { dlgMode = J().status === 'running' ? 'progress' : 'ask'; renderDlg(true); if (!dlg().open) dlg().showModal(); }
function closeDlg() { dlgMode = null; if (dlg().open) dlg().close(); }
let dlgSeen = '';
function renderDlg(force) {
  const l = L(); const j = J(); const body = document.getElementById('dlgbody'); if (!body || !dlgMode) return;
  if (dlgMode !== 'ask') dlgMode = j.status === 'done' ? 'done' : j.status === 'error' ? 'error' : 'progress';
  const key = dlgMode + '|' + (dlgMode === 'error' ? j.error : '') + '|' + l.status;
  if (key !== dlgSeen || force) {
    dlgSeen = key;
    const big = l.status === 'not-installed';
    const low = l.freeGb != null && l.needGb && l.freeGb < l.needGb;
    body.innerHTML = dlgMode === 'ask'
      ? '<h2 id="dlgh">Set up the free Llama AI</h2>'
        + '<p>This is a one-time download of about <b>' + gbText(l.downloadGb || 4.9) + '</b>' + (big ? ': Ollama, the free program that runs Llama on your computer (about ' + gbText(l.ollamaGb) + '), and the Llama 3.1 model (about 4.9 GB)' : ': the Llama 3.1 model (Ollama is on this computer already)')
        + '. On a typical home connection it takes <b>' + (big ? '20 to 60 minutes' : '10 to 40 minutes') + '</b>, longer on a slow one.</p>'
        + '<p>You do not need to do anything. This tool ' + (big ? 'downloads Ollama from its official site, checks the download, installs it (just for you, no admin rights needed), starts it, ' : 'starts Ollama, ') + 'downloads the model and tests it. Leave this window open; you can keep working meanwhile.</p>'
        + (big ? '<p class="muted">Nothing opens and nothing starts with your computer: Llama runs only while this tool needs it.</p>' : '')
        + '<p>When it is done, this page tells you, and you go on with your search with Llama as your AI.</p>'
        + (l.ramGb && l.ramGb < 7.5 ? '<p class="warn">This computer has ' + l.ramGb + ' GB of memory. Llama 3.1 8B needs about 8 GB, so it may be very slow here.</p>' : '')
        + (low ? '<p class="err">It needs about ' + l.needGb + ' GB of free disk space; this computer has ' + l.freeGb + ' GB free. Free some space first.</p>' : '')
        + '<p class="sub">Llama runs on this computer only, so what you search stays private. It is smaller than a big AI agent and judges leads less well: look over the pages before you reply.</p>'
        + '<div class="dlgbtns"><button id="dlgno">Not now</button><button class="primary" id="dlgyes"' + (low ? ' disabled' : '') + '>Download and set up</button></div>'
      : dlgMode === 'progress'
        ? '<h2 id="dlgh">Setting up Llama</h2><p id="dlgtext"></p><div class="bar"><i id="dlgbar" style="width:0%"></i></div>'
          + '<p class="sub">You can close this and fill in the rest of the form; the setup goes on, and this page tells you when it is done. Keep this window open.</p>'
          + '<div class="dlgbtns"><button id="dlgclose">Close (it keeps going)</button></div>'
        : dlgMode === 'done'
          ? '<h2 id="dlgh">Llama is ready</h2><p>The free Llama AI is set up on this computer and chosen as your AI. Fill in the rest of the form and press <b>Start</b>: Llama checks what the search finds.</p>'
            + '<div class="dlgbtns"><button class="primary" id="dlgok">Continue</button></div>'
          : '<h2 id="dlgh">Llama could not be set up</h2><p class="err">' + esc(j.error || 'Something went wrong.') + '</p>'
            + '<div class="dlgbtns"><button id="dlgagent">Use my AI agent</button><button class="primary" id="dlgretry">Try again</button></div>';
  }
  const t = document.getElementById('dlgtext'); const b = document.getElementById('dlgbar');
  if (t) t.textContent = (j.text || 'Starting') + (j.pct != null ? ' (' + j.pct + '%)' : '') + '…';
  if (b) b.style.width = (j.pct || 0) + '%';
}
dlg().addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'dlgno' || b.id === 'dlgagent') { closeDlg(); chooseAi('agent'); }
  else if (b.id === 'dlgyes' || b.id === 'dlgretry') { dlgMode = 'progress'; api('/action', { type: 'llama-setup' }); renderDlg(true); }
  else if (b.id === 'dlgclose' || b.id === 'dlgok') closeDlg();
});
// Escape: "Not now" before the setup starts; afterwards it only closes the popup
dlg().addEventListener('cancel', (e) => { if (dlgMode === 'ask') { e.preventDefault(); closeDlg(); chooseAi('agent'); } else dlgMode = null; });
function renderAi(force) {
  const st = document.getElementById('llamast'); const box = document.getElementById('llamabox'); if (!st || !box) return;
  const l = L(); const j = J();
  if (askWhenKnown && l.status !== 'checking') { askWhenKnown = false; if (draft.ai === 'llama') chooseAi('llama'); }
  // the setup has just ended: the popup says so, so the user can go on
  if (jobWas === 'running' && (j.status === 'done' || j.status === 'error') && !dlg().open && draft.ai === 'llama') { dlgMode = 'progress'; renderDlg(true); dlg().showModal(); }
  jobWas = j.status;
  if (dlgMode) renderDlg(false);
  const key = [draft.ai, l.status, j.status, j.error, llamaOk()].join('|');
  if (key !== aiSeen || force) {
    aiSeen = key;
    st.innerHTML = j.status === 'running' ? '<span class="badge b-wait">setting up…</span>' : llamaOk() ? '<span class="badge b-ok">ready</span>'
      : l.status === 'checking' ? '<span class="badge b-wait">checking…</span>' : j.status === 'error' ? '<span class="badge b-risk">setup failed</span>' : '<span class="badge b-no">not set up yet</span>';
    box.innerHTML = draft.ai !== 'llama' ? ''
      : j.status === 'running' ? '<p class="sub" id="lbtext"></p><div class="bar"><i id="lbbar" style="width:0%"></i></div><p class="sub">You can fill in the rest of the form meanwhile; Start works when Llama is ready.</p>'
        : llamaOk() ? '<p class="sub">Llama checks what the search finds, adds keywords between the rounds of a lead goal and writes reply drafts. It has no web search, so public Facebook groups are found with Facebook&#39;s own group search.</p>'
          : j.status === 'error' ? '<p class="err">' + esc(j.error) + '</p><button id="llamaretry">Try again</button>'
            : l.status === 'checking' ? '<p class="sub">Checking whether Llama is on this computer…</p>'
              : (l.status === 'custom' || l.status === 'unsupported') ? '<p class="err">' + esc(l.reason || 'Llama cannot be set up here.') + '</p>'
                : '<p class="sub">Llama is not set up on this computer yet.</p><button id="llamago">Set up Llama…</button>';
  }
  const t = document.getElementById('lbtext'); const b = document.getElementById('lbbar');
  if (t) t.textContent = (j.text || 'Starting') + (j.pct != null ? ' (' + j.pct + '%)' : '') + '…';
  if (b) b.style.width = (j.pct || 0) + '%';
}

// ------------------------------------------------------------ the run
// Facebook is being searched: it shows posts only while the window is on screen (see ON_SCREEN in collect-browser.js)
// or the search said the window is on screen for something else (a Reddit post whose comments showed
// nothing in Reddit's old design): S.screenNote, while that step lasts
const onScreen = () => /^Facebook\b/.test((S.progress && S.progress.current) || '') || !!screenNote();
const screenNote = () => (S.screenNote && S.screenNoteFor === ((S.progress && S.progress.current) || '') ? S.screenNote : '');
function renderRun() {
  if (dlg().open) dlg().close(); // the search has started: no popup over it
  foot.hidden = !['login', 'search', 'wall'].includes(S.phase);
  if (!foot.hidden) {
    $('#sum').textContent = S.phase === 'login' ? 'Waiting for your logins.' : onScreen() ? 'Searching ' + (screenNote() ? '' : 'Facebook ') + 'out of sight, off the screen; you can keep working.' : 'Searching (the window is minimized); you can keep working.';
    if (!$('#cancel')) { $('#fbtns').innerHTML = '<button id="cancel">Stop</button>'; $('#cancel').addEventListener('click', () => { if (confirm('Stop the search now? The search tabs close and this page shows your search options again, so you can change them and start a new search.')) api('/action', { type: 'cancel' }); }); }
  }
  let h = '';
  if (S.phase === 'login') {
    h = '<h1>Log in yourself</h1><p class="muted">The login pages opened in new tabs of this window. Log in on each one; this page notices by itself and then starts the search. This tool never sees your password.' + '</p><section class="card">'
      + Object.entries(S.login).map(([id, st]) => { const p = S.platforms.find((x) => x.id === id);
        return '<div class="row"><div><span class="name">' + esc(p.name) + '</span>' + (st === 'done' ? '<span class="badge b-ok">logged in</span>' : st === 'skipped' ? '<span class="badge b-wait">skipped</span>' : '<span class="badge b-no">waiting for you</span>') + '</div><div>'
          + (st === 'waiting' ? '<button data-a="reopen" data-p="' + id + '">Show login page</button> <button data-a="skip" data-p="' + id + '">Skip ' + esc(p.name) + '</button>' : '') + '</div></div>'; }).join('') + '</section>';
  } else if (S.phase === 'search' || S.phase === 'wall') {
    const g = S.progress || {}; const target = g.target || 0;
    const said = (st) => ({ waiting: 'waiting', searching: 'searching…', target: 'done: reached the number wanted', idle: (target ? 'stopped' : 'moved on') + ': no new post for ' + (st.idle || g.idleMinutes) + ' min', end: 'done: all its searches done', stopped: 'stopped', skipped: 'skipped', comments: 'reading comments…', time: 'stopped: time limit', reserve: 'stopped searching to read comments before the time limit', share: 'moved on: its share of the time is used' })[st.status] || st.status;
    // the question about a wider date window (rounds 2 on, "ask me first"): an object, never the round-1 setting
    const w = S.widen && typeof S.widen === 'object' && S.widen.days ? S.widen : null;
    h = '<h1>Searching…' + (S.goal ? ' round ' + S.goal.round : '') + '</h1><p class="muted">' + (screenNote() ? esc(screenNote()) : onScreen() ? 'Facebook is being searched with the window off the screen: it shows posts only in a window that is not minimized. The window is minimized again after Facebook.' : 'The window is minimized while it searches and browses slowly, like a person. You can keep working; restore it from the taskbar to watch, and it comes back by itself when you are needed.') + '</p>'
      + (S.goal ? '<section class="card"><p><b>Lead goal: ' + S.goal.kept + ' of ' + S.goal.target + ' leads</b>' + (S.review === 'agent' ? ' kept after your AI agent&#39;s check' : '') + (S.goal.round > 1 ? ' before this round. This round does the searches not done yet first, skipping every post already found' + (S.goal.days ? '; posts from the last ' + S.goal.days + ' days' : '') + '.' : ' so far (your AI agent checks them after this round).')
        + (S.goal.until ? ' The search stops at ' + new Date(S.goal.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' at the latest.' : '') + '</p></section>' : '')
      + (w ? '<section class="card widenq"><h2>Look further back in time?</h2><p>' + (w.nothingLeft ? 'Everything has been searched in the last ' + w.from + ' days. ' : '')
          + (w.by === 'agent' ? 'Your AI suggests' : 'It suggests') + ' looking for posts from the last <b>' + w.days + ' days</b> instead of ' + w.from + (w.why ? ': ' + esc(w.why) : '') + '.</p>'
          + '<p class="sub">Older posts are more often already answered, but people still look for help there. ' + (w.nothingLeft ? 'The search waits a few minutes for your answer.' : 'The search goes on meanwhile.') + '</p>'
          + '<div class="tools"><button class="primary" data-a="widen-yes">Yes, look back ' + w.days + ' days</button> <button data-a="widen-no">No, keep ' + w.from + ' days</button></div></section>' : '')
      + (S.wall ? '<div class="warn"><b>' + esc(S.wall.name) + '</b> ' + (S.wall.kind === 'login' ? 'wants you to log in' : 'is showing a security check') + '. Please do it yourself in the ' + esc(S.wall.name) + ' tab of this window; the search continues by itself. <button data-a="skip" data-p="' + esc(S.wall.platform) + '">Skip ' + esc(S.wall.name) + '</button></div>' : '')
      + '<section class="card">' + (g.current ? '<p>Now: ' + esc(g.current) + '</p>' : '')
      + Object.entries(g.platforms || {}).map(([id, st]) => { const name = (S.platforms.find((x) => x.id === id) || {}).name || id;
        return '<div style="margin:12px 0"><div class="inline" style="justify-content:space-between"><span class="name">' + esc(name) + '</span><span class="muted">'
          + (target ? st.found + ' of ' + target + ' posts' : st.found + ' new post' + (st.found === 1 ? '' : 's')) + (st.of ? ' · ' + (st.searches || 0) + ' of ' + st.of + ' searches' : '') + ' · ' + esc(said(st)) + '</span></div>'
          + (target ? '<div class="bar"><i style="width:' + Math.min(100, Math.round(100 * st.found / target)) + '%"></i></div>' : '')
          + (st.offTopic ? '<p class="sub">' + st.offTopic + ' off-topic post' + (st.offTopic === 1 ? '' : 's') + ' dropped</p>' : '')
          + (st.tooOld ? '<p class="sub">' + st.tooOld + ' older than your date window, dropped</p>' : '')
          + (st.commentsTodo ? '<p class="sub">Comments read on ' + st.commentsRead + ' of ' + st.commentsTodo + ' posts · ' + st.leads + ' potential lead' + (st.leads === 1 ? '' : 's') + '</p>' : '') + '</div>'; }).join('')
      + '<p class="sub">' + (target ? 'Each platform stops at ' + target + ' posts, or after its minutes without a new one.' : 'Each platform is searched until its minutes pass without a new post; then the next platform starts.')
        + ' ' + esc(Object.entries(g.platforms || {}).map(([id, st]) => ((S.platforms.find((x) => x.id === id) || {}).name || id) + ' ' + (st.idle || g.idleMinutes) + ' min').join(', ')) + '.</p></section>'
      + (S.skipped?.length ? '<p class="muted">Skipped this time: ' + esc(S.skipped.map((id) => (S.platforms.find((x) => x.id === id) || {}).name || id).join(', ')) + '</p>' : '');
  } else if (S.phase === 'done' && S.summary) {
    const m = S.summary;
    const until = m.until ? new Date(m.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    const fill = (t) => esc(String(t).split('{until}').join(until));
    h = '<h1>' + esc(m.title) + '</h1><section class="card">' + (m.lead || []).map((t) => '<p>' + fill(t) + '</p>').join('')
      + (m.report && m.report.length ? m.report.map((r) => (r.title ? '<p class="rt"><b>' + esc(r.title) + '</b></p>' : '') + '<ul class="lines">' + r.items.map((it) => '<li>' + (it.head ? '<b>' + esc(it.head) + ':</b> ' : '') + fill(it.text)
          + (it.notes.length ? '<ul class="notes">' + it.notes.map((n) => '<li>' + fill(n) + '</li>').join('') + '</ul>' : '') + '</li>').join('') + '</ul>').join('')
        : m.bullets && m.bullets.length ? '<ul class="lines">' + m.bullets.map((t) => '<li>' + fill(t) + '</li>').join('') + '</ul>' : '') + '</section>'
      + (m.groups && m.groups.length ? '<section class="card"><h2>' + esc(m.groupsHead || ('New Facebook groups found (' + m.groups.length + ')')) + '</h2><ul class="lines">' + m.groups.map((g) => '<li><a href="' + esc(g.url) + '" target="_blank" rel="noopener noreferrer">' + esc(g.name || g.url) + '</a>' + (g.meta ? ' <span class="muted">' + esc(g.meta) + '</span>' : '') + (g.label ? ' <span class="muted">· ' + esc(g.label) + '</span>' : '') + '</li>').join('') + '</ul><p class="sub">' + esc(m.groupsNote || '') + '</p></section>' : '')
      + (m.next && m.next.length ? '<section class="card"><h2>What happens next</h2>' + m.next.map((t) => '<p>' + fill(t) + '</p>').join('') + '</section>' : '');
  } else if (S.phase === 'stopping') {
    h = '<h1>Stopping…</h1><section class="card"><p>The search tabs are closing. Your search options come back on this page in a moment: change them and press Start for a new search.</p></section>';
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
