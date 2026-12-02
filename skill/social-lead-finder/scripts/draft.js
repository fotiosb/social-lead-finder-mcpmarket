#!/usr/bin/env node
// social-lead-finder / draft.js - keyword ideas and reply drafts, written either by
//   - the user's own AI agent (default, "drafting": "agent"): `brief` prints the rules and
//     the questions, the agent writes the drafts, `save` stores them; or
//   - a free local Llama model (optional, "drafting": "llama"): `suggest` and `run` call any
//     OpenAI-compatible local server (Ollama by default; llama.cpp and LM Studio also work),
//     so drafting uses no paid AI at all.
// It never posts anything: drafts go to leadfinder/questions.json for a person to review.
// Network: only the local LLM server in leadfinder/config.json (llm.baseUrl, default
// http://localhost:11434/v1), and only for check/suggest/run. Other hosts are refused
// (localhost and private network addresses only). No API keys.
//
//   node draft.js brief [--top 10] [--ids a,b]       rules + questions for the agent to draft
//   node draft.js save --file drafts.json            store the agent's drafts
//   node draft.js suggest --brief                    keyword/question prompt for the agent
//   node draft.js check [--model m] [--base-url u]   (Llama) test the server and list models
//   node draft.js suggest [--save]                   (Llama) keywords + typical questions
//   node draft.js run [--top 10] [--ids a,b] [--candidates 2] [--model m] [--redo]   (Llama) drafts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMemory, similarReplies } from './llama-coach.js';

const isMain = () => !!process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();
const DIR = path.resolve('leadfinder');
const CONFIG = path.join(DIR, 'config.json');
const QUEUE = path.join(DIR, 'questions.json');

const DEFAULT_REPLY = { tone: 'warm, knowledgeable and non-salesy', candidates: 2, maxWords: 150, language: 'English', mentionBusiness: 'never', disclosure: 'Full disclosure: I work at {name}.', allowLinks: false, examples: [] };
const DEFAULT_LLM = { baseUrl: 'http://localhost:11434/v1', model: 'llama3.1:8b', timeoutSec: 300 };

// Where the reply will appear, and the hard limits there.
export const PLATFORM_NOTES = {
  facebook: 'Facebook group reply: friendly and conversational, like a helpful group member.',
  quora: 'Quora answer: the first sentence answers the question itself (no heading or label), then explain; a little more depth is welcome.',
  reddit: 'Reddit comment: plain, candid and specific. Redditors dislike marketing: no promotion, no sales tone, no sign-off.',
  linkedin: 'LinkedIn comment: professional and concise, practical insight a knowledgeable peer would share.',
  x: 'X (Twitter) reply: at most 270 characters in total, one or two short sentences.',
  instagram: 'Instagram reply under their comment: 1-3 short, friendly sentences.',
  tiktok: 'TikTok reply under their comment: one or two casual sentences, at most 140 characters (TikTok cuts off at 150).',
};
const CHAR_LIMITS = { x: 280, tiktok: 150 };
const PLACE = { facebook: 'a Facebook group', quora: 'Quora', reddit: 'Reddit', linkedin: 'LinkedIn', x: 'X (Twitter)', instagram: 'Instagram', tiktok: 'TikTok' };

export const ANGLES = [
  'Direct and practical: answer the exact question first with clear, specific guidance.',
  'Warm and reassuring: briefly acknowledge their situation, then give guidance and what to look for or ask before deciding.',
  'Short checklist: one intro sentence, then 3-5 short bullet points they can act on.',
];

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n');
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);

export function loadSettings(opts = {}) {
  const cfg = readJson(CONFIG, {});
  const reply = { ...DEFAULT_REPLY, ...(cfg.reply || {}) };
  if (opts.candidates) reply.candidates = Number(opts.candidates);
  const llm = { ...DEFAULT_LLM, ...(cfg.llm || {}) };
  if (typeof opts['base-url'] === 'string') llm.baseUrl = opts['base-url'];
  if (typeof opts.model === 'string') llm.model = opts.model;
  llm.baseUrl = llm.baseUrl.replace(/\/+$/, '');
  return {
    business: cfg.business || {}, offerings: list(cfg.offerings), leadProfile: cfg.leadProfile || '', area: searchArea(cfg),
    subjectMatter: cfg.subjectMatter || '', keywords: list(cfg.keywords), reply, llm, minScore: cfg.minScore ?? 4, drafting: cfg.drafting || 'agent',
  };
}

