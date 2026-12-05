// social-lead-finder / groups.js
// Finding Facebook groups about what the user promotes, read in a tab of the Social Lead Finder
// window (read-only), with Facebook's own group search: search engines hardly list Facebook
// groups. Only public groups are suggested: anyone can read and search them without joining. The
// most relevant new ones can be joined for the user (collect-browser.js joinGroups, when the form
// allows it); one that asks questions first is left for the user to join. The
// search finds the number of new groups the user asked for when it starts, the most relevant,
// biggest and busiest first. What it searches for: the kinds of communities where the people who
// could become leads gather (their hobby, their problem, their trade: "pc help", "gaming setups"),
// which the user's AI agent names when the search starts (GROUP SEARCHES NEEDED), and the
// keywords' phrases. Groups that buy and sell are left out: they are full of other sellers.
import path from 'node:path';
import { readAgentFile, parseAgentJson } from './agentio.js';

export const GROUP_SEARCHES_FILE = () => path.resolve('leadfinder', 'group-searches.json');
export const GROUP_SEARCHES_BRIEF = () => path.resolve('leadfinder', 'group-searches-needed.json');
/** How long the group finder waits for the AI agent's group searches, counted from Start. */
export const GROUP_SEARCHES_WAIT_MS = 120000;

/** How many new groups a search finds when it starts, unless the user says otherwise (0 to 20). */
export const GROUPS_PER_TURN = 5;
export const GROUPS_MAX = 20;
/** Smaller groups are left out (unless they are local): too few people to find leads among. */
export const MIN_MEMBERS = 300;
/**
 * In the page (Facebook's group search results): one row per group. The name comes from the
 * group's own link; the line with "members" from the box around that link which holds no other
 * group's link (so one card's facts never end up on another).
 */
export function facebookGroupCards() {
  const skip = /^(feed|discover|joins|create|notifications|you|search|category|learn|manage|member_requests|pending|your_groups|invites)$/i;
  const idOf = (a) => {
    try { const m = new URL(a.getAttribute('href'), location.href).pathname.match(/^\/groups\/([^/]+)\/?$/); return m && !skip.test(m[1]) ? m[1] : null; } catch { return null; }
  };
  const isButton = (t) => /^(join|join group|visit|visit group|joined|view group|see all|see more)$/i.test(t);
  const out = new Map();
  for (const a of document.querySelectorAll('a[href*="/groups/"]')) {
    const id = idOf(a); if (!id) continue;
    let card = a;
    while (card.parentElement && card.parentElement !== document.body) {
      const ids = new Set([...card.parentElement.querySelectorAll('a[href*="/groups/"]')].map(idOf).filter(Boolean));
      if (ids.size > 1) break;
      card = card.parentElement;
    }
    const own = String(a.innerText || '').trim().split('\n')[0].trim();
    const parts = String(card.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
    // the facts line ("Public · 18 members · 2 posts a day"), without the name when both share a line
    const line = parts.find((p) => /members/i.test(p)) || '';
    const at = line.search(/(Public|Private)\b|[\d.,]+\s*[KM]?\s*members/i);
    const meta = (at > 0 ? line.slice(at) : line).trim();
    const prev = out.get(id);
    const name = (own && !isButton(own) && own !== meta ? own : '') || prev?.name
      || parts.find((p) => p !== meta && !isButton(p) && !/friends? (is|are) members?/i.test(p)) || '';
    const buttons = [...card.querySelectorAll('[role="button"], button, a[role="link"]')].map((b) => String(b.innerText || '').trim()).filter(Boolean);
    out.set(id, { url: `https://www.facebook.com/groups/${id}/`, name: name.slice(0, 120), meta: (meta || prev?.meta || '').slice(0, 160),
      join: buttons.some((t) => /^join( group)?$/i.test(t)) || !!prev?.join, member: buttons.some((t) => /^(visit|visit group|joined|view group)$/i.test(t)) || !!prev?.member });
  }
  return [...out.values()];
}

/** In the page (one group's own page): its name, and "Public group · 12K members" if shown. */
export function facebookGroupPage() {
  const text = String(document.body?.innerText || '');
  const name = String(document.querySelector('h1')?.innerText || document.title || '').replace(/\s*\|\s*Facebook\s*$/i, '').trim().split('\n')[0];
  const privacy = (text.match(/\b(Public|Private) group\b/i) || [])[1] || '';
  const members = (text.match(/([\d.,]+\s*[KkMm]?)\s+members/i) || [])[1] || '';
  const m = location.pathname.match(/^\/groups\/([^/]+)/);
  return { url: m ? `https://www.facebook.com/groups/${m[1]}/` : location.href, name: name.slice(0, 120),
    meta: [privacy && `${privacy[0].toUpperCase()}${privacy.slice(1).toLowerCase()}`, members && `${members.trim()} members`].filter(Boolean).join(' · '), join: /\bJoin group\b/i.test(text), member: /\bJoined\b/.test(text) };
}

/** "49K members" -> 49000; "1.3M" -> 1300000. */
export const countOf = (s) => {
  const m = String(s || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([KkMm])?/);
  return m ? Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6 }[String(m[2] || '').toLowerCase()] || 1)) : 0;
};

