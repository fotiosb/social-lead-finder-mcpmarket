// Live test 14 fixes: how-to and news posts never count as asking, a problem with what is promoted
// counts as on-topic for the AI's check, stricter group finding and joining (no care group
// for "home network", no tips-and-tricks groups, joins awaited and read again), Reddit comments read
// with the window on screen and the post's own text read, Quora writers behind their pictures,
// platforms not leaving after a few empty searches, self-widening capped, and clearer log lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { SCRIPTS } from './helpers.mjs';

const require = createRequire(import.meta.url);
const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const rank = await import(pathToFileURL(path.join(SCRIPTS, 'rank.js')).href);
const groups = await import(pathToFileURL(path.join(SCRIPTS, 'groups.js')).href);
const review = await import(pathToFileURL(path.join(SCRIPTS, 'review.js')).href);
const desk = await import(pathToFileURL(path.join(SCRIPTS, 'desk.js')).href);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const G = (id) => `https://www.facebook.com/groups/${id}/`;
const FAST = { load: [0, 0], scroll: [0, 0], read: [0, 0], readChance: 0, between: [0, 0], platform: [0, 0] };

// invented posts in the style of the admins' tutorials found in "Tips and Tricks" groups in live test 14
const TUTORIALS = [
  '🎧 Headphones Not Pairing on Windows 11? Try These 5 Fixes! 💻\n\nDoes your Bluetooth refuse to find your earbuds, mouse or speaker? Don\'t worry! Follow these simple steps.\n\n🔧 5 Ways to Fix Pairing Problems:\n\n✅ 1. Turn Bluetooth off and on',
  '❌ No Wi-Fi networks showing? Fix it in 2 minutes (Windows 10 & 11)\n\n1. Make sure Airplane mode is off in Settings.\n\n2. Some laptops have a key that switches the wireless card off: press it once.\n\n3. Restart the network adapter from Device Manager.',
  '🤯 DID YOU KNOW? YOU CAN SEE EVERY SAVED WI-FI PASSWORD WITH ONE COMMAND! 🔑\n\nForgot the password of a network you used before?\n\nHere\'s a quick Windows trick! 👇\n\n🔥 FOLLOW THESE STEPS:\n\n1️⃣ Open the Start menu.\n\n2️⃣ Type "cmd" and open it.',
  '🔵 Mouse Lagging Over Bluetooth? 😩\n\nIs your wireless mouse jumping or freezing every few seconds? Try these quick fixes! 🛠️\n\n✅ Move the PC away from metal\n✅ Turn off Bluetooth power saving\n✅ Reinstall the Bluetooth driver',
];

test('how-to, tip and news posts are never asking (live 14: 12 of 25 tutorials were marked "asks"); real questions still are', () => {
  for (const t of TUTORIALS) {
    assert.ok(rank.looksLikeHowTo(t, 'facebook'), t.slice(0, 50));
    assert.equal(rank.postAsks(t, 'facebook'), false, t.slice(0, 50));
  }
  const asking = 'My PC bluetooth stopped working after the update. I\'ve tried:\n1. restarting\n2. updating the driver\n3. removing the device\nStill nothing. Should I just buy a USB bluetooth adapter? Which one?';
  assert.equal(rank.looksLikeHowTo(asking, 'facebook'), false, 'the writer\'s own trouble with steps tried');
  assert.ok(rank.postAsks(asking, 'facebook'));
  assert.equal(rank.looksLikeHowTo('How to fix bluetooth not working on Windows 11?', 'reddit'), false, 'a short title is a question');
  assert.equal(rank.looksLikeHowTo(TUTORIALS[0], 'quora'), false, 'a Quora question is never one');
});

