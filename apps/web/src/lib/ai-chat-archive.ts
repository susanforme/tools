const MIB = 1024 * 1024;
const MAX_FILES = 128;
const MAX_ARCHIVE_BYTES = 256 * MIB;
const MAX_JSON_BYTES = 96 * MIB;
const CONVERSATION_FILE = /(?:^|\/)conversations(?:[-_]?\d+)?\.json$/i;

type ChatNode = { parent: string | null; message: ChatMessage | null };
export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachments: number;
};
export type ArchivedChat = {
  id: string;
  title: string;
  date: number;
  nodes: Map<string, ChatNode>;
  branches: string[];
};
export type ChatImportIssue = {
  name: string;
  reason: 'fileType' | 'invalidZip' | 'noJson' | 'invalidJson' | 'invalidChat';
};
export type ChatImport = {
  chats: ArchivedChat[];
  issues: ChatImportIssue[];
};
export type ChatHit = { chat: ArchivedChat; message: ChatMessage | null };

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function nonempty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function timestamp(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const ms = value * 1000;
  return ms > 0 && ms <= 8.64e15 ? ms : 0;
}

function parseMessage(id: string, value: unknown): ChatMessage | null {
  const raw = record(value);
  if (!raw) return null;
  const role = record(raw.author)?.role;
  if (role !== 'user' && role !== 'assistant') return null;
  const metadata = record(raw.metadata);
  if (metadata?.is_visually_hidden_from_conversation === true) return null;
  if (typeof raw.recipient === 'string' && raw.recipient !== 'all') return null;
  if (raw.channel === 'analysis') return null;

  const content = record(raw.content);
  if (
    content?.content_type === 'thoughts' ||
    content?.content_type === 'reasoning_recap'
  )
    return null;
  const parts: unknown[] = Array.isArray(content?.parts) ? content.parts : [];
  const texts: string[] = [];
  let assets = 0;
  for (const part of parts) {
    const item = record(part);
    const text = nonempty(part) ?? nonempty(item?.text);
    if (text !== null) texts.push(text);
    if (typeof item?.asset_pointer === 'string') assets++;
  }
  const text = texts.length
    ? texts.join('\n\n')
    : (nonempty(content?.text) ?? '');
  const attachments = Math.max(
    assets,
    Array.isArray(metadata?.attachments) ? metadata.attachments.length : 0,
  );
  return text || attachments ? { id, role, text, attachments } : null;
}

function parseChat(value: unknown, fallbackId: string): ArchivedChat | null {
  const raw = record(value);
  const mapping = record(raw?.mapping);
  if (!raw || !mapping) return null;

  const nodes = new Map<string, ChatNode>();
  const parents = new Set<string>();
  let newest = '';
  let newestTime = -1;
  for (const [id, value] of Object.entries(mapping)) {
    const node = record(value);
    if (!node || !id) continue;
    const parent = nonempty(node.parent);
    const message = parseMessage(id, node.message);
    nodes.set(id, { parent, message });
    if (parent) parents.add(parent);
    const time = timestamp(record(node.message)?.create_time);
    if (message && time >= newestTime) {
      newestTime = time;
      newest = id;
    }
  }
  if (!newest) return null;

  // 新版导出可省略 children。以 parent 构建分支，并折叠不可见的结尾。
  const endpoints = new Map<string, string | null>();
  function visibleEndpoint(id: string): string | null {
    const trail = new Set<string>();
    let at: string | null = id;
    while (at && nodes.has(at) && !trail.has(at)) {
      if (endpoints.has(at)) {
        at = endpoints.get(at) ?? null;
        break;
      }
      const node: ChatNode = nodes.get(at)!;
      if (node.message) break;
      trail.add(at);
      at = node.parent;
    }
    const endpoint = at && nodes.get(at)?.message ? at : null;
    for (const key of trail) endpoints.set(key, endpoint);
    return endpoint;
  }
  const branches = new Set<string>();
  branches.add(visibleEndpoint(nonempty(raw.current_node) ?? newest) ?? newest);
  for (const id of nodes.keys()) {
    if (parents.has(id)) continue;
    const endpoint = visibleEndpoint(id);
    if (endpoint) branches.add(endpoint);
  }
  return {
    id: nonempty(raw.conversation_id) ?? nonempty(raw.id) ?? fallbackId,
    title: nonempty(raw.title) ?? '',
    date: timestamp(raw.update_time) || timestamp(raw.create_time),
    nodes,
    branches: Array.from(branches),
  };
}

export function chatMessages(
  chat: ArchivedChat,
  branch: string,
): ChatMessage[] {
  const seen = new Set<string>();
  const messages: ChatMessage[] = [];
  let at: string | null = branch;
  while (at && !seen.has(at)) {
    const node = chat.nodes.get(at);
    if (!node) break;
    seen.add(at);
    if (node.message) messages.push(node.message);
    at = node.parent;
  }
  return messages.reverse();
}

