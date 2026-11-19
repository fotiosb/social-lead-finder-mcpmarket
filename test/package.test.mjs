import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { validate, zip } from '../tools/package-skill.mjs';

test('skill folder passes the packaging checks', () => {
  const { errors, files } = validate();
  assert.deepEqual(errors, []);
  assert.ok(files.some((f) => f.rel === 'SKILL.md'));
  assert.ok(files.every((f) => !f.rel.includes('node_modules')));
});

test('zip writer produces a readable archive', () => {
  const data = Buffer.from('hello hello hello');
  const buf = zip([{ name: 'SKILL.md', data }]);
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  const nameLen = buf.readUInt16LE(26);
  const compLen = buf.readUInt32LE(18);
  const comp = buf.subarray(30 + nameLen, 30 + nameLen + compLen);
  assert.equal(buf.subarray(30, 30 + nameLen).toString(), 'SKILL.md');
  assert.deepEqual(zlib.inflateRawSync(comp), data);
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50);
});

test('validator flags control characters and npm imports', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'slf-pkg-')), 'social-lead-finder');
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: social-lead-finder\ndescription: test skill\n---\n# x\n');
  fs.writeFileSync(path.join(dir, 'scripts', 'a.mjs'), `const ok = 1;\nconst re = /x${String.fromCharCode(8)}/;\n`);
  const { errors } = validate(dir);
  assert.ok(errors.some((e) => /a\.mjs: control character at line 2/.test(e)), errors.join('; '));
  fs.writeFileSync(path.join(dir, 'scripts', 'b.js'), "import x from 'left-pad';\nimport y from './a.mjs';\nimport z from 'node:fs';\n");
  const r2 = validate(dir);
  assert.ok(r2.errors.some((e) => /b\.js: imports an npm package/.test(e)), r2.errors.join('; '));
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});
