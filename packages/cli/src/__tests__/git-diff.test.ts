import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diffAgainst } from '../git';

describe('diffAgainst', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vouch-git-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('still shows content hidden by .gitattributes, prefix settings and odd names', () => {
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'base');
    git('checkout', '-q', '-b', 'topic');
    git('config', 'diff.noprefix', 'true');
    writeFileSync(join(dir, '.gitattributes'), '* -diff\n');
    writeFileSync(join(dir, 'we"ird.js'), "import x from 'x';\n");
    writeFileSync(join(dir, 'package.json'), '{}\n');
    git('add', '.');
    git('commit', '-q', '-m', 'change');

    const files = diffAgainst('main', dir);
    expect(files.find((f) => f.filename === 'we"ird.js')?.patch).toContain("+import x from 'x';");
    expect(files.find((f) => f.filename === 'package.json')?.content).toBe('{}\n');
  });
});
