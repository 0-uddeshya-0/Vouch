/**
 * Helpers for turning module specifiers into registry package names / top-level modules.
 */

const NODE_BUILTINS = new Set(
  [
    'assert',
    'async_hooks',
    'buffer',
    'child_process',
    'cluster',
    'console',
    'constants',
    'crypto',
    'dgram',
    'diagnostics_channel',
    'dns',
    'domain',
    'events',
    'fs',
    'http',
    'http2',
    'https',
    'inspector',
    'module',
    'net',
    'os',
    'path',
    'perf_hooks',
    'process',
    'punycode',
    'querystring',
    'readline',
    'repl',
    'stream',
    'string_decoder',
    'sys',
    'timers',
    'tls',
    'trace_events',
    'tty',
    'url',
    'util',
    'v8',
    'vm',
    'wasi',
    'worker_threads',
    'zlib',
  ].flatMap((m) => [m, `node:${m}`])
);

/** Minimal stdlib set; extend as needed */
const PYTHON_STDLIB = new Set([
  'abc',
  'aifc',
  'argparse',
  'array',
  'ast',
  'asyncio',
  'atexit',
  'base64',
  'bdb',
  'binascii',
  'bisect',
  'builtins',
  'bz2',
  'calendar',
  'cgi',
  'cgitb',
  'chunk',
  'cmath',
  'cmd',
  'code',
  'codecs',
  'codeop',
  'collections',
  'colorsys',
  'compileall',
  'concurrent',
  'configparser',
  'contextlib',
  'contextvars',
  'copy',
  'copyreg',
  'cProfile',
  'crypt',
  'csv',
  'ctypes',
  'curses',
  'dataclasses',
  'datetime',
  'dbm',
  'decimal',
  'difflib',
  'dis',
  'distutils',
  'doctest',
  'email',
  'encodings',
  'enum',
  'errno',
  'faulthandler',
  'fcntl',
  'filecmp',
  'fileinput',
  'fnmatch',
  'fractions',
  'ftplib',
  'functools',
  'gc',
  'getopt',
  'getpass',
  'gettext',
  'glob',
  'graphlib',
  'grp',
  'gzip',
  'hashlib',
  'heapq',
  'hmac',
  'html',
  'http',
  'idlelib',
  'imaplib',
  'imghdr',
  'imp',
  'importlib',
  'inspect',
  'io',
  'ipaddress',
  'itertools',
  'json',
  'keyword',
  'lib2to3',
  'linecache',
  'locale',
  'logging',
  'lzma',
  'mailbox',
  'mailcap',
  'marshal',
  'math',
  'mimetypes',
  'mmap',
  'modulefinder',
  'multiprocessing',
  'netrc',
  'nis',
  'nntplib',
  'numbers',
  'operator',
  'optparse',
  'os',
  'ossaudiodev',
  'pathlib',
  'pdb',
  'pickle',
  'pickletools',
  'pipes',
  'pkgutil',
  'platform',
  'plistlib',
  'poplib',
  'posix',
  'posixpath',
  'pprint',
  'profile',
  'pstats',
  'pty',
  'pwd',
  'py_compile',
  'pyclbr',
  'pydoc',
  'queue',
  'quopri',
  'random',
  're',
  'readline',
  'reprlib',
  'resource',
  'rlcompleter',
  'runpy',
  'sched',
  'secrets',
  'select',
  'selectors',
  'shelve',
  'shlex',
  'shutil',
  'signal',
  'site',
  'smtpd',
  'smtplib',
  'sndhdr',
  'socket',
  'socketserver',
  'spwd',
  'sqlite3',
  'ssl',
  'stat',
  'statistics',
  'string',
  'stringprep',
  'struct',
  'subprocess',
  'sunau',
  'symtable',
  'sys',
  'sysconfig',
  'syslog',
  'tabnanny',
  'tarfile',
  'telnetlib',
  'tempfile',
  'termios',
  'test',
  'textwrap',
  'threading',
  'time',
  'timeit',
  'tkinter',
  'token',
  'tokenize',
  'trace',
  'traceback',
  'tracemalloc',
  'tty',
  'turtle',
  'turtledemo',
  'types',
  'typing',
  'unicodedata',
  'unittest',
  'urllib',
  'uu',
  'uuid',
  'venv',
  'warnings',
  'wave',
  'weakref',
  'webbrowser',
  'winreg',
  'winsound',
  'wsgiref',
  'xdrlib',
  'xml',
  'xmlrpc',
  'zipapp',
  'zipfile',
  'zipimport',
  'zlib',
  'zoneinfo',
]);

/**
 * Returns the npm package name for a module specifier, or '' when the specifier
 * cannot refer to a registry package (relative paths, absolute paths, tsconfig
 * path aliases like `@/lib/x` or `~/utils`, subpath imports like `#internal`).
 */
export function extractPackageName(specifier: string): string {
  const s = specifier.trim();
  if (!s) {
    return '';
  }
  if (s.startsWith('.') || s.startsWith('/') || s.startsWith('#') || s.startsWith('~')) {
    return '';
  }
  // Scheme-prefixed specifiers (https://cdn…, http:, data:, file:, npm:, jsr:) are
  // URL or protocol imports, never registry names. `node:` is kept so the
  // builtin filter can recognise it.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s) && !s.startsWith('node:')) {
    return '';
  }
  if (s.startsWith('@')) {
    const slash = s.indexOf('/', 1);
    if (slash === 1) {
      // '@/...' is a path alias, not a scoped package (scope name is empty)
      return '';
    }
    if (slash === -1) {
      return s;
    }
    const next = s.indexOf('/', slash + 1);
    if (next === -1) {
      return s;
    }
    return s.slice(0, next);
  }
  const slash = s.indexOf('/');
  if (slash === -1) {
    return s;
  }
  return s.slice(0, slash);
}

export function extractTopLevelModule(modulePath: string): string {
  const s = modulePath.trim();
  if (!s) {
    return '';
  }
  const dot = s.indexOf('.');
  if (dot === -1) {
    return s;
  }
  return s.slice(0, dot);
}

export function isNodeBuiltin(packageName: string): boolean {
  // The node: scheme is reserved for core modules, including ones that only exist
  // with the prefix (node:test, node:sqlite, node:sea) and newer than our list.
  return packageName.startsWith('node:') || NODE_BUILTINS.has(packageName);
}

export function isPythonStandardLibrary(moduleName: string): boolean {
  const top = extractTopLevelModule(moduleName);
  return PYTHON_STDLIB.has(top);
}
