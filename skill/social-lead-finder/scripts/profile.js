// social-lead-finder / profile.js
// What the user promotes (any product, service, brand or cause) and the leads they want: read
// from and saved to leadfinder/config.json, shown and edited on the search form, and used for the
// on-topic check, the AI agent's lead check, the drafts and the keyword ideas.
// Keyword ideas come from the user's own AI agent (the form asks it through a brief file) and,
// at once and without any AI, from a few rules over the description and the keywords.
// Local files only: no network calls.
import path from 'node:path';
import { readAgentFile } from './agentio.js';

export const LIMITS = { name: 120, description: 1500, leads: 1000, offering: 80, offerings: 15, keyword: 80 };
const DIR = () => path.resolve('leadfinder');
export const IDEAS_FILE = () => path.join(DIR(), 'keyword-ideas.json');
export const IDEAS_BRIEF = () => path.join(DIR(), 'keyword-ideas-needed.json');

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const csv = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[,;\n]/)).map((x) => clean(x, LIMITS.offering)).filter(Boolean);
const bare = (k) => String(k || '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
const norm = (k) => bare(k).toLowerCase();

/** The profile as the form shows it: {name, description, leads, offerings[]} (older settings filled in). */
export function profileOf(cfg = {}) {
  const b = cfg.business || {};
  const offerings = csv(cfg.offerings || []).slice(0, LIMITS.offerings);
  const description = clean(b.description, LIMITS.description) || clean(cfg.subjectMatter, LIMITS.description)
    || (offerings.length ? `${b.name ? `${b.name}: ` : ''}${offerings.join(', ')}` : '');
  return { name: clean(b.name, LIMITS.name), description, leads: clean(cfg.leadProfile, LIMITS.leads), offerings };
}

/** Checks a profile sent by the form. Returns {profile} or {error}. */
export function checkProfile(p = {}) {
  const profile = {
    name: clean(p.name, LIMITS.name), description: clean(p.description, LIMITS.description),
    leads: clean(p.leads, LIMITS.leads), offerings: csv(p.offerings).slice(0, LIMITS.offerings),
  };
  if (profile.description.length < 10) return { error: 'Describe what you are promoting in a sentence or two (at least 10 characters).' };
  return { profile };
}

/** Writes the profile into the settings (cfg is changed and returned). */
export function applyProfile(cfg, p) {
  cfg.business = { ...(cfg.business || {}), name: p.name, description: p.description };
  cfg.leadProfile = p.leads;
  cfg.offerings = p.offerings;
  return cfg;
}

/** The lines the AI agent reads before its check: what the user promotes and the leads they want. */
export function reviewContext(cfg = {}) {
  const p = profileOf(cfg);
  if (!p.description && !p.offerings.length) return '';
  return [
    `WHAT THE USER PROMOTES: ${p.description}${p.name && !p.description.includes(p.name) ? ` (${p.name})` : ''}`,
    p.offerings.length ? `Products or services: ${p.offerings.join('; ')}` : '',
    `GOOD LEADS: ${p.leads || 'people who ask about it, look for it, compare options, or show interest in it (praise, a positive comment, wanting it)'}`,
  ].filter(Boolean).join('\n');
}

// ------------------------------------------------------------ keyword ideas ----
const STOP = new Set(('a an and are as at be but by for from has have i in is it its of on or our that the their them they this to us was we were will with you your '
  + 'my me can do does just about into than then so such very more most also any all some each who what which when where why how '
  + 'help helps helping sell sells selling sold offer offers offering provide provides providing make makes made based online people customers clients anyone '
  + 'looking want wants need needs new best good great quality affordable cheap local near around across over under via per').split(' '));
const words = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}' -]+/gu, ' ').split(/\s+/).map((w) => w.replace(/^'+|'+$/g, '')).filter(Boolean);

/** Two- and three-word phrases of content words, in the order they appear ("handmade leather sandals"). */
export function phrasesOf(text) {
  const out = [];
  for (const chunk of String(text || '').split(/[.,;:!?()\n/]+/)) {
    const w = words(chunk);
    let run = [];
    const flush = () => {
      if (run.length >= 2) {
        out.push(run.slice(-3).join(' '));
        if (run.length >= 3) out.push(run.slice(-2).join(' '));
      }
      run = [];
    };
    for (const x of w) { if (STOP.has(x) || /^\d+$/.test(x) || x.length < 3) flush(); else run.push(x); }
    flush();
  }
  return [...new Set(out)];
}

