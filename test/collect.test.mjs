// Runs the in-page extractors against saved fixture pages in a real browser.
// Skipped when no Chrome/Edge is available.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { FIXTURES, ROOT, SCRIPTS, workspace, run } from './helpers.mjs';

const collect = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const require = createRequire(path.join(ROOT, 'package.json'));
const exe = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find((p) => p && fs.existsSync(p));

/** Serves a fixture so the page has an http origin; links inside are absolute. */
async function withPage(fixture, title, fn) {
  const pp = require('puppeteer-core');
  const browser = await pp.launch({ headless: true, executablePath: exe });
  try {
    const page = await browser.newPage();
    await page.setContent(fs.readFileSync(path.join(FIXTURES, fixture), 'utf8'));
    return await fn(page);
  } finally { await browser.close(); }
}

test('extractQuora: related questions, unanswered flags, views, filters', { skip: !exe && 'no Chrome/Edge' }, async () => {
  const items = await withPage('quora-question.html', null, (p) => p.evaluate(collect.extractQuora));
  const byText = Object.fromEntries(items.map((i) => [i.text, i]));
  const u = byText['Is it safe to get Botox in your early 20s?'];
  assert.ok(u, JSON.stringify(items, null, 1));
  assert.equal(u.comments, 0);
  assert.equal(u.url, 'https://www.quora.com/unanswered/Is-it-safe-to-get-Botox-in-your-early-20s');
  assert.equal(u.views, '266');
  const a = byText['Can Botox injections cause health problems?'];
  assert.equal(a.comments, '12');
  assert.equal(a.views, '151K');
  assert.ok(!items.some((i) => /profile|topic/.test(i.url)), 'profile/topic links ignored');
  assert.ok(!byText['Botox is great'], 'non-questions ignored');
});

test('extractFacebook: top-level posts only, permalink, author, counts', { skip: !exe && 'no Chrome/Edge' }, async () => {
  const items = await withPage('fb-group.html', null, (p) => p.evaluate(collect.extractFacebook));
  assert.equal(items.length, 2, JSON.stringify(items, null, 1));
  assert.deepEqual(items[0], {
    platform: 'facebook', url: 'https://www.facebook.com/groups/beautytalk/posts/2001/',
    text: 'Can anyone recommend a gentle injector for lip filler? First time!', author: 'Maria P.',
    group: 'Beauty Talk Athens', comments: null, postedAt: '2d',
  });
  assert.equal(items[1].comments, '4');
  assert.equal(items[1].postedAt, '5h');
});

test('quora-pages without URLs explains what to pass', async () => {
  const ws = workspace({ withRaw: false });
  try {
    const r = await run('collect-browser.js', ['quora-pages'], { cwd: ws.dir });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /No Quora URLs|Puppeteer is not installed/);
  } finally { ws.cleanup(); }
});

test('saving a search never drops saved keywords the user did not see or remove', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slf-kw-'));
  const file = path.join(dir, 'config.json');
  const saved = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  try {
    // --keywords on the form, or --no-form's first five: the rest stay, after the ones searched
    fs.writeFileSync(file, JSON.stringify({ keywords: saved }));
    collect.saveLastSearch({ keywords: ['new one', 'b'], days: 30 }, { file, keep: saved });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).keywords, ['new one', 'b', 'a', 'c', 'd', 'e', 'f', 'g']);
    // the form with every saved keyword on show: a keyword removed there is gone
    fs.writeFileSync(file, JSON.stringify({ keywords: saved }));
    collect.saveLastSearch({ keywords: ['a', 'c'], days: 30 }, { file, keep: [] });
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(cfg.keywords, ['a', 'c']);
    assert.equal(cfg.maxAgeDays, 30);
    assert.deepEqual(cfg.lastSearch.keywords, ['a', 'c']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