test('with the AI\'s check, a problem with what is promoted counts as on-topic (live 14 dropped "bluetooth not working." in r/pchelp)', () => {
  const terms = rank.topicTerms({ keywords: ['bluetooth usb adapter', 'usb wifi adapter', 'wifi dongle', 'pc no bluetooth'], offerings: ['Wi-Fi USB adapter', 'Bluetooth USB adapter'] });
  assert.deepEqual(rank.capabilityWords(terms).sort(), ['adapter', 'bluetooth', 'usb', 'wifi']);
  for (const t of ['bluetooth not working.', 'Wi-Fi keeps dropping on my desktop', 'issues with my bluetooth', 'no wifi option after the update', 'My laptop wifi signal is weak'])
    assert.ok(rank.onTopic({ text: t }, terms, { loose: true }), t);
  assert.equal(rank.onTopic({ text: 'bluetooth not working.' }, terms, { loose: false }), false, 'without the check: keywords only');
  for (const t of ['Is Bluetooth audio good enough for PC gaming?', 'Best usb drive for backups', 'bluetooth headphones review: great sound'])
    assert.equal(rank.onTopic({ text: t }, terms, { loose: true }), false, t);
});

test('groups: "home network" no longer finds care, work-from-home or opportunity groups; tips-and-tricks groups are left out; help groups first', () => {
  const searches = ['pc help', 'home network', 'windows 11 help', 'wifi problems', 'bluetooth headphones help', 'gaming pc'];
  const kws = ['usb wifi adapter', 'bluetooth usb adapter', 'wifi dongle'];
  const names = ['PC Tips and Tricks Daily', 'Windows 10 & 11 Owners community', 'Laptop Official Tricks', 'Home Care & Home Wellness Network',
    'Opportunity Network - Work From Home Europe', 'Islanders in Diaspora and home network', 'Work From Home Worldwide', 'PC Help & Support', 'WiFi Problems Help', 'Gaming PC builds', 'USB Bluetooth adapter users'];
  const cards = names.map((n, i) => ({ url: G(`g${i}`), name: n, meta: 'Public · 50K members · 10 posts a day' }));
  const got = groups.rankGroups(cards, { terms: [...searches, ...kws], subject: kws, max: 20 });
  const by = Object.fromEntries(got.map((g) => [g.name, g]));
  for (const n of ['PC Tips and Tricks Daily', 'Laptop Official Tricks', 'Home Care & Home Wellness Network', 'Opportunity Network - Work From Home Europe', 'Islanders in Diaspora and home network', 'Work From Home Worldwide'])
    assert.ok(!by[n], `${n} left out`);
  for (const n of ['Windows 10 & 11 Owners community', 'PC Help & Support', 'WiFi Problems Help', 'Gaming PC builds', 'USB Bluetooth adapter users']) assert.ok(by[n], `${n} found`);
  // joined only when clearly about it: it names what is promoted, or a help group matching a whole community search
  assert.equal(by['USB Bluetooth adapter users'].joinable, true);
  assert.equal(by['PC Help & Support'].joinable, true);
  assert.equal(by['Gaming PC builds'].joinable, false, 'matched a community search, but not a help group and not about the product');
  assert.ok(by['PC Help & Support'].score > by['Gaming PC builds'].score, 'help groups first');
  // phrases: in order and next to each other where a word says little on its own
  assert.equal(groups.phraseIn(['home', 'care', 'home', 'wellness', 'network'], ['home', 'network']), false);
  assert.equal(groups.phraseIn(['windows', '10', '11', 'owner', 'community'], ['windows', '11']), true);
  assert.equal(groups.phraseIn(['usb', 'bluetooth', 'adapter', 'users'], ['bluetooth', 'usb', 'adapter']), true);
});

// a group page whose Join answers slowly, or not at all
const slowGroup = (kind) => `<html><body><h1>Group</h1>
  <div role="button" id="j" aria-label="Join group">Join group</div>
  <script>
    document.getElementById('j').addEventListener('click', () => {
      if (${JSON.stringify(kind)} !== 'slow') return;
      setTimeout(() => { const b = document.getElementById('j'); b.setAttribute('aria-label', 'Joined'); b.textContent = 'Joined'; }, 2500);
    });
  </script></body></html>`;