/** The subject of a description: what comes before "for …", "with …", "to …" (who it is for and how it is sold come after). */
const subjectOf = (description) => String(description || '').split(/[.!?\n]+/)
  .map((s) => s.split(/\b(?:for|with|to|who|that|which|so|in|at|by|from|across|via|related|especially)\b/i)[0]).join('. ');
/** The subject phrases of a description ("endpoint protection system"), for searches and matching. */
export const subjectPhrases = (description) => phrasesOf(subjectOf(description));
/** An abbreviation such as "EPP" or "XDR": fine as a keyword, but "best epp" is not how people ask. */
const isAcronym = (k) => { const b = bare(k); return !b.includes(' ') && b.length <= 5 && b === b.toUpperCase() && /[A-Z]/.test(b); };
/**
 * "near me" only fits when the user works in a place: they typed an area, or their own words say
 * so ("near me", "in my area", "a local plumber", "locally owned"). Software that runs "locally" or
 * keeps "local storage" is not a local business.
 */
const NEAR = /\b(near me|nearby|in (my|your|our) area|locally (owned|based|run|sourced))\b/i;
const TECH_AFTER_LOCAL = /^(install|installs|installation|installed|storage|network|networks|machine|machines|computer|computers|server|servers|device|devices|file|files|data|model|models|ai|llm|llms|host|hosting|processing|deployment|copy|copies|disk|disks|drive|drives|first|only|backup|backups|database|databases|cache|admin|account|accounts|user|users|time|variable|variables|area network)\b/i;
export const localWords = (text) => {
  const t = String(text || '');
  if (NEAR.test(t)) return true;
  for (const m of t.matchAll(/\blocal\s+([a-z-]+)/gi)) if (!TECH_AFTER_LOCAL.test(m[1])) return true;
  return false;
};

/**
 * The thing itself, without the seller's words around it: "selling Wi-Fi USB adapters", "we sell
 * …", "supplier of …", "… for sale" become "Wi-Fi USB adapters". A keyword with "selling" in it
 * finds other sellers' posts, not people who want to buy.
 */
const SELLER_BEFORE = /^(?:(?:best|top|fast)[- ]?selling\s+|(?:(?:we|i)\s+)?(?:sell(?:ing|s)?|offer(?:ing|s)?|provid(?:e|es|ing)|suppl(?:y|ies|ying)|stock(?:ing|s)?|retail(?:ing)?|distribut(?:e|es|ing)|(?:the\s+)?(?:sale|sales|supplier|suppliers|seller|sellers|retailer|retailers|distributor|distributors|reseller|resellers|manufacturer|manufacturers|maker|makers)\s+of)\s+)/i;
const SELLER_AFTER = /\s+(?:for sale|on sale|seller|sellers|supplier|suppliers|wholesale|in stock)$/i;
export const sellerless = (k) => { let t = bare(k).trim(); for (let i = 0; i < 2; i++) t = t.replace(SELLER_BEFORE, '').replace(SELLER_AFTER, '').trim(); return t; };
/**
 * Saved keywords or products in a seller's words ("selling Wi-Fi USB adapter", "best selling
 * Bluetooth USB adapter"): the thing itself instead, once each (a keyword already there is not
 * added twice). Returns {list, changed: [[from, to]]}; to is '' when it was already in the list.
 */
