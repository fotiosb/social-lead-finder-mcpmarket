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
