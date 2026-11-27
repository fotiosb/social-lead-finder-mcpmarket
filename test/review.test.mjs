import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { workspace, run, readQueue, SCRIPTS, BEAUTY } from './helpers.mjs';

const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);

const evil = {
  id: 'fb_evil', score: 9, platform: 'facebook', status: 'drafted', url: 'javascript:alert(1)', author: '<img src=x onerror=alert(1)>',
  group: 'G', comments: 0, postedAt: null, text: 'Is botox safe? </script><script>alert(1)</script>', reasons: ['x'],
  drafts: [{ text: '=HYPERLINK("http://evil")', angle: 'Direct', model: 'm', flags: [] }],
};

test('HTML embeds scraped text safely and drops non-http links', () => {
  const html = review.toHtml([evil], { generated: new Date().toISOString(), minScore: 4 });
  const scripts = html.match(/<script>[\s\S]*?<\/script>/g);
  assert.equal(scripts.length, 1, 'scraped text cannot open or close a script tag');
  assert.ok(!html.includes('javascript:alert'));
  const json = scripts[0].match(/const DATA=(.*?);\nconst KEY/s)[1];
  const data = vm.runInNewContext(`(${json})`);
  assert.equal(data[0].text, evil.text, 'text round-trips intact');
  assert.equal(data[0].url, null);
  // the page script itself must be valid JavaScript
  assert.doesNotThrow(() => new vm.Script(scripts[0].replace(/^<script>|<\/script>$/g, '')));
});

