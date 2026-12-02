// The fixes after live test 12: a share of the time per platform, Quora's old and copied questions,
// which Quora questions ask, market and study groups, the groups list, Stop, the date-window
// question and the form's wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SCRIPTS } from './helpers.mjs';

const cb = await import(pathToFileURL(path.join(SCRIPTS, 'collect-browser.js')).href);
const rank = await import(pathToFileURL(path.join(SCRIPTS, 'rank.js')).href);
const groups = await import(pathToFileURL(path.join(SCRIPTS, 'groups.js')).href);
const src = (f) => fs.readFileSync(path.join(SCRIPTS, f), 'utf8');

test('time share: each platform gets an equal part of the time left', () => {
  const now = 1_000_000;
  assert.equal(cb.shareEnd({ deadline: 0, now }), 0, 'no time limit: no share');
  assert.equal(cb.shareEnd({ deadline: now + 60 * 60000, now, platformsLeft: 4 }), now + 15 * 60000);
  assert.equal(cb.shareEnd({ deadline: now + 60 * 60000, now, platformsLeft: 1 }), now + 60 * 60000, 'the last platform: the rest of the time');
  assert.equal(cb.shareEnd({ deadline: now - 1, now, platformsLeft: 2 }), now, 'past the limit: nothing');
});

test('comment reading time follows the pace (slower pace: more time kept for comments)', () => {
  const n = cb.commentPostMs(cb.PACES.normal); const s = cb.commentPostMs(cb.PACES.slow); const ss = cb.commentPostMs(cb.PACES.slowest);
  assert.ok(n > 30000 && s > n && ss > s, `${n} ${s} ${ss}`);
});

test('Quora questions with no date: a year long past or something out of date is old', () => {
  const now = Date.parse('2026-12-01');
  for (const t of ['How do I troubleshoot a generic bluetooth dongle on a Windows 7 desktop PC?', 'Can I connect an Xbox 360 wireless controller to PC using a Bluetooth Dongle?',
    'What is the best wifi adapter in 2019?', 'Is a Bluetooth 2.1 dongle enough for headphones?']) assert.equal(cb.oldQuestion(t, now), true, t);
  for (const t of ['Which wifi adapter should I buy for long range?', 'Is Wi-Fi 7 worth it in 2026?', 'Best Bluetooth 5.3 adapter for Windows 11?']) assert.equal(cb.oldQuestion(t, now), false, t);
});

test('the same question under two addresses is one post', () => {
  assert.equal(cb.sameText('How do I use my phone as a Bluetooth dongle for a PC?'), cb.sameText('How do I use my phone as a Bluetooth dongle for a PC'));
  assert.equal(cb.sameText('too short'), '', 'short texts are not compared');
});

test("Quora: a question asks when it is about the writer's own need or a choice to buy, not a general how-it-works one", () => {
  const asks = (t) => rank.postAsks(t, 'quora');
  assert.equal(asks('I am willing to buy a long range WiFi adapter. What advice would you give me?'), true);
  assert.equal(asks('My laptop is not compatible with Bluetooth. How do I connect with a Bluetooth dongle to a speaker?'), true);
  assert.equal(asks('Which wifi adapter should I buy for long range tl wn722n or wn822n?'), true);
  assert.equal(asks('How is sound transferred between a sound card and a Bluetooth dongle in a PC? Is it lossy?'), false);
  assert.equal(asks('Does using a long range WiFi adapter give you more bandwidth?'), false);
  assert.equal(rank.postAsks('I am planning to buy a USB wifi adapter for my desktop.', 'facebook'), true, 'saying they mean to buy asks on every platform');
});

test('groups: markets are buy-and-sell groups; study groups are left out unless learning is what is promoted', () => {
  assert.equal(groups.SALE.test('Lakeside Computer Market'), true);
  assert.equal(groups.SALE.test('Computer Mart Downtown'), true);
  assert.equal(groups.SALE.test('Digital Marketing Tips'), false, 'marketing is not a market');
  assert.equal(groups.SALE.test('Computer Help'), false);
  const c = (name) => ({ url: `https://www.facebook.com/groups/${name.replace(/\W+/g, '')}/`, name, meta: 'Public group · 40K members · 20 posts a day', privacy: 'public', members: 40000, perDay: 20 });
  const cards = [c('COMPUTER LEARNING wifi'), c('Wifi adapter help'), c('COMPUTER LESSON wifi adapter THEORY')];
  const names = groups.rankGroups(cards, { terms: ['wifi adapter'] }).map((g) => g.name);
  assert.deepEqual(names, ['Wifi adapter help']);
  const forCourse = groups.rankGroups(cards, { terms: ['wifi adapter', 'computer lessons'] }).map((g) => g.name);
  assert.ok(forCourse.length >= 2, `a course: study groups are fine (${forCourse})`);
  assert.equal(groups.staleGroups(['https://www.facebook.com/groups/kenya-computer-market/'], {})[0]?.why, 'sale');
});

test('the groups list keeps far more than 20', () => {
  assert.ok(cb.GROUPS_LIST_MAX >= 60);
  assert.ok(!src('collect-browser.js').includes('.test(g)).slice(0, 20)'));
});

test('Stop: the search tabs close at once and the form opens again for a new search', () => {
  const s = src('collect-browser.js');
  assert.match(cb.STOPPED_LINE, /form is open again/);
  assert.match(s, /return 'again'/);
  assert.match(s, /async function stopSearch\(browser, formTab\)/);
  assert.match(src('form.js'), /S\.phase === 'stopping'/);
});

test('form: the round-1 "look further back" card never shows (the setting is not a question); the summary starts with a capital', () => {
  const f = src('form.js');
  assert.match(f, /typeof S\.widen === 'object' && S\.widen\.days/);
  assert.match(f, /widen: S\.widenMode === 'auto'/);
  assert.match(f, /S1\('search '\)/);
  assert.match(src('collect-browser.js'), /widenMode: widenOf\(last\.widen\)/);
  assert.match(src('collect-browser.js'), /windowHeldUntil = Date\.now\(\) \+ WIDEN_SHOW_MS/, 'the window comes up on the form tab for the question');
});
