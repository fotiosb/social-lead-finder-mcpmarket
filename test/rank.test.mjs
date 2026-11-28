import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { workspace, run, readQueue, SCRIPTS, BEAUTY, BOOKKEEPING } from './helpers.mjs';

const rank = await import(pathToFileURL(path.join(SCRIPTS, 'rank.js')).href);
const setup = await import(pathToFileURL(path.join(SCRIPTS, 'setup.js')).href);
const NOW = Date.parse('2026-11-15T12:00:00Z');

test('parseCount handles numbers, strings, arrays and "no answer"', () => {
  assert.equal(rank.parseCount(5), 5);
  assert.equal(rank.parseCount('12 comments'), 12);
  assert.equal(rank.parseCount('1.2K'), 1200);
  assert.equal(rank.parseCount('5.9K views'), 5900);
  assert.equal(rank.parseCount([1, 2, 3]), 3);
  assert.equal(rank.parseCount({ summary: { total_count: 7 } }), 7);
  assert.equal(rank.parseCount('No answer yet'), 0);
  assert.equal(rank.parseCount(''), null);
  assert.equal(rank.parseCount(undefined), null);
});

test('parseWhen handles epoch, ISO, relative and year-less dates', () => {
  assert.equal(rank.parseWhen(1700000000), new Date(1700000000000).toISOString());
  assert.equal(rank.parseWhen('2026-11-01T00:00:00Z'), '2026-11-01T00:00:00.000Z');
  assert.equal(rank.parseWhen('3h', NOW), new Date(NOW - 3 * 3600000).toISOString());
  assert.equal(rank.parseWhen('2d', NOW), new Date(NOW - 2 * 86400000).toISOString());
  assert.equal(rank.parseWhen('5 mins', NOW), new Date(NOW - 5 * 60000).toISOString());
  assert.match(rank.parseWhen('March 4 at 3:15 PM', NOW), /^2026-03-0[34]/);
  assert.match(rank.parseWhen('December 20', NOW), /^2025-12-(19|20)/); // future date -> last year
  assert.equal(rank.parseWhen('not a date'), null);
});

test('normaliseUrl strips tracking params and mobile hosts', () => {
  assert.equal(rank.normaliseUrl('https://m.facebook.com/groups/x/posts/1/?__cft__[0]=a&__tn__=R#c'), 'https://www.facebook.com/groups/x/posts/1');
  assert.equal(rank.normaliseUrl('https://www.facebook.com/permalink.php?story_fbid=9&id=3&fbclid=zz'), 'https://www.facebook.com/permalink.php?story_fbid=9&id=3');
  assert.equal(rank.normaliseUrl('https://quora.com/Is-it-safe?share=1&utm_source=x'), 'https://www.quora.com/Is-it-safe?share=1');
  assert.equal(rank.normaliseUrl('not a url'), null);
});

test('termRegex matches whole words, including terms with punctuation', () => {
  const re = rank.termRegex(['spa', 'dr.', '% off']);
  assert.ok('Dr. Smith'.match(re));
  assert.ok('Glow Spa'.match(re));
  assert.ok('20% off today'.match(re));
  assert.equal('Spain trip'.match(re), null);
});

test('collectRecords finds posts at any depth', () => {
  const recs = rank.collectRecords({ a: { b: [{ message: 'Is botox safe for me?', url: 'https://x' }, { foo: 1 }] } });
  assert.equal(recs.length, 1);
});

test('scoreItem: a fresh unanswered question with intent beats a crowded old one', () => {
  const cfg = { ...setup.DEFAULT_CONFIG, business: { location: 'Athens' }, offerings: ['lip filler'], keywords: ['botox'], excludeAuthors: [...setup.DEFAULT_CONFIG.excludeAuthors, 'dr', 'md'] };
  const good = rank.scoreItem({ platform: 'facebook', text: 'Has anyone had lip filler in Athens? Can anyone recommend somewhere?', comments: 0, postedAt: new Date(NOW - 86400000).toISOString() }, cfg, NOW);
  const meh = rank.scoreItem({ platform: 'facebook', text: 'Lip filler update: happy with my results', comments: 42, postedAt: new Date(NOW - 90 * 86400000).toISOString() }, cfg, NOW);
  assert.ok(good.score >= 12, `good score ${good.score}`);
  assert.ok(good.reasons.some((r) => /athens/i.test(r)));
  assert.ok(meh.score < cfg.minScore, `meh score ${meh.score}`);
  const pro = rank.scoreItem({ platform: 'facebook', text: 'Lip filler question?', author: 'Dr. Papadopoulos MD' }, cfg, NOW);
  assert.equal(pro.excluded, 'author looks like a business or practitioner');
  const off = rank.scoreItem({ platform: 'facebook', text: 'What time does the market open on Saturday?' }, cfg, NOW);
  assert.equal(off.excluded, 'no keyword match');
});