test('CSV neutralises spreadsheet formulas and quotes fields', () => {
  const csv = review.toCsv([evil]);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`));
  assert.equal(csv.split('\r\n')[0].split(',')[0], 'id');
});

test('CLI writes review.html and review.csv for the queue', async () => {
  const ws = workspace();
  try {
    await run('setup.js', ['init', ...BEAUTY], { cwd: ws.dir });
    await run('rank.js', ['ingest'], { cwd: ws.dir });
    const r = await run('review.js', [], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    const html = fs.readFileSync(path.join(ws.lf, 'review.html'), 'utf8');
    const n = readQueue(ws.lf).items.filter((i) => i.score >= 4).length;
    assert.match(r.stdout, new RegExp(`${n} questions`));
    assert.match(html, /<title>Lead Reply Queue<\/title>/);
    assert.match(html, /Nothing is posted automatically/);
    const csv = fs.readFileSync(path.join(ws.lf, 'review.csv'), 'utf8');
    assert.equal(csv.trim().split('\r\n').length, n + 1);
  } finally { ws.cleanup(); }
});

test('off-topic: the agent marks a post off-topic; it is hidden from lists, drafts and the page, and never comes back', async () => {
  const ws = workspace();
  try {
    await run('setup.js', ['init', ...BEAUTY], { cwd: ws.dir });
    await run('rank.js', ['ingest'], { cwd: ws.dir });
    const top = readQueue(ws.lf).items.filter((i) => i.score >= 4)[0];
    let r = await run('review.js', ['set', top.id, '--status', 'off-topic'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    r = await run('review.js', ['list', '--json', '--top', '100'], { cwd: ws.dir });
    assert.ok(!JSON.parse(r.stdout).some((i) => i.id === top.id), 'hidden from the list');
    r = await run('review.js', ['list', '--json', '--status', 'off-topic'], { cwd: ws.dir });
    assert.deepEqual(JSON.parse(r.stdout).map((i) => i.id), [top.id], 'still listed when asked for');
    await run('rank.js', ['ingest'], { cwd: ws.dir });
    assert.equal(readQueue(ws.lf).items.find((i) => i.id === top.id).status, 'off-topic', 'a new ingest keeps it off-topic');
    await run('review.js', [], { cwd: ws.dir });
    assert.ok(!fs.readFileSync(path.join(ws.lf, 'review.html'), 'utf8').includes(top.id), 'not on the review page');
  } finally { ws.cleanup(); }
});

test('results page: every post with a link, scraped text escaped', () => {
  const found = {
    quora: [{ url: 'https://www.quora.com/How-much-is-a-new-kitchen', text: 'How much is a new kitchen?', comments: 0, foundVia: 'new kitchen cost' }],
    reddit: [{ url: 'javascript:alert(1)', text: '<img src=x onerror=alert(1)> kitchen fitter wanted', comments: 3, group: 'r/DIYUK' }],
  };
  const html = review.resultsHtml(found, { lines: ['Quora: 1 of 25 posts (no more results for these keywords)'] });
  assert.match(html, /<title>Search Results<\/title>/);
  assert.match(html, /<a href="https:\/\/www\.quora\.com\/How-much-is-a-new-kitchen" target="_blank" rel="noopener noreferrer">How much is a new kitchen\?<\/a>/);
  assert.match(html, /0 answers/);
  assert.ok(!html.includes('<img src=x'), 'scraped HTML is escaped');
  assert.ok(!html.includes('href="javascript:'), 'only http(s) links');
  assert.match(html, /Quora: 1 of 25 posts/);
});

const POST = { url: 'https://www.reddit.com/r/DIYUK/comments/abc/', text: 'Kitchen fitter recommendations in Leeds?', comments: 4, author: 'op' };
const RESULT = {
  found: { reddit: [POST, { url: 'https://www.reddit.com/r/x/comments/def/', text: 'Landlord asks about a new roof or kitchen cost', comments: 0 }] },
  leads: [
    { platform: 'reddit', post: POST, comment: { text: 'Can anyone recommend a kitchen fitter? How much did yours cost?', author: 'sam', score: 9, reasons: ['asks a question'] } },
    { platform: 'reddit', post: POST, comment: { text: '<b>Anyone</b> know a good fitter near Leeds?', author: 'jo', score: 7, reasons: [] } },
  ],
  lines: ['Reddit: 2 of 25 posts (no more results for these keywords)'], commentsRead: 1,
};

test('search run: posts and comment leads get ids; the agent drops off-topic ones and they stay dropped', () => {
  const ws = workspace({ withRaw: false });
  const cwd = process.cwd();
  try {
    process.chdir(ws.dir);
    const run = review.saveRun(review.makeRun(RESULT, { review: 'agent' }));
    assert.deepEqual(run.posts.map((p) => p.id), ['p1', 'p2']);
    assert.deepEqual(run.leads.map((l) => [l.id, l.postId]), [['c1', 'p1'], ['c2', 'p1']]);
    assert.equal(run.reviewed, false);
    const out = [];
    review.runListing(run, (l) => out.push(l));
    assert.ok(out.some((l) => l.startsWith('  p2 [0 replies] Landlord asks')), out.join(' | '));
    assert.ok(out.some((l) => l.startsWith('  c1 on p1 [Reddit, score 9] sam: Can anyone recommend')), out.join(' | '));
    assert.throws(() => review.dropFromRun(run, ['p9']), /Unknown id/);
    const after = review.dropFromRun(run, ['p2', 'c2']);
    assert.deepEqual(after.posts.map((p) => p.id), ['p1']);
    assert.deepEqual(after.leads.map((l) => l.id), ['c1']);
    const off = JSON.parse(fs.readFileSync(path.join(ws.lf, 'off-topic.json'), 'utf8'));
    assert.deepEqual(off.posts, ['https://www.reddit.com/r/x/comments/def']);
    assert.equal(off.comments.length, 1);
    const pages = review.writeReports(after);
    const leads = fs.readFileSync(pages.leads, 'utf8');
    assert.match(leads, /<title>Leads in Comments<\/title>/);
    assert.match(leads, /<details class="post" data-p="reddit"><summary>/, 'one foldable section per post');
    assert.match(leads, /Can anyone recommend a kitchen fitter/);
    assert.ok(!leads.includes('<b>Anyone</b>'), 'dropped lead is gone and text is escaped anyway');
    assert.match(fs.readFileSync(pages.results, 'utf8'), /Kitchen fitter recommendations in Leeds\?/);
  } finally { process.chdir(cwd); ws.cleanup(); }
});

test('rank ingest keeps what the agent dropped as off-topic hidden', async () => {
  const ws = workspace({ withRaw: false });
  try {
    await run('setup.js', ['init', '--name', 'Oakline', '--offerings', 'kitchen fitting', '--keywords', 'kitchen fitter,new kitchen cost'], { cwd: ws.dir });
    fs.writeFileSync(path.join(ws.lf, 'raw', 'reddit-browser-1.json'), JSON.stringify({ items: [
      { platform: 'reddit', url: 'https://www.reddit.com/r/a/comments/one/', text: 'Can anyone recommend a kitchen fitter in Leeds?', comments: 0 },
      { platform: 'reddit', url: 'https://www.reddit.com/r/b/comments/two/', text: 'How much does a new kitchen cost for a landlord with a new roof?', comments: 0 },
    ] }));
    const one = { url: 'https://www.reddit.com/r/a/comments/one/', text: 'Can anyone recommend a kitchen fitter in Leeds?', author: 'op' };
    fs.writeFileSync(path.join(ws.lf, 'raw', 'reddit-comments-browser-1.json'), JSON.stringify({ source: 'collect-browser', platform: 'reddit', posts: [
      { commentsOf: one, response: { comments: [
        { id: 't1_x', text: 'Who fitted yours? I need a kitchen fitter too, how much did it cost?', author: 'sam' },
        { id: 't1_y', text: 'Does anyone know a kitchen fitter who also does   roofs?', author: 'kim' },
      ] } }] }));
    const cwd = process.cwd(); process.chdir(ws.dir);
    let comments;
    try { comments = [review.dropFromRun({ posts: [{ id: 'p1', url: one.url }], leads: [{ id: 'c1', postId: 'p1', text: 'Does anyone know a kitchen fitter who also does roofs?' }], dropped: { posts: [], leads: [] } }, ['c1'])]; } finally { process.chdir(cwd); }
    const off = JSON.parse(fs.readFileSync(path.join(ws.lf, 'off-topic.json'), 'utf8'));
    fs.writeFileSync(path.join(ws.lf, 'off-topic.json'), JSON.stringify({ posts: ['https://www.reddit.com/r/b/comments/two'], comments: off.comments }));
    await run('rank.js', ['ingest'], { cwd: ws.dir });
    const q = readQueue(ws.lf);
    assert.equal(comments.length, 1);
    assert.equal(q.items.find((i) => i.kind === 'comment' && /roofs/.test(i.text)).status, 'off-topic', 'a dropped comment stays dropped');
    assert.equal(q.items.find((i) => i.kind === 'comment' && /Who fitted/.test(i.text)).status, 'new');
    assert.equal(q.items.find((i) => /landlord/.test(i.text)).status, 'off-topic');
    assert.equal(q.items.find((i) => /recommend/.test(i.text)).status, 'new');
  } finally { ws.cleanup(); }
});

test('report: the agent lists the last run, drops off-topic ids, and the pages are written', async () => {
  const ws = workspace({ withRaw: false });
  const cwd = process.cwd();
  try {
    process.chdir(ws.dir);
    review.saveRun(review.makeRun(RESULT, { review: 'agent' }));
    process.chdir(cwd);
    let r = await run('collect-browser.js', ['report', '--list', '--json'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).posts.map((p) => p.id), ['p1', 'p2']);
    r = await run('collect-browser.js', ['report', '--drop', 'p9', '--no-open'], { cwd: ws.dir });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Unknown id/);
    r = await run('collect-browser.js', ['report', '--drop', 'p2,c2', '--no-open'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Now 1 posts and 1 leads/);
    const saved = JSON.parse(fs.readFileSync(path.join(ws.lf, 'last-run.json'), 'utf8'));
    assert.equal(saved.reviewed, true);
    assert.ok(fs.existsSync(path.join(ws.lf, 'leads.html')) && fs.existsSync(path.join(ws.lf, 'results.html')));
  } finally { process.chdir(cwd); ws.cleanup(); }
});

test('report: the agent\'s web search results join the run with ids, are checked first, then appear on the pages', async () => {
  const ws = workspace({ withRaw: false });
  const cwd = process.cwd();
  try {
    const cfgFile = path.join(ws.lf, 'config.json');
    fs.writeFileSync(cfgFile, JSON.stringify({ business: { name: 'Oakline Kitchens', location: 'Leeds' }, keywords: ['kitchen fitter', 'new kitchen cost'], lastSearch: { keywords: ['kitchen fitter'], days: 45 } }));
    process.chdir(ws.dir);
    review.saveRun(review.makeRun(RESULT, { review: 'agent' }));
    process.chdir(cwd);
    fs.mkdirSync(path.join(ws.lf, 'raw'), { recursive: true });
    fs.writeFileSync(path.join(ws.lf, 'raw', 'reddit-web-1.json'), JSON.stringify({ source: 'web-search', platform: 'reddit', query: 'site:reddit.com "kitchen fitter"', results: [
      { url: 'https://www.reddit.com/r/Leeds/comments/w1/any_good_kitchen_fitter/', title: 'Any good kitchen fitter in Leeds? : r/Leeds', snippet: 'Looking for a recommendation' },
      { url: 'https://www.reddit.com/r/x/comments/w2/cats/', title: 'My cat sleeps all day', snippet: 'Pictures' },
      { url: POST.url, title: 'the same post the browser found', snippet: 'kitchen fitter' },
    ] }));
    // the agent opens the pages without having listed the run: it is shown the new result first
    let r = await run('collect-browser.js', ['report', '--drop', 'p2', '--no-open'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Added 1 web search result your AI agent saved: p3/);
    assert.match(r.stdout, /REVIEW NEEDED: 1 new web search result/);
    assert.match(r.stdout, /p3 \[\? replies, web search, asks\] Any good kitchen fitter in Leeds\?/);
    assert.ok(!fs.existsSync(path.join(ws.lf, 'results.html')), 'pages wait for the check');
    r = await run('collect-browser.js', ['report', '--no-open'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /REVIEW NEEDED|Added/, 'each web file is read once');
    const saved = JSON.parse(fs.readFileSync(path.join(ws.lf, 'last-run.json'), 'utf8'));
    assert.deepEqual(saved.posts.map((p) => p.id), ['p1', 'p3'], 'p2 dropped, the web result kept');
    assert.match(saved.lines.join('\n'), /Web search by your AI agent: Reddit 1/);
    assert.match(fs.readFileSync(path.join(ws.lf, 'results.html'), 'utf8'), /Any good kitchen fitter in Leeds/);
  } finally { process.chdir(cwd); ws.cleanup(); }
});

test('lead goal: where it stands, and why it stops', () => {
  const now = Date.parse('2026-11-20T12:00:00Z');
  const base = review.makeRun(RESULT, { review: 'agent', goal: { target: 3, maxHours: 3, search: { keywords: ['kitchen fitter'] } } });
  const at = (h) => new Date(now - h * 3600000).toISOString();
  const g = (run) => review.goalStatus(run, now);
  assert.equal(review.goalStatus(review.makeRun(RESULT)), null, 'no goal set');
  assert.equal(g({ ...base, goal: { ...base.goal, startedAt: at(1) } }).why, 'reached', 'an asking post and two comment leads: three kept, three wanted');
  const ws = workspace({ withRaw: false }); const cwd = process.cwd(); process.chdir(ws.dir);
  let one; try { one = review.dropFromRun(base, ['c2']); } finally { process.chdir(cwd); ws.cleanup(); }
  let s = g({ ...one, goal: { ...one.goal, startedAt: at(1) } });
  assert.equal(s.open, true);
  assert.match(s.text, /Lead goal: 2 of 3 leads kept after your AI agent's check \(1 asking post, 1 in comments\), after 1 round\./);
  assert.equal(g({ ...one, goal: { ...one.goal, startedAt: at(4) } }).why, 'time');
  assert.equal(g({ ...one, goal: { ...one.goal, startedAt: at(1), rounds: 3, lastNew: 0, emptyRounds: 5 } }).why, null, 'rounds with nothing new: it keeps searching while there is time');
  assert.equal(g({ ...one, goal: { ...one.goal, startedAt: at(1), rounds: 3, exhausted: true, plan: { days: 365 } } }).why, 'exhausted', 'only when nothing is left to search');
  assert.match(g({ ...one, goal: { ...one.goal, startedAt: at(1), rounds: 3, exhausted: true, plan: { days: 365 } } }).text, /every keyword was searched on every platform, back to 365 days/);
  assert.equal(g({ ...one, goal: { ...one.goal, startedAt: at(1), stopped: true } }).why, 'stopped');
  assert.equal(g({ ...one, goal: { ...one.goal, startedAt: at(1), rounds: review.GOAL_MAX_ROUNDS } }).why, 'rounds');
});

test('results page: what the AI agent dropped is listed per platform, folded', () => {
  const ws = workspace({ withRaw: false });
  const cwd = process.cwd();
  try {
    process.chdir(ws.dir);
    const run = review.dropFromRun(review.makeRun(RESULT, { review: 'agent' }), ['p2']);
    assert.equal(run.droppedItems.posts[0].text, 'Landlord asks about a new roof or kitchen cost');
    review.writeReports(run);
    const html = fs.readFileSync(path.join(ws.lf, 'results.html'), 'utf8');
    assert.match(html, /<details class="dropped"><summary>Left out: 1 post \(Reddit 1\)/);
    assert.match(html, /Landlord asks about a new roof/);
  } finally { process.chdir(cwd); ws.cleanup(); }
});

test('report and the lead goal: only the check right after a search goes on searching; --stop-goal ends it and the pages say so', async () => {
  const ws = workspace({ withRaw: false });
  const cwd = process.cwd();
  try {
    process.chdir(ws.dir);
    const run1 = review.makeRun(RESULT, { review: 'agent', goal: { target: 5, maxHours: 3, search: { platforms: ['reddit'], keywords: ['kitchen fitter'] } } });
    review.saveRun(run1); // as a search leaves it, but not waiting for the agent's check (it was opened again later)
    process.chdir(cwd);
    let r = await run('collect-browser.js', ['report', '--no-open'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Lead goal: 3 of 5 leads kept after your AI agent's check \(1 asking post, 2 in comments\), after 1 round\./);
    assert.doesNotMatch(r.stdout, /Searching round/, 'opening the pages again later never starts a search');
    process.chdir(ws.dir); review.saveRun({ ...review.loadRun(), goal: { ...review.loadRun().goal, awaiting: true } }); process.chdir(cwd);
    r = await run('collect-browser.js', ['report', '--drop', 'c2', '--stop-goal', '--no-open'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /Searching round/);
    assert.match(r.stdout, /Lead goal: 2 of 5 leads .*\(stopped by you\)/);
    assert.match(fs.readFileSync(path.join(ws.lf, 'results.html'), 'utf8'), /Lead goal: 2 of 5 leads kept after your AI agent&#39;s check \(1 asking post, 1 in comments\), after 1 round \(stopped by you\)/);
  } finally { process.chdir(cwd); ws.cleanup(); }
});

test('asking posts count as leads; the AI agent can correct which posts ask', () => {
  const run = review.makeRun(RESULT, { review: 'agent' });
  assert.deepEqual(run.posts.map((p) => !!p.asks), [true, false], '"Kitchen fitter recommendations in Leeds?" asks; a statement does not');
  assert.equal(review.leadCount(run), 3);
  const fixed = review.markAsking(run, ['p2'], ['p1']);
  assert.deepEqual(fixed.posts.map((p) => !!p.asks), [false, true]);
  assert.throws(() => review.markAsking(run, ['p9']), /Unknown post id/);
});

test('area: posts naming it are marked; "only my area" leaves the others out, and Restore brings one back', () => {
  const ws = workspace({ withRaw: false });
  const cwd = process.cwd();
  try {
    process.chdir(ws.dir);
    assert.equal(review.namesArea('Kitchen fitter in leeds?', 'Leeds, UK'), true);
    assert.equal(review.namesArea('Moving to the UK soon', 'Leeds, UK'), true);
    assert.equal(review.namesArea('Contact us today', 'Leeds, US'), false, 'short codes count only in capitals');
    const first = review.makeRun(RESULT, { area: { place: 'Leeds', mode: 'first' } });
    assert.deepEqual(first.posts.map((p) => !!p.local), [true, false], 'marked, nothing left out');
    assert.equal(first.leads.every((l) => l.local), true, 'leads on a post naming the area count as local');
    const only = review.makeRun(RESULT, { review: 'agent', area: { place: 'Leeds', mode: 'only' } });
    assert.deepEqual(only.posts.map((p) => p.id), ['p1']);
    assert.deepEqual(only.droppedItems.posts.map((p) => [p.id, p.why]), [['p2', 'area']]);
    const lines = []; review.runListing(only, (l) => lines.push(l));
    assert.match(lines.join('\n'), /LEFT OUT, NOT NAMING LEEDS \(1;[\s\S]*p2 \[Reddit\] Landlord/);
    const back = review.restoreInRun(only, ['p2']);
    assert.deepEqual(back.posts.map((p) => p.id), ['p1', 'p2']);
    assert.equal(back.posts[1].local, true, 'brought back as from the area');
    assert.equal(back.droppedItems.posts.length, 0);
    // an agent drop comes back too, and leaves off-topic.json so ranking shows it again
    const dropped = review.dropFromRun(review.makeRun(RESULT, { review: 'agent' }), ['p2']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws.lf, 'off-topic.json'), 'utf8')).posts.length, 1);
    const again = review.restoreInRun(dropped, ['p2']);
    assert.deepEqual(again.posts.map((p) => p.id), ['p1', 'p2']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ws.lf, 'off-topic.json'), 'utf8')).posts.length, 0);
    assert.throws(() => review.restoreInRun(again, ['p1']), /Not among the dropped/);
  } finally { process.chdir(cwd); ws.cleanup(); }
});

test('lead goal wording: reached says so plainly', () => {
  const run = review.makeRun(RESULT, { review: 'agent', goal: { target: 2, maxHours: 3, startedAt: new Date().toISOString(), search: {} } });
  assert.match(review.goalStatus(run).text, /^Lead goal reached: 3 leads kept after your AI agent's check, goal 2 \(1 asking post, 2 in comments\), after 1 round\.$/);
});

test('search again: the goal gets a new time window and counts rounds afresh', () => {
  const old = new Date(Date.now() - 3 * 3600e3).toISOString();
  const run = review.makeRun(RESULT, { review: 'agent', goal: { target: 50, maxHours: 1, startedAt: old, search: {} } });
  const stale = { ...run, goal: { ...run.goal, startedAt: old, rounds: 12 } };
  assert.equal(review.goalStatus(stale).why, 'time');
  const again = review.restartGoal(stale);
  assert.equal(review.goalStatus(again).open, true);
  assert.equal(again.goal.awaiting, true);
  assert.equal(again.goal.roundBase, 12);
  assert.throws(() => review.restartGoal(review.makeRun(RESULT)), /no lead goal/);
});

test('the results page names Llama when Llama checked the run', () => {
  const meta = { lines: ['Quora: 5 of 5 posts'], review: 'agent', dropped: 2, shown: 3, droppedItems: [] };
  const byLlama = review.resultsHtml([], { ...meta, checkedBy: 'llama' });
  assert.match(byLlama, /before Llama's check/);
  assert.match(byLlama, /Llama dropped 2/);
  assert.doesNotMatch(byLlama, /your AI agent/);
  assert.match(review.resultsHtml([], meta), /your AI agent dropped 2/);
});
