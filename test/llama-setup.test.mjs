// The local Llama's setup: what it downloads, resuming, the checksum, each step skipped when done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { plan, sumFor, findOllama, modelOnDisk, download, setupStatus, setupLlama, startInstalled, REPO } from '../skill/social-lead-finder/scripts/llama-setup.js';
import { llamaReady } from '../skill/social-lead-finder/scripts/local-agent.js';
import { check, pullModel } from '../skill/social-lead-finder/scripts/draft.js';

const S = { llm: { baseUrl: 'http://localhost:11434/v1', model: 'llama3.1:8b', timeoutSec: 30 } };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'slf-llama-'));
const DATA = crypto.randomBytes(300000);
const HASH = crypto.createHash('sha256').update(DATA).digest('hex');

// a stand-in for GitHub's release downloads: /latest redirects to a tag; the file supports Range
function server({ sum = HASH } = {}) {
  const hits = [];
  const srv = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url} ${req.headers.range || ''}`.trim());
    if (req.url === '/latest') { res.writeHead(302, { location: '/tag/v9.9.9' }); return res.end(); }
    if (req.url === '/download/v9.9.9/sha256sum.txt') { res.writeHead(200); return res.end(`${sum}  ./OllamaSetup.exe\n${'0'.repeat(64)}  ./Ollama-darwin.zip\n`); }
    if (req.url === '/download/v9.9.9/OllamaSetup.exe') {
      const m = /bytes=(\d+)-/.exec(req.headers.range || '');
      if (m) { const from = Number(m[1]); res.writeHead(206, { 'content-length': DATA.length - from }); return res.end(DATA.subarray(from)); }
      res.writeHead(200, { 'content-length': DATA.length }); return res.end(DATA);
    }
    res.writeHead(404); res.end();
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r({ srv, hits, base: `http://127.0.0.1:${srv.address().port}` })));
}

test('what is downloaded for each computer', () => {
  assert.equal(plan('win32', 'x64').asset, 'OllamaSetup.exe');
  assert.equal(plan('darwin', 'arm64').asset, 'Ollama-darwin.zip');
  assert.equal(plan('linux', 'x64').asset, 'ollama-linux-amd64.tar.zst');
  assert.equal(plan('linux', 'arm64').asset, 'ollama-linux-arm64.tar.zst');
  assert.equal(plan('freebsd', 'x64'), null);
  assert.equal(sumFor(`${HASH}  ./OllamaSetup.exe\n`, 'OllamaSetup.exe'), HASH);
  assert.equal(sumFor(`${HASH}  ./OllamaSetup.exe.sig\n`, 'OllamaSetup.exe'), null);
});

test('finds an installed Ollama and a downloaded model', () => {
  const d = tmp();
  const env = { LOCALAPPDATA: d, PATH: '' };
  assert.equal(findOllama({ platform: 'win32', env, home: d }), null);
  const exe = path.join(d, 'Programs', 'Ollama', 'ollama.exe');
  fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, '');
  assert.equal(findOllama({ platform: 'win32', env, home: d }), exe);
  assert.equal(modelOnDisk('llama3.1:8b', { env: {}, home: d }), false);
  const man = path.join(d, '.ollama', 'models', 'manifests', 'registry.ollama.ai', 'library', 'llama3.1', '8b');
  fs.mkdirSync(path.dirname(man), { recursive: true }); fs.writeFileSync(man, '{}');
  assert.equal(modelOnDisk('llama3.1:8b', { env: {}, home: d }), true);
});

test('a download that stopped goes on from where it stopped', async () => {
  const { srv, hits, base } = await server();
  try {
    const d = tmp(); const file = path.join(d, 'OllamaSetup.exe');
    fs.writeFileSync(`${file}.part`, DATA.subarray(0, 120000));
    const seen = [];
    await download(`${base}/download/v9.9.9/OllamaSetup.exe`, file, { onProgress: (p) => seen.push(p) });
    assert.ok(hits.some((h) => h.endsWith('bytes=120000-')));
    assert.deepEqual(fs.readFileSync(file), DATA);
    assert.equal(fs.existsSync(`${file}.part`), false);
    assert.equal(seen.at(-1).done, DATA.length);
  } finally { srv.close(); }
});