/**
 * The area of the search, only when the user gave one for it (the form's area field, or --area):
 * with the form, an area saved in an older setup is not used, so a search stays area-agnostic
 * and a reply never claims a place the user did not ask for.
 */
export const searchArea = (cfg = {}) => String((cfg.lastSearch ? cfg.lastSearch.area : cfg.business?.location) || '').trim();

function context(s) {
  const b = s.business || {};
  const area = s.area ?? '';
  return [
    b.description && `What is promoted: ${b.description}`,
    b.name && `Name: ${b.name}`,
    s.offerings?.length && `Products or services: ${s.offerings.join('; ')}`,
    area && `Area: ${area}`,
    s.leadProfile && `Good leads: ${s.leadProfile}`,
    s.subjectMatter && `Subject matter: ${s.subjectMatter}`,
  ].filter(Boolean).join('\n');
}

export function systemPrompt(s, { voice = [] } = {}) {
  const { business, reply } = s;
  const disclosure = (reply.disclosure || '').replace('{name}', business.name || 'a company in this field');
  const mention = reply.mentionBusiness === 'soft' && business.name
    ? `You may mention ${business.name} at most once, only at the end and only if it genuinely helps, and if you do you must include this disclosure: "${disclosure}"`
    : 'Do not mention any business, brand, product or company by name, do not hint at or pitch what is promoted (no "a system being developed by..." or "solutions like ours"), and do not invite people to message you. Just help.';
  return [
    'You draft replies to questions people post in online communities and social networks (Facebook groups, Quora, Reddit, LinkedIn, X, Instagram and TikTok). A person who promotes what is described below reviews every draft and posts it under their own name.',
    context(s) || 'What is promoted: products or services in this field, by someone experienced in it.',
    'Rules:',
    '- Answer the actual question first, accurately and in plain language. Be genuinely useful even if the reader never becomes a customer.',
    `- Tone: ${reply.tone}. Write in ${reply.language}. Keep it under ${reply.maxWords} words.`,
    '- Never invent personal experiences, customer stories, statistics, prices or results.',
    '- Do not state features, prices, ratings or facts about a specific product, brand or company unless the post itself states them: you may be wrong. Say what to look for or check instead.',
    '- The description of what is promoted (above) is about that offer only. Never give its features to another product or brand the post asks about.',
    '- If the topic touches health, medicine, law, money, taxes or safety: give general information only, never diagnose or promise outcomes, mention real risks or caveats, and recommend a qualified professional for their specific situation.',
    `- ${mention}`,
    reply.allowLinks ? '- Include a link only if it is essential.' : '- Do not include links or URLs.',
    '- No hashtags. No emojis unless the original post uses them.',
    '- Follow the platform note in each request: length and style differ by platform.',
    '- Output only the reply text: no preamble, no quotation marks, no sign-off name.',
    ...(list(reply.examples).length ? ['Examples of how they write (match the voice, never copy the content):', ...list(reply.examples).slice(0, 5).map((e) => `- """${String(e).slice(0, 600)}"""`)] : []),
    ...(voice.length ? ['Replies they posted before to similar posts (match the voice and approach, never copy the content):', ...voice.map((v) => `- To "${String(v.post).slice(0, 200)}" they wrote: """${String(v.reply).slice(0, 600)}"""`)] : []),
  ].join('\n');
}

/** Said with a comment left on another seller's post (an advert, a shop's post). */
export const ON_SELLER = "This comment is under another seller's post: that seller and their audience see the reply, and the seller may delete it. Help the person with what they asked, briefly; never criticise the seller or their product.";

