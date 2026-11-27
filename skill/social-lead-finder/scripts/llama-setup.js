// social-lead-finder / llama-setup.js
// The free local Llama, set up by the tool itself once the user has agreed (the form's popup, or
// `node scripts/llama-setup.js install --yes`):
//   1. downloads Ollama, the free program that runs the model, from its official GitHub releases
//      (an interrupted download goes on where it stopped) and checks it against the release's
//      SHA-256 list,
//   2. installs it for this user only, no admin rights, in its own folder (Windows: Ollama's
//      standalone zip in %LOCALAPPDATA%\social-lead-finder\ollama: no tray app, no window, no
//      start with Windows, no PATH change; macOS: Ollama.app in ~/Applications, never opened;
//      Linux: the official archive in ~/.local/share/social-lead-finder/ollama),
//   3. starts only its server, hidden, on this computer only (http://localhost:11434), and stops
//      it again when the tool is done (never a server the user started themselves),
//   4. downloads the model (llama3.1:8b, about 4.9 GB) through Ollama itself,
//   5. tests one answer.
// Each step is skipped when it is already done. Nothing is sent anywhere except the downloads.
//
//   node scripts/llama-setup.js status
//   node scripts/llama-setup.js install --yes     (the user agreed to the download)
//   node scripts/llama-setup.js chat [--model m]  (talk to the model in this terminal)
//   node scripts/llama-setup.js stop              (stop a server this tool left running)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadSettings, check, chat, pullModel, localOnly } from './draft.js';

export const REPO = 'https://github.com/ollama/ollama/releases';
export const MODEL_GB = 4.9;
const DEFAULT_BASE = /^http:\/\/(localhost|127\.0\.0\.1):11434(\/v1)?$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gb = (bytes) => Math.round((bytes / 1e9) * 10) / 10;

/** What to download for this computer: the file of Ollama's release, how it is installed, its size. */
export function plan(platform = process.platform, arch = process.arch) {
  // Windows: the standalone zip, not OllamaSetup.exe (that one adds a tray app, a start with
  // Windows, a welcome window, and `ollama run` opening the tray app again)
  if (platform === 'win32') return arch === 'arm64' ? { asset: 'ollama-windows-arm64.zip', kind: 'win-zip', gb: 0.4 } : { asset: 'ollama-windows-amd64.zip', kind: 'win-zip', gb: 1.7 };
  if (platform === 'darwin') return { asset: 'Ollama-darwin.zip', kind: 'mac-app', gb: 0.25 };
  if (platform === 'linux' && (arch === 'x64' || arch === 'arm64')) return { asset: `ollama-linux-${arch === 'arm64' ? 'arm64' : 'amd64'}.tar.zst`, kind: 'linux-archive', gb: 1.7 };
  return null;
}

/** Where this tool installs Ollama on Linux (no root needed). */
export const linuxHome = (home) => path.join(home, '.local', 'share', 'social-lead-finder', 'ollama');
/** Where this tool installs Ollama on Windows (no admin rights needed). */
export const winHome = (env, home) => path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'social-lead-finder', 'ollama');

/** The Ollama program on this computer, or null: the usual install places and the PATH. */
export function findOllama({ platform = process.platform, env = process.env, home = os.homedir(), exists = fs.existsSync } = {}) {
  const exe = platform === 'win32' ? 'ollama.exe' : 'ollama';
  const places = platform === 'win32'
    ? [path.join(winHome(env, home), exe), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Ollama', exe), env.ProgramFiles && path.join(env.ProgramFiles, 'Ollama', exe)]
    : platform === 'darwin'
      ? [path.join(home, 'Applications', 'Ollama.app', 'Contents', 'Resources', exe), '/Applications/Ollama.app/Contents/Resources/ollama', '/opt/homebrew/bin/ollama', '/usr/local/bin/ollama']
      : [path.join(linuxHome(home), 'bin', exe), '/usr/local/bin/ollama', '/usr/bin/ollama'];
  const onPath = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, exe));
  return [...places, ...onPath].filter(Boolean).find((p) => { try { return exists(p); } catch { return false; } }) || null;
}

/** True when the model's files are already in Ollama's model folder (OLLAMA_MODELS or ~/.ollama/models). */
export function modelOnDisk(model, { env = process.env, home = os.homedir(), exists = fs.existsSync } = {}) {
  const [name, tag = 'latest'] = String(model).split(':');
  const dir = env.OLLAMA_MODELS || path.join(home, '.ollama', 'models');
  const where = name.includes('/') ? name.split('/') : ['library', name];
  return exists(path.join(dir, 'manifests', 'registry.ollama.ai', ...where, tag));
}