// a computer without Ollama: download, check, install, start, the model, a test answer
function fakeComputer(base, { free = 100 } = {}) {
  const home = tmp(); const env = { LOCALAPPDATA: home, PATH: '' };
  const calls = []; let up = false; let pulled = false;
  const fetchImpl = (url, o) => {
    if (url.includes('11434/api/tags')) return Promise.resolve(new Response(JSON.stringify({ models: pulled ? [{ name: 'llama3.1:8b' }] : [] })));
    return fetch(url.replace(REPO, base), o);
  };
  const deps = {
    platform: 'win32', arch: 'x64', env, home, tmp: home, fetchImpl, free: () => free, sleep: async () => {},
    check: async () => (up ? { ok: pulled, reason: pulled ? null : 'model "llama3.1:8b" is not downloaded yet' } : { ok: false, reason: 'cannot reach http://localhost:11434/v1 (ECONNREFUSED)' }),
    run: async (cmd, args) => { calls.push(`run ${path.basename(cmd)} ${args.join(' ')}`); const exe = path.join(home, 'Programs', 'Ollama', 'ollama.exe'); fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, ''); },
    start: (exe) => { calls.push(`start ${path.basename(exe)}`); up = true; },
    pull: async (s, onProgress) => { calls.push('pull'); onProgress({ status: 'pulling abc123', pct: 50 }); pulled = true; },
    chat: async () => { calls.push('chat'); return 'ready'; },
  };
  return { deps, calls, home };
}

test('sets up Llama on a computer without Ollama, step by step', async () => {
  const { srv, base } = await server();
  try {
    const { deps, calls, home } = fakeComputer(base);
    const job = {}; const lines = [];
    const ok = await setupLlama(S, { job, deps, log: (l) => lines.push(l) });
    assert.equal(ok, true, job.error);
    assert.equal(job.status, 'done');
    assert.deepEqual(calls, ['run OllamaSetup.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-', 'start ollama.exe', 'pull', 'chat']);
    assert.equal(fs.existsSync(path.join(home, 'social-lead-finder-ollama', 'v9.9.9')), false, 'the installer is removed afterwards');
    assert.ok(lines.some((l) => /^LLAMA SETUP: Downloading Ollama/.test(l)));
    assert.ok(lines.at(-1).startsWith('LLAMA SETUP DONE'));
    // a second time: everything is there, only the test answer
    calls.length = 0;
    assert.equal(await setupLlama(S, { job: {}, deps, log: null }), true);
    assert.deepEqual(calls, ['chat']);
  } finally { srv.close(); }
});

test('an installer that is busy for a moment (an antivirus scanning it) is tried again', async () => {
  const { srv, base } = await server();
  try {
    const { deps, calls } = fakeComputer(base);
    const realRun = deps.run; let busy = 2;
    deps.busyWaitMs = 1;
    deps.run = async (cmd, args) => { if (busy-- > 0) { const e = new Error('spawn EBUSY'); e.code = 'EBUSY'; throw e; } return realRun(cmd, args); };
    const job = {};
    assert.equal(await setupLlama(S, { job, deps, log: null }), true, job.error);
    assert.equal(calls.filter((c) => c.startsWith('run ')).length, 1);
    // a real failure is not retried
    const f = fakeComputer(base); f.deps.busyWaitMs = 1; let tries = 0;
    f.deps.run = async () => { tries++; throw new Error('OllamaSetup.exe ended with code 5.'); };
    const job2 = {};
    assert.equal(await setupLlama(S, { job: job2, deps: f.deps, log: null }), false);
    assert.equal(tries, 1);
    assert.match(job2.error, /installer did not finish \(OllamaSetup.exe ended with code 5\.\)/);
  } finally { srv.close(); }
});

test('a damaged download is not installed', async () => {
  const { srv, base } = await server({ sum: 'f'.repeat(64) });
  try {
    const { deps, calls, home } = fakeComputer(base);
    const job = {};
    assert.equal(await setupLlama(S, { job, deps, log: null }), false);
    assert.match(job.error, /damaged/);
    assert.equal(calls.length, 0);
    assert.equal(fs.existsSync(path.join(home, 'social-lead-finder-ollama', 'v9.9.9', 'OllamaSetup.exe')), false);
  } finally { srv.close(); }
});

