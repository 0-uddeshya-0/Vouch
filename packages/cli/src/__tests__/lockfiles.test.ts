import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  collectComponents,
  componentsFromPnpmLock,
  componentsFromPom,
  componentsFromTomlLock,
  componentsFromYarnLock,
} from '../lockfiles';
import { purl } from '../sbom';

const ids = (list: Array<{ name: string; version: string }>) => list.map((c) => `${c.name}@${c.version}`);

describe('lockfile readers', () => {
  it('reads pnpm v6 and v9 keys, ignoring other sections', () => {
    const text = [
      'importers:', '  .:', '    dependencies:', '',
      'packages:', '  /lodash@4.17.15:', "  '@scope/a@1.2.3(react@18.0.0)':", '  zod@3.22.4:',
      'snapshots:', '  ignored@9.9.9:',
    ].join('\n');
    expect(ids(componentsFromPnpmLock(text))).toEqual(['lodash@4.17.15', '@scope/a@1.2.3', 'zod@3.22.4']);
  });

  it('reads yarn v1 and berry entries', () => {
    const text = [
      '# yarn lockfile v1', '"@babel/code-frame@^7.0.0", "@babel/code-frame@^7.1.0":', '  version "7.24.0"',
      'lodash@^4:', '  version "4.17.21"', '"ms@npm:2.1.2":', '  version: 2.1.2', '"me@workspace:.":', '  version: 0.0.0',
    ].join('\n');
    expect(ids(componentsFromYarnLock(text))).toEqual(['@babel/code-frame@7.24.0', 'lodash@4.17.21', 'ms@2.1.2']);
  });

  it('reads poetry/uv packages and skips the project itself', () => {
    const text = '[[package]]\nname = "Requests"\nversion = "2.31.0"\n\n[[package]]\nname = "me"\nversion = "0.1.0"\nsource = { editable = "." }\n';
    expect(ids(componentsFromTomlLock(text, 'uv.lock'))).toEqual(['requests@2.31.0']);
  });

  it('reads direct pom dependencies, resolving local properties only', () => {
    const xml = `<project><properties><jackson.version>2.9.8</jackson.version></properties><dependencies>
      <dependency><groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-databind</artifactId><version>\${jackson.version}</version>
        <exclusions><exclusion><groupId>x</groupId><artifactId>y</artifactId></exclusion></exclusions></dependency>
      <dependency><groupId>org.a</groupId><artifactId>inherited</artifactId></dependency>
      <!-- <dependency><groupId>g</groupId><artifactId>commented</artifactId><version>1.0</version></dependency> -->
    </dependencies></project>`;
    const found = componentsFromPom(xml);
    expect(ids(found)).toEqual(['com.fasterxml.jackson.core:jackson-databind@2.9.8']);
    expect(purl(found[0])).toBe('pkg:maven/com.fasterxml.jackson.core/jackson-databind@2.9.8');
  });

  it('walks a monorepo, skips node_modules and reports unparseable files', () => {
    const root = mkdtempSync(join(tmpdir(), 'vouch-'));
    mkdirSync(join(root, 'svc'));
    mkdirSync(join(root, 'node_modules'));
    writeFileSync(join(root, 'svc', 'requirements.txt'), 'flask==2.0.0\n');
    writeFileSync(join(root, 'node_modules', 'requirements.txt'), 'nope==1.0.0\n');
    writeFileSync(join(root, 'package-lock.json'), '{broken');
    const found = collectComponents(root);
    expect(ids(found.components)).toEqual(['flask@2.0.0']);
    expect(found.errors[0]).toContain('package-lock.json');
  });
});