/** Free space in GB on the drive of `dir`, or null when it can't be read. */
export function freeGb(dir) {
  try { const s = fs.statfsSync(dir); return gb(Number(s.bavail) * Number(s.bsize)); } catch { return null; }
}

/** The models Ollama has (its own list, /api/tags), or null when the server is not Ollama. */
async function ollamaModels(s, fetchImpl = fetch) {
  const base = localOnly(s.llm.baseUrl).replace(/\/v1$/, '');
  try {
    const res = await fetchImpl(`${base}/api/tags`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    return ((await res.json()).models || []).map((m) => m.name || m.model).filter(Boolean);
  } catch { return null; }
}
const hasName = (names, m) => names.some((n) => n === m || n === `${m}:latest` || `${n}:latest` === m);

/**
 * Where the local Llama stands, for the form:
 *   ready | no-model (Ollama runs, the model is missing) | not-running (installed, not started) |
 *   not-installed | custom (the settings point to another server: start that one) | unsupported
 * plus downloadGb (what setting it up would download), ramGb, freeGb and needGb.
 */
export async function setupStatus(s, deps = {}) {
  const d = { platform: process.platform, arch: process.arch, env: process.env, home: os.homedir(), check, totalmem: os.totalmem, free: freeGb, fetchImpl: fetch, ...deps };
  const base = { model: s.llm.model, ramGb: gb(d.totalmem()), freeGb: d.free(d.home) };
  const st = await d.check(s);
  const up = st.ok || !/cannot reach/.test(st.reason || '');
  if (up) {
    const names = await ollamaModels(s, d.fetchImpl);
    const ok = names ? hasName(names, s.llm.model) : st.ok;
    return { ...base, status: ok ? 'ready' : 'no-model', downloadGb: ok ? 0 : MODEL_GB, needGb: ok ? 0 : MODEL_GB + 1, reason: ok ? null : st.reason };
  }
  if (!DEFAULT_BASE.test(s.llm.baseUrl)) return { ...base, status: 'custom', downloadGb: 0, needGb: 0, reason: `Your Llama settings point to ${s.llm.baseUrl}; start that server.` };
  const p = plan(d.platform, d.arch);
  const exe = findOllama(d);
  const model = modelOnDisk(s.llm.model, d) ? 0 : MODEL_GB;
  if (exe) return { ...base, status: 'not-running', exe, downloadGb: model, needGb: model ? model + 1 : 0 };
  if (!p) return { ...base, status: 'unsupported', downloadGb: 0, needGb: 0, reason: `There is no Ollama for ${d.platform} ${d.arch}.` };
  // the download, the installed program (bigger than the download), the model, and a margin
  return { ...base, status: 'not-installed', asset: p.asset, ollamaGb: p.gb, downloadGb: Math.round((p.gb + model) * 10) / 10, needGb: Math.ceil(p.gb * 3.5 + model + 1) };
}

/** The checksum of `asset` in a release's sha256sum.txt ("<hex>  ./name" per line). */
export function sumFor(text, asset) {
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.trim().match(/^([a-f0-9]{64})\s+\*?(?:\.\/)?(.+)$/i);
    if (m && m[2].trim() === asset) return m[1].toLowerCase();
  }
  return null;
}

export async function sha256File(file) {
  const h = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}

