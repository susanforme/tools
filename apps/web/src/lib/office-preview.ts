export const OFFICE_FORMATS = {
  word: ['docx', 'doc', 'odt'],
  excel: ['xlsx', 'xls', 'xlsm', 'ods', 'csv', 'tsv'],
  slides: ['pptx', 'ppt', 'odp'],
  pdf: ['pdf'],
} as const;

const EXTENSIONS = Object.values(OFFICE_FORMATS).flat();
export const OFFICE_ACCEPT = EXTENSIONS.map((ext) => '.' + ext).join(',');
export const MAX_OFFICE_MB = 20;

export function officeFormat(file: Pick<File, 'name' | 'size'>) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  const format = EXTENSIONS.find((ext) => ext === extension);
  if (!file.name.includes('.') || !format) throw new Error('type');
  if (!file.size) throw new Error('empty');
  if (file.size > MAX_OFFICE_MB * 1024 * 1024) throw new Error('size');
  return format;
}

export type OfficeFormat = ReturnType<typeof officeFormat>;

// 旧格式在编辑器内会转换为对应的 OOXML 文档。
export function officeExportFormat(format: OfficeFormat): string {
  switch (format) {
    case 'doc':
    case 'odt':
      return 'docx';
    case 'xls':
    case 'ods':
    case 'csv':
    case 'tsv':
      return 'xlsx';
    case 'ppt':
    case 'odp':
      return 'pptx';
    default:
      return format;
  }
}