test('too little disk space: nothing is downloaded', async () => {
  const { srv, hits, base } = await server();
  try {
    const { deps } = fakeComputer(base, { free: 3 });
    const job = {};
    assert.equal(await setupLlama(S, { job, deps, log: null }), false);
    assert.match(job.error, /free disk space/);
    assert.equal(hits.length, 0);
  } finally { srv.close(); }
});

test('where Llama stands, for the form', async () => {
  const home = tmp(); const env = { LOCALAPPDATA: home, PATH: '' };
  const down = async () => ({ ok: false, reason: 'cannot reach http://localhost:11434/v1 (ECONNREFUSED)' });
  const base = { platform: 'win32', arch: 'x64', env, home, free: () => 50, totalmem: () => 16e9 };
  let st = await setupStatus(S, { ...base, check: down });
  assert.equal(st.status, 'not-installed'); assert.equal(st.downloadGb, 6.9); assert.equal(st.ramGb, 16);
  const exe = path.join(home, 'Programs', 'Ollama', 'ollama.exe'); fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, '');
  st = await setupStatus(S, { ...base, check: down });
  assert.equal(st.status, 'not-running'); assert.equal(st.downloadGb, 4.9);
  const tags = (models) => async () => new Response(JSON.stringify({ models }));
  st = await setupStatus(S, { ...base, check: async () => ({ ok: true }), fetchImpl: tags([]) });
  assert.equal(st.status, 'no-model');
  st = await setupStatus(S, { ...base, check: async () => ({ ok: true }), fetchImpl: tags([{ name: 'llama3.1:8b' }]) });
  assert.equal(st.status, 'ready');
  st = await setupStatus({ llm: { ...S.llm, baseUrl: 'http://192.168.1.5:8080/v1' } }, { ...base, check: down });
  assert.equal(st.status, 'custom');
});

test('an installed Ollama that is not running is started, without any download', async () => {
  const home = tmp(); const env = { LOCALAPPDATA: home, PATH: '' };
  const exe = path.join(home, 'Programs', 'Ollama', 'ollama.exe'); fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, '');
  let up = false; const started = [];
  const ok = await startInstalled(S, { platform: 'win32', env, home, sleep: async () => {}, start: (e) => { started.push(e); up = true; }, check: async () => (up ? { ok: true } : { ok: false, reason: 'cannot reach x' }) });
  assert.equal(ok, true); assert.deepEqual(started, [exe]);
  // llamaReady uses it when the server can't be reached
  const st = await llamaReady({ llm: { ...S.llm, baseUrl: 'http://127.0.0.1:9/v1' } }, { start: async () => false });
  assert.equal(st.ok, false); assert.match(st.reason, /cannot reach/);
});

test('check: an Ollama without any model is not ready', async () => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(req.url === '/v1/models' ? JSON.stringify({ data: [] }) : JSON.stringify({ models: [] }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const st = await check({ llm: { ...S.llm, baseUrl: `http://127.0.0.1:${srv.address().port}/v1` } });
    assert.equal(st.ok, false); assert.match(st.reason, /not downloaded yet/);
  } finally { srv.close(); }
});

test('a cancelled form stops the setup; the download goes on from there next time', async () => {
  const { srv, base } = await server();
  try {
    const { deps, calls, home } = fakeComputer(base);
    const stop = new AbortController();
    const slow = (url, o) => (url.includes('OllamaSetup.exe') ? (stop.abort(), Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))) : deps.fetchImpl(url, o));
    const job = {}; const lines = [];
    assert.equal(await setupLlama(S, { job, deps: { ...deps, fetchImpl: slow }, signal: stop.signal, log: (l) => lines.push(l) }), false);
    assert.match(job.error, /stopped/);
    assert.ok(lines.at(-1).startsWith('LLAMA SETUP STOPPED'));
    assert.equal(calls.length, 0, 'nothing installed');
    assert.equal(fs.existsSync(path.join(home, 'social-lead-finder-ollama', 'v9.9.9', 'OllamaSetup.exe')), false);
  } finally { srv.close(); }
});