/** The latest release's download folder (one version for the file and its checksum list). */
export async function releaseBase(fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`${REPO}/latest`, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
    const tag = (res.headers.get('location') || '').match(/\/tag\/([^/?#]+)/)?.[1];
    if (tag) return `${REPO}/download/${tag}/`;
  } catch { /* the latest one below */ }
  return `${REPO}/latest/download/`;
}

/**
 * Downloads `url` to `file`, going on from `file + '.part'` when an earlier download stopped.
 * onProgress({done, total}) in bytes, at most about twice a second.
 */
export async function download(url, file, { onProgress = () => {}, fetchImpl = fetch, signal } = {}) {
  const part = `${file}.part`;
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  const res = await fetchImpl(url, { headers: have ? { range: `bytes=${have}-` } : {}, redirect: 'follow', signal });
  if (res.status === 416 && have) { fs.renameSync(part, file); return file; } // the part was complete
  if (!res.ok || !res.body) throw new Error(`The download of ${path.basename(file)} failed (HTTP ${res.status}).`);
  if (have && res.status !== 206) have = 0; // no resuming there: from the start
  const total = have + Number(res.headers.get('content-length') || 0);
  const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
  let done = have; let last = 0;
  try {
    for await (const chunk of res.body) {
      if (!out.write(chunk)) await once(out, 'drain');
      done += chunk.length;
      if (Date.now() - last > 500) { last = Date.now(); onProgress({ done, total }); }
    }
  } finally { await new Promise((r) => { out.once('close', r); out.end(); }); } // closed, not only flushed: Windows will not run a file that is still open
  if (total && done < total) throw new Error(`The download of ${path.basename(file)} stopped early; it goes on from there next time.`);
  onProgress({ done, total: total || done });
  fs.renameSync(part, file);
  return file;
}

/** Runs a program (no shell) and waits for it to end with exit code 0. */
export function runProgram(cmd, args, { timeoutMs = 20 * 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true, stdio: 'ignore' });
    const t = setTimeout(() => { p.kill(); reject(new Error(`${path.basename(cmd)} took too long.`)); }, timeoutMs);
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('exit', (code) => { clearTimeout(t); if (code === 0) resolve(); else reject(new Error(`${path.basename(cmd)} ended with code ${code}.`)); });
  });
}

// ------------------------------------------------------ the server's lifetime ----
// The tool runs only Ollama's server (`ollama serve`), hidden, and stops it when the process that
// started it ends: the end of a search, of the reply desk, of `install` or `chat`. A note in the
// temp folder names it ({pid, owner}); a server whose starter was killed before it could stop it
// is taken over by the next run of the tool and stopped when that run ends. A server the user
// started themselves (Ollama's own app, their own `ollama serve`) has no note: never stopped.
export const serverNote = (tmp = os.tmpdir()) => path.join(tmp, 'social-lead-finder-ollama-server.json');
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** True when `pid` is an Ollama program, so a process number reused by another program is never stopped. */
function isOllama(pid) {
  const [cmd, args] = process.platform === 'win32' ? ['tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']] : ['ps', ['-p', String(pid), '-o', 'comm=']];
  return new Promise((resolve) => {
    let out = '';
    try {
      const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      p.stdout.on('data', (b) => { out += b; });
      p.on('error', () => resolve(false));
      p.on('close', () => resolve(/^"?(.*[\\/])?ollama(\.exe)?"?(,|\s|$)/i.test(out.trim())));
    } catch { resolve(false); }
  });
}
/**
 * Stops the server and the model runners it started. It also runs as this process exits, so it
 * only launches taskkill (Windows) and does not wait for it.
 */
function killTree(pid) {
  if (process.platform === 'win32') {
    try { const p = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', detached: true }); p.on('error', () => {}); p.unref(); } catch { /* gone */ }
  } else { try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } } }
}
/** What the lifetime code uses to look at and stop processes (tests replace it). */
export const sys = { alive, isOllama, killTree };
let owned = null;
let hooked = false;
function own(pid, note) {
  owned = { pid, note };
  try { fs.writeFileSync(note, JSON.stringify({ pid, owner: process.pid })); } catch { /* still stopped at exit */ }
  if (hooked) return;
  hooked = true;
  process.on('exit', () => stopServer());
  // Ctrl+C, a closed terminal: stop it too (only where the program has no handler of its own)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    if (!process.listenerCount(sig)) process.once(sig, () => { stopServer(); process.exit(130); });
  }
}

/** Stops the server this process started or took over (checked to be Ollama then). True when there was one. */
export function stopServer() {
  if (!owned) return false;
  const { pid, note } = owned;
  owned = null;
  if (sys.alive(pid)) sys.killTree(pid);
  try { if (JSON.parse(fs.readFileSync(note, 'utf8')).pid === pid) fs.rmSync(note, { force: true }); } catch { /* no note */ }
  return true;
}

/**
 * Takes over a server the tool started in a run that ended without stopping it (`force`: even
 * when that run is still going, for `stop`). True when this process now owns a server.
 */
