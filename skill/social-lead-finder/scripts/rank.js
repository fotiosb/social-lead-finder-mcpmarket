#!/usr/bin/env node
// social-lead-finder / rank.js - merges raw search results from Facebook, Quora, Reddit,
// LinkedIn, X, Instagram and TikTok into one ranked queue of questions worth answering.
// Local files only, no network. Settings: leadfinder/config.json (setup.js init).
//   node rank.js ingest [--top 10]   raw/*.json(l) -> scored leadfinder/questions.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const isMain = () => !!process.argv[1] && path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase();
const DIR = path.resolve('leadfinder');
const CONFIG = path.join(DIR, 'config.json');
const QUEUE = path.join(DIR, 'questions.json');
const RAW = path.join(DIR, 'raw');

// platform -> id prefix
export const PLATFORMS = { facebook: 'fb', quora: 'q', reddit: 'rd', linkedin: 'li', x: 'tw', instagram: 'ig', tiktok: 'tt' };

// fallbacks: setup.js init writes the full settings
const SCORING_DEFAULTS = { keywords: [], offerings: [], intentPhrases: [], excludeAuthors: [], promoPhrases: [], minScore: 4, maxAgeDays: 45, business: {} };

// helpers
const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n'); };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function termRegex(terms) {
  const parts = (terms || []).filter(Boolean).map((t) => {
    const s = String(t).toLowerCase().trim();
    return (/^\w/.test(s) ? '\\b' : '') + esc(s) + (/\w$/.test(s) ? '\\b' : '');
  });
  return parts.length ? new RegExp(parts.join('|'), 'gi') : null;
}
function matches(re, text) {
  if (!re || !text) return [];
  return [...new Set((String(text).match(re) || []).map((m) => m.toLowerCase()))];
}

// Keyword = its main words, in any order with simple endings ("freelance taxes" ~ "freelancer ... taxes"),
// and close together: each next word of the keyword is at most MAX_GAP other words away, not counting
// small words ("bluetooth adapter pc" ~ "Bluetooth adapter for my PC", not "Bluetooth headphones ... the PC ... the charging adapter").
// Or the keyword written as one hashtag word ("lip filler" ~ "#lipfiller"). Far-apart words are off-topic.
const STOP = new Set(['and', 'for', 'the', 'with', 'from', 'your', 'you', 'how', 'what', 'best', 'near', 'into', 'about']);
const SMALL = new Set([...STOP, 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'by', 'or', 'if', 'it', 'its', 'is', 'are', 'was', 'be', 'my', 'our', 'i', 'me', 'we',
  'should', 'would', 'could', 'can', 'do', 'does', 'did', 'this', 'that', 'these', 'those', 'much', 'many', 'some', 'any', 'as', 'so', 'than', 'their', 'they']);
// A comment is a lead only when the commenter asks for something themselves: a recommendation, a
// price, where to get it. Rhetorical questions and advice (most Quora answers) are not leads.
export const ASKS = /\b(?:can|could) (?:any|some)one\b|\bdoes anyone\b|\banyone (?:know|recommend|got|have|used)\b|\brecommend(?:ation)?s?\b|\blooking for\b|\bneed (?:a|an|one|someone|help|to find)\b|\bhow much (?:did|does|do|would|was|is|are|for|to)\b|\bwhat (?:did|does|do|would) (?:it|that|this|yours|they) cost\b|\bwhere (?:did|can|do|could|would) (?:you|i|we)\b|\bwho (?:did|do|does|fitted|made|installed) (?:you|yours|your|it|this)\b|\bdm me\b|\bwant (?:one|this|that|the same)\b/i;
/**
 * A post asks for something itself when it uses the same words as a comment lead, or opens with a
 * question ("Which USB Wi-Fi adapter gets a signal through two walls?"). Such posts count as
 * leads too (the lead goal); sellers' rhetorical questions are for the AI agent's check to drop.
 */
// someone saying they mean to buy, or asking for advice on it ("I am willing to buy a long range Wi-Fi adapter. What advice...")
const BUYING = /\b(?:willing|planning|plan|want(?:ing)?|looking|thinking of|going|about|hoping|trying) to (?:buy|get|purchase|order|upgrade)\b|\bthinking (?:of|about) (?:buying|getting)\b|\b(?:what|any) advice\b|\bshould i (?:buy|get)\b|\bworth (?:buying|it|getting)\b/i;
// a Quora question asks for something when it is about the writer's own need or a choice to buy,
// not a general how-it-works question ("How does a mouse dongle work?")
const OWN = /\b(?:i|i'm|im|i've|ive|my|me|mine|we|our)\b/i;
const CHOICE = /\b(?:which|best|recommend\w*|buy|buying|purchase|worth|should|good|cheap\w*|price|cost|where|vs\.?|versus|better|advice|suggest\w*|alternative)\b/i;
export function postAsks(text, platform = null) {
  const t = String(text || '').trim();
  if (looksLikeHowTo(t, platform)) return false;
  if (platform === 'quora') {
    // every Quora post is a question: it counts when the writer needs something, or chooses what to buy
    if (looksLikeAd(t)) return false;
    const q = t.slice(0, 600);
    return ASKS.test(q) || BUYING.test(q) || (/\?/.test(q) && (OWN.test(q) || CHOICE.test(q)));
  }
  if (looksLikeAd(t)) return false;
  // a short video's caption that sells: questions put to the viewer ("No Wi-Fi on your PC? Just add this!")
  if (VIDEO_PLATFORMS.has(platform) && videoAd(t)) return false;
  const first = (t.split(/\n|(?<=[.!?])\s/)[0] || '').trim();
  // in a post, "price" or "interested" alone is how adverts talk; a post asks when it uses a
  // comment lead's words (not "DM me": sellers write that) or puts a question
  const own = t.slice(0, 600).replace(/\bdm me\b/gi, '');
  // or the writer asks about their own choice later on ("... Still nothing. Should I just buy a USB adapter? Which one?")
  const choice = OWN.test(own) && own.split(/(?<=[.!?])\s+/).some((s) => /\?\s*$/.test(s) && CHOICE.test(s));
  return ASKS.test(own) || BUYING.test(own) || own.split(/(?<=[.!?])\s+/).some((s) => /\?\s*$/.test(s) && PRICEY.test(s)) || /\?$/.test(first) || choice;
}

