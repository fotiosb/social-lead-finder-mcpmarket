#!/usr/bin/env node
// social-lead-finder / llama-coach.js
// Better questions for the local Llama, made on this computer, with no other AI involved:
//   - a field brief: Llama describes the field of what is promoted once (kinds of product,
//     rivals, problems it solves), kept per profile, so every check knows what counts as on-topic;
//   - retrieval (RAG) from this user's own decisions: posts the AI agent kept or dropped when it
//     ran the check, posts the user brought back or answered. The ones most like the posts being
//     judged go into the question as examples (BM25 word match: no extra model to download);
//   - retrieval from a built-in library of judged posts from many kinds of business (llama-cases.js):
//     the cases most like each post (its words and its kind: a question, a price, an advert, people
//     of the trade, news...) and most like what is promoted, with every kind of answer shown;
//   - a 0-3 fit score with a short reason first, and a second look before anything is dropped
//     (local-agent.js);
//   - replies the user actually posted, as voice examples for new drafts (draft.js).
// Llama's own verdicts are never learnt from: only the AI agent's and the user's.
// Files: leadfinder/llama-memory.json (decisions and posted replies), leadfinder/llama-brief.json.
//
//   node scripts/llama-coach.js status                    what it has learnt
//   node scripts/llama-coach.js eval --file labeled.json [--models a,b] [--plain] [--rag] [--sets a,b] [--verbose]
//       checks labelled posts with each model and prints how many it got right (see evalSets).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseAgentJson } from './agentio.js';
import { LIBRARY } from './llama-cases.js';

const DIR = () => path.resolve('leadfinder');
const MEMORY = 'llama-memory.json';
const BRIEF = 'llama-brief.json';
export const LIMITS = { judged: 600, replies: 120, text: 500, reply: 2000, related: 25 };

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n'); };
const oneLine = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const hash = (t) => crypto.createHash('sha1').update(String(t)).digest('hex').slice(0, 16);
/** One key per post or comment: its link, else its text. */
export const keyOf = ({ url, text }) => hash(url ? String(url).split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase() : oneLine(text, 300).toLowerCase());

// ------------------------------------------------------------------ memory ----
export function loadMemory(dir = DIR()) {
  const m = readJson(path.join(dir, MEMORY), {});
  return { judged: Array.isArray(m.judged) ? m.judged : [], replies: Array.isArray(m.replies) ? m.replies : [] };
}

/**
 * Learns decisions: rows [{url, text, platform, kind: 'post'|'comment', lead: bool, by: 'agent'|'user'}].
 * The user's word beats the AI agent's; the newest are kept (LIMITS.judged).
 */
export function remember(rows, { dir = DIR(), now = new Date().toISOString() } = {}) {
  const ok = (rows || []).filter((r) => r && r.text && typeof r.lead === 'boolean' && ['agent', 'user'].includes(r.by));
  if (!ok.length) return 0;
  const m = loadMemory(dir);
  const byKey = new Map(m.judged.map((j) => [j.key, j]));
  let n = 0;
  for (const r of ok) {
    const key = keyOf(r);
    const old = byKey.get(key);
    if (old && old.by === 'user' && r.by === 'agent') continue;
    byKey.set(key, { key, text: oneLine(r.text, LIMITS.text), platform: r.platform || '', kind: r.kind || 'post', lead: r.lead, by: r.by, at: now });
    n++;
  }
  m.judged = [...byKey.values()].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, LIMITS.judged);
  writeJson(path.join(dir, MEMORY), m);
  return n;
}

/** A reply the user posted (after their own edits): a voice example for later drafts. */
export function rememberReply({ url, post, reply, platform }, { dir = DIR(), now = new Date().toISOString() } = {}) {
  if (!post || !String(reply || '').trim()) return false;
  const m = loadMemory(dir);
  const key = keyOf({ url, text: post });
  m.replies = [{ key, post: oneLine(post, LIMITS.text), reply: String(reply).trim().slice(0, LIMITS.reply), platform: platform || '', at: now },
    ...m.replies.filter((r) => r.key !== key)].slice(0, LIMITS.replies);
  writeJson(path.join(dir, MEMORY), m);
  return true;
}

// --------------------------------------------------------------- retrieval ----
const STOP = new Set(('a an and are as at be been but by can could did do does for from had has have how i if in into is it its just '
  + 'me my no not of on or our so than that the their them then there these they this to too us was we were what when where which '
  + 'who why will with would you your yours about any anyone some get got really very much more most also all one out up').split(' '));
