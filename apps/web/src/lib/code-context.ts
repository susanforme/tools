import type { Ignore } from 'ignore';

export type ContextFile = { path: string; file: File };
export type ContextFormat = 'markdown' | 'text';
type ContextSkip = 'excluded' | 'ignored' | 'large' | 'nonText';
type DirectoryRules = { project: Ignore; effective: Ignore };

export type ContextProject = {
  name: string;
  files: ContextFile[];
  skipped: Record<ContextSkip, number>;
  rules: string;
};

export const CONTEXT_LIMITS = {
  inputFiles: 20000,
  fileBytes: 256 * 1024,
  bundleBytes: 2 * 1024 * 1024,
  ruleBytes: 32 * 1024,
  repositoryRuleBytes: 512 * 1024,
} as const;

const EXCLUDED_DIRECTORIES = new Set([
  '.git',
  '.hg',
  '.svn',
  '.ssh',
  '.gnupg',
  '.aws',
  '.docker',
  '.terraform',
  '.kube',
  '.venv',
  'node_modules',
  '__pycache__',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  'dist',
  'build',
  'coverage',
]);

const EXCLUDED_FILES =
  /^(?:\.env(?:\..*)?|\.envrc|\.npmrc|\.pypirc|\.netrc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|credentials(?:\.[^/]+)?|secrets?(?:\.(?:json|ya?ml|toml|ini))?)$/i;
const SECRET_EXTENSION = /\.(?:key|pem|pfx|p12|jks|keystore)$/i;
const BINARY_EXTENSION =
  /\.(?:png|jpe?g|webp|gif|bmp|ico|avif|heic|pdf|zip|gz|bz2|xz|7z|rar|woff2?|ttf|otf|eot|wasm|exe|dll|so|dylib|o|a|class|jar|pyc|sqlite3?|db|mp[34]|wav|ogg|flac|mov|webm)$/i;

function defaultExcluded(path: string): boolean {
  const parts = path.toLowerCase().split('/');
  const basename = parts.pop()!;
  return (
    parts.some((part) => EXCLUDED_DIRECTORIES.has(part)) ||
    basename === '.git' ||
    EXCLUDED_FILES.test(basename) ||
    SECRET_EXTENSION.test(basename)
  );
}

function validPath(path: string): boolean {
  return (
    path.length <= 2048 &&
    !/[\\\u0000-\u001f\u007f]/u.test(path) &&
    !/^[A-Z]:/i.test(path) &&
    path.split('/').every((part) => part && part !== '.' && part !== '..') &&
    path.split('/').length <= 64
  );
}

// 子目录规则的锚点相对于该 .gitignore 所在目录。
function scopeIgnorePatterns(directory: string, rules: string): string[] {
  const prefix = '/' + directory.replace(/[?*[\]]/g, '\\$&');
  return rules
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .flatMap((line) => {
      if (!line.trim() || line.startsWith('#')) return [];
      const negative = line.startsWith('!');
      const pattern = negative ? line.slice(1) : line;
      if (!pattern.trim()) return [];
      const local = pattern.replace(/^\//, '');
      const anchored =
        pattern.startsWith('/') || local.replace(/\/$/, '').includes('/');
      return [
        `${negative ? '!' : ''}${prefix}${anchored ? '' : '**/'}${local}`,
      ];
    });
}

const encoder = new TextEncoder();

export async function scanContextProject(
  files: readonly ContextFile[],
  rules: string,
): Promise<ContextProject> {
  if (encoder.encode(rules).length > CONTEXT_LIMITS.ruleBytes)
    throw new Error('rulesLimit');

  const { default: ignore } = await import('ignore');
  const firstSlash = files[0]?.path.indexOf('/') ?? -1;
  const root = firstSlash > 0 ? files[0]!.path.slice(0, firstSlash) : '';
  const prefix =
    root &&
    validPath(root) &&
    files.every(({ path }) => path.startsWith(root + '/'))
      ? root + '/'
      : '';
  const name = prefix ? root : '';
  const skipped = { excluded: 0, ignored: 0, large: 0, nonText: 0 };
  const byPath = new Map<string, File>();

  for (const input of files) {
    const path = input.path.slice(prefix.length);
    if (!validPath(path) || defaultExcluded(path) || byPath.has(path)) {
      skipped.excluded++;
    } else {
      byPath.set(path, input.file);
      if (byPath.size > CONTEXT_LIMITS.inputFiles)
        throw new Error('inputLimit');
    }
  }

  const customMatcher = ignore({ ignorecase: false }).add(rules);
  const directoryCache = new Map<string, Promise<DirectoryRules | null>>();
  const rootRules = {
    project: ignore({ ignorecase: false }),
    effective: customMatcher,
  };
  let repositoryRuleBytes = 0;

  function getRules(directory: string): Promise<DirectoryRules | null> {
    const cached = directoryCache.get(directory);
    if (cached) return cached;

    const pending = (async () => {
      const parent = directory.slice(
        0,
        directory.lastIndexOf('/', directory.length - 2) + 1,
      );
      const inherited = directory ? await getRules(parent) : rootRules;
      if (!inherited || (directory && inherited.effective.ignores(directory)))
        return null;
      const file = byPath.get(directory + '.gitignore');
      if (!file) return inherited;

      repositoryRuleBytes += file.size;
      if (
        file.size > CONTEXT_LIMITS.ruleBytes ||
        repositoryRuleBytes > CONTEXT_LIMITS.repositoryRuleBytes
      ) {
        throw new Error('rulesLimit');
      }
      const source = await file.text();
      const project = ignore({ ignorecase: false })
        .add(inherited.project)
        .add(directory ? scopeIgnorePatterns(directory, source) : source);
      const effective = ignore({ ignorecase: false })
        .add(project)
        .add(customMatcher);
      return { project, effective };
    })();
    directoryCache.set(directory, pending);
    return pending;
  }

  const candidates: ContextFile[] = [];
  for (const [path, file] of [...byPath].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    const directory = path.slice(0, path.lastIndexOf('/') + 1);
    const applied = await getRules(directory);
    if (!applied || applied.effective.ignores(path)) skipped.ignored++;
    else if (file.size > CONTEXT_LIMITS.fileBytes) skipped.large++;
    else if (BINARY_EXTENSION.test(path)) skipped.nonText++;
    else candidates.push({ path, file });
  }

  return { name, files: candidates, skipped, rules };
}

type ContextChunk = { markdown: string; text: string };
export type ContextBundle = {
  chunks: ContextChunk[];
  skipped: { nonText: number; read: number; budget: number };
};

function tickFence(text: string, minLength: number): string {
  let length = minLength;
  for (const ticks of text.matchAll(/`+/g)) {
    length = Math.max(length, ticks[0].length + 1);
  }
  return '`'.repeat(length);
}

function section(path: string, content: string): ContextChunk {
  const pathFence = tickFence(path, 1);
  const contentFence = tickFence(content, 3);
  const body = content.endsWith('\n') ? content : content + '\n';
  return {
    markdown: `## ${pathFence} ${path} ${pathFence}\n\n${contentFence}\n${body}${contentFence}\n\n`,
    text: `--- ${path} ---\n${body}\n`,
  };
}

export async function buildContextBundle(
  files: readonly ContextFile[],
): Promise<ContextBundle> {
  const chunks: ContextChunk[] = [];
  const skipped = { nonText: 0, read: 0, budget: 0 };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let markdownBytes = 0;
  let textBytes = 0;

  for (const { path, file } of files) {
    if (file.size > CONTEXT_LIMITS.fileBytes) {
      skipped.budget++;
      continue;
    }
    if (
      Math.max(markdownBytes, textBytes) + file.size >
      CONTEXT_LIMITS.bundleBytes
    ) {
      skipped.budget++;
      continue;
    }

    let bytes: ArrayBuffer;
    try {
      bytes = await file.arrayBuffer();
    } catch {
      skipped.read++;
      continue;
    }

    let content: string;
    try {
      content = decoder.decode(bytes);
    } catch {
      skipped.nonText++;
      continue;
    }
    if (/[\u0000-\u0008\u000e-\u001f\u007f]/u.test(content)) {
      skipped.nonText++;
      continue;
    }
    const chunk = section(path, content);
    const nextMarkdownBytes =
      markdownBytes + encoder.encode(chunk.markdown).length;
    const nextTextBytes = textBytes + encoder.encode(chunk.text).length;
    if (
      Math.max(nextMarkdownBytes, nextTextBytes) > CONTEXT_LIMITS.bundleBytes
    ) {
      skipped.budget++;
      continue;
    }
    markdownBytes = nextMarkdownBytes;
    textBytes = nextTextBytes;
    chunks.push(chunk);
  }

  return { chunks, skipped };
}

export function formatContextBundle(
  bundle: ContextBundle,
  format: ContextFormat,
): string {
  return bundle.chunks.map((chunk) => chunk[format]).join('');
}
