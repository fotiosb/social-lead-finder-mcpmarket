import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SCRIPTS = path.join(ROOT, 'skill', 'social-lead-finder', 'scripts');
export const FIXTURES = path.join(ROOT, 'test', 'fixtures');

/** Fresh workspace with the raw fixtures copied in (date placeholders filled). */
export function workspace({ withRaw = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadfinder-test-'));
  const lf = path.join(dir, 'leadfinder');
  fs.mkdirSync(path.join(lf, 'raw'), { recursive: true });
  if (withRaw) {
    for (const f of fs.readdirSync(path.join(FIXTURES, 'raw'))) {
      const src = fs.readFileSync(path.join(FIXTURES, 'raw', f), 'utf8')
        .replaceAll('__RECENT__', new Date(Date.now() - 2 * 86400000).toISOString())
        .replaceAll('__OLD__', String(Math.floor((Date.now() - 90 * 86400000) / 1000)));
      fs.writeFileSync(path.join(lf, 'raw', f), src);
    }
  }
  return { dir, lf, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/**
 * Runs a skill script the way an agent would: from the user's project folder.
 * Async (not spawnSync) so an in-process mock HTTP server can answer it.
 */
export function run(script, args, { cwd, env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, script), ...args], {
      cwd, env: { ...process.env, ...env },
    });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

/** `rank.js init` flags for the two example niches used in the tests. */
export const BEAUTY = ['--name', 'Glow Clinic', '--location', 'Athens', '--offerings', 'botox,lip filler,microneedling',
  '--lead', 'people considering cosmetic injections or skin treatments', '--subject', 'anti-ageing and skin treatments',
  '--exclude', 'clinic,aesthetics,dr'];
export const BOOKKEEPING = ['--name', 'TidyBooks', '--offerings', 'bookkeeping for freelancers',
  '--lead', 'freelancers who struggle with taxes and expenses', '--subject', 'freelance taxes, invoicing, expenses',
  '--keywords', 'taxes,accountant,bookkeeping,track expenses,invoicing', '--exclude', 'accounting,bookkeeper'];

export const readQueue = (lf) => JSON.parse(fs.readFileSync(path.join(lf, 'questions.json'), 'utf8'));