export function tokens(text) {
  return (String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w));
}

/** BM25 scores of `docs` (arrays of tokens) for the query tokens. */
export function bm25(docs, query, { k1 = 1.2, b = 0.75 } = {}) {
  const N = docs.length || 1;
  const avg = docs.reduce((s, d) => s + d.length, 0) / N || 1;
  const df = new Map();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1);
  const q = [...new Set(query)];
  return docs.map((d) => {
    const tf = new Map();
    for (const w of d) tf.set(w, (tf.get(w) || 0) + 1);
    let s = 0;
    for (const w of q) {
      const f = tf.get(w); if (!f) continue;
      const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5));
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.length) / avg)));
    }
    return s;
  });
}

/**
 * The user's own decisions most like `items` (RAG): for each item the best kept and the best
 * dropped ones, then the strongest overall, up to `max` (a long question is slow on a CPU), only
 * when they share enough words (`minScore`). The items themselves are never examples.
 */
export function similarDecisions(memory, items, { perItem = 2, max = 4, minScore = 1.5 } = {}) {
  const judged = memory?.judged || [];
  if (!judged.length || !items.length) return [];
  const skip = new Set(items.map((i) => keyOf(i)));
  const pool = judged.filter((j) => !skip.has(j.key));
  const docs = pool.map((j) => tokens(j.text));
  const best = new Map();
  for (const it of items) {
    const sc = bm25(docs, tokens(it.text)).map((s, i) => ({ s: s * (pool[i].by === 'user' ? 1.3 : 1), i }));
    for (const lead of [true, false]) {
      sc.filter((x) => x.s >= minScore && pool[x.i].lead === lead).sort((a, b) => b.s - a.s).slice(0, perItem)
        .forEach((x) => { if ((best.get(x.i) || 0) < x.s) best.set(x.i, x.s); });
    }
  }
  return [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([i]) => pool[i]);
}

/** Replies the user posted to posts most like this one (voice examples for a draft). */
export function similarReplies(memory, text, max = 2) {
  const reps = memory?.replies || [];
  if (!reps.length) return [];
  const sc = bm25(reps.map((r) => tokens(r.post)), tokens(text));
  return sc.map((s, i) => ({ s, r: reps[i] })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, max).map((x) => x.r);
}

// ---------------------------------------------------------------- prompts ----
/**
 * What kind of post it is, as extra words for retrieval: a question, asking for names, comparing,
 * a price, the writer's own trouble, an advert, people of the trade, a job ad, news, hashtags.
 */
