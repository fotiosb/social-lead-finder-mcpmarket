// social-lead-finder / agentio.js
// Reading what an AI agent wrote: JSON files (keyword ideas, groups, drafts) and model answers.
// Smaller models (a local Llama) often wrap JSON in ```json fences, add a sentence before or after
// it, use curly quotes or leave a trailing comma; all of that is read here. No network calls.
import fs from 'node:fs';

/** The JSON in a model's answer or an agent's file, or null when there is none. */
export function parseAgentJson(text) {
  let t = String(text ?? '').replace(/^﻿/, '').trim();
  if (!t) return null;
  const tries = [];
  tries.push(t);
  const fence = t.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fence) tries.push(fence[1].trim());
  // the first { or [ to its last } or ]
  for (const [a, b] of [['{', '}'], ['[', ']']]) {
    const i = t.indexOf(a); const j = t.lastIndexOf(b);
    if (i >= 0 && j > i) tries.push(t.slice(i, j + 1));
  }
  for (const c of tries) {
    for (const v of [c, c.replace(/,\s*([}\]])/g, '$1'), c.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/,\s*([}\]])/g, '$1')]) {
      try { return JSON.parse(v); } catch { /* the next way */ }
    }
  }
  return null;
}

/**
 * An agent's answer file for one request: {data} when it is the answer to `requestId` (or carries
 * no id but was written after the request, at `since`), otherwise null (missing, unreadable, an
 * older answer, or one to another request).
 */
export function readAgentFile(file, { requestId = null, since = 0 } = {}) {
  let text; let mtime = 0;
  try { text = fs.readFileSync(file, 'utf8'); mtime = fs.statSync(file).mtimeMs; } catch { return null; }
  const data = parseAgentJson(text);
  if (data == null) return null;
  const id = !Array.isArray(data) && typeof data === 'object' ? data.requestId : undefined;
  if (requestId && id && String(id) !== String(requestId)) return null;
  if (requestId && !id && since && mtime < since - 2000) return null; // an older file without an id
  return { data };
}