export async function adoptServer({ note = serverNote(), force = false } = {}) {
  if (owned) return true;
  try {
    const n = JSON.parse(fs.readFileSync(note, 'utf8'));
    if (!sys.alive(n.pid) || !(await sys.isOllama(n.pid))) { fs.rmSync(note, { force: true }); return false; }
    if (force || (n.owner !== process.pid && !sys.alive(n.owner))) { own(n.pid, note); return true; }
  } catch { /* no note: not ours */ }
  return false;
}

/** Starts `ollama serve`, hidden and on this computer only; stopped when this process ends. */
export function startDetached(exe, { note = serverNote() } = {}) {
  const p = spawn(exe, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, OLLAMA_HOST: '127.0.0.1:11434' } });
  p.on('error', () => {});
  p.unref();
  if (p.pid) own(p.pid, note);
}

/** Installs the downloaded file for this user and returns the Ollama program's path. */
async function install(p, file, d) {
  if (p.kind === 'win-zip') {
    // unpacked by Windows' own tar (Windows 10 and later) into a new folder, which becomes the
    // tool's Ollama folder only when complete; a just-downloaded file can be busy for a few
    // seconds (an antivirus scans it): try again
    const dest = winHome(d.env, d.home);
    const fresh = `${dest}.new`;
    const tar = path.join(d.env.SystemRoot || d.env.windir || 'C:\\Windows', 'System32', 'tar.exe');
    fs.rmSync(fresh, { recursive: true, force: true });
    fs.mkdirSync(fresh, { recursive: true });
    try {
      for (let i = 0; ; i++) {
        try { await d.run(tar, ['-xf', file, '-C', fresh]); break; } catch (e) {
          if (i >= 9 || !/EBUSY|EPERM|EACCES/.test(String(e.code || e.message || e))) throw e;
          await new Promise((r) => setTimeout(r, d.busyWaitMs ?? 3000));
        }
      }
    } catch (e) {
      fs.rmSync(fresh, { recursive: true, force: true });
      throw new Error(`Ollama could not be unpacked (${String(e.message || e).split('\n')[0]}). Try again, or install Ollama yourself from ollama.com/download and press Try again.`);
    }
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(fresh, dest);
  } else if (p.kind === 'mac-app') {
    const apps = path.join(d.home, 'Applications');
    fs.mkdirSync(apps, { recursive: true });
    await d.run('/usr/bin/ditto', ['-x', '-k', file, apps]);
  } else {
    const dest = linuxHome(d.home);
    fs.mkdirSync(dest, { recursive: true });
    try { await d.run('tar', ['--zstd', '-xf', file, '-C', dest]); } catch {
      throw new Error('Unpacking Ollama needs the zstd program (for example: sudo apt install zstd). Or install Ollama yourself from ollama.com/download, then try again.');
    }
  }
  const exe = findOllama(d);
  if (!exe) throw new Error('Ollama was installed, but its program was not found. Restart the computer, then try again.');
  return exe;
}

/** Waits until the Llama server answers, up to `seconds`. */
async function waitUp(s, d, seconds) {
  for (let i = 0; i < seconds / 2; i++) {
    const st = await d.check(s);
    if (st.ok || !/cannot reach/.test(st.reason || '')) return true;
    await d.sleep(2000);
  }
  return false;
}

/** Starts the installed Ollama's server when it is not running (no download). True when it answers. */
export async function startInstalled(s, deps = {}) {
  const d = { platform: process.platform, env: process.env, home: os.homedir(), check, start: startDetached, sleep, ...deps };
  if (!DEFAULT_BASE.test(s.llm.baseUrl)) return false;
  const exe = findOllama(d);
  if (!exe) return false;
  d.start(exe);
  return waitUp(s, d, 40);
}

/**
 * Sets up the local Llama, step by step; `job` shows where it is:
 *   {status: 'running'|'done'|'error', step, text, pct, error}
 * Returns true when Llama answers.
 */
