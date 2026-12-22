import type { FindingInput } from '@vouch/types';
import { DEFAULT_REPO_CONFIG, shouldIgnorePackage, type RepoConfig } from '../config/repo-config';
import { addedLinesWithNumbers } from '../parsers/diff-lines';
import { parseAddedPyprojectDeps, requirementLineName } from '../parsers/pyproject';
import { RegistryClient, defaultRegistryClient } from '../parsers/registry-client';

export type PypiAnalyzer = {
  analyzeRequirementsTxt(patch: string, filePath: string): Promise<{ findings: FindingInput[] }>;
  analyzePyprojectToml(patch: string, filePath: string): Promise<{ findings: FindingInput[] }>;
  analyzeImportStatement(
    moduleName: string,
    filePath: string,
    line: number,
    raw: string
  ): Promise<FindingInput | null>;
};

/**
 * Common Python imports whose PyPI distribution name differs from the module name.
 * Without this map, `import cv2` would be flagged because there is no "cv2" project.
 */
const IMPORT_TO_DISTRIBUTION: Record<string, string> = {
  cv2: 'opencv-python',
  PIL: 'pillow',
  pil: 'pillow',
  yaml: 'pyyaml',
  sklearn: 'scikit-learn',
  skimage: 'scikit-image',
  bs4: 'beautifulsoup4',
  dotenv: 'python-dotenv',
  dateutil: 'python-dateutil',
  jwt: 'pyjwt',
  Crypto: 'pycryptodome',
  OpenSSL: 'pyopenssl',
  serial: 'pyserial',
  usb: 'pyusb',
  magic: 'python-magic',
  fitz: 'pymupdf',
  docx: 'python-docx',
  pptx: 'python-pptx',
  github: 'pygithub',
  googleapiclient: 'google-api-python-client',
  mpl_toolkits: 'matplotlib',
  attr: 'attrs',
  psycopg2: 'psycopg2-binary',
};

function resolveDistributionName(moduleName: string): string {
  return IMPORT_TO_DISTRIBUTION[moduleName] ?? moduleName;
}

/**
 * A project NAMED in a manifest that PyPI does not know cannot be installed:
 * strong evidence. A module IMPORTED in code often differs from its PyPI
 * distribution name (or is first-party/vendored), so a miss is only a hint.
 */
const CONFIDENCE_DECLARED = 0.9;
const CONFIDENCE_IMPORTED = 0.5;

function createAnalyzePyModule(registry: RegistryClient) {
  return async function analyzePyModule(
    moduleName: string,
    filePath: string,
    line: number,
    raw: string,
    declared: boolean
  ): Promise<FindingInput | null> {
    const meta = await registry.getPypiPackage(resolveDistributionName(moduleName));
    if (meta.exists) {
      return null;
    }
    // Skip when the registry could not be reached — "unknown" is not "missing".
    if (!meta.verified) {
      return null;
    }
    return {
      ruleId: 'hallucination.pypi',
      type: 'hallucination',
      severity: 'medium',
      confidence: declared ? CONFIDENCE_DECLARED : CONFIDENCE_IMPORTED,
      filePath,
      lineStart: line,
      lineEnd: line,
      title: `PyPI project not found: ${moduleName}`,
      description: `Could not verify \`${raw}\` on PyPI (project may be private, renamed, or nonexistent).`,
      codeSnippet: raw,
    };
  };
}

export function createPypiAnalyzer(
  registry: RegistryClient,
  config: RepoConfig = DEFAULT_REPO_CONFIG
): PypiAnalyzer {
  const analyzePyModule = createAnalyzePyModule(registry);

  return {
    async analyzeRequirementsTxt(patch: string, filePath: string): Promise<{ findings: FindingInput[] }> {
      const findings: FindingInput[] = [];
      for (const { text, line } of addedLinesWithNumbers(patch)) {
        const name = requirementLineName(text);
        if (name && !shouldIgnorePackage(name, config)) {
          const f = await analyzePyModule(name, filePath, line, name, true);
          if (f) {
            findings.push(f);
          }
        }
      }
      return { findings };
    },

    async analyzePyprojectToml(patch: string, filePath: string): Promise<{ findings: FindingInput[] }> {
      const findings: FindingInput[] = [];
      for (const dep of parseAddedPyprojectDeps(patch)) {
        if (shouldIgnorePackage(dep.name, config)) {
          continue;
        }
        const f = await analyzePyModule(dep.name, filePath, dep.line, dep.name, true);
        if (f) {
          findings.push(f);
        }
      }
      return { findings };
    },

    async analyzeImportStatement(
      moduleName: string,
      filePath: string,
      line: number,
      raw: string
    ): Promise<FindingInput | null> {
      if (shouldIgnorePackage(moduleName, config)) {
        return null;
      }
      return analyzePyModule(moduleName, filePath, line, raw, false);
    },
  };
}

export const pypiAnalyzer = createPypiAnalyzer(defaultRegistryClient);
