// social-lead-finder / local-agent.js
// "--agent llama": a free Llama model on the user's own computer does the AI agent's judgement
// steps, inside the search script itself, instead of an AI agent reading the script's output:
//   - checks every post and comment lead against what the user promotes (keeps or drops it, and
//     whether the post itself asks for something),
//   - suggests keyword ideas on the form,
//   - adds and reorders keywords between the rounds of a lead goal.
// It has no web search, so the Facebook group finder uses Facebook's own group search only.
// Each question is small and asks for JSON; answers it can't read keep the item (the user judges
// it on the pages). The model runs on this computer or the local network only (draft.js localOnly).
import { loadSettings, chat, check } from './draft.js';
import { parseAgentJson } from './agentio.js';
import { startInstalled, adoptServer } from './llama-setup.js';
import { loadMemory, similarDecisions, coachedReviewPrompt, readCoached, isQuestion, fieldBrief } from './llama-coach.js';

/** Items per question: small models judge a few at a time far better than a long list. */
export const BATCH = 8;
/** Coached questions are longer (a reason per item): fewer items each. */
export const COACHED_BATCH = 5;
const clip = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const toBool = (v) => (v === true || /^(true|yes|y|1)$/i.test(String(v ?? '').trim()) ? true
  : v === false || /^(false|no|n|0)$/i.test(String(v ?? '').trim()) ? false : null);
