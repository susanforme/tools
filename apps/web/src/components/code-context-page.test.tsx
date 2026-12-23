// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { Route } from '../routes/code-context';

vi.mock('@/hooks/useQueryParams', async () => {
  const { useState } = await import('react');
  return {
    StringParam: {},
    useQueryParam: (_key: string, _param: unknown, initial: string) =>
      useState(initial),
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

function projectFile(path: string, content: string): File {
  const file = new File([content], path.split('/').at(-1)!);
  Object.defineProperties(file, {
    webkitRelativePath: { value: path },
    arrayBuffer: {
      value: async () => new TextEncoder().encode(content).buffer,
    },
  });
  return file;
}

it('previews a selected project while excluding environment files', async () => {
  const CodeContextPage = Route.options.component!;
  const { container } = render(
    <StrictMode>
      <CodeContextPage />
    </StrictMode>,
  );
  fireEvent.change(container.querySelector('input[type=file]')!, {
    target: {
      files: [
        projectFile('project/src/main.ts', 'export const app = 1;'),
        projectFile('project/.env', 'FIXTURE_VALUE=hidden'),
      ],
    },
  });
  fireEvent.click(
    await screen.findByRole('button', { name: 'codeContext.generate' }),
  );
  const preview = await screen.findByRole<HTMLTextAreaElement>('textbox', {
    name: 'codeContext.preview',
  });
  expect(preview.value).toContain('src/main.ts');
  expect(preview.value).toContain('export const app = 1');
  expect(preview.value).not.toContain('FIXTURE_VALUE');
});