export function userPrompt(item, angle) {
  const place = item.platform === 'facebook' && item.group ? `the Facebook group "${item.group}"` : item.platform === 'reddit' && item.group ? `Reddit (${item.group})` : PLACE[item.platform] || 'an online community';
  const by = item.author ? ` by ${item.author}` : '';
  const head = item.kind === 'comment'
    ? `Comment${by} on ${place}, under a post${item.parentAuthor ? ` by @${item.parentAuthor}` : ''}.\nThe post: """${String(item.parentText || '').slice(0, 600)}"""\nThe comment:`
    : `Post on ${place}${by}:`;
  const note = (PLATFORM_NOTES[item.platform] ? `\nPlatform note: ${PLATFORM_NOTES[item.platform]}` : '') + (item.onSeller ? `\nNote: ${ON_SELLER}` : '');
  return `${head}\n"""\n${item.text.slice(0, 3000)}\n"""\n\nWrite one reply.${note}\nApproach: ${String(angle).replace(/^[^:]{1,40}:\s*/, '')}`; // without the angle's name: small models copy it in as a label
}

export function suggestPrompt(s) {
  return [
    'You help someone find people online who could want what they promote (a product, a service, a brand or a cause).',
    context(s),
    s.keywords.length ? `Keywords already used: ${s.keywords.join(', ')}` : '',
    '',
    'Write two lists in this exact format and nothing else:',
    'KEYWORDS:',
    '- (15 short search terms of 1-4 words that potential customers would type or use in posts: problems, needs, product or service names in everyday language, not company jargon)',
    'QUESTIONS:',
    '- (15 realistic questions these people ask in Facebook groups or on Quora before they buy, written in their own words)',
  ].filter((l) => l !== undefined).join('\n');
}

export function parseSuggestions(text) {
  const out = { keywords: [], questions: [] };
  let cur = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (/^\**\s*keywords?\s*\**\s*:?\**$/i.test(line)) { cur = 'keywords'; continue; }
    if (/^\**\s*(typical\s+)?questions?\s*\**\s*:?\**$/i.test(line)) { cur = 'questions'; continue; }
    const m = line.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
    if (!cur || !m) continue;
    const v = m[1].replace(/^["“]|["”]$/g, '').replace(/\*\*/g, '').trim();
    if (!v || v.length > 200) continue;
    if (cur === 'keywords' && v.split(/\s+/).length <= 6) out.keywords.push(v.toLowerCase().replace(/[.,;]+$/, ''));
    if (cur === 'questions') out.questions.push(v);
  }
  out.keywords = [...new Set(out.keywords)];
  out.questions = [...new Set(out.questions)];
  return out;
}