// An advert or a shop's post: a phone number, "WhatsApp", "order now", "in stock", delivery offers,
// a price list. Such a post is not someone asking, whatever its words.
const AD = /(?:\b(?:whats\s?app|call\s*(?:\/|or)?\s*(?:text|sms)|order now|order yours|shop now|buy now|in stock|available now|now available|free (?:delivery|shipping)|we deliver|delivery (?:available|countrywide|nationwide|all over)|countrywide delivery|dm (?:to|for) (?:order|price|prices|more)|inbox (?:us|me) (?:for|to)|price\s*[:=]|prices? (?:start|from)|wholesale|retail price|limited stock|best price|affordable price|price on request)\b)|(?:\binterested\s*\?)|(?:\+?\d[\d\s-]{8,}\d)|(?:\b(?:ksh|ugx|tsh|ngn|ghs|zar|php|inr|rs\.?)\s?\d)|(?:[₦₵₹]\s?\d)|(?:\bpromotions?\b)/i;
export const looksLikeAd = (text) => AD.test(String(text || '').slice(0, 1500));
/**
 * A post where nobody asks: a how-to, tip or news post, an advert or a shop's post, or a short video
 * selling something. Such a post is never a lead itself (its comments can hold one), and it does not
 * count as a new find for a platform that keeps searching while new posts come (live test 15: 48
 * Facebook posts from "help" groups, all of them tips, tutorials or shop adverts).
 */
export const nobodyAsks = (text, platform = null) => looksLikeHowTo(text, platform) || looksLikeAd(text) || (VIDEO_PLATFORMS.has(platform) && videoAd(text));