test('joining: a slow answer is awaited (live 14 saved a joined group as "no-button"); no answer at all says it may not have worked; each join has its own time', { skip: !exe }, async () => {
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.isNavigationRequest() ? r.respond({ status: 200, contentType: 'text/html', body: slowGroup((r.url().match(/groups\/([a-z]+)/) || [])[1]) }) : r.abort()));
    const waits = { open: [0, 0], look: [0, 0], settle: [0.3, 0.3], close: [0, 0], confirm: 6 };
    const [slow] = await cb.joinGroups(page, [{ url: G('slow'), name: 'Slow' }], { max: 1, pace: FAST, gap: [0, 0], waits, log: () => {} });
    assert.equal(slow.join, 'joined');
    assert.ok(slow.at && !Number.isNaN(Date.parse(slow.at)));
    const [dead] = await cb.joinGroups(page, [{ url: G('dead'), name: 'Dead' }], { max: 1, pace: FAST, gap: [0, 0], waits: { ...waits, confirm: 2 }, log: () => {} });
    assert.equal(dead.join, 'unknown');
    assert.match(cb.JOIN_SAID.unknown, /may not have worked/);
    assert.match(review.JOIN_LABEL.unknown, /may not have worked/);
  } finally { await browser.close(); }
});

async function inPage(url, html, fn, arg) {
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.setRequestInterception(true);
    p.on('request', (r) => (r.isNavigationRequest() ? r.respond({ status: 200, contentType: 'text/html', body: html }) : r.abort()));
    await p.goto(url);
    return await p.evaluate(fn, arg);
  } finally { await browser.close(); }
}

test('quora answers: the writer is read when the first profile link is the picture (live 14: 0 writers of 219)', { skip: !exe }, async () => {
  const qa = await inPage('https://www.quora.com/Which-wifi-adapter', `<html><body>
    <div class="card"><div class="head"><a href="/profile/Ann-Bell"><img alt="Profile photo for Ann Bell" src="x.png"></a><div><a href="/profile/Ann-Bell">Ann Bell</a><span> · 4y</span></div></div>
      <div class="q-box dom_annotate_question_answer_item_0"><div class="spacing_log_answer_content">I got a dual band one with an antenna and it works through two walls.</div></div></div>
    <div class="card"><div class="head"><a href="/profile/Raj-K"><img alt="Profile photo for Raj K" src="y.png"></a><span>Answered 2y</span></div>
      <div class="q-box dom_annotate_question_answer_item_1"><div class="spacing_log_answer_content">Check the chipset before buying anything for Linux.</div></div></div>
  </body></html>`, cb.extractQuoraAnswers);
  assert.deepEqual(qa.map((a) => a.author), ['Ann Bell', 'Raj K']);
});

test('reddit: a post\'s own text is read on its page; a post read only by its title says so in the drafts brief', { skip: !exe }, async () => {
  const body = await inPage('https://www.reddit.com/r/pchelp/comments/abc123/', `<html><body>
    <shreddit-post><h1 slot="title">bluetooth not working.</h1><div slot="text-body"><p>My desktop has no bluetooth since the update. Do I need a dongle?</p></div></shreddit-post>
  </body></html>`, cb.redditPostBody);
  assert.equal(body, 'My desktop has no bluetooth since the update. Do I need a dongle?');
  const items = desk.deskItems({ posts: [{ id: 'p1', platform: 'reddit', text: 'USB Wi-Fi adapter', url: 'https://www.reddit.com/r/x/comments/1/' },
    { id: 'p2', platform: 'reddit', text: 'x\n\nbody', bodyRead: true, url: 'https://www.reddit.com/r/x/comments/2/' }], leads: [] });
  assert.equal(items.get('p1').titleOnly, true);
  assert.equal(items.get('p2').titleOnly, undefined);
  assert.match(cb.TITLE_ONLY_NOTE, /Only the title/);
  // the window stays on screen while Reddit's comments are read (minimized, the page drew nothing)
  assert.ok(cb.ON_SCREEN_COMMENTS.has('reddit') && !cb.ON_SCREEN.has('reddit'));
  const note = cb.emptyNote('reddit', [{ post: {}, comments: [], empty: 'hidden' }]);
  assert.match(note, /minimized.*on screen/);
});