export function sellerlessList(items = []) {
  const out = []; const changed = []; const key = (s) => bare(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  for (const raw of items) {
    const s = String(raw || '').trim(); if (!s) continue;
    const t = sellerless(s);
    const k = key(t || s);
    if (!t || t === s) { if (!out.some((x) => key(x) === k)) out.push(s); continue; }
    if (out.some((x) => key(x) === k) || items.some((x) => x !== raw && key(x) === k)) changed.push([s, '']);
    else { out.push(t); changed.push([s, t]); }
  }
  return { list: out, changed };
}

/**
 * Quick keyword ideas without any AI: the products or services, the user's own short keywords and
 * the subject of the description, then the ways people ask about them ("best …", "… recommendation",
 * "… worth it", "looking for …"); "… <town>" only with an area, "… near me" only when the user's
 * own words are about a local service. Never a keyword already chosen, never twice, and no
 * variants of abbreviations.
 */
export function quickIdeas({ description = '', leads = '', offerings = [], keywords = [], area = '' } = {}, max = 15) {
  const have = new Set(keywords.map(norm));
  const cores = [];
  const addCore = (raw) => { const c = sellerless(raw); const k = norm(c); if (k && k.split(' ').length <= 4 && !isAcronym(c) && !cores.some((x) => norm(x) === k)) cores.push(bare(c).toLowerCase()); };
  csv(offerings).forEach(addCore);
  // the user's own short keywords next, then the description's phrases that add something new
  // ("comfortable running shoes" adds nothing to the keyword "running shoes")
  keywords.map(bare).filter((k) => k.split(' ').length <= 3).forEach(addCore);
  subjectPhrases(description).filter((ph) => !cores.some((c) => ` ${ph} `.includes(` ${norm(c)} `))).forEach(addCore);
  if (!cores.length) phrasesOf(description).forEach(addCore);
  if (!cores.length) phrasesOf(leads).forEach(addCore);
  const town = clean(String(area || '').split(',')[0], 40);
  const local = !town && localWords([description, leads, ...keywords].join('. '));
  // a single word gets the ways of asking only when it says something on its own ("antivirus")
  const askable = cores.filter((c) => c.includes(' ') || c.length >= 6);
  // ways of asking that fit a product, a service or a cause alike
  const ways = [(c) => `best ${c}`, (c) => `${c} recommendation`, (c) => `${c} worth it`, (c) => `looking for ${c}`, (c) => `${c} advice`,
    ...(town ? [(c) => `${c} ${town}`] : local ? [(c) => `${c} near me`] : [])];
  const out = [];
  const push = (k, why) => { const n = norm(k); if (n && !have.has(n) && !out.some((x) => norm(x.keyword) === n)) out.push({ keyword: k, why }); };
  for (const c of cores.slice(0, 4)) push(c, 'the subject itself');
  for (const way of ways) for (const c of askable.slice(0, 2)) { if (out.length >= max) break; push(way(c), 'how people ask about it'); }
  return out.slice(0, max);
}

/** The brief the form leaves for the AI agent when the user asks it for keyword ideas. */
export function ideasBrief({ profile, keywords = [], area = '', platforms = [], requestId }) {
  return {
    requestId,
    instructions: 'Suggest 12 to 15 search keywords for finding people on social media and Q&A sites who could become leads for what is promoted below. '
      + 'Think about the words those people actually type: their questions, problems, needs and comparisons, the names of the thing in everyday language, '
      + 'and nearby subjects where the same people gather. Keep each keyword short (one to four words) so platform search finds posts; no hashtags, no quotes. '
      + 'Leave out the keywords already chosen and brand names the user does not sell; add "near me" or a town only when an area is given or what is promoted is a local service. Add one line for each on why it finds good leads. '
      + `Save this JSON to leadfinder/keyword-ideas.json, keeping "requestId": {"requestId": "${requestId}", "ideas": [{"keyword": "...", "why": "..."}]}. `
      + 'The form is waiting for the file and shows the ideas as soon as it is saved.',
    promoting: profile.description, name: profile.name || null, goodLeads: profile.leads || null, productsOrServices: profile.offerings,
    keywordsChosen: keywords, area: area || null, platforms,
  };
}

/**
 * Reads the AI agent's keyword ideas: [{keyword, why}] (bad rows left out), or null when there is no
 * usable file (or it answers another request, or is older than `since` and carries no request id).
 */
export function readIdeas(file = IDEAS_FILE(), { requestId = null, since = 0 } = {}) {
  const got = readAgentFile(file, { requestId, since });
  if (!got) return null;
  const { data } = got;
  const rows = Array.isArray(data) ? data : Array.isArray(data?.ideas) ? data.ideas : null;
  if (!rows) return null;
  const seen = new Set();
  return rows.map((r) => (typeof r === 'string' ? { keyword: r } : r || {}))
    .map((r) => ({ keyword: clean(bare(r.keyword), LIMITS.keyword), why: clean(r.why, 200) }))
    .filter((r) => r.keyword && !seen.has(r.keyword.toLowerCase()) && seen.add(r.keyword.toLowerCase()))
    .slice(0, 30);
}
