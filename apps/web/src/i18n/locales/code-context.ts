export const codeContextZh = {
  codeContext: {
    title: 'AI 项目上下文打包',
    description: '将选中的项目文件打包为可复制的 Markdown 或纯文本。',
    pickFolder: '选择项目目录，或拖入目录',
    encoding: '支持 UTF-8 文本。单文件上限 256 KiB，导出上限 2 MiB。',
    additionalRules: '额外排除规则（.gitignore 语法）',
    apply: '应用规则',
    scan: '正在扫描目录…',
    filter: '筛选文件路径',
    includeShown: '选中筛选结果',
    excludeShown: '取消选中筛选结果',
    noFiles: '没有符合条件的文件。',
    noMatches: '没有与筛选条件匹配的文件。',
    fileSummary:
      '{{name}} · 可选 {{available}} 个，已选 {{selected}} 个（{{bytes}}），已跳过 {{skipped}} 个。',
    project: '项目',
    browsePage: '第 {{page}} / {{pages}} 页',
    previous: '上一页',
    next: '下一页',
    format: '输出格式',
    markdown: 'Markdown',
    text: '纯文本',
    generate: '生成预览',
    generating: '正在读取文件…',
    preview: '打包内容',
    packSummary:
      '已打包 {{count}} 个文件。跳过非文本或编码不支持 {{nonText}} 个、无法读取 {{read}} 个、达到大小上限 {{budget}} 个。',
    error: '处理失败：{{message}}',
    inputLimit: '排除常见依赖和敏感文件后，项目文件数仍超过 20,000。',
    rulesLimit: '单份规则最大 32 KiB，项目 .gitignore 总计最大 512 KiB。',
  },
};

export const codeContextEn = {
  codeContext: {
    title: 'AI Project Context',
    description: 'Pack selected project files into Markdown or plain text.',
    pickFolder: 'Choose or drop a project folder',
    encoding: 'UTF-8 text only. Up to 256 KiB per file and 2 MiB per export.',
    additionalRules: 'Extra exclusions (.gitignore syntax)',
    apply: 'Apply rules',
    scan: 'Scanning folder…',
    filter: 'Filter file paths',
    includeShown: 'Select matching files',
    excludeShown: 'Deselect matching files',
    noFiles: 'No eligible files.',
    noMatches: 'No files match this filter.',
    fileSummary:
      '{{name}} · {{available}} available, {{selected}} selected ({{bytes}}), {{skipped}} skipped.',
    project: 'Project',
    browsePage: 'Page {{page}} of {{pages}}',
    previous: 'Previous',
    next: 'Next',
    format: 'Output format',
    markdown: 'Markdown',
    text: 'Plain text',
    generate: 'Generate preview',
    generating: 'Reading files…',
    preview: 'Packed content',
    packSummary:
      '{{count}} files packed. Skipped {{nonText}} binary or unsupported text files, {{read}} unreadable, and {{budget}} over the size limit.',
    error: 'Could not process files: {{message}}',
    inputLimit:
      'More than 20,000 project files remain after default exclusions.',
    rulesLimit:
      'Rules are limited to 32 KiB each and 512 KiB across project .gitignore files.',
  },
};
