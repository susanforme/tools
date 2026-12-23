import { describe, expect, it } from 'vitest';
import {
  buildContextBundle,
  CONTEXT_LIMITS,
  formatContextBundle,
  scanContextProject,
  type ContextFile,
} from './code-context';

function projectFile(path: string, content: BlobPart = 'file'): ContextFile {
  return { path: 'workspace/' + path, file: new File([content], path) };
}

describe('project context packaging', () => {
  it('applies nested and custom ignore rules and always excludes common secret paths', async () => {
    const project = await scanContextProject(
      [
        projectFile('.gitignore', '*.log\ncache/\n'),
        projectFile(
          'src/.gitignore',
          '!cache/\n!keep.log\n/notes.txt\n*.min.js\n',
        ),
        projectFile('src/cache/keep.ts'),
        projectFile('src/keep.log'),
        projectFile('src/nested/notes.txt'),
        projectFile('src/nested/app.min.js'),
        projectFile('src/notes.txt'),
        projectFile('shipped.log'),
        projectFile('ignored.log'),
        projectFile('node_modules/mod/index.js'),
        projectFile('src/.env.local'),
        projectFile('.git/config'),
        projectFile('public/logo.png'),
        projectFile('large.json', new Uint8Array(CONTEXT_LIMITS.fileBytes + 1)),
      ],
      '!shipped.log\n!src/.env.local',
    );

    expect(project.name).toBe('workspace');
    expect(project.files.map(({ path }) => path)).toEqual([
      '.gitignore',
      'shipped.log',
      'src/.gitignore',
      'src/cache/keep.ts',
      'src/keep.log',
      'src/nested/notes.txt',
    ]);
    expect(project.skipped).toEqual({
      excluded: 3,
      ignored: 3,
      large: 1,
      nonText: 1,
    });
  });

  it('uses safe Markdown fences and skips invalid UTF-8 and output overflow', async () => {
    const largeText = '界'.repeat(Math.floor(CONTEXT_LIMITS.fileBytes / 3));
    const bundle = await buildContextBundle([
      projectFile('readme`.md', '开头\n```ts\nconst x = 1;\n```'),
      projectFile('raw', new Uint8Array([0xff, 0x00, 0x21])),
      ...Array.from({ length: 10 }, (_, index) =>
        projectFile(`large-${index}.txt`, largeText),
      ),
      projectFile('end', 'small file'),
    ]);
    const markdown = formatContextBundle(bundle, 'markdown');
    const text = formatContextBundle(bundle, 'text');

    expect(markdown).toContain('## `` workspace/readme`.md ``\n\n````\n');
    expect(markdown).toContain('const x = 1;\n```\n````');
    expect(markdown).toContain('small file');
    expect(text).toContain('--- workspace/readme`.md ---\n开头');
    expect(bundle.skipped).toEqual({ nonText: 1, read: 0, budget: 3 });
    expect(new TextEncoder().encode(markdown).length).toBeLessThanOrEqual(
      CONTEXT_LIMITS.bundleBytes,
    );
  });

  it('scopes rules inside directory names containing pattern characters', async () => {
    const project = await scanContextProject(
      [
        projectFile('src/[draft]/.gitignore', '*.tmp\n\\#notes\n\\!notes'),
        projectFile('src/[draft]/deep/test.tmp'),
        projectFile('src/[draft]/deep/#notes'),
        projectFile('src/[draft]/!notes'),
        projectFile('src/d/deep/test.tmp'),
      ],
      '',
    );
    expect(project.files.map(({ path }) => path)).toEqual([
      'src/[draft]/.gitignore',
      'src/d/deep/test.tmp',
    ]);
  });
});
