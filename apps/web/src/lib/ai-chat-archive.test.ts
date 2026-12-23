import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  chatMarkdown,
  chatMarkdownFilename,
  chatMessages,
  findArchivedChats,
  matchingChatBranch,
  readChatArchive,
} from './ai-chat-archive';

const content = (role: string, parts: unknown[]) => ({
  author: { role },
  content: { parts },
});
const sample = {
  conversation_id: 'chat',
  title: 'Example',
  create_time: 1,
  current_node: 'hidden',
  mapping: {
    root: { message: null },
    ask: {
      parent: 'root',
      message: content('user', ['How to write a query?']),
    },
    old: {
      parent: 'ask',
      message: content('assistant', ['Use GROUP BY.']),
    },
    changed: {
      parent: 'ask',
      message: content('assistant', [
        'Use a window function.',
        { asset_pointer: 'file-service://demo' },
      ]),
    },
    hidden: {
      parent: 'changed',
      message: {
        ...content('assistant', ['Hidden content']),
        metadata: { is_visually_hidden_from_conversation: true },
      },
    },
  },
};

const json = (name: string, data: unknown): File =>
  new File([JSON.stringify(data)], name);

describe('ChatGPT archive import', () => {
  it('reconstructs branches from parent links and searches an alternate response', async () => {
    const { chats } = await readChatArchive([
      json('conversations.json', [sample]),
    ]);
    expect(chats).toHaveLength(1);
    const [chat] = chats;
    expect(chat.branches).toEqual(['changed', 'old']);
    expect(
      chatMessages(chat, chat.branches[0]).map(({ text }) => text),
    ).toEqual(['How to write a query?', 'Use a window function.']);
    expect(findArchivedChats(chats, 'hidden content')).toEqual([]);
    const [hit] = findArchivedChats(chats, 'group by');
    expect(matchingChatBranch(hit)).toBe('old');
  });

  it('reads numbered ZIP parts selectively and keeps the newest duplicate', async () => {
    const bytes = zipSync({
      'conversations-000.json': strToU8(JSON.stringify([sample])),
      'nested/conversations-001.json': strToU8(
        JSON.stringify([{ ...sample, title: 'Renamed', update_time: 2 }]),
      ),
      'user.json': strToU8('irrelevant metadata'),
      'chat.html': strToU8('<html>irrelevant HTML</html>'),
    });
    const { chats, issues } = await readChatArchive([
      new File([new Uint8Array(bytes)], 'export.zip'),
      new File(['broken'], 'conversations-002.json'),
    ]);
    expect(chats.map(({ title }) => title)).toEqual(['Renamed']);
    expect(issues).toEqual([
      { name: 'conversations-002.json', reason: 'invalidJson' },
    ]);
  });

  it('reports an unsupported archive and an archive missing conversations', async () => {
    const archive = zipSync({ 'chat.html': strToU8('<html></html>') });
    const { chats, issues } = await readChatArchive([
      new File(['broken'], 'broken.zip'),
      new File([new Uint8Array(archive)], 'html-only.zip'),
    ]);
    expect(chats).toEqual([]);
    expect(issues).toEqual([
      { name: 'broken.zip', reason: 'invalidZip' },
      { name: 'html-only.zip', reason: 'noJson' },
    ]);
  });

  it('writes only the selected conversation branch and marks attachments', async () => {
    const {
      chats: [chat],
    } = await readChatArchive([json('conversations.json', sample)]);
    const markdown = chatMarkdown(
      'Query\nnotes',
      chatMessages(chat, 'changed'),
      {
        user: 'User',
        assistant: 'Assistant',
        attachments: (count) => `Attachments (${count})`,
      },
    );
    expect(markdown).toContain(
      '# Query notes\n\n## User\n\nHow to write a query?',
    );
    expect(markdown).toContain(
      '## Assistant\n\nUse a window function.\n\nAttachments (1)',
    );
    expect(markdown).not.toContain('GROUP BY');
    expect(chatMarkdownFilename('Query: notes')).toBe('Query_ notes.md');
    expect(chatMarkdownFilename('NUL')).toBe('conversation.md');
  });
});