const kw = (k) => String(k ?? '').replace(/["“”#]/g, '').replace(/\s+/g, ' ').trim();

export const SYSTEM = 'You help a business owner find people online who could become their customers, clients or supporters. '
  + 'You judge short social media posts and comments, and suggest search keywords. Answer only with JSON, with no other text.';

/** The Llama settings (draft.js: llm.baseUrl, llm.model; Ollama on this computer by default). */
export const llamaSettings = (opts = {}) => loadSettings(opts);
/** {ok, reason} for the model at llm.baseUrl; an installed Ollama that is not running is started first. */
export async function llamaReady(s, { start = startInstalled, adopt = adoptServer, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let st = await check(s);
  if (st.ok || !/cannot reach/.test(st.reason || '')) {
    if (await adopt() || seenUp.has(s.llm?.baseUrl)) { seenUp.add(s.llm?.baseUrl); return st; } // left by an ended run: stopped when this one ends
    // a server this run can't take over: the user's own, or one a run that just ended is stopping
    // (it stops it without waiting): looked at again once, and started when it has gone
    await wait(2000);
    st = await check(s);
    if (st.ok || !/cannot reach/.test(st.reason || '')) { seenUp.add(s.llm?.baseUrl); return st; }
  }
  return (await start(s)) ? check(s) : st;
}
const seenUp = new Set(); // servers this process has found up and staying up
/** A question that failed because the server is gone (stopped by a run that just ended, or closed). */
const serverGone = (e) => /ECONNREFUSED|ECONNRESET|fetch failed|cannot reach/i.test(`${e?.cause?.code || ''} ${e?.message || ''}`);

// --------------------------------------------------------------- the check ----
export function reviewPrompt(context, items) {
  return `${context}

For each item below decide:
- "lead": true when this person could become a lead for what is promoted above: they ask about it, look for it, need it, compare options, have the problem it solves, or show interest in it. false when the item is off-topic, uses the words in another sense, is someone selling or advertising their own thing, is spam, or is news that nobody asks about.
- "asks": true when the text itself asks for something (a price, a recommendation, where to get it, how it works, who can help).

Items:
${items.map((i) => `[${i.id}] ${i.where}: ${clip(i.text, 400)}${i.post ? `\n    (a comment under this post: ${clip(i.post, 160)})` : ''}`).join('\n')}

Answer with JSON only, one entry for each of ${items.map((i) => i.id).join(', ')}, in this form (no answer is filled in for you):
{"items": [{"id": "...", "lead": "...", "asks": "..."}]}`;
}

/** The model's verdicts: Map id -> {lead, asks} (true, false or null when unclear), for known ids only. */
export function readReview(text, ids) {
  const data = parseAgentJson(text);
  const rows = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : [];
  const out = new Map();
  for (const r of rows) {
    const id = String(r?.id ?? '').replace(/[[\]\s]/g, '');
    if (ids.includes(id) && !out.has(id)) out.set(id, { lead: toBool(r.lead), asks: toBool(r.asks) });
  }
  return out;
}

/**
 * Checks posts and comment leads in small batches. Returns the `report` options: {drop, asking,
 * notAsking} (ids), and how many got no clear answer (those are kept: the user judges them).
 * Coached (llama-coach.js): the field brief, the user's own similar decisions and other fields'
 * examples go into each question; Llama says who wrote each item (customer, seller, trade, other)
 * and what it is about (this kind of thing, a nearby kind, other). A lead is a customer about this.
 * (A second look at customers about something else was tried: on 276 tuning posts it saved 1 lead
 * and wrongly kept 27 others.) A post with a "?" is never marked as not asking.
 * `plain`: the first, uncoached question (yes/no per item), kept for comparisons (llama-coach.js eval).
 */
export async function llamaReview(s, { context, posts = [], leads = [], postsById = {} }, { ask = chat, log = console.log, plain = false, memory = null, dir, briefCache = true, details = null, ready = llamaReady } = {}) {
  const items = [
    ...posts.map((p) => ({ id: p.id, where: `${p.platform} post`, text: p.text, url: p.url, isPost: true, had: !!p.asks })),
    ...leads.map((l) => ({ id: l.id, where: `${l.platform} comment`, text: l.text, url: l.url, post: postsById[l.postId]?.text })),
  ];
  const drop = []; const sellers = []; const asking = []; const notAsking = []; let unclear = 0;
  if (!items.length) return { drop, sellers, asking, notAsking, unclear };
  // a seller's post whose comments hold leads: the post goes, the leads stay
  const withLeads = new Set(leads.map((l) => l.postId));
  const size = plain ? BATCH : COACHED_BATCH;
  const brief = plain ? null : await fieldBrief(s, context, { ask, dir, cache: briefCache });
  const mem = plain ? null : memory || loadMemory(dir);
  if (details) details._brief = brief;
  for (let i = 0; i < items.length; i += size) {
    const batch = items.slice(i, i + size);
    const ids = batch.map((b) => b.id);
    const got = new Map();
    const prompt = plain ? reviewPrompt(context, batch) : coachedReviewPrompt(context, batch, { brief, examples: similarDecisions(mem, batch) });
    for (let attempt = 0; attempt < 2 && [...got.values()].filter((v) => v.lead !== null).length < batch.length; attempt++) {
      let text = '';
      try {
        text = await ask(s, [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }], { temperature: plain ? 0.1 : 0, maxTokens: plain ? 80 + 40 * batch.length : 80 + 45 * batch.length, json: !plain });
      } catch (e) {
        log?.(`  Llama did not answer (${e.message.split('\n')[0]})${attempt ? '' : '; asking again'}`);
        if (!attempt && serverGone(e)) { seenUp.delete(s.llm?.baseUrl); await ready(s).catch(() => {}); } // started again first
        continue;
      }
      for (const [k, v] of plain ? readReview(text, ids) : readCoached(text, ids)) if (!got.has(k) || got.get(k).lead === null) got.set(k, v);
    }
    for (const it of batch) {
      const r = got.get(it.id);
      if (details) details[it.id] = { lead: r?.lead ?? null, who: r?.who || '', about: r?.about || '' };
      if (!r || r.lead === null) { unclear++; continue; } // no clear answer: kept, the user judges it on the pages
      if (r.lead === false) { (it.isPost && r.who === 'seller' && withLeads.has(it.id) ? sellers : drop).push(it.id); continue; }
      const q = !plain && isQuestion(it.text);
      if (it.isPost && (r.asks === true || q) && !it.had) asking.push(it.id);
      if (it.isPost && r.asks === false && !q && it.had) notAsking.push(it.id);
    }
    log?.(`  Llama checked ${Math.min(i + size, items.length)} of ${items.length}`);
  }
  return { drop, sellers, asking, notAsking, unclear };
}

// ------------------------------------------------------------ the keywords ----
export function keywordPrompt({ context, report = [], keywords = [], kept = 0, target = 0, local = false, area = '', brief = null, leadTexts = [] }) {
  return `${context}
${brief?.field ? `The field: ${brief.field}.${brief.related?.length ? ` Words of this field: ${brief.related.join(', ')}.` : ''}
` : ''}${leadTexts.length ? `Posts by possible leads found so far (their own words: new keywords should sound like these):
${leadTexts.slice(0, 6).map((t) => `- "${clip(t, 160)}"`).join('\n')}
` : ''}
A search for posts by people who could become leads is running, keyword after keyword, on social media and Q&A sites. So far ${kept} of the ${target} leads wanted were found. What each keyword found (new posts per platform):
${report.join('\n') || '  (nothing yet)'}

Suggest better keywords so the next round finds more people who could become leads:
- "add": 5 to 10 NEW keywords, 1 to 4 words each, the words those people actually type: their questions, problems, needs, comparisons, and everyday names of the thing. Not any keyword listed above. No hashtags, no brand names that are not sold.${local ? (area ? ` You may add the place "${area}" to some.` : ' You may add "near me" to some.') : ' Do not add "near me" or any place.'}
- "first": up to 3 keywords (from the list above or your new ones) that look most promising, to search first.
- "drop": keywords from the list above that cannot find leads (they found nothing or only posts about something else). Leave this empty when unsure.

Answer with JSON only, like this:
{"add": ["...", "..."], "first": ["..."], "drop": []}`;
}

/** The model's keyword changes, cleaned: no repeats, no "near me" unless local, the user's own keywords never dropped. */
export function readKeywordStep(text, { keywords = [], userKeywords = [], local = false } = {}) {
  const data = parseAgentJson(text) || {};
  const arr = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map(kw)
    .filter((k) => k && k.length <= 60 && k.split(' ').length <= 5);
  const low = (k) => k.toLowerCase();
  const have = new Set(keywords.map((k) => low(kw(k))));
  const add = [];
  for (const k of arr(data.add)) {
    if (have.has(low(k)) || add.some((a) => low(a) === low(k))) continue;
    if (!local && /\b(near me|nearby)\b/i.test(k)) continue;
    add.push(k);
  }
  const added = new Set(add.slice(0, 10).map(low));
  const first = arr(data.first).filter((k) => have.has(low(k)) || added.has(low(k))).slice(0, 3);
  const mine = new Set(userKeywords.map((k) => low(kw(k))));
  const drop = arr(data.drop).filter((k) => have.has(low(k)) && !mine.has(low(k)));
  return { add: add.slice(0, 10), first, drop };
}

export async function llamaKeywordStep(s, args, { ask = chat, dir } = {}) {
  const brief = args.brief === undefined ? await fieldBrief(s, args.context, { ask, dir }) : args.brief;
  const text = await ask(s, [{ role: 'system', content: SYSTEM }, { role: 'user', content: keywordPrompt({ ...args, brief }) }], { temperature: 0.4, maxTokens: 500, json: true });
  return readKeywordStep(text, args);
}

// ------------------------------------------------------- keyword ideas ----
/** The form's "Ask my AI agent for keyword ideas", answered by the local model from the same brief. */
export async function llamaIdeas(s, brief, { ask = chat } = {}) {
  const prompt = `What is promoted: ${brief.promoting}${brief.productsOrServices?.length ? `\nProducts or services: ${brief.productsOrServices.join('; ')}` : ''}`
    + `${brief.goodLeads ? `\nGood leads: ${brief.goodLeads}` : ''}${brief.area ? `\nArea: ${brief.area}` : ''}`
    + `\nKeywords already chosen: ${(brief.keywordsChosen || []).join(', ') || 'none'}`
    + `\n\nSuggest 12 to 15 search keywords for finding people on social media and Q&A sites who could become leads for this. Use the words those people actually type: questions, problems, needs, comparisons, everyday names of the thing, and nearby subjects where the same people gather. 1 to 4 words each; no hashtags; not the keywords already chosen.${brief.area ? '' : ' No "near me" and no places.'}`
    + '\n\nAnswer with JSON only, like this:\n{"ideas": [{"keyword": "...", "why": "one short line"}]}';
  const text = await ask(s, [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }], { temperature: 0.5, maxTokens: 900 });
  const data = parseAgentJson(text);
  const rows = Array.isArray(data) ? data : Array.isArray(data?.ideas) ? data.ideas : [];
  const chosen = new Set((brief.keywordsChosen || []).map((k) => kw(k).toLowerCase()));
  const seen = new Set();
  return rows.map((r) => (typeof r === 'string' ? { keyword: r } : r || {}))
    .map((r) => ({ keyword: kw(r.keyword).slice(0, 80), why: String(r.why || '').trim().slice(0, 200) }))
    .filter((r) => r.keyword && r.keyword.split(' ').length <= 5 && !chosen.has(r.keyword.toLowerCase())
      && (brief.area || !/\b(near me|nearby)\b/i.test(r.keyword)) && !seen.has(r.keyword.toLowerCase()) && seen.add(r.keyword.toLowerCase()))
    .slice(0, 15);
}
