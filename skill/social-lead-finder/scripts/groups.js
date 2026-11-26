// social-lead-finder / groups.js
// Finding Facebook groups about what the user promotes: Facebook's own group search, read in a
// tab of the Social Lead Finder window (read-only). Only public groups are suggested: anyone can
// read and search them without joining. The user joins a group themselves, on Facebook, if they
// want to; this tool never presses Join. Up to 5 new groups each time the user asks.

/** How many groups one "Find groups" turn suggests. */
export const GROUPS_PER_TURN = 5;

/** In the page (Facebook's group search results): one row per group card. */
export function facebookGroupCards() {
  const skip = /^(feed|discover|joins|create|notifications|you|search|category|learn|manage|member_requests|pending|your_groups|invites)$/i;
  const out = new Map();
  for (const a of document.querySelectorAll('a[href*="/groups/"]')) {
    let u; try { u = new URL(a.getAttribute('href'), location.href); } catch { continue; }
    const m = u.pathname.match(/^\/groups\/([^/]+)\/?$/);
    if (!m || skip.test(m[1]) || out.has(m[1])) continue;
    // the card: the smallest box around the link that names the members
    let card = a;
    for (let k = 0; k < 14 && card && !/members/i.test(card.innerText || ''); k++) card = card.parentElement;
    if (!card) continue;
    while (card.parentElement && ((card.parentElement.innerText || '').match(/members/gi) || []).length === 1 && (card.parentElement.innerText || '').length < 700) card = card.parentElement;
    const parts = (card.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
    const meta = parts.find((p) => /members/i.test(p)) || '';
    const name = parts.find((p) => p !== meta && !/^(join|visit|joined|view group)$/i.test(p) && !/friends? (is|are) members?/i.test(p)) || '';
    const buttons = [...card.querySelectorAll('[role="button"], button, a[role="link"]')].map((b) => (b.innerText || '').trim()).filter(Boolean);
    out.set(m[1], { url: `https://www.facebook.com/groups/${m[1]}/`, name: name.slice(0, 120), meta: meta.slice(0, 160),
      join: buttons.some((t) => /^join( group)?$/i.test(t)), member: buttons.some((t) => /^(visit|joined|view group)$/i.test(t)) });
  }
  return [...out.values()];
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

const words = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter((w) => w.length > 2);
const stem = (w) => w.replace(/(ies|es|s)$/, '');

/** The searches for one turn: the first keywords, and the first one with the user's town. */
export function groupQueries(keywords = [], area = '', max = 3) {
  const bare = keywords.map((k) => String(k).replace(/["“”]/g, '').trim()).filter(Boolean);
  const town = String(area || '').split(',')[0].trim();
  const q = [...(town && bare[0] ? [`${bare[0]} ${town}`] : []), ...bare];
  return [...new Set(q.map((x) => x.toLowerCase()))].slice(0, max);
}

/**
 * The groups worth suggesting: public, not joined yet, not suggested before; the ones whose name
 * shares words with the keywords or the user's area first, then the busier and bigger ones.
 */
export function rankGroups(cards, { terms = [], area = '', exclude = [], max = GROUPS_PER_TURN } = {}) {
  const want = new Set(terms.flatMap(words).map(stem));
  const town = new Set(words(String(area || '').split(',')[0]).map(stem));
  const skip = new Set(exclude.map((u) => String(u).replace(/\/+$/, '').toLowerCase()));
  const seen = new Set();
  return cards
    .map((c) => ({ ...c, ...groupFacts(c.meta) }))
    .filter((c) => c.privacy === 'public' && !c.member && c.name && !skip.has(c.url.replace(/\/+$/, '').toLowerCase()) && !seen.has(c.url) && seen.add(c.url))
    .map((c) => {
      const w = words(c.name).map(stem);
      const hits = new Set(w.filter((x) => want.has(x))).size; const local = w.some((x) => town.has(x));
      const score = hits * 3 + (local ? 4 : 0) + Math.min(3, Math.log10(1 + (c.perDay || 0)) * 1.5) + Math.min(2, Math.log10(1 + c.members) / 3);
      return { url: c.url, name: c.name, meta: c.meta, members: c.members, perDay: c.perDay, local, relevant: hits > 0, score: Math.round(score * 10) / 10 };
    })
    .filter((c) => c.relevant || c.local)
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
}