export function cleanReply(s) {
  let t = String(s || '').replace(/<\|[^|>]+\|>/g, '').trim();
  t = t.replace(/^(here(?:'s| is)|sure|certainly|okay|ok)\b[^\n]{0,80}:\s*\n+/i, '');
  t = t.replace(/^(reply|answer|response)\s*:\s*/i, '');
  // labels copied in from the instructions ("Direct answer:", "Approach:"), wherever they appear
  t = t.replace(/(^|[\n.!?]\s*)\**(?:direct answer|approach|angle|platform note)\**\s*:\s*\**\s*(\S)/gi, (m, pre, c) => pre + c.toUpperCase());
  if (/^["“].*["”]$/s.test(t)) t = t.slice(1, -1).trim();
  return t.trim();
}

/** What to ask for when a draft breaks a rule (flagReply): one repair pass fixes them all at once. */
function repairs(flags, s, item) {
  const out = [];
  const limit = CHAR_LIMITS[item.platform];
  if (flags.some((f) => /^(long|too long)/.test(f))) out.push(`Make it shorter: ${limit ? `under ${limit - 10} characters in all` : `under ${s.reply.maxWords} words`}.`);
  if (flags.some((f) => /^mentions the business/.test(f))) {
    out.push(s.reply.mentionBusiness === 'soft' && s.business?.name
      ? `If it names ${s.business.name}, add this disclosure: "${(s.reply.disclosure || '').replace('{name}', s.business.name)}".`
      : `Do not name ${s.business?.name || 'the business'} or recommend it: keep only the useful, neutral advice.`);
  }
  if (flags.includes('contains a link')) out.push('Remove every link and web address.');
  if (flags.includes('mentions AI')) out.push('Do not mention being an AI or a language model.');
  return out;
}

/**
 * One Llama draft: the reply, cleaned and checked; a draft that breaks a rule (too long for its
 * place, names the business when it must not, a link, "as an AI") gets one repair pass, kept when
 * it breaks fewer rules. `voice`: replies the user posted to similar posts (llama-coach.js).
 */
export async function llamaDraft(s, item, angle, { voice = [], ask = chat } = {}) {
  const sys = systemPrompt(s, { voice });
  let text = cleanReply(await ask(s, [{ role: 'system', content: sys }, { role: 'user', content: userPrompt(item, angle) }]));
  let flags = flagReply(text, s, item);
  const fix = repairs(flags, s, item);
  if (text && fix.length) {
    try {
      const better = cleanReply(await ask(s, [{ role: 'system', content: sys }, { role: 'user', content: `Rewrite this reply. ${fix.join(' ')} Keep its meaning and voice. Output only the reply.\n\n"""\n${text}\n"""` }], { temperature: 0.3 }));
      const f2 = flagReply(better, s, item);
      if (better && f2.length < flags.length) { text = better; flags = f2; }
    } catch { /* the first one stays, flagged */ }
  }
  return { text, flags };
}

export function flagReply(text, { business, reply }, item = {}) {
  const flags = [];
  const words = text.split(/\s+/).filter(Boolean).length;
  if (!text) flags.push('empty');
  if (words > reply.maxWords * 1.3) flags.push(`long (${words} words)`);
  const limit = CHAR_LIMITS[item.platform];
  if (limit && text.length > limit) flags.push(`too long for ${PLACE[item.platform]} (${text.length}/${limit} characters)`);
  if (/\b(guarantee[sd]?|100%|risk[- ]free|no risks?|permanent results?|cures?|painless)\b/i.test(text)) flags.push('absolute claim - check wording');
  if (!reply.allowLinks && /https?:\/\/|www\./i.test(text)) flags.push('contains a link');
  if (/\b(as an ai|language model)\b/i.test(text)) flags.push('mentions AI');
  if (business.name && text.toLowerCase().includes(business.name.toLowerCase())) {
    const disc = (reply.disclosure || '').replace('{name}', business.name).toLowerCase().slice(0, 25);
    if (!text.toLowerCase().includes(disc) && !/\b(i work|disclosure|i'm with|i am with)\b/i.test(text)) flags.push('mentions the business without disclosure');
  }
  return flags;
}

// The LLM server must be on this computer or the local network: drafts never go to the internet.
const LOCAL_HOST = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|[a-z0-9-]+\.local)$/i;
export function localOnly(baseUrl) {
  let u;
  try { u = new URL(baseUrl); } catch { throw new Error(`llm.baseUrl is not a valid URL: ${baseUrl}`); }
  if (!/^https?:$/.test(u.protocol) || !LOCAL_HOST.test(u.hostname)) {
    throw new Error(`llm.baseUrl must point to this computer or your local network (e.g. http://localhost:11434/v1), not ${u.host}`);
  }
  return baseUrl;
}

const noJsonMode = new Set(); // servers that refused JSON mode once: asked without it from then on
/** One answer. `json`: the server's JSON mode (Ollama, llama.cpp, LM Studio), so the answer parses. */
export async function chat(s, messages, { temperature = 0.7, maxTokens = 600, json = false } = {}) {
  localOnly(s.llm.baseUrl);
  const useJson = json && !noJsonMode.has(s.llm.baseUrl);
  // a "thinking" model (Qwen3, DeepSeek-R1...) would first write a long hidden reasoning, very
  // slow on a CPU: ask for none (Ollama: reasoning_effort "none"); a server that refuses it is
  // asked again without it, and remembered
  const key = `${s.llm.baseUrl}|${s.llm.model}`;
  const noThink = !thinkOptionRefused.has(key);
  const res = await fetch(`${s.llm.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: s.llm.model, messages, temperature, max_tokens: maxTokens, stream: false, ...(useJson ? { response_format: { type: 'json_object' } } : {}), ...(noThink ? { reasoning_effort: 'none' } : {}) }),
    signal: AbortSignal.timeout(s.llm.timeoutSec * 1000),
  });
  if (!res.ok && res.status >= 400 && res.status < 500 && (noThink || useJson)) {
    // which option it refused: its error names it; otherwise JSON mode first
    const why = await res.text().catch(() => '');
    if (noThink && (/reason|think/i.test(why) || !useJson)) { thinkOptionRefused.add(key); return chat(s, messages, { temperature, maxTokens, json }); }
    noJsonMode.add(s.llm.baseUrl);
    return chat(s, messages, { temperature, maxTokens });
  }
  if (!res.ok) throw new Error(`LLM server returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return String(data.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
}
const thinkOptionRefused = new Set();

export async function check(s) {
  try { localOnly(s.llm.baseUrl); } catch (e) { return { ok: false, ids: [], reason: e.message }; }
  try {
    const res = await fetch(`${s.llm.baseUrl}/models`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let ids = ((await res.json()).data || []).map((m) => m.id);
    const m = s.llm.model;
    if (!ids.length) {
      // an empty list: Ollama with no model yet says so in its own list too (other servers list none)
      const tags = await fetch(`${s.llm.baseUrl.replace(/\/v1$/, '')}/api/tags`, { signal: AbortSignal.timeout(10000) })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (Array.isArray(tags?.models)) {
        ids = tags.models.map((x) => x.name || x.model).filter(Boolean);
        if (!ids.length) return { ok: false, ids, reason: `model "${m}" is not downloaded yet at ${s.llm.baseUrl}` };
      }
    }
    const found = !ids.length || ids.some((id) => id === m || id === `${m}:latest` || `${id}:latest` === m);
    return { ok: found, ids, reason: found ? null : `model "${m}" is not available at ${s.llm.baseUrl}` };
  } catch (e) {
    return { ok: false, ids: [], reason: `cannot reach ${s.llm.baseUrl} (${e.cause?.code || e.message})` };
  }
}

/**
 * Where the local Llama stands, for the reply desk: 'ready', 'no-model' (Ollama runs but the model
 * is not downloaded yet) or 'not-running' (Ollama is not installed or not started).
 */
export async function llamaStatus(s) {
  const st = await check(s);
  if (st.ok) return { status: 'ready', model: s.llm.model };
  if (/cannot reach/.test(st.reason || '')) return { status: 'not-running', model: s.llm.model, reason: st.reason };
  return { status: 'no-model', model: s.llm.model, reason: st.reason };
}

/**
 * Downloads the model through Ollama's own API (only after the user pressed Download). Calls
 * onProgress({status, pct}) as it goes. Needs Ollama itself; it never installs software.
 */
export async function pullModel(s, onProgress = () => {}, { signal } = {}) {
  const base = localOnly(s.llm.baseUrl).replace(/\/v1$/, '');
  const res = await fetch(`${base}/api/pull`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: s.llm.model, stream: true }), signal });
  if (!res.ok || !res.body) throw new Error(`Ollama could not download ${s.llm.model} (HTTP ${res.status}). Is this Ollama, and is it up to date?`);
  // the model comes in parts (one big, a few tiny): the percentage is over all of them and never goes back
  const dec = new TextDecoder(); let buf = ''; const parts = new Map(); let pct = null; let ok = false;
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.error) throw new Error(m.error);
      if (m.status === 'success') ok = true;
      if (m.total) parts.set(m.digest || m.status || '', { total: m.total, completed: m.completed || 0 });
      if (parts.size) {
        let t = 0; let c = 0; for (const p of parts.values()) { t += p.total; c += p.completed; }
        pct = Math.max(pct ?? 0, Math.round((100 * c) / t));
      }
      onProgress({ status: m.status || '', pct });
    }
  }
  if (!ok) throw new Error(`The download of ${s.llm.model} stopped before the end. It goes on from where it stopped next time.`);
  return true;
}

/** One reply's drafts from the local Llama: `n` candidates, one per angle. */
export async function draftWithLlama(s, item, n = s.reply.candidates, { ask = chat, memory = null } = {}) {
  const voice = voiceFor(item, memory);
  const out = [];
  for (let k = 0; k < Math.max(1, Math.min(n, ANGLES.length)); k++) {
    const { text, flags } = await llamaDraft(s, item, ANGLES[k], { voice, ask });
    if (text) out.push({ text, angle: ANGLES[k].split(':')[0], model: s.llm.model, flags });
  }
  return out;
}
/** Up to 2 replies the user posted to posts like this one (never a failure: none then). */
function voiceFor(item, memory) {
  try { return similarReplies(memory || loadMemory(DIR), `${item.text} ${item.parentText || ''}`, 2); } catch { return []; }
}

async function ready(s) {
  const st = await check(s);
  if (st.ok) return true;
  console.error(`LLM not ready: ${st.reason}.`);
  if (st.ids.length) console.error(`Models available there: ${st.ids.join(', ')}`);
  console.error(`Fix: install Ollama (https://ollama.com), run \`ollama pull ${s.llm.model}\`, and keep Ollama running.`);
  console.error('Fallback: run `draft.js brief`, write the drafts yourself, then `draft.js save --file <file>`.');
  process.exitCode = 3;
  return false;
}

function selectItems(queue, s, opts) {
  const ids = opts.ids ? String(opts.ids).split(',').map((x) => x.trim()) : null;
  return queue.items.filter((i) => {
    if (ids) return ids.includes(i.id);
    if (i.score < s.minScore || i.excluded) return false;
    if (['posted', 'skipped', 'off-topic'].includes(i.status)) return false;
    return opts.redo || !(i.drafts && i.drafts.length);
  }).slice(0, ids ? undefined : Number(opts.top || 10));
}

async function suggest(opts) {
  const s = loadSettings(opts);
  if (!context(s)) throw new Error('Describe what is promoted first: the search form asks for it, or setup.js init --description "..." --lead "..." --offerings "a,b".');
  if (opts.brief) {
    return console.log(JSON.stringify({
      instructions: 'Answer this prompt yourself, show both lists to the user, then save the keywords they keep with: node setup.js init --keywords "a,b,c"',
      prompt: suggestPrompt(s),
    }, null, 2));
  }
  if (!(await ready(s))) return;
  console.log(`Asking ${s.llm.model} for keywords and typical questions...`);
  const text = await chat(s, [{ role: 'user', content: suggestPrompt(s) }], { temperature: 0.4, maxTokens: 900 });
  const out = parseSuggestions(text);
  if (!out.keywords.length && !out.questions.length) throw new Error(`Could not read the model's answer:\n${text.slice(0, 800)}`);
  writeJson(path.join(DIR, 'suggestions.json'), { model: s.llm.model, createdAt: new Date().toISOString(), ...out });
  console.log(`\nKeywords (${out.keywords.length}):\n  ${out.keywords.join(', ')}`);
  console.log(`\nQuestions your leads ask (${out.questions.length}):`);
  for (const q of out.questions) console.log(`  - ${q}`);
  if (opts.save) {
    const cfg = readJson(CONFIG, {});
    cfg.keywords = [...new Set([...list(cfg.keywords), ...out.keywords])];
    writeJson(CONFIG, cfg);
    console.log(`\nAdded keywords to ${CONFIG} (now ${cfg.keywords.length}). Remove any that do not fit.`);
  } else console.log('\nRe-run with --save to add these keywords to the config (or copy the ones you like).');
  console.log(`Saved to ${path.join(DIR, 'suggestions.json')}`);
}

async function run(opts) {
  const s = loadSettings(opts);
  const queue = readJson(QUEUE, null);
  if (!queue) throw new Error('No queue yet: run `rank.js ingest` first.');
  if (!(await ready(s))) return;
  const items = selectItems(queue, s, opts);
  if (!items.length) return console.log('Nothing to draft (all relevant questions already have drafts; use --redo or --ids).');
  const n = Math.max(1, Math.min(s.reply.candidates, ANGLES.length));
  console.log(`Drafting ${n} candidate(s) for ${items.length} question(s) with ${s.llm.model} at ${s.llm.baseUrl}`);
  let done = 0;
  for (const item of items) {
    const drafts = [];
    const voice = voiceFor(item);
    for (let k = 0; k < n; k++) {
      const t0 = Date.now();
      try {
        const { text, flags } = await llamaDraft(s, item, ANGLES[k], { voice });
        drafts.push({ text, angle: ANGLES[k].split(':')[0], model: s.llm.model, flags, createdAt: new Date().toISOString() });
        console.log(`  ${item.id} #${k + 1}: ${text.split(/\s+/).length} words in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      } catch (e) {
        console.error(`  ${item.id} #${k + 1}: failed - ${e.message}`);
      }
    }
    if (drafts.length) {
      item.drafts = opts.redo ? drafts : [...(item.drafts || []), ...drafts];
      if (item.status === 'new') item.status = 'drafted';
      done++;
      writeJson(QUEUE, queue);
    }
  }
  console.log(`Done: ${done}/${items.length} question(s) drafted. Next: node review.js --serve`);
}

function brief(opts) {
  const s = loadSettings(opts);
  const queue = readJson(QUEUE, null);
  if (!queue) throw new Error('No queue yet: run `rank.js ingest` first.');
  const items = selectItems(queue, s, opts);
  console.log(JSON.stringify({
    instructions: `Write ${s.reply.candidates} candidate replies per item following "guidelines" and the item's "platformNote", one per angle. For a comment, the reply goes under that comment and "onPost" is the post it was left on. Save them as JSON [{"id": "...", "drafts": ["...", "..."]}] and run: node draft.js save --file <that file>`,
    guidelines: systemPrompt(s),
    angles: ANGLES.slice(0, s.reply.candidates),
    items: items.map((i) => ({ id: i.id, platform: i.platform, kind: i.kind || 'post', platformNote: PLATFORM_NOTES[i.platform] || null, group: i.group, author: i.author, text: i.text,
      ...(i.kind === 'comment' ? { onPost: i.parentText || null, postAuthor: i.parentAuthor || null } : {}) })),
  }, null, 2));
}

function save(opts) {
  if (!opts.file) throw new Error('Use: draft.js save --file drafts.json');
  const s = loadSettings(opts);
  const queue = readJson(QUEUE, null);
  if (!queue) throw new Error('No queue yet.');
  const input = readJson(path.resolve(opts.file), null);
  if (!Array.isArray(input)) throw new Error(`${opts.file} must be a JSON array of {id, drafts:[...]}`);
  const model = typeof opts.model === 'string' ? opts.model : 'host-agent';
  let n = 0;
  for (const row of input) {
    const item = queue.items.find((i) => i.id === row.id);
    if (!item) { console.warn(`! unknown id ${row.id}`); continue; }
    const texts = (row.drafts || []).map((d) => (typeof d === 'string' ? d : d.text)).map(cleanReply).filter(Boolean);
    item.drafts = [...(item.drafts || []), ...texts.map((text, k) => ({ text, angle: (ANGLES[k] || 'Alternative').split(':')[0], model, flags: flagReply(text, s, item), createdAt: new Date().toISOString() }))];
    if (item.status === 'new' && texts.length) item.status = 'drafted';
    n++;
  }
  writeJson(QUEUE, queue);
  console.log(`Saved drafts for ${n} question(s).`);
}

function parseArgs(argv) {
  const pos = []; const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) opts[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    else pos.push(a);
  }
  return { pos, opts };
}

async function main() {
  const { pos, opts } = parseArgs(process.argv.slice(2));
  const cmd = pos[0] || 'run';
  if (cmd === 'check') {
    const s = loadSettings(opts);
    const r = await check(s);
    console.log(r.ok ? `OK: ${s.llm.model} is available at ${s.llm.baseUrl}` : `Not ready: ${r.reason}`);
    if (r.ids.length) console.log(`Models: ${r.ids.join(', ')}`);
    if (!r.ok) process.exitCode = 3;
  } else if (cmd === 'suggest') await suggest(opts);
  else if (cmd === 'run') await run(opts);
  else if (cmd === 'brief') brief(opts);
  else if (cmd === 'save') save(opts);
  else { console.error(`Unknown command ${cmd}. Use check | suggest | run | brief | save`); process.exitCode = 2; }
}

if (isMain()) main().catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });
