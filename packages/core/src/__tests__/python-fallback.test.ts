import { extractPythonImports, extractPythonImportsFromText } from '../parsers/dependency-parser';

describe('Python imports never silently disappear', () => {
  it('reads a source larger than the parser default buffer', () => {
    const lines = ['import requests', ...Array.from({ length: 3000 }, () => 'x = 1111111111')];
    const patch = `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join('\n')}`;
    expect(extractPythonImports(patch).map((i) => i.module)).toEqual(['requests']);
  });

  it('has a text reading for when the native parser fails', () => {
    const source = ['import os.path, numpy as np', 'from flask.views import View  # web', 'from . import local', 'important = 1'].join('\n');
    expect(extractPythonImportsFromText(source, [10, 11, 12, 13]).map((i) => `${i.line}:${i.module}`)).toEqual([
      '10:os',
      '10:numpy',
      '11:flask',
    ]);
  });
});