export async function setupLlama(s, { job = {}, log = console.log, deps = {}, signal } = {}) {
  const d = {
    platform: process.platform, arch: process.arch, env: process.env, home: os.homedir(), tmp: os.tmpdir(), fetchImpl: fetch,
    check, chat, pull: pullModel, run: runProgram, start: startDetached, adopt: adoptServer, sleep, free: freeGb, ...deps,
  };
  // the output gets a line per new step and per 10% (not one per progress tick)
  let lastLog = '';
  const set = (step, text, pct = null) => {
    Object.assign(job, { status: 'running', step, text, pct, error: null });
    const key = `${text}|${pct === null ? '' : Math.floor(pct / 10)}`;
    if (key !== lastLog) { lastLog = key; log?.(`LLAMA SETUP: ${text}${pct === null ? '' : ` ${pct}%`}`); }
  };
  const modelsDir = d.env.OLLAMA_MODELS || d.home;
  try {
    if (!DEFAULT_BASE.test(s.llm.baseUrl) && !(await waitUp(s, d, 2))) throw new Error(`Your Llama settings point to ${s.llm.baseUrl}; start that server, or remove llm.baseUrl from leadfinder/config.json.`);
    set('check', 'Checking this computer');
    if (!(await waitUp(s, d, 2))) {
      let exe = findOllama(d);
      if (!exe) {
        const p = plan(d.platform, d.arch);
        if (!p) throw new Error(`There is no Ollama for ${d.platform} ${d.arch}.`);
        const need = Math.ceil(p.gb * 3.5 + (modelOnDisk(s.llm.model, d) ? 0 : MODEL_GB) + 1);
        const free = d.free(d.home);
        if (free !== null && free < need) throw new Error(`Setting up Llama needs about ${need} GB of free disk space; this computer has ${free} GB free. Free some space, then try again.`);
        // one folder per Ollama version: a part left from an older version is never continued
        const rel = await releaseBase(d.fetchImpl);
        const ver = (rel.match(/\/download\/([^/]+)\/$/)?.[1] || 'latest').replace(/[^\w.-]/g, '_');
        const root = path.join(d.tmp, 'social-lead-finder-ollama');
        const dir = path.join(root, ver);
        fs.mkdirSync(dir, { recursive: true });
        for (const old of fs.readdirSync(root)) if (old !== ver) fs.rmSync(path.join(root, old), { recursive: true, force: true });
        const file = path.join(dir, p.asset);
        if (!fs.existsSync(file)) { // already here from a try that stopped after the download: no download line
          set('download', `Downloading Ollama (about ${p.gb} GB)`, 0);
          await download(rel + p.asset, file, { fetchImpl: d.fetchImpl, signal, onProgress: ({ done, total }) => set('download', `Downloading Ollama (about ${p.gb} GB)`, total ? Math.min(99, Math.floor((100 * done) / total)) : null) });
        }
        if (signal?.aborted) throw new Error('stopped');
        set('verify', 'Checking the download');
        const sums = await d.fetchImpl(`${rel}sha256sum.txt`, { redirect: 'follow', signal: AbortSignal.timeout(60000) }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
        const want = sumFor(sums, p.asset);
        if (!want) throw new Error('Ollama\'s checksum list could not be read, so the download was not installed. Try again later.');
        if ((await sha256File(file)) !== want) { fs.rmSync(file, { force: true }); throw new Error('The Ollama download was damaged (its checksum does not match), so it was not installed. Try again.'); }
        set('install', 'Installing Ollama');
        exe = await install(p, file, d);
        fs.rmSync(dir, { recursive: true, force: true });
      }
      set('start', 'Starting Ollama');
      d.start(exe);
      if (!(await waitUp(s, d, 60))) throw new Error('Ollama was installed but does not start. Restart the computer, then try again.');
    } else await d.adopt?.();
    const names = await ollamaModels(s, d.fetchImpl);
    // another kind of server (not Ollama) has no model download: it is ready, or it says what is missing
    if (!names && !(await d.check(s)).ok) throw new Error(`The Llama server at ${s.llm.baseUrl} does not have the model ${s.llm.model}. Add it there, or use Ollama.`);
    if (names && !hasName(names, s.llm.model)) {
      const text = `Downloading the Llama model ${s.llm.model} (about ${MODEL_GB} GB)`;
      const free = d.free(modelsDir);
      if (free !== null && free < MODEL_GB + 1) throw new Error(`The Llama model needs about ${Math.ceil(MODEL_GB + 1)} GB of free disk space; this computer has ${free} GB free. Free some space, then try again.`);
      set('model', text, 0);
      if (signal?.aborted) throw new Error('stopped');
      await d.pull(s, ({ status, pct }) => set('model', /^pulling [0-9a-f]/.test(status) || pct !== null ? text : `${text}: ${status}`, pct === null ? job.pct : Math.min(99, pct)), { signal });
    }
    set('test', 'Testing Llama (the first answer takes a little while)');
    const answer = await d.chat(s, [{ role: 'user', content: 'Reply with the single word: ready' }], { temperature: 0, maxTokens: 5 });
    if (!String(answer || '').trim()) throw new Error('Llama gave no answer. Try again.');
    Object.assign(job, { status: 'done', step: 'done', text: 'Llama is ready', pct: 100, error: null });
    log?.('LLAMA SETUP DONE: the local Llama is ready.');
    return true;
  } catch (e) {
    if (signal?.aborted) {
      Object.assign(job, { status: 'error', error: 'The setup was stopped. It goes on from where it stopped next time.' });
      log?.('LLAMA SETUP STOPPED: it goes on from where it stopped next time.');
      return false;
    }
    Object.assign(job, { status: 'error', error: String(e.message || e).split('\n')[0] });
    log?.(`LLAMA SETUP FAILED: ${job.error}`);
    return false;
  }
}

// ------------------------------------------------------------------- CLI ----
async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'status';
  const opts = Object.fromEntries(args.slice(1).filter((a) => a.startsWith('--')).map((a) => [a.slice(2), true]));
  const s = loadSettings({});
  const mi = args.indexOf('--model');
  const model = mi > 0 && args[mi + 1] && !args[mi + 1].startsWith('--') ? args[mi + 1] : s.llm.model;
  if (cmd === 'stop') {
    console.log((await adoptServer({ force: true })) && stopServer() ? 'Stopped the Llama server this tool had started.' : 'This tool has no Llama server running (one you started yourself is left alone).');
    return;
  }
  if (cmd === 'chat') {
    // the user talks to the model in this terminal; the server is stopped again afterwards
    const exe = findOllama();
    if (!exe) throw new Error('Ollama is not set up yet: node scripts/llama-setup.js install --yes');
    if (!DEFAULT_BASE.test(s.llm.baseUrl)) throw new Error(`Your Llama settings point to ${s.llm.baseUrl}: chat with that server's own tools.`);
    if (!(await waitUp(s, { check, sleep }, 2))) { startDetached(exe); if (!(await waitUp(s, { check, sleep }, 60))) throw new Error('Ollama does not start. Restart the computer, then try again.'); } else await adoptServer();
    const names = await ollamaModels(s);
    if (names && !hasName(names, model)) throw new Error(`The model ${model} is not downloaded. Downloaded: ${names.join(', ') || 'none'}. Use --model <name>, or node scripts/llama-setup.js install --yes.`);
    console.log(`Talking to ${model}, on this computer only. Type a question and press Enter; /bye ends. (Ctrl+C stops a long answer.)\n`);
    for (const sig of ['SIGINT', 'SIGBREAK']) { process.removeAllListeners(sig); process.on(sig, () => {}); } // Ctrl+C belongs to the chat
    const talk = spawn(exe, ['run', model], { stdio: 'inherit', env: { ...process.env, OLLAMA_HOST: '127.0.0.1:11434' } });
    await new Promise((r) => { talk.on('exit', r); talk.on('error', r); });
    return; // the server this started is stopped as this ends
  }
  const st = await setupStatus(s);
  if (cmd === 'status') {
    console.log(`Local Llama (${s.llm.model}): ${st.status}. ${st.reason || ''}`.trim());
    const exe = findOllama();
    if (exe) console.log(`Ollama: ${exe}\nModels: ${process.env.OLLAMA_MODELS || path.join(os.homedir(), '.ollama', 'models')}\nTalk to it: node scripts/llama-setup.js chat`);
    if (st.downloadGb) console.log(`Setting it up downloads about ${st.downloadGb} GB and needs about ${st.needGb} GB of free space (${st.freeGb ?? '?'} GB free). Memory: ${st.ramGb} GB (8 GB or more is best).`);
    return;
  }
  if (cmd !== 'install') throw new Error('Commands: status, install --yes, chat [--model m], stop');
  if (st.status === 'ready') { console.log('The local Llama is ready already.'); return; }
  if (st.downloadGb && !opts.yes) {
    console.log(`This downloads about ${st.downloadGb} GB (Ollama and the Llama model), which takes 20 to 60 minutes on a typical connection. Ask the user, then run again with --yes.`);
    process.exitCode = 2; return;
  }
  const ok = await setupLlama(s);
  if (ok) console.log('Llama is set up. Its server stops again now; the tool starts it only while it needs it. To talk to it yourself: node scripts/llama-setup.js chat');
  process.exitCode = ok ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