const CUES = [
  ['q', /\?/],
  ['ask', /\b(recommend|recommendations?|recs?|suggest|any(one|body) (know|tried|used)|who (did|do|does|should)|where (do|can|did|should) (i|we|you)|need (a|an|someone)|looking for)\b/i],
  ['choose', /\b(vs\.?|versus|or should|worth (it|the)|better than|compared|which (one|is|should)|best)\b/i],
  ['price', /\b(cost|costs|price|prices|how much|budget|cheap|expensive|quote|quotes|afford)\b|[£$€]\d/i],
  ['trouble', /\b(broke|broken|died|dead|keeps|won'?t|doesn'?t|can'?t|hurts?|pain|problem|issue|drops?|dropping|disconnect\w*|terrible|trash|fails?|leak\w*|help)\b/i],
  ['mine', /\b(i|i'm|im|my|we|we're|our|me)\b/i],
  ['promo', /(link in bio|\bdm (us|me|to)\b|\bbook(ing)? (now|online|via)|bookings? (now )?open|shop now|order (now|today|by)|\d+% off|\bsale\b|free (trial|quote|estimate|delivery|audit)|now (booking|open|taking|available)|call (us|for|to)|in stock|new (stock|collection|arrivals?|feature)|try it free|just (listed|landed|installed)|happy customer)/i],
  ['trade', /^(fellow \w+|[a-z ]*\b(\w+ers|\w+ists|\w+ians|\w+ors|\w+ios|techs|devs|engineers|teachers|cpas)[:,])/i],
  ['job', /\b(hiring|now hiring|apply (via|now|here)|job opening|vacancy)\b/i],
  ['news', /\b(announce[sd]?|reports?|study|figures|record (high|low)|analysts?|official(ly)?|launch(es|ed)?|rolls? out|released|published|watchdog|government)\b/i],
  ['tags', /#\w/],
  ['same', /\b(which|what) (\w+ ){0,2}(is|are) (this|that|these|those|it|they)\b|\bwhere (is|are|did you get|did you buy|can i get) (this|that|these|those|it|one)\b/i],
  ['why', /^\W*(why|how come)\b|\bwhy (do|does|did|is|are|was|were|can|can'?t|would|should)\b/i],
  ['show', /\b(review(ed)?|unboxing|explained|line-?up|ranking|ranked|tested|tier list|comparison|full video|my channel|swipe|transformation|watch (me|us|this)|save this|follow for more|satisfying|of the day|routine)\b/i],
];
export const cues = (text) => CUES.filter(([, re]) => re.test(String(text || ''))).map(([k]) => `_${k}`);
const kindOf = (c) => (c.who === 'customer' ? (c.about === 'this' ? 'customer-this' : 'customer-not') : c.who);
const KINDS = ['customer-this', 'customer-not', 'seller', 'trade', 'other'];

/**
 * Built-in cases most like `items` (RAG over llama-cases.js). A case scores by its words and kind
 * of post (BM25 over both), plus how alike its business is to what is promoted here (0..1). For
 * each item: the closest lead and the closest non-lead; then, for every kind of answer not shown
 * yet, its closest case; up to `max`, closest first.
 */
export function libraryExamples(items, { context = '', brief = null, library = LIBRARY, max = 12, perItem = 2 } = {}) {
  if (!library?.length || !items?.length) return [];
  const docs = library.map((c) => [...tokens(c.text), ...cues(c.text)]);
  const field = [...tokens(context), ...tokens(brief?.field), ...(brief?.related || []).flatMap((t) => tokens(t))];
  const near = bm25(library.map((c) => tokens(c.promoted)), field);
  const top = Math.max(...near, 1);
  const scores = items.map((it) => bm25(docs, [...tokens(it.text), ...cues(it.text)]).map((x, i) => x + near[i] / top));
  const chosen = new Map();
  const add = (i, x) => { if (!chosen.has(i) || chosen.get(i) < x) chosen.set(i, x); };
  const best = (sc, keep, n) => sc.map((x, i) => ({ x, i })).filter(({ i }) => keep(library[i])).sort((p, q) => q.x - p.x).slice(0, n);
  const each = Math.max(1, Math.round(perItem / 2));
  for (const sc of scores) {
    best(sc, (c) => kindOf(c) === 'customer-this', each).forEach(({ x, i }) => add(i, x));
    best(sc, (c) => kindOf(c) !== 'customer-this', each).forEach(({ x, i }) => add(i, x));
  }
  const mean = library.map((_, i) => scores.reduce((t, sc) => t + sc[i], 0) / scores.length);
  for (const k of KINDS) {
    if ([...chosen.keys()].some((i) => kindOf(library[i]) === k)) continue;
    best(mean, (c) => kindOf(c) === k, 1).forEach(({ x, i }) => add(i, x));
  }
  return [...chosen.entries()].sort((p, q) => q[1] - p[1]).slice(0, max).map(([i]) => library[i]);
}

/** For the second look: the closest cases of a customer asking about this kind, and about a nearby kind. */
export function contrastExamples(item, { context = '', brief = null, library = LIBRARY, each = 2 } = {}) {
  const ex = libraryExamples([item], { context, brief, library: library.filter((c) => c.who === 'customer'), max: 40, perItem: 2 * each });
  return [...ex.filter((c) => c.about === 'this').slice(0, each), ...ex.filter((c) => c.about !== 'this').slice(0, each)];
}

const exampleLine = (e) => `- (promoted: ${e.promoted}) "${oneLine(e.text, 200)}" -> who ${e.who}, about ${e.about}: ${e.why}`;

const fieldLine = (brief) => (brief?.field ? `The field: ${brief.field}.${brief.related?.length ? ` Also part of it: ${brief.related.join(', ')}.` : ''}${brief.different?.length ? ` Related but different kinds (about "nearby"): ${brief.different.join(', ')}.` : ''}\n` : '');

export const WHO = `"who" - what the writer is doing:
- "customer": the writer shows they may buy, hire, use or need this kind of product or service themselves: they ask for advice on choosing it, compare options, plan to get it, or have a problem it solves. Asking about another brand or provider still counts: they are choosing.
- "seller": a business, shop, tradesperson or creator showing, advertising or selling their own work, products or services (prices, "call us", "in stock", "visit our page", a day at their work, how they make things), or a job ad.
- "trade": people who work in this field talking shop with each other (their tools, tips for fellow professionals).
- "other": anything else: news, trivia, records, crime, product launches, jokes, opinions or chat, even as a question, when the writer shows no need of their own; or the same words in another sense.
"about": "this" = the same kind of product or service as what is promoted (any brand), "nearby" = a related but different kind, "other" = something else.`;

/** A lead is a customer about this kind of thing. */
export const isLead = (who, about) => (who === 'customer' && about === 'this');

/**
 * The check, coached: field brief, who/about questions, the user's own decisions and the closest
 * cases from the built-in library (other businesses, judged the same way). `seeds`: fixed cases instead.
 */
export function coachedReviewPrompt(context, items, { brief = null, examples = [], seeds = null } = {}) {
  const own = examples.map((e) => `- "${oneLine(e.text, 220)}" -> ${e.lead ? 'a lead (kept)' : 'not a lead (dropped)'}${e.by === 'user' ? ', the user said so' : ''}`);
  const other = (seeds || libraryExamples(items, { context, brief })).map(exampleLine);
  return `${context}
${fieldLine(brief)}
For each item below, say who wrote it and what it is about, compared with what is promoted above.
${WHO}
"asks": true when the text itself asks a question or asks for something.
${own.length ? `\nEarlier decisions for this user (similar posts; a lead is a customer about this):\n${own.join('\n')}\n` : ''}
Examples from other businesses, judged the same way:
${other.join('\n')}

Items:
${items.map((i) => `[${i.id}] ${i.where}: ${oneLine(i.text, 400)}${i.post ? `\n    (a comment under this post: ${oneLine(i.post, 160)})` : ''}`).join('\n')}

Answer with JSON only, one entry for each of ${items.map((i) => i.id).join(', ')}, in this form (no answer is filled in for you):
{"items": [{"id": "...", "who": "...", "about": "...", "asks": "..."}]}`;
}

/**
 * The second look, alone, at a customer whose post seemed to be about something nearby or other:
 * kept when it is the same kind of product or service after all (a rival brand, a problem it solves).
 * (A choice between the brief's different kinds and what is promoted was tried: it kept more posts
 * of kinds the brief had not listed.)
 */
export function secondLookPrompt(context, item, { brief = null, seeds = null } = {}) {
  const ex = (seeds || contrastExamples(item, { context, brief })).map((e) => `- (promoted: ${e.promoted}) "${oneLine(e.text, 200)}" -> ${e.about === 'this' ? 'the same kind' : 'a different kind'}: ${e.why}`);
  return `${context}
${fieldLine(brief)}${ex.length ? `Examples from other businesses:\n${ex.join('\n')}\n` : ''}
A ${item.where}: """${oneLine(item.text, 600)}"""${item.post ? `\n(It is a comment under this post: """${oneLine(item.post, 200)}""")` : ''}

Is the writer asking about, choosing, or needing the same kind of product or service as what is promoted (any brand or provider counts), or do they have a problem it solves? Answer false when it is a different kind of product or service.
Answer with JSON only: {"same": true}`;
}

const toBool = (v) => (v === true || /^(true|yes|y|1)$/i.test(String(v ?? '').trim()) ? true
  : v === false || /^(false|no|n|0)$/i.test(String(v ?? '').trim()) ? false : null);
const pickOf = (v, allowed) => { const t = String(v ?? '').toLowerCase().trim().replace(/^["']|["']$/g, ''); return allowed.includes(t) ? t : null; };
/**
 * The verdicts: Map id -> {lead: true|false|null, who, about, asks, look}. `look`: a customer the
 * first answer put outside this field, who gets the second look. A plain "lead": true/false
 * answer is read too; anything else is unclear (lead null).
 */
export function readCoached(text, ids) {
  const data = parseAgentJson(text);
  const rows = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
  const out = new Map();
  for (const r of rows) {
    const id = String(r?.id ?? '').replace(/[[\]\s]/g, '');
    if (!ids.includes(id) || out.has(id)) continue;
    const who = pickOf(r.who, ['customer', 'seller', 'trade', 'other']);
    const about = pickOf(r.about, ['this', 'nearby', 'other']);
    let lead = who && about ? isLead(who, about) : null;
    if (lead === null) lead = toBool(r.lead);
    out.set(id, { lead, who, about, asks: toBool(r.asks), look: who === 'customer' && about !== null && about !== 'this' });
  }
  return out;
}
export const readSecondLook = (text) => toBool(parseAgentJson(text)?.same);

/** A post that asks a question itself (a "?"): never marked as not asking. */
export const isQuestion = (text) => /\?/.test(String(text || ''));

// ------------------------------------------------------------- field brief ----
/**
 * Llama's description of the field of what is promoted ({field, related[]}), made once per
 * profile and model and kept in leadfinder/llama-brief.json. null when it gives nothing usable.
 */
export async function fieldBrief(s, context, { ask, dir = DIR(), cache = true } = {}) {
  const key = hash(`${s.llm?.model}\n${context}`);
  const file = path.join(dir, BRIEF);
  const old = cache ? readJson(file, null) : null;
  if (old?.key === key) return old.field ? old : null;
  let brief = null;
  try {
    const text = await ask(s, [{ role: 'system', content: 'You describe fields of business briefly. Answer only with JSON.' }, { role: 'user', content: `${context}

Describe the field of what is promoted above, to help decide which social media posts are about it.
Answer with JSON only:
{"field": "2 to 6 words", "related": ["15 to 25 short terms people use: kinds of product or service, well-known brands and rivals, problems it solves, everyday words"], "different": ["5 to 10 related but different kinds of product or service that people may confuse with it, which it does not offer"]}` }], { temperature: 0.2, maxTokens: 550, json: true });
    const d = parseAgentJson(text) || {};
    const field = oneLine(d.field, 80);
    const related = [...new Set((Array.isArray(d.related) ? d.related : []).map((t) => oneLine(t, 40)).filter((t) => t && t.split(' ').length <= 5))].slice(0, LIMITS.related);
    const rel = new Set(related.map((t) => t.toLowerCase()));
    const different = [...new Set((Array.isArray(d.different) ? d.different : []).map((t) => oneLine(t, 40)).filter((t) => t && t.split(' ').length <= 5 && !rel.has(t.toLowerCase())))].slice(0, 10);
    if (field) brief = { field, related, ...(different.length ? { different } : {}) };
  } catch { /* no brief this time: the check works without it */ }
  if (cache && brief) writeJson(file, { key, ...brief, at: new Date().toISOString() });
  return brief;
}

// -------------------------------------------------------------------- CLI ----
/**
 * Labelled sets [{name, profile: {business, offerings, leadProfile}, items: [{text, platform, lead}]}]
 * checked with each model: right answers, leads kept (recall), drops right, time. `rag`: each
 * set's other items act as the user's earlier decisions (never the item itself).
 */
export async function evalSets(sets, { models, plain = false, rag = false, verbose = false, log = console.log, deps = {} } = {}) {
  const { loadSettings, chat } = deps.draft || await import('./draft.js');
  const { llamaReview, llamaReady } = deps.agent || await import('./local-agent.js');
  const { reviewContext } = deps.profile || await import('./profile.js');
  const results = [];
  for (const model of models) {
    const s = loadSettings({ model });
    // the server is started when needed; a model that can't be reached gets no score (all kept)
    const st = llamaReady ? await llamaReady(s) : { ok: true };
    if (!st.ok) { log?.(`${model}: not scored: ${st.reason || 'Llama cannot be reached'}`); results.push({ model, error: st.reason || 'unreachable' }); continue; }
    let unanswered = 0;
    const look = { keptLead: 0, keptNot: 0, droppedLead: 0, droppedNot: 0 };
    let right = 0; let total = 0; let leads = 0; let leadsKept = 0; let nots = 0; let notsDropped = 0;
    const t0 = Date.now();
    for (const set of sets) {
      const posts = set.items.map((it, i) => ({ ...it, id: `p${i + 1}`, platform: it.platform || 'quora' }));
      const memory = rag ? { judged: posts.map((p) => ({ key: keyOf(p), text: p.text, lead: p.lead, by: 'agent' })), replies: [] } : { judged: [], replies: [] };
      const details = {};
      const r = await llamaReview(s, { context: reviewContext({ ...set.profile }), posts }, { ask: chat, log: null, plain, memory, briefCache: false, details });
      if (verbose && details._brief) log?.(`    field brief: ${details._brief.field}; ${(details._brief.related || []).join(', ')}${details._brief.different?.length ? ` | different: ${details._brief.different.join(', ')}` : ''}`);
      const dropped = new Set(r.drop);
      unanswered += r.unclear || 0;
      let ok = 0;
      for (const p of posts) {
        const kept = !dropped.has(p.id);
        const sec = details[p.id]?.second;
        if (sec) look[`${sec}${p.lead ? 'Lead' : 'Not'}`]++;
        if (kept === p.lead) ok++;
        else if (verbose) { const d = details[p.id] || {}; log?.(`    wrong: ${p.lead ? 'a lead, dropped' : 'not a lead, kept'} [${d.who || '?'}/${d.about || '?'}${d.second ? `, 2nd look ${d.second}` : ''}] ${oneLine(p.text, 110)}`); }
        if (p.lead) { leads++; if (kept) leadsKept++; } else { nots++; if (!kept) notsDropped++; }
      }
      right += ok; total += posts.length;
      log?.(`  ${model}${plain ? ' (plain)' : ''}${rag ? ' (rag)' : ''} ${set.name}: ${ok}/${posts.length} right`);
    }
    const looked = look.keptLead + look.keptNot + look.droppedLead + look.droppedNot;
    const withoutLook = { right: right + look.keptNot - look.keptLead, leadsKept: (leadsKept - look.keptLead) / (leads || 1) };
    const row = { model, plain, rag, right, total, unanswered, look, withoutLook, accuracy: right / (total || 1), leadsKept: leadsKept / (leads || 1), notLeadsDropped: notsDropped / (nots || 1), seconds: Math.round((Date.now() - t0) / 1000) };
    results.push(row);
    log?.(`${model}${plain ? ' (plain)' : ''}${rag ? ' (rag)' : ''}: ${right}/${total} right (${Math.round(row.accuracy * 100)}%); leads kept ${Math.round(row.leadsKept * 100)}%; non-leads dropped ${Math.round(row.notLeadsDropped * 100)}%; ${row.seconds} s${unanswered ? `; ${unanswered} with no clear answer (kept)` : ''}`);
    if (looked) log?.(`  second look: ${looked} posts; kept ${look.keptLead} leads and ${look.keptNot} others, dropped ${look.droppedLead} leads and ${look.droppedNot} others. Without it: ${withoutLook.right}/${total} right (${Math.round(withoutLook.right / (total || 1) * 100)}%), leads kept ${Math.round(withoutLook.leadsKept * 100)}%`);
  }
  return results;
}

function args(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { const n = argv[i + 1]; if (n === undefined || n.startsWith('--')) o[a.slice(2)] = true; else { o[a.slice(2)] = n; i++; } } else o._.push(a);
  }
  return o;
}

async function main() {
  const o = args(process.argv.slice(2));
  const cmd = o._[0] || 'status';
  if (cmd === 'status') {
    const m = loadMemory();
    const n = (f) => m.judged.filter(f).length;
    console.log(`Llama has learnt from ${m.judged.length} decisions (${n((j) => j.lead)} kept, ${n((j) => !j.lead)} dropped; ${n((j) => j.by === 'user')} by the user, ${n((j) => j.by === 'agent')} by the AI agent) and ${m.replies.length} posted replies.`);
    const b = readJson(path.join(DIR(), BRIEF), null);
    console.log(b?.field ? `Field brief: ${b.field}; ${b.related?.length || 0} related terms.` : 'No field brief yet (made at the first check).');
    return;
  }
  if (cmd === 'eval') {
    if (typeof o.file !== 'string') throw new Error('eval needs --file labeled.json');
    const sets = readJson(path.resolve(o.file), null);
    if (!Array.isArray(sets)) throw new Error(`${o.file}: expected a list of {name, profile, items}`);
    const { loadSettings } = await import('./draft.js');
    const models = typeof o.models === 'string' ? o.models.split(',').map((m) => m.trim()).filter(Boolean) : [loadSettings().llm.model];
    const only = typeof o.sets === 'string' ? o.sets.split(',') : null;
    await evalSets(only ? sets.filter((x) => only.includes(x.name)) : sets, { models, plain: !!o.plain, rag: !!o.rag, verbose: !!o.verbose });
    return;
  }
  throw new Error('Commands: status, eval --file labeled.json [--models a,b] [--plain] [--rag]');
}

const isMain = !!process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();
if (isMain) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
