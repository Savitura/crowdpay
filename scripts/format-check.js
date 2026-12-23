const { spawnSync } = require('node:child_process');
const path = require('node:path');

const workspaceRoot = path.resolve(__dirname, '..');
const prettierExtensions = /\.(?:[cm]?js|jsx|json|md|ya?ml|css|html)$/i;

function changedFiles({ baseSha, workspace, sourceDirectories, cwd = workspaceRoot }) {
  const changed = spawnSync(
    'git',
    ['diff', '-z', '--name-only', '--diff-filter=ACMR', `${baseSha}...HEAD`],
    { cwd, encoding: 'utf8' }
  );
  if (changed.status !== 0) {
    const error = new Error(changed.stderr || 'git diff failed');
    error.status = changed.status || 1;
    throw error;
  }

  const prefixes = sourceDirectories.map((directory) => `${workspace}/${directory}/`);
  return changed.stdout
    .split('\0')
    .filter(
      (file) => prefixes.some((prefix) => file.startsWith(prefix)) && prettierExtensions.test(file)
    )
    .map((file) => file.slice(workspace.length + 1));
}

function main() {
  const workspace = path.relative(workspaceRoot, process.cwd());
  const sourceDirectories = {
    backend: ['src', 'db', 'scripts'],
    frontend: ['src'],
  }[workspace];

  if (!sourceDirectories) {
    console.error('Run format:check from the backend or frontend workspace.');
    process.exit(1);
  }

  const baseSha = process.env.FORMAT_BASE_SHA;
  let files = sourceDirectories;

  if (baseSha) {
    try {
      files = changedFiles({ baseSha, workspace, sourceDirectories });
    } catch (error) {
      process.stderr.write(error.message);
      process.exit(error.status);
    }

    if (!files.length) {
      console.log('No changed Prettier-supported files to check.');
      process.exit(0);
    }
  }

  const prettier = path.join(process.cwd(), 'node_modules', '.bin', 'prettier');
  const result = spawnSync(prettier, ['--check', ...files], { stdio: 'inherit' });
  // Exit with Prettier's status; fall back to 1 only if it never produced a
  // status (e.g. killed by a signal). Using `|| 1` here would turn a successful
  // run (status 0) into a failure, since `0 || 1 === 1`.
  process.exit(result.status ?? 1);
}

if (require.main === module) main();

module.exports = { changedFiles };