// A how-to, tip or news post: a group's admins publish these ("Bluetooth not working? Try these 6
// fixes!", "DID YOU KNOW? ...", "How to install a printer - step-by-step guide", numbered or ticked
// steps, hashtags). Its headline is often a question, but nobody is asking: live test 14 found 25 such
// posts in Facebook "Tips and Tricks" groups and 12 of them were counted as asking. Never a lead itself
// (its comments can still hold one). A Quora question and a short title are never taken for one.
const HOWTO = /\b(?:fix it\b|try (?:these|this|the following)\b|(?:\d+|three|four|five|six|seven|eight|nine|ten) (?:easy |quick |simple |best |proven |practical |possible )?(?:ways|methods|solutions|fixes|tips|steps|tricks)\b|how to (?:fix|install|enable|disable|update|use|check|find|connect|set ?up|transfer|turn|lock|access|speed|remove|reset|get rid)\b|step[- ]by[- ]step|(?:complete|quick|ultimate|beginner'?s?|simple|full) (?:\w+ )?guide\b|did you know\b|here(?:'s| is| are) (?:how|what|some|a few|\d+|the (?:fix|steps|solution))\b|follow (?:these|this|the) (?:\w+ )?(?:steps|guide)|don'?t (?:panic|worry)\b|troubleshooting (?:steps|tips|method|guide)|learn how\b|possible solutions\b|quick (?:fixes|tips|troubleshooting)|(?:tips|tricks) (?:and|&) (?:tricks|tips))/gi;
const STEP_LINE = /^\s*(?:\d{1,2}[.)]|[1-9]\uFE0F?\u20E3|\u2705|\u2714\uFE0F?|\u{1F449}|\u{1F539}|\u{1F538}|\u25AA\uFE0F?|\u2022|\*|-)\s*\S/mu;
// the writer's own trouble ("I've tried 1. ... 2. ... still nothing, any ideas?"): someone asking
// (live test 16: "...my internet speed is horrible... any advice on how to fix this?" was taken for a how-to)
const OWN_TROUBLE = /\b(?:i'?ve tried|i tried|i have tried|help me|any ideas|please help|anyone (?:know|else|help)|what (?:should|can|do) i do|any (?:advice|suggestions?|tips|help)\b[^.!\n]{0,60}\?|how (?:do|can|should|would) i (?:fix|get|make|improve|solve|stop)\b|my (?:pc|laptop|computer|wifi|wi-fi|bluetooth)\b[^.?!\n]{0,40}\b(?:won'?t|doesn'?t|isn'?t|not|stopped|keeps))/i;
// a tip or tutorial series, a "secret command", a post asking to be saved or followed: a tip at any
// length (live test 15: "Wifi slow? Find the real reason. Windows and computer tutorial series: part
// 43/50. #windows #TechTips"; "Do you know windows has a secret command that can fix wifi issues...")
const TIP_MARK = /(?:\b(?:tutorial series|tutorials? part|(?:full|complete|quick|easy|windows|computer|pc|tech|video) tutorials?|tips? series|part \d+\s*\/\s*\d+|secret (?:commands?|codes?|tricks?|tools?|menus?|settings?)|hidden (?:commands?|tools?|features?|tricks?|settings?)|save this(?: post| tip| trick| guide)?|follow (?:us|me|our page) for|follow for more|for more (?:tips|tricks|such)|aise hi tips|like and share|share with your friends)\b)|(?:#(?:tech)?tips?\b|#pctips\b|#tricks?\b|#lifehacks?\b|#howto\b)/i;
export function looksLikeHowTo(text, platform = null) {
  if (platform === 'quora') return false;
  const t = String(text || '').slice(0, 2500);
  if (OWN_TROUBLE.test(t)) return false;
  if (t.length >= 40 && TIP_MARK.test(t)) return true;
  if (t.length < 160) return false;
  const phrases = new Set((t.match(HOWTO) || []).map((m) => m.toLowerCase())).size;
  const steps = t.split('\n').filter((l) => STEP_LINE.test(l)).length;
  const tags = (t.match(/(?:^|\s)#[\p{L}\p{N}_]{2,}/gu) || []).length;
  return phrases >= 2 || (phrases >= 1 && (steps >= 2 || tags >= 3 || t.length > 400)) || (steps >= 3 && tags >= 2);
}

// TikTok and Instagram: most results for a product are sellers' and affiliates' videos, whose
// captions open with a question to the viewer. A caption is an advert when it is marked as one
// (paid partnership, #ad, #tiktokshop, "link in bio"), tells the viewer to get or try "this", or
// asks the viewer about their own problem ("your PC", "tu PC", "gusto mo") and then offers the answer.
const VIDEO_PLATFORMS = new Set(['tiktok', 'instagram']);
const VIDEO_AD = /(?:paid partnership|\bsponsored\b|#(?:ad|ads|sponsored|partner|affiliate|tiktokshop\w*|tiktokmademebuyit|amazonfinds?\w*|founditonamazon|amazonmusthaves?|shopee\w*|lazada\w*|musthaves?|gadgets?|techgadgets?|techfinds?|giftideas?)\b|\blink in (?:my )?bio\b|\btap the (?:link|basket|cart)\b|\b(?:yellow|orange) (?:basket|cart)\b|\bcheck(?:ing)? ?out\b|\bget (?:this|yours|one|it) (?:now|today|here)\b|\b(?:just )?(?:add|get|try|grab|use) this\b|\bupgrade your\b|\bbilh(?:in|an) (?:mo )?na\b|\border (?:na|now)\b|\bc[oó]mpralo\b|\blo arreglas\b|\bunboxing\b|\bavailable (?:at|on|in) (?:our|my|the) (?:store|shop)\b|\bdiscount code\b|\buse (?:my |our )?code\b)/i;
const TO_VIEWER = /\b(?:your|you're|tu|tus|mo|ka ba|ikaw)\b/i;
export function videoAd(text) {
  const t = String(text || '').slice(0, 1500);
  if (VIDEO_AD.test(t)) return true;
  // a question to the viewer, then something more (the offer): "Struggling with WiFi on your desktop PC? This little gadget..."
  const qs = t.split(/(?<=[?¿!])\s+/);
  return qs.some((s, i) => /\?/.test(s) && TO_VIEWER.test(s) && i < qs.length - 1 && qs.slice(i + 1).join(' ').replace(/#\S+/g, '').trim().length > 0);
}

/**
 * Words about self-harm or suicide in a post or comment (often only slang for frustration, as in a
 * hashtag, but never something to answer with a sales reply): the reply desk marks such an item, so
 * the user answers it as a person, kindly, or not at all; no reply is written for it automatically.
 */
const CARE = /(?:\b(?:kill(?:ing)? my ?self|kms\b|suicid\w*|self[- ]?harm\w*|end (?:it all|my life)|want(?:ed)? to die|don'?t want to (?:live|be alive)|no reason to live|cut(?:ting)? myself|hurt(?:ing)? myself)|#\w*(?:kill\w*myself|suicid\w*|selfharm\w*|wanttodie)\w*)/i;
export const needsCare = (text) => CARE.test(String(text || ''));
export const CARE_NOTE = 'Take care: this mentions self-harm or suicide (maybe only as slang). Do not answer it with a sales reply. If you answer, answer as a person, kindly; if it may be serious, point to local help (for example a crisis line).';

// a comment showing interest in the subject: praise, a positive word, wanting it, "I was looking for"
const INTEREST = /\b(?:love|loving|loved|lovely|like (?:these|this|them|it|that)|great|awesome|amazing|beautiful|gorgeous|stunning|nice|cool|cute|helpful|useful|informative|insightful|interesting|fascinating|inspiring|thanks|thank you|well done|good job|so good|perfect|obsessed|want (?:these|this|them|one|it|that)|need (?:these|this|them|one|it|that)|i want|i need|wish i had|must have|must-have|been looking|been wanting|i was looking|i'?m looking|i am looking|gonna (?:get|buy|try)|going to (?:get|buy|try)|will (?:get|buy|try)|on my (?:list|wishlist)|wishlist|saved this|saving this)\b/i;
const INTEREST_EMOJI = /(?:\u{1F60D}|\u{1F929}|\u{1F525}|\u2764|\u{1F4AF}|\u{1F44F}|\u{1F44D}|\u{1F64C}|\u{1F63B}|\u{1F495}|\u{1F496}|\u{1F970})/u;
const NEGATIVE = /\b(?:hate|terrible|awful|worst|scam|rubbish|garbage|overpriced|waste of money|not (?:great|good|nice|worth)|don'?t (?:like|love|buy)|never again)\b/i;

// "We painted our living room last spring and it looked lovely": a story of their own, not interest in the post
const OWN_STORY = /\b(?:we|our|ours)\b|\blast (?:year|month|week|spring|summer|autumn|fall|winter)\b|\b(?:years?|months?|weeks?) ago\b/i;

/** True when a comment shows interest in the subject: it praises, says something positive or wants it. */
export function showsInterest(text) {
  const t = String(text || '').slice(0, 600);
  if (NEGATIVE.test(t) || OWN_STORY.test(t)) return false;
  return INTEREST.test(t) || INTEREST_EMOJI.test(t);
}

// "price", "quote", "interested": asking only in a short comment ("Price for that?") or inside a
// question, not somewhere in a long answer that mentions prices
const PRICEY = /\b(?:quote|quotes|price|prices|pricing|interested)\b/i;

/** True when the text asks for something: a recommendation, a price, where to get it. */
export function asksFor(text) {
  const t = String(text || '').slice(0, 600);
  if (ASKS.test(t)) return true;
  if (!PRICEY.test(t)) return false;
  if (t.trim().length <= 200) return true;
  return t.split(/(?<=[.!?])\s+/).some((s) => /\?\s*$/.test(s) && PRICEY.test(s));
}
export const MAX_GAP = 2;
const stem = (w) => (w.length > 5 ? w.replace(/(ies|es|s|ing|ed|ers|er)$/, '') : w);
/** "sinks" -> "sink", "taxes" -> "tax", "bodies" -> "body"; "glass" and short words stay. */
export const singular = (w) => (w.length <= 3 ? w : /ies$/.test(w) ? `${w.slice(0, -3)}y` : /(ches|shes|sses|xes|zes)$/.test(w) ? w.slice(0, -2) : /[^su]s$/.test(w) ? w.slice(0, -1) : w);
/** The same word in singular or plural, or with a simple ending ("adapter" ~ "adapters", "dongles" ~ "dongle"; not "installer" ~ "installed"). */
const sameWord = (w, tok) => {
  const b = singular(tok); const st = stem(tok);
  if (w === tok || w === b || w === `${b}s` || w === `${b}es` || (b.endsWith('y') && w === `${b.slice(0, -1)}ies`)) return true;
  if (st.length < 4 || !w.startsWith(st)) return false;
  // a person who does it ("installer") is not the thing done ("installed", "installing"): only installer / installers
  return /^ers?$/.test(tok.slice(st.length)) ? /^ers?$/.test(w.slice(st.length)) : true;
};
const tokensOf = (k) => (k.match(/[\p{L}\p{N}]+/gu) || []).filter((w) => !STOP.has(w));

/**
 * The business's theme words: words that appear in two or more of its multi-word keywords and
 * offerings ("bluetooth" in "usb bluetooth adapter" and "bluetooth adapter for pc"). A one-word keyword
 * only counts when the post also has a theme word, so "dongle" finds "Bluetooth dongle for my PC"
 * but not "HDMI dongle for the TV". With no shared word, one-word keywords count on their own.
 */
export function themeWords(keywords) {
  const seen = new Map();
  for (const k of new Set((keywords || []).map((x) => String(x).toLowerCase().trim()))) {
    const toks = tokensOf(k);
    if (toks.length < 2) continue;
    for (const w of new Set(toks.map(singular))) if (!SMALL.has(w) && w.length > 2) seen.set(w, (seen.get(w) || 0) + 1);
  }
  return [...seen].filter(([, n]) => n >= 2).map(([w]) => w);
}

/** True when each pair of neighbouring keyword words appears close together somewhere in `words`. */
function closeTogether(words, toks) {
  const at = toks.map((tok) => words.flatMap((w, i) => (sameWord(w, tok) ? [i] : [])));
  if (at.some((a) => !a.length)) return false;
  const filler = words.map((w) => !(SMALL.has(w) || w.length < 2 || toks.some((tok) => sameWord(w, tok))));
  const gap = (i, j) => { let n = 0; for (let k = Math.min(i, j) + 1; k < Math.max(i, j); k++) n += filler[k]; return n; };
  for (let k = 0; k + 1 < toks.length; k++) {
    if (!at[k].some((i) => at[k + 1].some((j) => i !== j && gap(i, j) <= MAX_GAP))) return false;
  }
  return true;
}

// a problem with the thing the business's products give ("bluetooth not working", "Wi-Fi keeps
// dropping", "no wifi adapter found"): such posts name no product, yet a buyer may be behind them
const PROBLEM = /^(?:not (?:working|connecting|showing|detected|found|recogni[sz]ed|turning on|available)|doesn'?t (?:work|connect|show|turn)|does not (?:work|connect|show|turn)|isn'?t (?:working|connecting|showing)|is not (?:working|connecting|showing)|won'?t (?:work|connect|pair|turn|show)|can'?t (?:connect|find|pair)|cannot (?:connect|find|pair)|stopped working|keeps? (?:dropping|disconnecting|cutting|turning)|disconnect\w*|drops?|dropping|issues?|problems?|trouble|missing|gone|disappeared|broken|died|dead|weak|slow|bad|poor|unstable|no signal|signal is weak)\b/;
const NOT_CAPABILITY = new Set(['recommendation', 'recommend', 'looking', 'need', 'best', 'buy', 'cheap', 'good', 'new', 'quality', 'price', 'help', 'advice']);
/** True when a word of `caps` (wifi, bluetooth...) comes right before or after a problem phrase ("my bluetooth stopped working", "issues with wifi"). */
export function problemWith(text, caps) {
  if (!caps.length) return false;
  const t = String(text || '').toLowerCase().replace(/\bwi[\s-]+fi\b/g, 'wifi').replace(/[\u2018\u2019]/g, "'");
  const words = t.match(/[\p{L}\p{N}']+/gu) || [];
  for (let i = 0; i < words.length; i++) {
    if (!caps.some((c) => sameWord(words[i], c))) continue;
    // "bluetooth (on my pc) not working": the problem within the next 4 words; "issues with (my) bluetooth": the 3 before
    const after = words.slice(i + 1, i + 9).join(' ');
    for (let k = 0; k <= 4; k++) { const rest = words.slice(i + 1 + k, i + 9).join(' '); if (rest && PROBLEM.test(rest)) return true; }
    const before = words.slice(Math.max(0, i - 4), i);
    if (before.some((w, j) => PROBLEM.test(before.slice(j).join(' ')) && /^(?:issues?|problems?|trouble|weak|slow|bad|poor|unstable|broken|no|missing)$/.test(w))) return true;
    if (/^no$/.test(words[i - 1] || '') || (after && /^(?:icon |option |adapter )?(?:missing|gone|disappeared)\b/.test(after))) return true;
  }
  return false;
}
/** The words naming what the products give: theme words of the keywords, not buying words ("wifi", "bluetooth", "adapter"). */
export const capabilityWords = (keywords) => themeWords((keywords || []).map((k) => String(k).toLowerCase().replace(/\bwi[\s-]+fi\b/g, 'wifi'))).filter((w) => !NOT_CAPABILITY.has(w) && w.length > 2);

export function keywordHits(text, keywords, { loose = false } = {}) {
  const t = String(text || '').toLowerCase();
  const words = t.match(/[\p{L}\p{N}]+/gu) || [];
  const theme = loose ? [] : themeWords(keywords);
  const inTheme = (tok) => !theme.length || theme.includes(singular(tok)) || words.some((w) => theme.some((th) => sameWord(w, th)));
  return [...new Set((keywords || []).map((k) => String(k).toLowerCase().trim()).filter(Boolean))].filter((k) => {
    const toks = tokensOf(k);
    if (toks.length > 1 && words.some((w) => w.startsWith(toks.join('')))) return true;
    if (!toks.length) return t.includes(k);
    if (toks.length === 1) return words.some((w) => sameWord(w, toks[0])) && inTheme(toks[0]);
    if (closeTogether(words, toks)) return true;
    // when an AI agent checks every post anyway (loose): a keyword of three or more words also
    // matches with one of its words missing, but never its first ("Do you have to buy a Bluetooth
    // adapter for PC?" for "bluetooth usb adapter"; live test 13 dropped such posts on Reddit)
    return loose && toks.length >= 3 && toks.some((_, i) => i > 0 && closeTogether(words, toks.filter((__, k) => k !== i)));
  });
}

/** The words a found post must be about: the searched keywords plus the saved keywords and offerings. */
export const topicTerms = (cfg = {}, extra = []) => [...new Set([...extra, ...(cfg.keywords || []), ...(cfg.offerings || [])].map((k) => String(k).trim()).filter(Boolean))];

/** Collectors keep a found post only when it has text and is about one of `terms` (keywordHits). */
export function onTopic(item, terms, { loose = false } = {}) {
  const text = String(item?.text || '').trim();
  if (!text) return false;
  if (keywordHits(text, terms, { loose }).length > 0) return true;
  // when an AI agent checks every post anyway (loose): a problem with what the products give counts
  // too ("bluetooth not working." in r/pchelp; live test 14 dropped it): the check decides
  return loose && problemWith(text, capabilityWords(terms));
}

/** Reply and view counts as numbers ("2", "1.2K", "No answer yet" and 2 all read the same). */
export const tidyCounts = (it) => ({ ...it, comments: parseCount(it.comments), views: parseCount(it.views) });

export function loadConfig() {
  const user = readJson(CONFIG, null);
  if (!user) throw new Error('No leadfinder/config.json yet. Run `setup.js init` first.');
  return { ...SCORING_DEFAULTS, ...user };
}

// normalisation
const TEXT_KEYS = 'text message content body post_text postText question title selftext full_text desc description snippet caption'.split(' ');
const URL_KEYS = 'url permalink permalink_url permalinkUrl post_url postUrl link href facebookUrl topLevelUrl'.split(' ');
const TIME_KEYS = 'created_time createdAt created_at timestamp time date publish_time published_at postedAt creation_time created_utc createdUtc create_time createTime taken_at created'.split(' ');
const COUNT_KEYS = 'comments_count commentsCount comment_count commentCount num_comments answer_count answerCount answers_count replyCount reply_count reply_comment_total child_comment_count answers comments replies'.split(' ');
const VIEW_KEYS = 'views view_count viewCount views_count impressions video_view_count play_count playCount'.split(' ');

const pick = (o, keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; };
const nameOf = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? v.name || v.full_name || v.nickname || v.username || v.unique_id || null : null);

// {"user.nickname": "x"} -> {user: {nickname: "x"}} (flattened rows from some data APIs)
export function unflatten(o) {
  if (!Object.keys(o).some((k) => k.includes('.'))) return o;
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    const parts = k.split('.');
    if (parts.some((p) => p === '__proto__' || p === 'constructor' || p === 'prototype')) continue;
    let cur = out;
    for (const p of parts.slice(0, -1)) cur = cur[p] = cur[p] && typeof cur[p] === 'object' ? cur[p] : {};
    cur[parts.at(-1)] = v;
  }
  return out;
}

export function parseCount(v) {
  if (v === undefined || v === null || v === '') return null;
  if (Array.isArray(v)) return v.length;
  if (typeof v === 'object') return parseCount(v.count ?? v.total ?? v.total_count ?? v.summary?.total_count);
  if (typeof v === 'number') return v;
  const s = String(v).toLowerCase();
  if (/no (answer|comment|repl)/.test(s)) return 0;
  const m = s.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([km])?/);
  if (!m) return null;
  return Math.round(parseFloat(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1));
}

export function parseWhen(v, now = Date.now()) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v).toISOString();
  const s = String(v).trim();
  if (/^\d{9,13}$/.test(s)) return parseWhen(Number(s), now);
  const rel = s.toLowerCase().match(/^(\d+)\s*(s|sec|m|min|mins|h|hr|hrs|d|day|days|w|wk|weeks?|mo|months?|y|yr|years?)\b/);
  if (rel) {
    const unit = { s: 1, m: 60, h: 3600, d: 86400, w: 604800, mo: 2592000, y: 31536000 }[rel[2].startsWith('mo') ? 'mo' : rel[2].startsWith('mi') ? 'm' : rel[2][0]];
    return new Date(now - Number(rel[1]) * unit * 1000).toISOString();
  }
  if (/^yesterday/i.test(s)) return new Date(now - 86400000).toISOString();
  const clean = s.replace(/\s+at\s+/i, ' ');
  if (!/\b\d{4}\b/.test(clean) && /^[a-z]{3,9}\.?\s+\d{1,2}\b/i.test(clean)) {
    // "March 4" (no year): assume the most recent such date
    const y = new Date(now).getUTCFullYear();
    let t = Date.parse(clean.replace(/^([a-z]{3,9}\.?\s+\d{1,2})/i, `$1 ${y}`));
    if (!Number.isNaN(t) && t > now + 86400000) t = Date.parse(clean.replace(/^([a-z]{3,9}\.?\s+\d{1,2})/i, `$1 ${y - 1}`));
    return Number.isNaN(t) ? null : new Date(t).toISOString();
  }
  const t = Date.parse(clean);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export function normaliseUrl(u) {
  if (!u || typeof u !== 'string') return null;
  try {
    const url = new URL(u.trim().replace(/^\/\//, 'https://'));
    url.hash = '';
    for (const k of [...url.searchParams.keys()]) {
      if (/^(__|utm_|fbclid|ref|refid|mibextid|rdid|share_url|comment_id|reply_comment_id|notif_)/.test(k)) url.searchParams.delete(k);
    }
    url.hostname = url.hostname.replace(/^(m|mbasic|web|business)\.facebook\.com$/, 'www.facebook.com').replace(/^quora\.com$/, 'www.quora.com')
      .replace(/^((old|new|np|m)\.)?reddit\.com$/, 'www.reddit.com').replace(/^(mobile\.)?(twitter|x)\.com$/, 'x.com')
      .replace(/^[a-z]{2}\.linkedin\.com$|^linkedin\.com$/, 'www.linkedin.com').replace(/^instagram\.com$/, 'www.instagram.com').replace(/^tiktok\.com$/, 'www.tiktok.com');
    if (/^(www\.)?(reddit|linkedin|instagram|tiktok)\.com$|^x\.com$/.test(url.hostname)) url.search = ''; // share/tracking params only
    return url.toString().replace(/\/(?=$|\?)/, '');
  } catch { return null; }
}

const HOSTS = [[/(^|\.)quora\.com$/, 'quora'], [/(^|\.)(facebook|fb)\.com$/, 'facebook'], [/(^|\.)(reddit\.com|redd\.it)$/, 'reddit'],
  [/(^|\.)linkedin\.com$/, 'linkedin'], [/(^|\.)(x|twitter)\.com$/, 'x'], [/(^|\.)instagram\.com$/, 'instagram'], [/(^|\.)tiktok\.com$/, 'tiktok']];
export const platformName = (p) => { const s = String(p || '').toLowerCase().trim(); const n = { fb: 'facebook', twitter: 'x', ig: 'instagram' }[s] || s; return PLATFORMS[n] ? n : null; };

function platformOf(url, rec, file) {
  const p = platformName(rec.platform || rec.source_platform);
  if (p) return p;
  let host = '';
  try { host = new URL(url).hostname; } catch { /* no url */ }
  for (const [re, name] of HOSTS) if (re.test(host)) return name;
  const pre = path.basename(file || '').toLowerCase().match(/^([a-z]+)[-_.]/);
  return (pre && platformName(pre[1])) || 'other';
}

function looksLikePost(o, parent) {
  const t = pick(o, TEXT_KEYS);
  return typeof t === 'string' && t.trim().length >= (parent ? 4 : 12) && !!(pick(o, URL_KEYS) || o.id || o.post_id || o.cid || o.pk);
}

// Post-like records at any depth. Inside {"commentsOf": {url, text, author}, ...} they are comments on that post.
export function collectRecords(node, out = [], depth = 0, parent = null) {
  if (depth > 8 || node === null || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const n of node) collectRecords(n, out, depth + 1, parent); return out; }
  if (!parent && node.commentsOf && typeof node.commentsOf.url === 'string') {
    const p = { url: node.commentsOf.url, text: String(node.commentsOf.text || '').slice(0, 600), author: node.commentsOf.author || null };
    for (const [k, v] of Object.entries(node)) if (k !== 'commentsOf') collectRecords(v, out, depth + 1, p);
    return out;
  }
  let rec = unflatten(node);
  if (rec.caption && typeof rec.caption === 'object' && typeof rec.caption.text === 'string') rec = { ...rec, caption: rec.caption.text };
  if (looksLikePost(rec, parent)) { out.push(parent ? { ...rec, __parent: parent } : rec); return out; }
  for (const v of Object.values(node)) collectRecords(v, out, depth + 1, parent);
  return out;
}

export function normaliseRecord(rec, file = '') {
  const parent = rec.__parent || null;
  const textParts = [];
  const title = typeof rec.title === 'string' ? rec.title.replace(/\s*[-|]\s*Quora\s*$/i, '').trim() : '';
  if (title) textParts.push(title);
  for (const k of TEXT_KEYS) {
    if (k === 'title') continue;
    const v = rec[k];
    if (typeof v === 'string' && v.trim() && !textParts.some((p) => p.includes(v.trim()))) { textParts.push(v.trim()); break; }
  }
  let text = textParts.join('\n').replace(/\s+\n/g, '\n').trim().slice(0, 4000);
  let rawUrl = parent ? parent.url : pick(rec, URL_KEYS);
  if (typeof rawUrl === 'object') rawUrl = rawUrl?.url || rawUrl?.href;
  const sub = typeof rec.subreddit === 'string' ? rec.subreddit.replace(/^r\//i, '') : null;
  if (!parent && sub && rec.id && !/reddit\.com\/r\//i.test(String(rawUrl || ''))) {
    // link posts carry the linked page in `url`; the discussion lives at the permalink
    rawUrl = typeof rec.permalink === 'string' && rec.permalink.startsWith('/r/') ? `https://www.reddit.com${rec.permalink}` : `https://www.reddit.com/r/${sub}/comments/${String(rec.id).replace(/^t3_/, '')}/`;
  }
  const url = normaliseUrl(rawUrl);
  const platform = platformOf(url, rec, file);
  if (platform === 'quora' && url && /(\.\.\.|…)$/.test(text.split('\n')[0])) {
    // search engines cut long titles; the Quora URL slug holds the full question
    const q = decodeURIComponent(new URL(url).pathname.split('/').pop()).replace(/-/g, ' ');
    text = [q.endsWith('?') ? q : `${q}?`, ...text.split('\n').slice(1)].join('\n');
  }
  const author = nameOf(rec.author) || nameOf(rec.user) || nameOf(rec.from) || nameOf(rec.owner) || rec.authorName || rec.author_name || rec.user_name || rec.profile_name || rec.authorUsername || null;
  const group = sub ? `r/${sub}` : nameOf(rec.group) || nameOf(rec.associated_group) || nameOf(rec.attached_group) || rec.group_name || rec.groupName || null;
  const dl = /answer|comment|repl/i.test(rec.displayedLink || '') ? rec.displayedLink : null; // "70+ answers · 1 month ago"
  const commentId = parent ? String(rec.cid || rec.id || rec.pk || rec.comment_id || '') : '';
  const key = parent ? `${url}#${commentId || text.slice(0, 200).toLowerCase()}` : url || `${platform}:${text.slice(0, 200).toLowerCase()}`;
  const signals = [];
  if (rec.is_high_purchase_intent === true) signals.push('purchase-intent');
  if (/\/company\//.test(String(rec.authorUrl || rec.author?.url || ''))) signals.push('company-author');
  return {
    id: `${PLATFORMS[platform] || 'o'}_${crypto.createHash('sha1').update(key).digest('hex').slice(0, 10)}`,
    platform, kind: parent ? 'comment' : 'post', url, text,
    author: author ? String(author).slice(0, 120) : null,
    group: group ? String(group).slice(0, 160) : null,
    postedAt: parseWhen(pick(rec, TIME_KEYS)),
    comments: parseCount(pick(rec, COUNT_KEYS)) ?? parseCount(dl),
    views: parseCount(pick(rec, VIEW_KEYS)),
    ...(parent ? { parentText: parent.text, parentAuthor: parent.author ? String(parent.author).slice(0, 120) : null } : {}),
    ...(signals.length ? { signals } : {}),
    source: rec.source || (file ? path.basename(file) : null),
    foundVia: rec.foundVia || rec.keyword || rec.query || null,
  };
}

// scoring
export function scoreItem(item, cfg, now = Date.now()) {
  const reasons = [];
  const text = item.text || '';
  const isComment = item.kind === 'comment';
  if (text.length < (isComment ? 8 : 20)) return { score: 0, reasons, excluded: 'too short' };
  if (!isComment && (item.platform === 'instagram' || item.platform === 'tiktok')) return { score: 0, reasons, excluded: 'post itself (its comments hold the leads)' };
  // handles join words ("glowaesthetics"), so longer terms also count inside a one-word name
  const handleHit = item.author && !/\s/.test(item.author) && (cfg.excludeAuthors || []).some((t) => t.length >= 5 && item.author.toLowerCase().includes(t));
  if (item.author && (handleHit || matches(termRegex(cfg.excludeAuthors), item.author).length)) return { score: 0, reasons, excluded: 'author looks like a business or practitioner' };
  if (item.signals?.includes('company-author')) return { score: 0, reasons, excluded: 'author is a company page' };
  if (isComment && item.author && item.author === item.parentAuthor) return { score: 0, reasons, excluded: 'comment by the post author' };
  const hits = keywordHits(isComment ? `${text}\n${item.parentText || ''}` : text, [...(cfg.keywords || []), ...(cfg.offerings || [])]);
  if (!hits.length) return { score: 0, reasons, excluded: 'no keyword match' };
  let score = Math.min(hits.length, 3) * 2;
  reasons.push(`keywords: ${hits.join(', ')}${isComment ? ' (with the post)' : ''}`);

  const promo = matches(termRegex(cfg.promoPhrases), text);
  if (promo.length) { score -= 4; reasons.push(`looks promotional (${promo.slice(0, 2).join(', ')})`); }

  const head = text.slice(0, 600);
  const q = head.includes('?') ? 2 : /^(how|what|which|where|when|why|who|is|are|can|could|should|would|does|do|did|has|have|any|anyone)\b/i.test(head) ? 1 : 0;
  if (q) { score += q; reasons.push(q === 2 ? 'asks a question' : 'question phrasing'); }
  const intent = matches(termRegex(cfg.intentPhrases), head);
  if (intent.length) { score += Math.min(intent.length, 2) * 2; reasons.push(`intent: ${intent.slice(0, 3).join(', ')}`); }
  if (item.signals?.includes('purchase-intent')) { score += 3; reasons.push('TikTok marks it as purchase intent'); }
  // a comment that praises, says something positive, wants it or talks about the subject itself shows interest
  const keen = isComment && (showsInterest(text) || keywordHits(text, [...(cfg.keywords || []), ...(cfg.offerings || [])]).length > 0);
  if (keen) { score += 2; reasons.push(showsInterest(text) ? 'shows interest' : 'talks about the subject'); }
  const c = item.comments;
  const none = item.platform === 'quora' ? 'no answers yet' : 'no replies yet';
  if (!q && !intent.length && !keen) { score -= 2; reasons.push('not a question'); }
  else if (c === 0) { score += 3; reasons.push(none); }
  else if (c !== null && c <= 10) { score += c <= 3 ? 2 : 1; reasons.push(`${c} repl${c === 1 ? 'y' : 'ies'}`); }
  else if (c > 30) { score -= 1; reasons.push(`crowded thread (${c} replies)`); }

  if (item.views >= 10000) { score += 2; reasons.push(`${Math.round(item.views / 1000)}K views`); }
  else if (item.views >= 1000) { score += 1; reasons.push(`${(item.views / 1000).toFixed(1)}K views`); }

  if (item.postedAt) {
    const days = (now - Date.parse(item.postedAt)) / 86400000;
    if (days <= 3) { score += 2; reasons.push('posted in the last 3 days'); }
    else if (days <= 14) { score += 1; reasons.push('posted in the last 2 weeks'); }
    else if (days > cfg.maxAgeDays) { score -= 3; reasons.push(`old (${Math.round(days)} days)`); }
  }
  // the search's own area (none unless the user gave one for it; an older setup's location only without the form)
  const loc = String((cfg.lastSearch ? cfg.lastSearch.area : cfg.business?.location) || '').split(/[,;/]/).map((s) => s.trim()).filter((s) => s.length > 2);
  const locHits = matches(termRegex(loc), text);
  if (locHits.length) { score += 2; reasons.push(`mentions ${locHits.join(', ')}`); }
  return { score, reasons, excluded: null };
}

// commands
function readRawFiles() {
  if (!fs.existsSync(RAW)) return [];
  const out = [];
  for (const f of fs.readdirSync(RAW).sort()) {
    const full = path.join(RAW, f);
    if (!/\.(json|jsonl|ndjson)$/i.test(f) || !fs.statSync(full).isFile()) continue;
    const src = fs.readFileSync(full, 'utf8');
    let data;
    if (/\.json$/i.test(f)) {
      try { data = JSON.parse(src); } catch (e) { console.warn(`! skipped ${f}: ${e.message}`); continue; }
    } else {
      data = src.split(/\r?\n/).filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    }
    for (const r of collectRecords(data)) out.push(normaliseRecord(r, f));
  }
  return out;
}

/** How an off-topic comment is remembered: its post's link and the start of its text. */
export const offTopicKey = (url, text) => `${normaliseUrl(url) || url}#${String(text || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 200)}`;

export function ingest(cfg = loadConfig(), now = Date.now()) {
  const queue = readJson(QUEUE, { version: 1, items: [] });
  const byId = new Map(queue.items.map((i) => [i.id, i]));
  const raw = readRawFiles();
  const dropped = {};
  let added = 0;
  for (const r of raw) {
    const prev = byId.get(r.id);
    if (prev) {
      for (const k of ['text', 'author', 'group', 'postedAt', 'url', 'foundVia', 'parentText', 'kind']) if (!prev[k] && r[k]) prev[k] = r[k];
      if (r.comments !== null) prev.comments = r.comments;
      if (r.views !== null) prev.views = r.views;
      if ((r.text || '').length > (prev.text || '').length) prev.text = r.text;
    } else {
      byId.set(r.id, { ...r, status: 'new', drafts: [], firstSeen: new Date(now).toISOString() });
      added++;
    }
  }
  // posts and comments the AI agent judged off-topic (collect-browser.js report --drop) stay hidden
  const off = readJson(path.join(DIR, 'off-topic.json'), {});
  const offPosts = new Set(off.posts || []); const offComments = new Set(off.comments || []);
  const items = [];
  for (const it of byId.values()) {
    if (it.status === 'new' && (it.kind === 'comment' ? offComments.has(offTopicKey(it.url, it.text)) : offPosts.has(it.url))) it.status = 'off-topic';
    const s = scoreItem(it, cfg, now);
    if (s.excluded && !it.drafts?.length && it.status === 'new') { dropped[s.excluded] = (dropped[s.excluded] || 0) + 1; continue; }
    Object.assign(it, { score: s.score, reasons: s.reasons, excluded: s.excluded || undefined });
    items.push(it);
  }
  items.sort((a, b) => b.score - a.score || String(b.postedAt || '').localeCompare(String(a.postedAt || '')));
  writeJson(QUEUE, { ...queue, version: 1, updated: new Date(now).toISOString(), items });
  return { rawRecords: raw.length, added, kept: items.length, dropped };
}

function parseArgs(argv) {
  const pos = []; const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      opts[k] = v;
    } else pos.push(a);
  }
  return { pos, opts };
}

function main() {
  const { pos, opts } = parseArgs(process.argv.slice(2));
  const cmd = pos.shift() || 'ingest';
  if (cmd === 'ingest') {
    const c = loadConfig();
    if (!c.keywords.length && !c.offerings.length) throw new Error('No keywords or offerings in leadfinder/config.json. Run `setup.js init --offerings ... --keywords ...` first.');
    const r = ingest(c);
    console.log(`Read ${r.rawRecords} raw records, ${r.added} new. Queue: ${r.kept} questions.`);
    for (const [why, n] of Object.entries(r.dropped)) console.log(`  dropped ${n}: ${why}`);
    const top = readJson(QUEUE, { items: [] }).items.filter((i) => i.score >= c.minScore).slice(0, Number(opts.top || 10));
    for (const i of top) console.log(`${String(i.score).padStart(4)}  ${i.platform.padEnd(9)} ${i.id.padEnd(13)} ${(i.kind === 'comment' ? '[comment] ' : '') + i.text.replace(/\s+/g, ' ').slice(0, 70)}`);
    console.log('More: review.js list --top 30');
  } else { console.error(`Unknown command ${cmd}. Use ingest (settings: setup.js; listing and statuses: review.js)`); process.exit(2); }
}

if (isMain()) {
  try { main(); } catch (e) { console.error(`Error: ${e.message}`); process.exit(1); }
}
