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
