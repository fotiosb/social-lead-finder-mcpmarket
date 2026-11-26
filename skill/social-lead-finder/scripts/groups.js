// social-lead-finder / groups.js
// Finding Facebook groups about what the user promotes, read in a tab of the Social Lead Finder
// window (read-only): Facebook's own group search, plus groups the user's AI agent found with a
// web search (each one's page is read to check it is public and how big it is). Only public groups
// are suggested: anyone can read and search them without joining. The user joins a group
// themselves, on Facebook, if they want to; this tool never presses Join. Up to 5 new groups each
// time the user asks, the most relevant, biggest and busiest first.
import path from 'node:path';
import { readAgentFile } from './agentio.js';

/** How many groups one "Find groups" turn suggests. */
export const GROUPS_PER_TURN = 5;
/** Smaller groups are left out (unless they are local): too few people to find leads among. */
export const MIN_MEMBERS = 300;
export const GROUP_IDEAS_FILE = () => path.join(path.resolve('leadfinder'), 'group-ideas.json');
export const GROUP_IDEAS_BRIEF = () => path.join(path.resolve('leadfinder'), 'group-ideas-needed.json');

const NOT_GROUPS = /^(feed|discover|joins|create|notifications|you|search|category|learn|manage|member_requests|pending|your_groups|invites)$/i;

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

/**
 * The searches for one turn: whole phrases first (the keywords of two words or more, then the
 * subject phrases of the description), then single words that say something on their own; no
 * bare abbreviations. With a town, the first phrase is also searched with it.
 */
export function groupQueries(keywords = [], area = '', max = 4, phrases = []) {
  const kws = keywords.map(bare).filter(Boolean);
  const multi = kws.filter((k) => k.includes(' '));
  const single = kws.filter((k) => !k.includes(' ') && !isAcronym(k) && k.length >= 5 && !GENERIC.has(k.toLowerCase()));
  const town = String(area || '').split(',')[0].trim();
  const order = [...multi, ...phrases.map(bare).filter(Boolean), ...single];
  const q = [...(town && order[0] ? [`${order[0]} ${town}`] : []), ...order];
  return [...new Set(q.map((x) => x.toLowerCase()))].slice(0, max);
}

/** The terms a group's name is matched against: whole phrases, and the single words that say something. */
export function groupTerms(terms = []) {
  const all = terms.map(bare).filter(Boolean);
  const phrases = all.filter((t) => t.includes(' ')).map((t) => words(t).map(stem).filter((w) => !GENERIC.has(w)))
    .filter((w) => w.length).map((w) => [...new Set(w)]);
  const strong = new Set([...all.filter((t) => !t.includes(' ') && !isAcronym(t)), ...all.flatMap((t) => words(t))]
    .map((w) => stem(String(w).toLowerCase())).filter((w) => w.length >= 6 && !GENERIC.has(w)));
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

function rankBy(cards, { terms = [], area = '', exclude = [], max = GROUPS_PER_TURN, minMembers = MIN_MEMBERS } = {}) {
  const { phrases, strong, acronyms } = groupTerms(terms);
  const town = new Set(words(String(area || '').split(',')[0]).map(stem).filter((w) => w.length > 2));
  const skip = new Set(exclude.map((u) => String(u).replace(/\/+$/, '').toLowerCase()));
  const seen = new Set(); const names = new Set();
  return cards
    .map((c) => ({ ...c, ...groupFacts(c.meta) }))
    .filter((c) => c.privacy === 'public' && !c.member && c.name && !SPAM.test(`${c.name} ${c.url}`)
      && !skip.has(c.url.replace(/\/+$/, '').toLowerCase()) && !seen.has(c.url) && seen.add(c.url))
    .map((c) => {
      const w = new Set(words(c.name).map(stem));
      const phraseHits = phrases.filter((p) => p.every((x) => w.has(x))).length;
      const strongHits = [...strong].filter((x) => w.has(x)).length;
      const acroHits = [...acronyms].filter((x) => w.has(x)).length;
      const local = [...w].some((x) => town.has(x));
      // a group the AI agent found on the web for this subject counts as about it, even when its
      // name does not say so ("Sysadmin Community"); spam and private groups are still left out
      const relevance = phraseHits * 4 + strongHits * 3 + acroHits * 2 + (c.via === 'web' ? 2 : 0);
      // relevance only lets a group in and breaks ties: among groups about the subject, the busiest and biggest first
      const score = Math.min(4, relevance) + (local ? 3 : 0) + Math.min(4, Math.log10(1 + (c.perDay || 0)) * 2) + Math.min(4, Math.log10(1 + c.members) - 2);
      return { url: c.url, name: c.name, meta: c.meta, members: c.members, perDay: c.perDay, local, relevance, score: Math.round(score * 10) / 10, via: c.via || 'facebook' };
    })
    // about the subject (small ones only when local), or a big enough group of the user's own town
    .filter((c) => (c.relevance > 0 && (c.members >= minMembers || c.local)) || (c.local && c.members >= minMembers))
    // one group per name (Facebook lists copies of the same group)
    .filter((c) => { const k = c.name.toLowerCase(); if (names.has(k)) return false; names.add(k); return true; })
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
}

/** The brief the form leaves for the AI agent: find public Facebook groups about the subject with a web search. */
export function groupIdeasBrief({ profile = {}, keywords = [], area = '', requestId, exclude = [] }) {
  return {
    requestId,
    instructions: 'Use your web search to find public Facebook groups where people who could become leads for what is promoted below gather and ask questions: '
      + 'the biggest and most active first (search for example: site:facebook.com/groups <subject>, and "<subject> Facebook group"). '
      + 'Leave out private groups when the results say so, buy-and-sell and spam groups, pirated software, and groups already listed under exclude. '
      + `Save up to 15 to leadfinder/group-ideas.json as {"requestId": "${requestId}", "groups": [{"url": "https://www.facebook.com/groups/...", "name": "...", "why": "..."}]}. `
      + 'The tool then opens each group page to check it is public and how many members it has; the form shows the best ones.',
    promoting: profile.description || '', goodLeads: profile.leads || null, productsOrServices: profile.offerings || [], keywords, area: area || null, exclude,
  };
}

/** The AI agent's groups from the web: [{url, name, why}] with real group links only, or null. */
export function readGroupIdeas(file = GROUP_IDEAS_FILE(), { requestId = null, since = 0 } = {}) {
  const got = readAgentFile(file, { requestId, since });
  if (!got) return null;
  const { data } = got;
  const rows = Array.isArray(data?.groups) ? data.groups : Array.isArray(data) ? data : null;
  if (!rows) return null;
  const seen = new Set();
  return rows.map((r) => (typeof r === 'string' ? { url: r } : r || {})).map((r) => {
    let u; try { u = new URL(String(r.url || '')); } catch { return null; }
    const m = /(^|\.)facebook\.com$/i.test(u.hostname) && u.pathname.match(/^\/groups\/([^/?#]+)/);
    if (!m || NOT_GROUPS.test(m[1])) return null;
    return { url: `https://www.facebook.com/groups/${m[1]}/`, name: String(r.name || '').trim().slice(0, 120), why: String(r.why || '').trim().slice(0, 200) };
  }).filter((r) => r && !seen.has(r.url) && seen.add(r.url)).slice(0, 20);
}