test('a part left from an older Ollama version is not continued; the old folder is removed', async () => {
  const { srv, hits, base } = await server();
  try {
    const { deps, home } = fakeComputer(base);
    const old = path.join(home, 'social-lead-finder-ollama', 'v1.0.0');
    fs.mkdirSync(old, { recursive: true }); fs.writeFileSync(path.join(old, 'OllamaSetup.exe.part'), 'old bytes');
    assert.equal(await setupLlama(S, { job: {}, deps, log: null }), true);
    assert.equal(fs.existsSync(old), false);
    assert.ok(!hits.some((h) => h.includes('bytes=')), 'downloaded from the start');
  } finally { srv.close(); }
});

test('the output gets one line per step and per 10%, not one per progress tick', async () => {
  const { srv, base } = await server();
  try {
    const { deps } = fakeComputer(base);
    const lines = [];
    const pull = async (s, onProgress) => { for (const pct of [null, null, 1, 2, 3, 15, 16, 99]) onProgress({ status: 'pulling abc', pct }); await deps.pull(s, () => {}); };
    assert.equal(await setupLlama(S, { job: {}, deps: { ...deps, pull }, log: (l) => lines.push(l) }), true);
    const model = lines.filter((l) => l.includes('Llama model'));
    assert.deepEqual(model.map((l) => l.replace(/.*\)/, '').trim()), ['0%', '15%', '99%']);
    assert.equal(new Set(lines).size, lines.length, 'no line twice');
  } finally { srv.close(); }
});

test('another kind of Llama server: no Ollama download; a missing model is named', async () => {
  const custom = { llm: { ...S.llm, baseUrl: 'http://127.0.0.1:8080/v1' } };
  const noTags = async () => new Response('not found', { status: 404 });
  const calls = [];
  const deps = { fetchImpl: noTags, sleep: async () => {}, free: () => 100, pull: async () => calls.push('pull'), chat: async () => 'ready' };
  assert.equal(await setupLlama(custom, { job: {}, deps: { ...deps, check: async () => ({ ok: true }) }, log: null }), true);
  assert.deepEqual(calls, []);
  const job = {};
  assert.equal(await setupLlama(custom, { job, deps: { ...deps, check: async () => ({ ok: false, reason: 'model "llama3.1:8b" is not available' }) }, log: null }), false);
  assert.match(job.error, /does not have the model/);
});

test('model download: one percentage over all its parts that never goes back; a stream cut short is an error', async () => {
  const lines = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
  let body = '';
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/x-ndjson' }); res.end(body); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const s = { llm: { ...S.llm, baseUrl: `http://127.0.0.1:${srv.address().port}/v1` } };
  try {
    body = lines([{ status: 'pulling manifest' }, { status: 'pulling aaa', digest: 'aaa', total: 1000, completed: 500 }, { status: 'pulling aaa', digest: 'aaa', total: 1000, completed: 1000 },
      { status: 'pulling bbb', digest: 'bbb', total: 10, completed: 0 }, { status: 'pulling bbb', digest: 'bbb', total: 10, completed: 10 }, { status: 'success' }]);
    const seen = [];
    await pullModel(s, (p) => seen.push(p.pct));
    assert.deepEqual(seen, [null, 50, 100, 100, 100, 100]);
    body = lines([{ status: 'pulling aaa', digest: 'aaa', total: 1000, completed: 500 }]);
    await assert.rejects(pullModel(s, () => {}), /stopped before the end/);
  } finally { srv.close(); }
});

test('too little space for the model: it is not downloaded', async () => {
  const { srv, base } = await server();
  try {
    const { deps, calls } = fakeComputer(base);
    // Ollama is installed and running; only the model is missing
    const job = {};
    const ok = await setupLlama(S, { job, log: null, deps: { ...deps, check: async () => ({ ok: false, reason: 'model missing' }), free: () => 2 } });
    assert.equal(ok, false); assert.match(job.error, /free disk space/); assert.ok(!calls.includes('pull'));
  } finally { srv.close(); }
});