test('CLI: init, ingest, list, set, and re-ingest keeps human status', async () => {
  const ws = workspace();
  try {
    let r = await run('setup.js', ['init', ...BEAUTY], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);

    r = await run('rank.js', ['ingest'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    const q = readQueue(ws.lf);
    const texts = q.items.map((i) => i.text);
    assert.ok(texts.some((t) => t.startsWith('Has anyone had lip filler in Athens')), 'real question kept');
    assert.ok(!texts.some((t) => t.includes('SPECIAL OFFER')), 'clinic ad dropped (business author)');
    assert.ok(!texts.some((t) => t.includes('farmers market')), 'off-topic dropped');
    assert.ok(!texts.some((t) => t.includes('freelancing')), 'other niche dropped');
    assert.ok(!q.items.some((i) => (i.url || '').includes('/profile/')), 'profile link not treated as a question');
    const fb = q.items.find((i) => i.platform === 'facebook');
    assert.equal(fb, q.items.filter((i) => i.platform === 'facebook').sort((a, b) => b.score - a.score)[0]);
    assert.equal(fb.text.split('\n')[0], 'Has anyone had lip filler in Athens? First time and a bit nervous - can anyone recommend somewhere safe?');
    assert.equal(fb.url, 'https://www.facebook.com/groups/beautytalk/posts/1001');
    assert.equal(fb.group, 'Beauty Talk Athens');
    assert.ok(fb.score >= q.items[1].score, 'the Athens question is among the top two');
    const quora = q.items.find((i) => i.url?.includes('microneedling'));
    assert.equal(quora.platform, 'quora');
    assert.equal(quora.text, 'Is microneedling worth it for acne scars?');

    r = await run('review.js', ['set', fb.id, '--status', 'posted', '--note', 'done by Eva'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    r = await run('rank.js', ['ingest'], { cwd: ws.dir });
    const again = readQueue(ws.lf);
    assert.equal(again.items.length, q.items.length, 'no duplicates on re-ingest');
    const first = again.items.find((i) => i.id === fb.id);
    assert.equal(first.status, 'posted');
    assert.equal(first.note, 'done by Eva');

    fs.writeFileSync(path.join(ws.dir, 'status.json'), JSON.stringify({ statuses: { [quora.id]: { status: 'skipped' } } }));
    r = await run('review.js', ['set', '--import', 'status.json'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readQueue(ws.lf).items.find((i) => i.id === quora.id).status, 'skipped');

    r = await run('review.js', ['set', quora.id, '--status', 'bogus'], { cwd: ws.dir });
    assert.notEqual(r.status, 0);

    r = await run('review.js', ['list', '--json', '--platform', 'quora'], { cwd: ws.dir });
    assert.ok(JSON.parse(r.stdout).every((i) => i.platform === 'quora'));
  } finally { ws.cleanup(); }
});

test('CLI: ingest skips broken JSON files without crashing', async () => {
  const ws = workspace();
  try {
    fs.writeFileSync(path.join(ws.lf, 'raw', 'broken.json'), '{ nope');
    await run('setup.js', ['init', ...BEAUTY], { cwd: ws.dir });
    const r = await run('rank.js', ['ingest'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr + r.stdout, /skipped broken\.json/);
  } finally { ws.cleanup(); }
});

test('init: creates a generic config, then updates it without losing fields', async () => {
  const ws = workspace({ withRaw: false });
  try {
    let r = await run('setup.js', ['init'], { cwd: ws.dir });
    assert.match(r.stdout, /Still to fill in: offerings, leadProfile, subjectMatter, keywords/);
    r = await run('rank.js', ['ingest'], { cwd: ws.dir });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /No keywords or offerings/);
    await run('setup.js', ['init', '--offerings', 'dog training', '--lead', 'new puppy owners'], { cwd: ws.dir });
    await run('setup.js', ['init', '--keywords', 'puppy biting,crate training', '--location', 'Leeds'], { cwd: ws.dir });
    const cfg = JSON.parse(fs.readFileSync(path.join(ws.lf, 'config.json'), 'utf8'));
    assert.deepEqual(cfg.offerings, ['dog training']);
    assert.equal(cfg.leadProfile, 'new puppy owners');
    assert.deepEqual(cfg.keywords, ['puppy biting', 'crate training']);
    assert.equal(cfg.business.location, 'Leeds');
    assert.ok(!JSON.stringify(cfg).match(/botox|clinic/i), 'no beauty-specific defaults');
  } finally { ws.cleanup(); }
});

test('generic: a different niche ranks its own questions and drops competitors', async () => {
  const ws = workspace();
  try {
    await run('setup.js', ['init', ...BOOKKEEPING], { cwd: ws.dir });
    const r = await run('rank.js', ['ingest'], { cwd: ws.dir });
    assert.equal(r.status, 0, r.stderr);
    const q = readQueue(ws.lf);
    assert.equal(q.items.length, 1, JSON.stringify(q.items.map((i) => i.text)));
    assert.match(q.items[0].text, /^Any advice\? First year freelancing/);
    assert.ok(q.items[0].score >= 8, `score ${q.items[0].score}`);
  } finally { ws.cleanup(); }
});

test('keywordHits: any word order, simple endings, no false prefix hits on short words', () => {
  const h = (t, k) => rank.keywordHits(t, k);
  assert.deepEqual(h('As a freelancer, what % of my income should I keep for taxes?', ['freelance taxes']), ['freelance taxes']);
  assert.deepEqual(h('Tracking business expenses in Excel?', ['business expense tracking']), ['business expense tracking']);
  assert.deepEqual(h('Which lip fillers last longest?', ['lip filler']), ['lip filler']);
  assert.deepEqual(h('Which taxes do I owe?', ['tax']), ['tax']);
  assert.deepEqual(h('Best day spas in Leeds?', ['spa']), ['spa']);
  assert.deepEqual(h('Spain trip advice', ['spa']), []);
  assert.deepEqual(h('How do I stop my puppy biting?', ['dog training']), []);
});

test('keywordHits: the keyword words must be close together, so loose matches are off-topic', () => {
  const K = ['solar installer', 'new solar cost'];
  const h = (t) => rank.keywordHits(t, K);
  assert.deepEqual(h('How do I know if a solar panel installer in Phoenix is truly experienced?'), ['solar installer']);
  assert.deepEqual(h('How accurate is a solar cost calculator when planning a new solar setup?'), ['new solar cost']);
  assert.deepEqual(h('How much does a new solar installation cost in Tucson?'), ['new solar cost']);
  assert.deepEqual(h('How much does it cost to put in a new solar system?'), ['new solar cost']);
  assert.deepEqual(h('Is renting more cost-effective for New Yorkers than paying extra each month for solar on small roofs?'), []);
  assert.deepEqual(h('Should a restaurant owner expect their solar maintenance costs to go up because of the new grid standards?'), []);
  assert.deepEqual(h('Best solar installers in Phoenix?'), ['solar installer']);
  assert.deepEqual(h('#solarinstaller life'), ['solar installer']);
});

test('keywordHits: plural keywords match the singular, and one-word keywords need a theme word', () => {
  const K = ['solar installer', 'new solar cost', 'solar design', 'panels', 'batteries'];
  assert.deepEqual(rank.themeWords(K), ['solar']);
  const h = (t) => rank.keywordHits(t, K);
  assert.deepEqual(h('What is the best solar battery brand?'), ['batteries'], 'plural keyword, singular in the post');
  assert.deepEqual(h('Should I get new solar panel mounts?'), ['panels']);
  assert.deepEqual(h('Is the expert panel on TV the worst ever?'), [], 'another meaning: no theme word');
  assert.deepEqual(h('Why does my phone battery die so fast?'), []);
  assert.deepEqual(h('Which panels suit a small solar roof?'), ['panels']);
  assert.deepEqual(rank.keywordHits('Which taxes do I owe?', ['taxes', 'bookkeeping for freelancers']), ['taxes'], 'no shared theme word: one-word keywords count alone');
  assert.equal(rank.singular('bodies'), 'body');
  assert.equal(rank.singular('taxes'), 'tax');
  assert.equal(rank.singular('glass'), 'glass');
});

test('onTopic and tidyCounts: what the collectors keep, with counts as numbers', () => {
  const terms = rank.topicTerms({ keywords: ['solar installer'], offerings: ['solar design'] }, ['new solar cost']);
  assert.deepEqual(terms, ['new solar cost', 'solar installer', 'solar design']);
  assert.equal(rank.onTopic({ platform: 'quora', text: 'Any tips on solar design for a small house?' }, terms), true);
  assert.equal(rank.onTopic({ platform: 'quora', text: 'Is eating out cheaper than cooking for New Yorkers?' }, terms), false);
  assert.equal(rank.onTopic({ platform: 'tiktok', text: '' }, terms), false, 'a video without a caption is dropped');
  assert.equal(rank.onTopic({ platform: 'reddit', text: '' }, terms), false);
  assert.deepEqual(rank.tidyCounts({ comments: '2', views: '1.2K' }), { comments: 2, views: 1200 });
  assert.deepEqual(rank.tidyCounts({ comments: 0, views: null }), { comments: 0, views: null });
  assert.deepEqual(rank.tidyCounts({ comments: 'No answer yet' }), { comments: 0, views: null });
});

test('normaliseRecord: real Agensi tool shapes (Facebook search, Google/Serper results)', () => {
  const fb = rank.normaliseRecord({
    url: 'https://www.facebook.com/groups/123/posts/456/?__cft__[0]=x', type: 'post', message: 'Has anyone used a bookkeeper for their freelance business?',
    author: { id: '1', name: 'Jane Doe' }, timestamp: 1763200000, comments_count: 4, associated_group: { id: '123', name: 'Freelancers Hub' },
  }, 'fb-justoneapi-bookkeeping.json');
  assert.equal(fb.platform, 'facebook');
  assert.equal(fb.author, 'Jane Doe');
  assert.equal(fb.group, 'Freelancers Hub');
  assert.equal(fb.comments, 4);
  assert.equal(fb.postedAt, new Date(1763200000000).toISOString());

  const q = rank.normaliseRecord({
    title: 'How much of my freelance income should I set aside for ... - Quora', link: 'https://www.quora.com/How-much-of-my-freelance-income-should-I-set-aside-for-taxes',
    snippet: 'I just started freelancing and...', displayedLink: '70+ answers · 1 month ago', date: 'Oct 2, 2026',
  }, 'quora-serper-freelance-taxes.json');
  assert.equal(q.platform, 'quora');
  assert.equal(q.text.split('\n')[0], 'How much of my freelance income should I set aside for taxes?');
  assert.equal(q.comments, 70);
  const plain = rank.normaliseRecord({ title: 'Is bookkeeping hard?', link: 'https://www.quora.com/Is-bookkeeping-hard', displayedLink: 'www.quora.com' }, 'q.json');
  assert.equal(plain.text.split('\n')[0], 'Is bookkeeping hard?');
  assert.equal(plain.comments, null);
});

test('scoreItem: plain statements are not leads, even with no replies', () => {
  const cfg = { ...setup.DEFAULT_CONFIG, offerings: ['bookkeeping'], keywords: ['freelance taxes'] };
  const when = new Date(NOW - 86400000).toISOString();
  const ask = rank.scoreItem({ platform: 'facebook', text: 'How should I handle taxes on freelance income?', comments: 0, postedAt: when }, cfg, NOW);
  const say = rank.scoreItem({ platform: 'facebook', text: 'Finally filed my freelance taxes today, feels great', comments: 0, postedAt: when }, cfg, NOW);
  assert.ok(say.reasons.includes('not a question'));
  assert.ok(!say.reasons.includes('no replies yet'));
  assert.ok(ask.score >= say.score + 5, `ask ${ask.score} vs statement ${say.score}`);
  assert.ok(say.score < cfg.minScore, `statement score ${say.score}`);
});

test('keywordHits: "solar installer" is not "installed solar" (a person who does it is not the thing done)', () => {
  const k = ['solar installer'];
  assert.deepEqual(rank.keywordHits('Newly built 3 bedroom house with installed solar, Phoenix', k), []);
  assert.deepEqual(rank.keywordHits('Our solar installation went well', k), []);
  assert.deepEqual(rank.keywordHits('Any good solar installers near Phoenix?', k), ['solar installer']);
});

test('asksFor: "price" or "quote" asks only in a short comment or inside a question', () => {
  const long = 'Roof orientation should be considered in your solar plan. Check the wiring, the inverter and the shading. Storage matters too. Compare prices from several installers before you decide, and think about batteries.';
  assert.equal(rank.asksFor('Price for that ?'), true);
  assert.equal(rank.asksFor(long), false, 'advice that mentions prices');
  assert.equal(rank.asksFor(`${long} What prices did you get?`), true, 'a question about prices');
  assert.equal(rank.asksFor('Can anyone recommend an installer?'), true);
});

test('interest: praise, a positive word or wanting it counts; complaints and their own stories do not', () => {
  assert.equal(rank.showsInterest('Really helpful roundup! I was looking for lightweight running shoes'), true);
  assert.equal(rank.showsInterest('Love these 😍'), true);
  assert.equal(rank.showsInterest('I need these in size 9'), true);
  assert.equal(rank.showsInterest('These are overpriced garbage'), false);
  assert.equal(rank.showsInterest('We painted our living room last spring and it looked lovely.'), false);
});

test('one-word keywords: on their own when the AI agent checks, with the shared word otherwise', () => {
  const kws = ['running shoes', 'sneakers', 'sports shoes'];
  assert.deepEqual(rank.keywordHits('Best sneakers for running?', kws), [], 'strict: needs "shoes"');
  assert.deepEqual(rank.keywordHits('Best sneakers for running?', kws, { loose: true }), ['sneakers']);
});