/** The facts in a card's line: "Public · 49K members · 60+ posts a day". */
export function groupFacts(meta) {
  const t = String(meta || '');
  const day = t.match(/([\d.,]+[KkMm]?)\+?\s*posts? a day/i); const week = t.match(/([\d.,]+[KkMm]?)\+?\s*posts? a week/i);
  return {
    privacy: /\bpublic\b/i.test(t) ? 'public' : /\bprivate\b/i.test(t) ? 'private' : null,
    members: countOf((t.match(/([\d.,]+\s*[KkMm]?)\s+members/i) || [])[1]),
    perDay: day ? countOf(day[1]) : week ? countOf(week[1]) / 7 : null,
  };
}

const words = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter((w) => w.length > 1);
// plural to singular, so "shoes" matches "shoe" and "groups" matches "group"
const stem = (w) => (w.length > 4 && /ies$/.test(w) ? w.replace(/ies$/, 'y') : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);
const bare = (k) => String(k || '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
/** An abbreviation such as "EPP", "EDR" or "AV": a poor search on its own. */
export const isAcronym = (k) => { const b = bare(k); return !b.includes(' ') && b.length <= 5 && b === b.toUpperCase() && /[A-Z]/.test(b); };
// words that say nothing about the subject on their own (a group about "mortgage protection" or a
// "security guard" company must not count for "endpoint protection")
const GENERIC = new Set(('best good top new free cheap help helps advice tips support service services group groups community club forum page official '
  + 'protection security safety solution solutions system systems software app apps tool tools product products business company services online world global '
  + 'buy sell sale selling market marketplace deal deals jobs job news info information network friends fans lovers people users').split(' '));
// groups to leave out whatever their name says: pirated software, downloads, spam
const SPAM = /\b(crack|cracked|keygen|serial key|nulled|torrent|warez|mod apk|free download|hack(ed)? account|giveaway)\b/i;
// groups for buying and selling: full of other sellers' adverts, few people asking: left out
export const SALE = /\b(buy\s*(?:and|&|n|'n'|\+|-|\/)\s*s[ae]ll?|buy\s*(?:and|&|n|\/)\s*sale|b\s*&\s*s|for sale|sell(?:ers?|ing)?|supplier|suppliers|suppl(?:y|ies)|wholesale(?:rs?)?|factory|factories|shop|shops|store|stores|marketplace|markets?|mart|bazaars?|traders?|outlets?|classifieds?|dealers?|distributors?|resellers?|deals|discounts?|(?:under|below|less than|within)\s+(?:ksh\.?\s*|kes\s*|\$|£|€|rs\.?\s*)?\d+\s*k|jobs?|hiring|vacanc(?:y|ies)|careers?)\b/i;
/**
 * Groups off every subject but their own: work-from-home and "opportunity" groups (jobs, network
 * marketing), diaspora groups, home and health care (live test 14: a "home network" search found
 * a home-care group and a work-from-home group, and one was joined).
 * Left out unless what is promoted is itself about that.
 */
export const OFF_SUBJECT = /\b(work (?:from|at) home|wfh|opportunit(?:y|ies)|diaspora|home ?care|health ?care|healthcare|home health|caregivers?|nursing|network marketing|affiliate marketing|make money|earn money|side hustles?|passive income|forex|crypto)\b/i;
/**
 * Groups where admins publish how-tos, tips and news ("Windows 11 Tips and Tricks", "... Official
 * Tricks"): members rarely ask there (live test 14: all 25 posts from such groups were tutorials).
 * Not suggested, unless what is promoted is itself about that.
 */
export const PUBLISHING = /\b(tips|tricks|hacks|news|updates|official|guides?|how ?tos?|tutorials?|insiders?|tech ?tips)\b/i;
/** Groups where members ask: help, support, problems, questions, a users' community. Suggested first. */
export const HELP_GROUP = /\b(help|helps|support|problems?|issues?|questions?|q ?& ?a|troubleshoot\w*|fix(?:es|ing)?|repairs?|community|forum|users?|owners?|beginners?|newbies?)\b/i;
/** Groups for students learning a subject (lessons, courses, exams): few buyers ask there. */
export const STUDY = /\b(lessons?|learning|learners?|courses?|class(?:es)?|tutorials?|tutors?|training|students?|exams?|theory|academy|school|college|university)\b/i;
// the same in a group's address, where the words run together ("jblbluetoothspeakerbuyandsell")
const SALE_SLUG = /buy(?:and|n|&)?s[ae]ll|forsale|supplier|wholesale|factory|marketplace|classified|reseller|distributor|(?:^|[-_.])(?:shop|store|deals?|market|mart)(?:[-_.]|$)|(?:shop|store|market|mart)s?$/i;
/** A group's address without the rest ("jblbluetoothspeakerbuyandsell", or a number). */
export const groupSlug = (url) => (String(url || '').match(/\/groups\/([^/?#]+)/) || [])[1] || '';
/** Searches (its feed and keyword searches together) after which a group that gave no post at all is no longer worth searching. */
export const GROUP_DRY_SEARCHES = 8;
/** A group whose posts were all tips, tutorials or adverts, this many or more: taken out like a dry one. */
export const JUNK_POSTS = 6;

/**
 * Saved groups to take out on the next form, with why: 'sale' (a buy-and-sell group, a shop or a
 * supplier, by its name as read on its page or by its address) or 'nothing' (searched at least
 * GROUP_DRY_SEARCHES times, its feed included, without a single post about this). `names`: url ->
 * the group's name (read when its feed was opened); `yields`: url -> {searches, posts}.
 */
export function staleGroups(groups = [], { names = {}, yields = {} } = {}) {
  const out = [];
  for (const url of groups) {
    const name = names[url] || ''; const slug = groupSlug(url); const y = yields[url];
    if ((name && SALE.test(name)) || (slug && !/^\d+$/.test(slug) && (SALE_SLUG.test(slug) || SALE.test(slug.replace(/[-_.]+/g, ' '))))) out.push({ url, why: 'sale', name });
    else if (y && y.searches >= GROUP_DRY_SEARCHES && !y.posts) out.push({ url, why: 'nothing', name, searches: y.searches });
    else if (y && y.posts >= JUNK_POSTS && (y.junk || 0) >= y.posts) out.push({ url, why: 'tips', name, posts: y.posts });
  }
  return out;
}
/** The saved yield of each group after a round: searches done (only the ones whose page showed) and on-topic posts found. */
export function groupYields(yields = {}, jobs = []) {
  const next = { ...yields };
  for (const j of jobs) {
    if (j.p !== 'facebook' || !j.group || j.hidden) continue;
    const y = next[j.group] || { searches: 0, posts: 0 };
    // junk: the tips, tutorials and adverts among its posts (nobody asks in them)
    const junk = (y.junk || 0) + (j.junk || 0);
    next[j.group] = { searches: y.searches + 1, posts: y.posts + (j.fresh || 0), ...(junk ? { junk } : {}) };
  }
  return next;
}

/**
 * For the AI agent (GROUP SEARCHES NEEDED), when a search with Facebook starts: what to type into
 * Facebook's group search to find the groups where people who could become leads gather.
 */
export function groupSearchesBrief({ profile = {}, keywords = [], area = '', requestId }) {
  return {
    requestId,
    instructions: 'Suggest 6 to 10 short searches (1 to 3 words each) to type into Facebook\'s group search, to find big, busy public groups where the people who could become leads '
      + 'for what is promoted below gather and ask questions: their hobby, their problem, their trade, the device or activity they use it for (for example, for USB Wi-Fi adapters: '
      + '"pc help", "computer help", "pc building", "gaming pc", "laptop problems", "tech support"). Prefer communities where members ask for help (help, support, problems, '
      + 'questions, a users\' community) over ones where admins publish tips, tricks or news (members rarely ask there). Not the product\'s own name alone (that finds groups selling it or other products '
      + 'with the same word), no buy-and-sell groups, no brand names the user does not sell; add a town only when an area is given. '
      + `Save this JSON to leadfinder/group-searches.json at once: {"requestId": "${requestId}", "searches": ["...", "..."]}. The search waits up to two minutes for it, then goes on with the keywords alone.`,
    promoting: profile.description || '', name: profile.name || null, goodLeads: profile.leads || null, productsOrServices: profile.offerings || [], keywords, area: area || null,
  };
}

const cleanSearch = (q) => bare(q).replace(/[#@]/g, '').slice(0, 60);
/** The AI agent's group searches for one request: up to 12, or null when there is no answer yet. */
export function readGroupSearches(file = GROUP_SEARCHES_FILE(), { requestId = null, since = 0 } = {}) {
  const got = readAgentFile(file, { requestId, since });
  if (!got) return null;
  const rows = Array.isArray(got.data) ? got.data : Array.isArray(got.data?.searches) ? got.data.searches : null;
  if (!rows) return null;
  return groupSearchList(rows);
}
export const groupSearchList = (rows) => [...new Set(rows.map((r) => cleanSearch(typeof r === 'string' ? r : r?.search || r?.query || '')).filter((q) => q && q.split(' ').length <= 5 && !SALE.test(q)).map((q) => q.toLowerCase()))].slice(0, 12);

/** The local Llama's group searches (the same brief), or [] when it gives none. */
export async function llamaGroupSearches(s, brief, { ask }) {
  const prompt = `What is promoted: ${brief.promoting}${brief.productsOrServices?.length ? `\nProducts or services: ${brief.productsOrServices.join('; ')}` : ''}`
    + `${brief.goodLeads ? `\nGood leads: ${brief.goodLeads}` : ''}${brief.area ? `\nArea: ${brief.area}` : ''}\nKeywords: ${(brief.keywords || []).join(', ')}`
    + '\n\nSuggest 6 to 10 short searches (1 to 3 words each) to type into Facebook\'s group search to find big public groups where people who could become leads for this gather and ask questions:'
    + ' their hobby, their problem, their trade, what they use it for. Prefer groups where members ask for help (help, support, problems) over tips, tricks or news groups.'
    + ' Not the product\'s own name alone, no buy-and-sell groups, no brand names.'
    + '\n\nAnswer with JSON only, like this:\n{"searches": ["...", "..."]}';
  const text = await ask(s, [{ role: 'system', content: 'You help a business owner find online communities where their future customers gather. Answer only with JSON, with no other text.' }, { role: 'user', content: prompt }], { temperature: 0.4, maxTokens: 400 });
  const data = parseAgentJson(text);
  return groupSearchList(Array.isArray(data) ? data : Array.isArray(data?.searches) ? data.searches : []);
}

/**
 * The searches for one turn: whole phrases first (the keywords of two words or more, then the
 * subject phrases of the description), then single words that say something on their own; no
 * bare abbreviations. With a town, the first phrase is also searched with it.
 */
export function groupQueries(keywords = [], area = '', max = 4, phrases = [], searches = []) {
  const kws = keywords.map(bare).filter(Boolean).filter((k) => !SALE.test(k));
  const multi = kws.filter((k) => k.includes(' '));
  const single = kws.filter((k) => !k.includes(' ') && !isAcronym(k) && k.length >= 5 && !GENERIC.has(k.toLowerCase()));
  const town = String(area || '').split(',')[0].trim();
  // the AI agent's searches for the communities first: they find where the leads gather
  const order = [...searches.map(bare).filter(Boolean), ...multi, ...phrases.map(bare).filter(Boolean), ...single];
  const q = [...(town && order[0] ? [`${order[0]} ${town}`] : []), ...order];
  return [...new Set(q.map((x) => x.toLowerCase()))].slice(0, max);
}

/**
 * The terms a group's name is matched against: whole phrases (all their telling words), and the
 * single-word terms that say something on their own. A word taken out of a phrase does not count
 * alone: "bluetooth" out of "bluetooth usb adapter" would let in every headphones group.
 */
export function groupTerms(terms = []) {
  const all = terms.map(bare).filter(Boolean);
  // a phrase whose only telling word is very short ("pc" in "pc help") keeps its other words too,
  // so "pc help" needs "pc" and "help" (a "headsets for PC" group is not about it)
  // (live test 14: "home network" had come down to "home" alone, so a home-care group
  // and a work-from-home group matched it): such a phrase keeps all its words
  const phrases = all.filter((t) => t.includes(' ')).map((t) => { const w = words(t).map(stem); const tell = w.filter((x) => !GENERIC.has(x)); return tell.length === 1 ? w : tell; })
    .filter((w) => w.length).map((w) => [...new Set(w)]);
  const strong = new Set(all.filter((t) => !t.includes(' ') && !isAcronym(t))
    .map((w) => stem(String(w).toLowerCase())).filter((w) => w.length >= 4 && !GENERIC.has(w)));
  return { phrases, strong, acronyms: new Set(all.filter(isAcronym).map((t) => t.toLowerCase())) };
}

/**
 * The groups worth suggesting: public, not joined, not suggested before, not spam, big enough
 * (or local), and about the subject: the name holds all the telling words of one of the phrases,
 * or a telling word of its own ("antivirus", "cybersecurity"), or one of the abbreviations as a
 * word ("EDR"). Among those, the busiest and biggest first.
 */
export function rankGroups(cards, opts = {}) {
  const big = rankBy(cards, opts);
  // nothing big enough: the smaller ones about the subject are better than none
  return big.length ? big : rankBy(cards, { ...opts, minMembers: Math.round((opts.minMembers ?? MIN_MEMBERS) / 6) });
}

/**
 * True when the name holds the phrase's words close together: where every word tells something, in
 * any order with at most one other word between ("windows 11" in "Windows 10 & 11 User community",
 * "bluetooth usb adapter" in "USB Bluetooth adapter users"); where one says little on its own, in
 * order and next to each other ("home network": not "Home Care & Home Wellness Network").
 */
export function phraseIn(nameWords, phrase) {
  const loose = phrase.every((x) => !GENERIC.has(x));
  if (loose) {
    const at = phrase.map((x) => nameWords.flatMap((w, i) => (w === x ? [i] : [])));
    if (at.some((a) => !a.length)) return false;
    // some choice of positions within a span of the phrase's length plus one per gap
    const span = phrase.length + (phrase.length - 1);
    return at[0].some((s) => at.every((a) => a.some((i) => Math.abs(i - s) < span)));
  }
  const starts = nameWords.flatMap((w, i) => (w === phrase[0] ? [i] : []));
  return starts.some((s) => {
    let at = s;
    for (const x of phrase.slice(1)) {
      const next = nameWords.indexOf(x, at + 1);
      if (next < 0 || next - at - 1 > (loose && !GENERIC.has(x) ? 1 : 0)) return false;
      at = next;
    }
    return true;
  });
}

// a group named after a country, a people or a region ("... Malaysia", "Pinoy ..."): with no area given,
// the biggest of these came first and the search spent its group turns abroad (live test 18); they
// now rank below the groups that name no place, and below the user's own town when one is given
export const PLACE_WORDS = new Set("afghanistan albania algeria angola argentina armenia australia austria azerbaijan bahrain bangladesh belarus belgium bolivia bosnia botswana brazil brunei bulgaria cambodia cameroon canada chile china colombia congo croatia cuba cyprus czech denmark dubai ecuador egypt emirates england estonia ethiopia fiji finland france georgia germany ghana greece guatemala haiti honduras hongkong hungary iceland india indonesia iran iraq ireland israel italy jamaica japan jordan kazakhstan kenya korea kuwait laos latvia lebanon liberia libya lithuania luxembourg madagascar malawi malaysia maldives mali malta mauritius mexico moldova mongolia montenegro morocco mozambique myanmar namibia nepal netherlands holland zealand nicaragua nigeria norway oman pakistan palestine panama paraguay peru philippines poland portugal qatar romania russia rwanda saudi scotland senegal serbia singapore slovakia slovenia somalia spain lanka sudan sweden switzerland syria taiwan tanzania thailand tunisia turkey uganda ukraine uae uruguay uzbekistan venezuela vietnam wales yemen zambia zimbabwe afghan albanian algerian argentine argentinian armenian australian austrian bangladeshi belgian bolivian brazilian british bulgarian cambodian cameroonian canadian chilean chinese colombian croatian cuban czech danish dutch ecuadorian egyptian emirati english ethiopian filipino filipina finnish french georgian german ghanaian greek haitian hungarian indian indonesian iranian iraqi irish israeli italian jamaican japanese jordanian kenyan korean kuwaiti lebanese malaysian maltese mexican moroccan nepali nepalese nigerian norwegian omani pakistani palestinian peruvian pinoy polish portuguese qatari romanian russian saudi scottish serbian singaporean somali spanish lankan sudanese swedish swiss syrian taiwanese tanzanian thai tunisian turkish ugandan ukrainian venezuelan vietnamese welsh yemeni zambian zimbabwean africa african asia asian europe european arab arabian gulf caribbean latino latina latam desi".split(' '));
// (a place that is part of what is promoted, "Thai food", does not count)
export const namesPlace = (name, own = '') => { const mine = new Set(words(own)); return words(name).some((w) => PLACE_WORDS.has(w) && !mine.has(w)); };
function rankBy(cards, { terms = [], subject = null, area = '', exclude = [], max = GROUPS_PER_TURN, minMembers = MIN_MEMBERS } = {}) {
  const { phrases, strong, acronyms } = groupTerms(terms);
  // the words of what is promoted (keywords, products, description; not the community searches):
  // a group to JOIN must name them, or be a help group found by a whole community search
  const own = subject ? groupTerms(subject) : null;
  const all = terms.flat().join(' ');
  const offOk = OFF_SUBJECT.test(all); const pubOk = PUBLISHING.test(all);
  const town = new Set(words(String(area || '').split(',')[0]).map(stem).filter((w) => w.length > 2));
  const skip = new Set(exclude.map((u) => String(u).replace(/\/+$/, '').toLowerCase()));
  const seen = new Set(); const names = new Set();
  // study groups are left out, unless what is promoted is itself about learning (a course, lessons)
  const study = STUDY.test(terms.flat().join(' '));
  return cards
    .map((c) => ({ ...c, ...groupFacts(c.meta) }))
    .filter((c) => c.privacy === 'public' && !c.member && c.name && !SPAM.test(`${c.name} ${c.url}`) && !SALE.test(c.name) && (study || !STUDY.test(c.name))
      && (offOk || !OFF_SUBJECT.test(c.name)) && (pubOk || !PUBLISHING.test(c.name))
      && !skip.has(c.url.replace(/\/+$/, '').toLowerCase()) && !seen.has(c.url) && seen.add(c.url))
    .map((c) => {
      const nw = words(c.name).map(stem);
      const w = new Set(nw);
      const phraseHits = phrases.filter((p) => phraseIn(nw, p)).length;
      const strongHits = [...strong].filter((x) => w.has(x)).length;
      const acroHits = [...acronyms].filter((x) => w.has(x)).length;
      const local = [...w].some((x) => town.has(x));
      const relevance = phraseHits * 4 + strongHits * 3 + acroHits * 2;
      const abroad = !local && namesPlace(c.name, all);
      const helpGroup = HELP_GROUP.test(c.name);
      const onSubject = own ? own.phrases.some((p) => phraseIn(nw, p)) || [...own.strong].some((x) => w.has(x)) || [...own.acronyms].some((x) => w.has(x)) : relevance > 0;
      // relevance only lets a group in and breaks ties: among groups about the subject, the busiest and
      // biggest first, and groups where members ask (help, support, a users' community) before the rest
      const score = Math.min(4, relevance) + (local ? 3 : 0) - (abroad ? 3 : 0) + (helpGroup ? 2 : 0) + Math.min(4, Math.log10(1 + (c.perDay || 0)) * 2) + Math.min(4, Math.log10(1 + c.members) - 2);
      return { url: c.url, name: c.name, meta: c.meta, members: c.members, perDay: c.perDay, local, relevance, score: Math.round(score * 10) / 10, ...(abroad ? { abroad: true } : {}),
        joinable: relevance > 0 && (onSubject || (helpGroup && phraseHits > 0)) };
    })
    // about the subject (small ones only when local), or a big enough group of the user's own town
    .filter((c) => (c.relevance > 0 && (c.members >= minMembers || c.local)) || (c.local && c.members >= minMembers))
    // one group per name (Facebook lists copies of the same group)
    .filter((c) => { const k = c.name.toLowerCase(); if (names.has(k)) return false; names.add(k); return true; })
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
}
