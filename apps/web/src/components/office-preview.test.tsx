// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ComponentType } from 'react';
import type { DocViewerProps } from '@p10node/office-engine';
import { afterEach, expect, it, vi } from 'vitest';
import {
  MAX_OFFICE_MB,
  officeExportFormat,
  officeFormat,
} from '@/lib/office-preview';
import { Route } from '@/routes/office-preview';
import { downloadBlob } from '@/lib/download';

vi.mock('@/lib/download', () => ({ downloadBlob: vi.fn() }));
vi.mock('@/hooks/use-theme', () => ({ useTheme: () => ({ theme: 'light' }) }));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: vi.fn(),
}));
vi.mock('@p10node/office-engine/locales/zh-cn', () => ({
  zhCn: { bar: {}, file: {} },
}));
vi.mock('@p10node/office-engine', () => ({
  en: { bar: {}, file: {} },
  DocViewer: ({ src, editable, onDirtyChange, onSave }: DocViewerProps) => {
    if (!editable || !(src instanceof File)) return null;
    return (
      <>
        <p>{src.name}</p>
        <button onClick={() => onDirtyChange?.(true)}>modify</button>
        <button
          onClick={async () => {
            await onSave?.(new Blob(['edited']), src.name);
            onDirtyChange?.(false);
          }}
        >
          save
        </button>
      </>
    );
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh' } }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('导出格式与编辑器的 Office 转换规则一致', () => {
  expect(officeExportFormat('docx')).toBe('docx');
  expect(officeExportFormat('xlsm')).toBe('xlsm');
  expect(officeExportFormat('odt')).toBe('docx');
  expect(officeExportFormat('xls')).toBe('xlsx');
  expect(officeExportFormat('csv')).toBe('xlsx');
  expect(officeExportFormat('odp')).toBe('pptx');
});

it('在编辑器中保护未导出的改动，下载修改后的文件并关闭文档', async () => {
  const Page = Route.options.component as ComponentType;
  const { container } = render(<Page />);
  const file = new File(['original'], 'demo.docx');
  fireEvent.change(container.querySelector('input')!, {
    target: { files: [file] },
  });
  fireEvent.click(await screen.findByText('modify'));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByLabelText('officePreview.close'));
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByText('officePreview.unsaved')).toBeTruthy();
  fireEvent.click(screen.getByText('save'));
  await waitFor(() =>
    expect(screen.queryByText('officePreview.unsaved')).toBeNull(),
  );
  expect(downloadBlob).toHaveBeenCalledWith(
    expect.objectContaining({ size: 6 }),
    file.name,
  );
  fireEvent.click(screen.getByLabelText('officePreview.close'));
  expect(screen.getByText('officePreview.choose')).toBeTruthy();
  expect(confirm).toHaveBeenCalledOnce();
});

it('识别大小写不同的格式，拒绝空文件、未知格式和过大文件', () => {
  for (const ext of ['DOCX', 'XLSX', 'PPTX', 'Xls', 'pdf', 'ODT', 'CSV']) {
    expect(officeFormat({ name: 'sample.' + ext, size: 1 })).toBe(
      ext.toLowerCase(),
    );
  }
  expect(() => officeFormat({ name: 'docx', size: 1 })).toThrow('type');
  expect(() => officeFormat({ name: 'a.docx.exe', size: 1 })).toThrow('type');
  expect(() => officeFormat({ name: 'a.xlsx', size: 0 })).toThrow('empty');
  expect(() =>
    officeFormat({ name: 'a.docx', size: MAX_OFFICE_MB * 1024 * 1024 + 1 }),
  ).toThrow('size');
});

it('快速切换文件时直接编辑最后选择的文件', async () => {
  const Page = Route.options.component as ComponentType;
  const { container } = render(<Page />);
  for (const name of ['old.docx', 'new.xlsx']) {
    const file = new File(['sample'], name);
    fireEvent.change(container.querySelector('input')!, {
      target: { files: [file] },
    });
  }
  expect(await screen.findByText('new.xlsx')).toBeTruthy();
  expect(screen.queryByText('old.docx')).toBeNull();
  expect(screen.getByText('modify')).toBeTruthy();
});
