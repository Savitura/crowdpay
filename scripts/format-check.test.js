'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { changedFiles } = require('./format-check');

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(root, relativePath, contents) {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}

function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'format-check-'));
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'Format Check');
  git(root, 'config', 'user.email', 'format-check@example.invalid');
  git(root, 'config', 'core.quotePath', 'true');
  write(root, 'frontend/src/existing.js', 'export const a = 1;\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  return { root, base: git(root, 'rev-parse', 'HEAD') };
}

test('preserves Unicode, spaced and ordinary changed filenames exactly', (t) => {
  const { root, base } = makeRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const unicode = 'frontend/src/café-ünïcødé.jsx';
  const spaced = 'frontend/src/with some spaces.js';
  const ordinary = 'frontend/src/ordinary.js';
  for (const file of [unicode, spaced, ordinary]) write(root, file, 'export default 1;\n');
  write(root, 'frontend/src/notes.txt', 'not prettier\n');
  write(root, 'backend/src/other.js', 'module.exports = 1;\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'change');

  assert.match(git(root, 'diff', '--name-only', `${base}...HEAD`), /"frontend\/src\/caf\\/);

  const files = changedFiles({
    baseSha: base,
    workspace: 'frontend',
    sourceDirectories: ['src'],
    cwd: root,
  });

  assert.deepEqual(files.sort(), ['src/café-ünïcødé.jsx', 'src/ordinary.js', 'src/with some spaces.js']);
  for (const file of files) assert.ok(fs.existsSync(path.join(root, 'frontend', file)), file);
});

test('reports a git failure with its status', (t) => {
  const { root } = makeRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  assert.throws(
    () =>
      changedFiles({
        baseSha: 'not-a-revision',
        workspace: 'frontend',
        sourceDirectories: ['src'],
        cwd: root,
      }),
    (error) => error.status !== 0 && /not-a-revision/.test(error.message)
  );
});
