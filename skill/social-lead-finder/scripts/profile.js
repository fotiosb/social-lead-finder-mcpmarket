// social-lead-finder / profile.js
// What the user promotes (any product, service, brand or cause) and the leads they want: read
// from and saved to leadfinder/config.json, shown and edited on the search form, and used for the
// on-topic check, the AI agent's lead check, the drafts and the keyword ideas.
// Keyword ideas come from the user's own AI agent (the form asks it through a brief file) and,
// at once and without any AI, from a few rules over the description and the keywords.
// Local files only: no network calls.
import fs from 'node:fs';
import path from 'node:path';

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

/**
 * Quick keyword ideas without any AI: the subject phrases in the description and the products or
 * services, then the ways people ask about them ("best …", "… recommendation", "where to buy …",
 * "… worth it", "… near me" or "… <your town>"). Leaves out keywords already chosen.
 */
export function quickIdeas({ description = '', leads = '', offerings = [], keywords = [], area = '' } = {}, max = 15) {
  const have = new Set(keywords.map(norm));
  const cores = [];
  const addCore = (c) => { const k = norm(c); if (k && k.split(' ').length <= 4 && !cores.some((x) => norm(x) === k)) cores.push(bare(c).toLowerCase()); };
  csv(offerings).forEach(addCore);
  // the user's own short keywords next, then the description's phrases that add something new
  // ("comfortable running shoes" adds nothing to the keyword "running shoes")
  keywords.map(bare).filter((k) => k.split(' ').length <= 3).forEach(addCore);
  // the subject is what comes before "for …", "with …", "to …" (who it is for and how it is sold come after)
  const subject = String(description || '').split(/[.!?\n]+/).map((s) => s.split(/\b(?:for|with|to|who|that|which|so|in|at|by|from|across|via)\b/i)[0]).join('. ');
  phrasesOf(subject).filter((ph) => !cores.some((c) => ` ${ph} `.includes(` ${norm(c)} `))).forEach(addCore);
  if (!cores.length) phrasesOf(description).forEach(addCore);
  if (!cores.length) phrasesOf(leads).forEach(addCore);
  const town = clean(String(area || '').split(',')[0], 40);
  // ways of asking that fit a product, a service or a cause alike
  const ways = [(c) => `best ${c}`, (c) => `${c} recommendation`, (c) => `${c} worth it`, (c) => (town ? `${c} ${town}` : `${c} near me`),
    (c) => `${c} advice`, (c) => `${c} for beginners`, (c) => `looking for ${c}`, (c) => `${c} vs`];
  const out = [];
  const push = (k, why) => { const n = norm(k); if (n && !have.has(n) && !out.some((x) => norm(x.keyword) === n)) out.push({ keyword: k, why }); };
  for (const c of cores.slice(0, 4)) push(c, 'the subject itself');
  for (const way of ways) for (const c of cores.slice(0, 2)) { if (out.length >= max) break; push(way(c), 'how people ask about it'); }
  return out.slice(0, max);
}

/** The brief the form leaves for the AI agent when the user asks it for keyword ideas. */
export function ideasBrief({ profile, keywords = [], area = '', platforms = [], requestId }) {
  return {
    requestId,
    instructions: 'Suggest 12 to 15 search keywords for finding people on social media and Q&A sites who could become leads for what is promoted below. '
      + 'Think about the words those people actually type: their questions, problems, needs and comparisons, the names of the thing in everyday language, '
      + 'and nearby subjects where the same people gather. Keep each keyword short (one to four words) so platform search finds posts; no hashtags, no quotes. '
      + 'Leave out the keywords already chosen and brand names the user does not sell. Add one line for each on why it finds good leads. '
      + `Save this JSON to leadfinder/keyword-ideas.json, keeping "requestId": {"requestId": "${requestId}", "ideas": [{"keyword": "...", "why": "..."}]}. `
      + 'The form is waiting for the file and shows the ideas as soon as it is saved.',
    promoting: profile.description, name: profile.name || null, goodLeads: profile.leads || null, productsOrServices: profile.offerings,
    keywordsChosen: keywords, area: area || null, platforms,
  };
}

/** Reads the AI agent's keyword ideas: [{keyword, why}] (bad rows left out), or null when there is no usable file. */
export function readIdeas(file = IDEAS_FILE(), { requestId = null } = {}) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  if (requestId && data?.requestId && data.requestId !== requestId) return null;
  const rows = Array.isArray(data) ? data : Array.isArray(data?.ideas) ? data.ideas : null;
  if (!rows) return null;
  const seen = new Set();
  return rows.map((r) => (typeof r === 'string' ? { keyword: r } : r || {}))
    .map((r) => ({ keyword: clean(bare(r.keyword), LIMITS.keyword), why: clean(r.why, 200) }))
    .filter((r) => r.keyword && !seen.has(r.keyword.toLowerCase()) && seen.add(r.keyword.toLowerCase()))
    .slice(0, 30);
}