test('self-widening: not while a platform still finds a new post a search, and 120 days at most (live 14: TikTok went to 240 days)', () => {
  const at = (days, rows) => rows.map(([fresh, old]) => ({ fresh, old, days }));
  assert.equal(cb.platWiden({ widen: 'auto', jobs: at(30, [[1, 20], [0, 20], [1, 20], [0, 15]]), days: 30, platform: 'tiktok' }), 60, 'nearly all old, few new');
  assert.equal(cb.platWiden({ widen: 'auto', jobs: at(120, [[2, 10], [2, 12], [3, 15], [2, 14]]), days: 120, platform: 'tiktok' }), 0, 'still finding 2 a search');
  assert.equal(cb.platWiden({ widen: 'auto', jobs: at(120, [[0, 20], [0, 20], [0, 20], [0, 20]]), days: 120, platform: 'tiktok' }), 0, 'never past 120 by itself');
  assert.equal(cb.WIDEN_SELF_MAX, 120);
});

test('log wording: a search that kept posts does not say "moved on: nothing on-topic"', () => {
  assert.equal(cb.earlySaid({ fresh: 5, early: 'nothing on-topic' }), '; stopped scrolling: the last scrolls brought nothing new on-topic');
  assert.equal(cb.earlySaid({ fresh: 0, early: 'nothing on-topic' }), '; moved on: nothing on-topic');
  assert.equal(cb.earlySaid({ fresh: 0, early: 'no results' }), '; no results');
  assert.equal(cb.earlySaid({}), '');
  assert.equal(cb.MIN_DRY_SEARCHES, 6);
});

// Reddit's "Join the conversation" box is a stand-in: once focused it is swapped for the real editor
const redditPost = `<html><body><shreddit-post><h1>Recommended USB WiFi Adapters?</h1></shreddit-post>
  <div id="holder"><textarea id="standin" aria-label="Join the conversation" placeholder="Join the conversation"></textarea></div>
  <script>
    document.getElementById('standin').addEventListener('focus', () => {
      setTimeout(() => {
        const h = document.getElementById('holder');
        h.innerHTML = '<div id="real" contenteditable="true" aria-label="Comment" style="min-height:40px"></div>';
        document.getElementById('real').focus();
      }, 400);
    });
  </script></body></html>`;

test('reply desk: Reddit\'s stand-in box is swapped for its editor, and the reply lands in the real one (live 14: an empty Reddit box)', { skip: !exe }, async () => {
  const browser = await require('puppeteer-core').launch({ headless: true, executablePath: exe });
  try {
    const p = await browser.newPage();
    await p.setRequestInterception(true);
    p.on('request', (r) => (r.isNavigationRequest() ? r.respond({ status: 200, contentType: 'text/html', body: redditPost }) : r.abort()));
    await p.goto('https://www.reddit.com/r/Bazzite/comments/abc/');
    const reply = 'The chipset matters most on Linux.';
    const r = await p.evaluate(desk.findReplyBox, { kind: 'post', platform: 'reddit', snippet: '', replyStart: reply });
    assert.equal(r.ok, true);
    assert.equal((await p.evaluate(desk.focusReplyBox)).ok, true);
    await p.keyboard.sendCharacter(reply);
    assert.equal(await p.evaluate(() => document.getElementById('real')?.innerText.trim()), reply, 'typed into the real editor');
    assert.equal(await p.evaluate(desk.replyBoxHas, reply), true);
    assert.equal(await p.evaluate(desk.replyBoxHas, 'Something else entirely'), false);
  } finally { await browser.close(); }
});
