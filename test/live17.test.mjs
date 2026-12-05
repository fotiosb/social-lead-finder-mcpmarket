// Live test 17 fixes: the window searches out of sight (moved off the screen, never minimized, so never
// brought up for Facebook or for joining groups), every Facebook group with a join problem left for the
// user at the end, a reply the user already posted never typed again, group names decoded ("&amp;"),
// and the goal line's breakdown leaving out what the user replied to before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { SCRIPTS } from './helpers.mjs';

const require = createRequire(import.meta.url);
const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);
const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const src = fs.readFileSync(path.join(SCRIPTS, 'collect-browser.js'), 'utf8');

test('window: off the screen (normal size) only where a page must be drawn; minimized otherwise', () => {
  assert.equal(cb.isAway({ windowState: 'normal', left: cb.AWAY.left, top: 0 }), true);
  assert.equal(cb.isAway({ windowState: 'normal', left: 100, top: 40 }), false);
  assert.equal(cb.isAway({ windowState: 'minimized', left: cb.AWAY.left }), false, 'a minimized window is hidden from its pages');
  // 'restored' (a page that must be drawn: Facebook, LinkedIn, X) means off the screen; 'minimized' minimizes
  assert.match(src, /if \(!minimizeMode && state === 'restored'\)/);
  assert.match(src, /minimizeMode = !!opts\.minimize/);
  // always minimized from off the screen (un-minimizing it for a drawn page never shows it); a watcher
  // brings it in view when the user restores it from the taskbar (live test 18)
  assert.match(src, /await set\(\{ windowState: 'normal', \.\.\.AWAY \}\);\n\s+\}\n\s+await set\(\{ windowState: 'minimized' \}\)/);
  assert.match(src, /windowWatch\.expected === 'minimized' \|\| gotFocus/);
  assert.equal(typeof cb.windowWatch, 'object');
  // a new window is put in full view (Chrome reopened one at the left edge, almost all hidden: live test 18)
  assert.match(src, /if \(launched\) await setWindow\(page, 'normal'\)/);
  const scr = { left: 0, top: 0, width: 1920, height: 1040 };
  assert.equal(cb.inView({ left: -1405, top: 0, width: 1435, height: 1080 }, scr), false);
  assert.deepEqual(cb.fitView({ left: -1405, top: 0, width: 1435, height: 1080 }, scr), { left: 0, top: 0, width: 1435, height: 1040 });
  assert.equal(cb.inView({ left: 80, top: 0, width: 1435, height: 1040 }, scr), true);
  assert.match(cb.ON_SCREEN_NOTE, /not minimized/);
  assert.doesNotMatch(cb.ON_SCREEN_NOTE, /behind your other windows/);
  // the agent can bring it back for the user
  assert.match(src, /else if \(cmd === 'show'\) await showWindow\(opts\)/);
});

test('Facebook groups: any join problem leaves the group for the user, never tried again; the ones after a check too', () => {
  for (const k of ['questions', 'unknown', 'no-button', 'wall', 'not-tried']) { assert.ok(cb.JOIN_PROBLEM.has(k), k); assert.ok(cb.JOIN_PROBLEM_LABEL[k], k); }
  assert.equal(cb.JOIN_PROBLEM.has('joined'), false);
  assert.equal(cb.JOIN_PROBLEM.has('requested'), false, 'an admin approves: no problem');
  assert.match(src, /join: 'not-tried'/);
});

test('group names as Facebook shows them', () => {
  assert.equal(cb.decodeHtml('PC Builds &amp; Hardware'), 'PC Builds & Hardware');
  assert.equal(cb.decodeHtml('Tom &#39;s &quot;Help&quot;'), 'Tom \'s "Help"');
  assert.equal(cb.decodeHtml('Plain'), 'Plain');
});

test('the goal line counts only new leads, and says how many were replied to before', () => {
  const run = { goal: { target: 5, rounds: 1, startedAt: new Date().toISOString() }, review: 'agent',
    posts: [{ id: 'p1', asks: true }, { id: 'p2', asks: true, replied: { at: '2026-12-02', how: 'posted' } }, { id: 'p3', asks: true }, { id: 'p4' }],
    leads: [{ id: 'c1' }, { id: 'c2', replied: { at: '2026-12-02', how: 'sent' } }] };
  const g = review.goalStatus(run);
  assert.equal(g.kept, 3);
  assert.match(g.text, /\(2 asking posts, 1 in comments; 2 more you replied to before, not counted\)/);
});

test('reply box: a reply the user already posted is never typed again', { skip: !exe }, async () => {
  assert.match(src, /if \(await posted\(\)\) \{ wasPosted = true; held = true; break; \}/);
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    const start = 'For streaming over Wi-Fi, latency matters more';
    // in the box only: not posted
    await p.setContent(`<div><div contenteditable="true"><p>${start} than speed.</p></div></div>`);
    assert.equal(await p.evaluate(desk.replyPosted, start), false);
    // the box empty and the comment on the page: posted
    await p.setContent(`<div contenteditable="true"><p><br></p></div><div class="comment"><p>${start} than speed.</p></div>`);
    assert.equal(await p.evaluate(desk.replyPosted, start), true);
    // in a shadow root (Reddit's comments)
    await p.setContent('<div id="h"></div>');
    await p.evaluate((t) => { const r = document.getElementById('h').attachShadow({ mode: 'open' }); r.innerHTML = `<div><p>${t} than speed.</p></div>`; }, start);
    assert.equal(await p.evaluate(desk.replyPosted, start), true);
    assert.equal(await p.evaluate(desk.replyPosted, 'short'), false, 'too short to tell');
  } finally { await browser.close(); }
});

test('results page: the groups to join list says why each was left', { skip: !exe }, async () => {
  const run = { posts: [], leads: [], lines: [], report: [], toJoin: [{ url: 'https://www.facebook.com/groups/1/', name: 'PC Help Corner', why: 'Join may not have worked' }] };
  const state = { run, items: {}, desk: { selected: [], items: {}, mode: null, ai: 'agent' }, closed: false };
  const server = await desk.startDesk(() => ({ ...state, now: Date.now() }), async () => ({ ok: true }));
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.goto(server.url('results'));
    await p.waitForSelector('.tojoin');
    const t = await p.$eval('.tojoin', (d) => d.innerText);
    assert.match(t, /joining it had a problem/);
    assert.match(t, /PC Help Corner\s+Join may not have worked/);
  } finally { await browser.close(); await server.close(); }
});
