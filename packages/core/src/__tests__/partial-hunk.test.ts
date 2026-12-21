import { extractPythonImports, extractTypeScriptImports } from '../parsers/dependency-parser';

const hunk = (...rows: string[]): string => ['@@ -10,6 +10,9 @@', ...rows].join('\n');

describe('imports in partial hunks of modified files', () => {
  it('finds TypeScript imports when the added lines do not parse as a program', () => {
    const imports = extractTypeScriptImports(
      hunk(
        "+import a from 'real-one';",
        ' function x() {',
        '+  if (y) {',
        '+    const z = require("real-two");',
        "+} from 'real-three';",
        "+// import nope from 'commented';",
        "+const s = 'import fake from \"in-a-string\"';"
      ),
      'a.ts'
    );
    expect(imports.map((i) => i.source).sort()).toEqual(['real-one', 'real-three', 'real-two']);
    expect(imports.find((i) => i.source === 'real-one')?.line).toBe(10);
  });

  it('finds Python imports when the hunk has a dangling indent', () => {
    const imports = extractPythonImports(
      hunk('+    import inner_dep', '+from other_dep import thing', '+  ) -> None:', '+import the docs say so')
    );
    expect(imports.map((i) => i.module).sort()).toEqual(['inner_dep', 'other_dep']);
  });
});
