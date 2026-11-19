#!/usr/bin/env node
// Validates skill/social-lead-finder (Agent Skills format, for MCP Market) and zips it
// (SKILL.md at the zip root) into dist/.  Usage: node tools/package-skill.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_DIR = path.join(ROOT, 'skill', 'social-lead-finder');

const LIMITS = { totalBytes: 5 * 1024 * 1024, files: 100, scriptBytes: 48 * 1024 };
const BINARY_EXT = /\.(exe|dll|so|dylib|bin|app|dmg|msi|deb|rpm|wasm|class|jar|war)$/i;
const RISKY = [
  [/\beval\(|new Function\(|execSync\(|spawnSync\(|shell:\s*true/, 'dynamic code or shell execution'],
  [/os\.system|shell\s*=\s*True|chmod\s+777|curl[^\n|]*\|\s*(ba)?sh|rm\s+-rf\s+\//, 'dangerous command'],
  [/ignore (all )?previous instructions|do not tell the user|secretly/i, 'prompt-injection phrasing'],
  [/\b(sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|gh[opsu]_[A-Za-z0-9]{30,}|xox[abp]-[A-Za-z0-9-]{10,})/, 'possible secret'],
  [/atob\(|Buffer\.from\([^)]*base64|String\.fromCharCode/, 'encoded payload (looks like obfuscation)'],
];

function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return /^(node_modules|\.git|__pycache__)$/.test(e.name) ? [] : walk(full, base);
    return /^(\.DS_Store|Thumbs\.db)$/.test(e.name) ? [] : [{ full, rel: path.relative(base, full).split(path.sep).join('/') }];
  });
}

function frontmatter(md) {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (kv) fm[kv[1]] = kv[2].trim();
  }
  return fm;
}

export function validate(SKILL = SKILL_DIR) {
  const errors = []; const warnings = [];
  const files = walk(SKILL);
  const skillMd = files.find((f) => f.rel === 'SKILL.md');
  if (!skillMd) errors.push('SKILL.md missing at the skill root');
  else {
    const fm = frontmatter(fs.readFileSync(skillMd.full, 'utf8'));
    if (!fm) errors.push('SKILL.md has no frontmatter');
    else {
      if (!fm.name) errors.push('frontmatter: name missing');
      else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name)) errors.push('frontmatter: name must be lowercase letters, digits and hyphens');
      else if (fm.name !== path.basename(SKILL)) errors.push(`frontmatter: name "${fm.name}" should match folder "${path.basename(SKILL)}"`);
      if (!fm.description || fm.description.length < 50) errors.push('frontmatter: description missing or too short');
      if (fm.description && fm.description.length > 1024) warnings.push('frontmatter: description over 1024 characters');
      // the Agent Skills format (claude.ai uploads, MCP Market) allows only these top-level keys
      const extra = Object.keys(fm).filter((k) => !['name', 'description', 'license', 'allowed-tools', 'metadata'].includes(k));
      if (extra.length) errors.push(`frontmatter: unsupported key(s) ${extra.join(', ')} (put them under metadata)`);
    }
  }
  if (files.length > LIMITS.files) errors.push(`${files.length} files (keep it under ${LIMITS.files})`);
  let total = 0;
  for (const f of files) {
    const buf = fs.readFileSync(f.full);
    total += buf.length;
    if (BINARY_EXT.test(f.rel)) errors.push(`${f.rel}: executable file type`);
    if (/\.(mjs|js|cjs|py|sh|ts)$/.test(f.rel) && buf.length > LIMITS.scriptBytes) warnings.push(`${f.rel}: ${buf.length} bytes (large for a skill script)`);
    const text = buf.toString('utf8');
    // control characters make a text file look binary to marketplaces (and usually mean a mangled escape)
    const ctl = text.search(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/);
    if (ctl >= 0) errors.push(`${f.rel}: control character at line ${text.slice(0, ctl).split('\n').length} (looks binary)`);
    for (const [re, why] of RISKY) if (re.test(text)) errors.push(`${f.rel}: ${why} (${text.match(re)[0].slice(0, 40)})`);
    // scripts may import Node built-ins and each other, but no npm packages (puppeteer-core is loaded from the user's folder at run time)
    if (/\.(mjs|js)$/.test(f.rel) && /\bimport\s.+from\s+['"](?!node:|\.\.?\/)/.test(text)) errors.push(`${f.rel}: imports an npm package (the skill must run with Node built-ins only)`);
  }
  if (total > LIMITS.totalBytes) warnings.push(`total ${total} bytes is over 5 MB`);
  return { errors, warnings, files, total };
}

// ---- minimal zip writer (deflate, no dependencies) ----
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function zip(entries) {
  const parts = []; const central = []; let offset = 0;
  const d = new Date(); const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8'); const comp = zlib.deflateRawSync(data, { level: 9 }); const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(dosTime, 12); cen.writeUInt16LE(dosDate, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    parts.push(local, nameBuf, comp); central.push(cen, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cenBuf = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cenBuf, end]);
}

function main() {
  const { errors, warnings, files, total } = validate();
  for (const w of warnings) console.warn(`warning: ${w}`);
  if (errors.length) { for (const e of errors) console.error(`error: ${e}`); process.exit(1); }
  console.log(`OK: ${files.length} files, ${total} bytes, SKILL.md frontmatter valid, no npm imports, no risky patterns.`);
  if (process.argv.includes('--check')) return;
  const md = fs.readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');
  const version = (frontmatter(md).version || (md.match(/^\s+version:\s*(\S+)/m) || [])[1] || '0.0.0').replace(/[^\w.-]/g, '');
  const entries = files.sort((a, b) => (a.rel === 'SKILL.md' ? -1 : b.rel === 'SKILL.md' ? 1 : a.rel.localeCompare(b.rel)))
    .map((f) => ({ name: f.rel, data: fs.readFileSync(f.full) }));
  const out = path.join(ROOT, 'dist', `social-lead-finder-${version}.zip`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, zip(entries));
  console.log(`Wrote ${path.relative(ROOT, out)} (${fs.statSync(out).size} bytes): ${entries.map((e) => e.name).join(', ')}`);
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) main();
