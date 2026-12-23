import {
  ChartNoAxesCombined,
  Clapperboard,
  Files,
  Gauge,
  ListChecks,
  MessageSquareText,
  ReceiptText,
  ShieldCheck,
  Workflow,
} from 'lucide-react';

const COMMUNITY_WORKBENCHES = [
  {
    id: 'invoice-tool',
    category: 'life',
    icon: ReceiptText,
    color: 'text-amber-500',
    titleKey: 'invoiceTool.title',
    descKey: 'invoiceTool.description',
    keywords: '电子发票 报销 台账 批量 查重 拼版 PDF OCR Excel invoice',
  },
  {
    id: 'ai-chat-viewer',
    category: 'developer',
    icon: MessageSquareText,
    color: 'text-teal-500',
    titleKey: 'aiChatViewer.title',
    descKey: 'aiChatViewer.description',
    keywords: 'AI ChatGPT 对话 聊天 历史 搜索 Markdown conversation export',
  },
  {
    id: 'code-context',
    category: 'developer',
    icon: Files,
    color: 'text-indigo-500',
    titleKey: 'codeContext.title',
    descKey: 'codeContext.description',
    keywords: 'AI 项目 源码 上下文 代码打包 source code context gitignore',
  },
  {
    id: 'token-counter',
    category: 'developer',
    icon: Gauge,
    color: 'text-violet-500',
    titleKey: 'tokenCounter.title',
    descKey: 'tokenCounter.desc',
    keywords: 'AI Token 计数 分词 上下文 费用 tokenizer tiktoken context cost',
  },
  {
    id: 'thread-dump',
    category: 'developer',
    icon: Workflow,
    color: 'text-rose-500',
    titleKey: 'threadDump.title',
    descKey: 'threadDump.description',
    keywords: 'Java JVM 线程转储 堆栈 死锁 锁 等待 jstack HotSpot thread dump',
  },
] as const;

export const NEXT_WORKBENCHES = [
  {
    id: 'web-diagnostics',
    category: 'developer',
    icon: ShieldCheck,
    color: 'text-blue-500',
    titleKey: 'nextTools.webTitle',
    descKey: 'nextTools.webDescription',
    keywords:
      'JSON Merge Patch URL tracking UTM retry backoff Docker Compose GraphQL cache age env references npm scripts package exports 去跟踪 缓存 环境变量 脚本依赖 导出路径',
  },
  {
    id: 'data-prep',
    category: 'developer',
    icon: ChartNoAxesCombined,
    color: 'text-emerald-500',
    titleKey: 'nextTools.dataTitle',
    descKey: 'nextTools.dataDescription',
    keywords:
      'CSV crosstab conflicts rules daily totals GeoJSON simplify unpivot fill down grouped percentiles missing dates rolling average 交叉 透视 冲突 校验 简化 宽表 长表 向下填充 分位数 日期缺口 滚动平均',
  },
  {
    id: 'media-finishing',
    category: 'video',
    icon: Clapperboard,
    color: 'text-rose-500',
    titleKey: 'nextTools.mediaTitle',
    descKey: 'nextTools.mediaDescription',
    keywords:
      '字幕 偏移 变速 SVG 替换 ID 前缀 无障碍 PDF 矢量页码 页面尺寸 立体声 相位 音频 静音 字体 字形 subtitle svg pdf stereo font silence',
  },
  {
    id: 'planning-calculators',
    category: 'life',
    icon: ListChecks,
    color: 'text-amber-500',
    titleKey: 'nextTools.planningTitle',
    descKey: 'nextTools.planningDescription',
    keywords:
      '关键路径 决策 敏感度 考试 倒排 订阅 预测 行李 体积 团队 工时 维护 日历 库存 可用天数 资源 日程 冲突 工作日 截止日期 planning critical path exam budget luggage capacity maintenance stock schedule deadline',
  },
] as const;

export const CATALOG_WORKBENCHES = [
  ...COMMUNITY_WORKBENCHES,
  ...NEXT_WORKBENCHES,
] as const;