export function findArchivedChats(
  chats: ArchivedChat[],
  query: string,
): ChatHit[] {
  const keyword = query.trim().normalize('NFC').toLowerCase();
  const matches = (text: string): boolean =>
    text.normalize('NFC').toLowerCase().includes(keyword);
  const hits: ChatHit[] = [];
  for (const chat of chats) {
    if (!keyword || matches(chat.title)) {
      hits.push({ chat, message: null });
      continue;
    }
    for (const { message } of chat.nodes.values()) {
      if (!message || !matches(message.text)) continue;
      hits.push({ chat, message });
      break;
    }
  }
  return hits;
}

export function matchingChatBranch(hit: ChatHit): string {
  const { chat, message } = hit;
  if (!message) return chat.branches[0]!;

  // 相同祖先只检查一次。优先选中当前分支，否则选包含命中消息的分支。
  const seen = new Set<string>();
  for (const branch of chat.branches) {
    let at: string | null = branch;
    while (at && !seen.has(at)) {
      if (at === message.id) return branch;
      seen.add(at);
      at = chat.nodes.get(at)?.parent ?? null;
    }
  }
  return message.id;
}

export function messageSnippet(message: ChatMessage, query: string): string {
  const text = message.text.normalize('NFC').replace(/\s+/g, ' ');
  const at = text
    .toLowerCase()
    .indexOf(query.trim().normalize('NFC').replace(/\s+/g, ' ').toLowerCase());
  const start = Math.max(0, at - 35);
  const body = text.slice(start, start + 120);
  return `${start ? '…' : ''}${body}${start + body.length < text.length ? '…' : ''}`;
}

export async function readChatArchive(files: File[]): Promise<ChatImport> {
  if (
    files.length > MAX_FILES ||
    files.reduce((total, file) => total + file.size, 0) > MAX_ARCHIVE_BYTES
  )
    throw new Error('sizeLimit');
  const chats = new Map<string, ArchivedChat>();
  const issues: ChatImportIssue[] = [];
  let totalJson = 0;
  let ordinal = 0;
  const reserve = (bytes: number): void => {
    totalJson += bytes;
    if (totalJson > MAX_JSON_BYTES) throw new Error('jsonLimit');
  };
  const parse = (name: string, text: string): void => {
    let source: unknown;
    try {
      source = JSON.parse(text.replace(/^\uFEFF/, '')) as unknown;
    } catch {
      issues.push({ name, reason: 'invalidJson' });
      return;
    }
    const list: unknown = record(source)?.conversations ?? source;
    const items: unknown[] = Array.isArray(list) ? list : [list];
    let invalid = !items.length;
    for (const item of items) {
      const chat = parseChat(item, `local-chat-${ordinal++}`);
      if (!chat) {
        invalid = true;
        continue;
      }
      const existing = chats.get(chat.id);
      if (!existing || chat.date >= existing.date) chats.set(chat.id, chat);
    }
    if (invalid) issues.push({ name, reason: 'invalidChat' });
  };
  for (const file of files) {
    if (/\.json$/i.test(file.name)) {
      reserve(file.size);
      parse(file.name, await file.text());
    } else if (/\.zip$/i.test(file.name)) {
      const { unzipSync } = await import('fflate');
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
          filter(entry) {
            if (!CONVERSATION_FILE.test(entry.name)) return false;
            reserve(entry.originalSize);
            return true;
          },
        });
      } catch (cause) {
        if (cause instanceof Error && cause.message === 'jsonLimit')
          throw cause;
        issues.push({ name: file.name, reason: 'invalidZip' });
        continue;
      }
      const decoder = new TextDecoder();
      const names = Object.keys(entries).sort();
      if (!names.length) issues.push({ name: file.name, reason: 'noJson' });
      for (const name of names) parse(name, decoder.decode(entries[name]!));
    } else {
      issues.push({ name: file.name, reason: 'fileType' });
    }
  }
  return {
    chats: Array.from(chats.values()).sort((a, b) => b.date - a.date),
    issues,
  };
}

export function chatMarkdown(
  title: string,
  messages: ChatMessage[],
  labels: {
    user: string;
    assistant: string;
    attachments: (count: number) => string;
  },
): string {
  const heading = title
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\<>&`*_#[\]]/g, '\\$&');
  const sections = messages.map((message) =>
    [
      `## ${labels[message.role]}`,
      message.text,
      message.attachments ? labels.attachments(message.attachments) : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  );
  return [`# ${heading}`, ...sections, ''].join('\n\n');
}

export function chatMarkdownFilename(title: string): string {
  const basename = Array.from(title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_'))
    .slice(0, 80)
    .join('')
    .trim()
    .replace(/^[.]+|[.]+$/g, '');
  const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
  return `${basename && !reserved.test(basename) ? basename : 'conversation'}.md`;
}
