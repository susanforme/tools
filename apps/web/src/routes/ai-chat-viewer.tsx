import { createFileRoute } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Download, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBoundedWorker } from '@/hooks/use-bounded-worker';
import {
  chatMarkdown,
  chatMarkdownFilename,
  chatMessages,
  findArchivedChats,
  matchingChatBranch,
  messageSnippet,
  type ChatHit,
  type ChatImport,
} from '@/lib/ai-chat-archive';
import { downloadBlob } from '@/lib/download';
import { cn } from '@/lib/utils';
import { FileDropzone } from '../components/file-dropzone';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader } from '../components/ui/card';
import { Input } from '../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';

export const Route = createFileRoute('/ai-chat-viewer')({
  component: AiChatViewer,
});

const LIST_PAGE_SIZE = 30;
const MESSAGE_PAGE_SIZE = 40;
const createWorker = (): Worker =>
  new Worker(new URL('../workers/ai-chat-archive.worker.ts', import.meta.url), {
    type: 'module',
  });

type PaginationProps = {
  label: string;
  page: number;
  pages: number;
  onPageChange: (page: number) => void;
};

function Pagination({ label, page, pages, onPageChange }: PaginationProps) {
  const { t } = useTranslation();
  if (pages < 2) return null;
  return (
    <nav aria-label={label} className="flex items-center justify-between gap-2">
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label={t('aiChatViewer.previous')}
        disabled={!page}
        onClick={() => onPageChange(page - 1)}
      >
        <ChevronLeft className="size-4" />
      </Button>
      <span className="text-xs text-muted-foreground">
        {t('aiChatViewer.page', { page: page + 1, total: pages })}
      </span>
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label={t('aiChatViewer.next')}
        disabled={page >= pages - 1}
        onClick={() => onPageChange(page + 1)}
      >
        <ChevronRight className="size-4" />
      </Button>
    </nav>
  );
}

function ChatTranscript({ hit }: { hit: ChatHit }) {
  const { t } = useTranslation();
  const { chat, message: match } = hit;
  const [branch, setBranch] = useState(() => matchingChatBranch(hit));
  const messages = useMemo(() => chatMessages(chat, branch), [chat, branch]);
  const [page, setPage] = useState(() =>
    Math.floor(
      Math.max(
        0,
        messages.findIndex(({ id }) => id === match?.id),
      ) / MESSAGE_PAGE_SIZE,
    ),
  );
  const title = chat.title || t('aiChatViewer.untitled');
  const branchIds = chat.branches.includes(branch)
    ? chat.branches
    : [...chat.branches, branch];
  const download = (): void => {
    const content = chatMarkdown(title, messages, {
      user: t('aiChatViewer.roles.user'),
      assistant: t('aiChatViewer.roles.assistant'),
      attachments: (count) => t('aiChatViewer.attachments', { count }),
    });
    downloadBlob(
      new Blob([content], { type: 'text/markdown;charset=utf-8' }),
      chatMarkdownFilename(title),
    );
  };

  return (
    <Card className="min-w-0 gap-4">
      <CardHeader className="space-y-2">
        <h2 className="text-lg font-semibold break-words">{title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {branchIds.length > 1 && (
            <Select
              value={branch}
              onValueChange={(id) => {
                setBranch(id);
                setPage(0);
              }}
            >
              <SelectTrigger
                aria-label={t('aiChatViewer.branchLabel')}
                size="sm"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {branchIds.map((id, index) => (
                  <SelectItem key={id} value={id}>
                    {index === 0
                      ? t('aiChatViewer.currentBranch')
                      : t('aiChatViewer.branch', { number: index + 1 })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button type="button" size="sm" variant="outline" onClick={download}>
            <Download className="size-4" />
            {t('aiChatViewer.markdown')}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {messages
          .slice(page * MESSAGE_PAGE_SIZE, (page + 1) * MESSAGE_PAGE_SIZE)
          .map((message) => (
            <article
              key={message.id}
              className={cn(
                'rounded-md border p-3',
                message.role === 'user' && 'bg-muted/60',
                message.id === match?.id && 'border-primary',
              )}
            >
              <h3 className="mb-1 flex items-center justify-between gap-2 text-sm font-medium">
                {t(`aiChatViewer.roles.${message.role}`)}
                {message.id === match?.id && (
                  <span className="text-xs text-muted-foreground">
                    {t('aiChatViewer.selectedMessage')}
                  </span>
                )}
              </h3>
              <p className="text-sm wrap-anywhere whitespace-pre-wrap">
                {message.text}
              </p>
              {message.attachments > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('aiChatViewer.attachments', {
                    count: message.attachments,
                  })}
                </p>
              )}
            </article>
          ))}
        <Pagination
          label={t('aiChatViewer.messagePages')}
          page={page}
          pages={Math.ceil(messages.length / MESSAGE_PAGE_SIZE)}
          onPageChange={setPage}
        />
      </CardContent>
    </Card>
  );
}

function AiChatViewer() {
  const { t, i18n } = useTranslation();
  const task = useBoundedWorker<File[], ChatImport>(createWorker, 60_000);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const hits = useMemo(
    () => findArchivedChats(task.result?.chats ?? [], search),
    [task.result, search],
  );
  const visible = hits.slice(
    page * LIST_PAGE_SIZE,
    (page + 1) * LIST_PAGE_SIZE,
  );
  const active = visible.find(({ chat }) => chat.id === selected) ?? visible[0];
  const dates = new Intl.DateTimeFormat(
    i18n.language.startsWith('zh') ? 'zh-CN' : 'en',
    { dateStyle: 'medium' },
  );

  const resetView = (): void => {
    setSearch('');
    setPage(0);
    setSelected(null);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">{t('aiChatViewer.title')}</h1>
        <p className="text-sm text-muted-foreground">
          {t('aiChatViewer.description')}
        </p>
      </div>
      <FileDropzone
        className="flex items-center justify-center gap-2 rounded-lg px-4 py-6 text-sm font-medium focus-within:ring-2 focus-within:ring-ring"
        accept=".zip,.json"
        multiple
        disabled={task.busy}
        onFiles={(files) => {
          if (task.busy || !files.length) return;
          resetView();
          task.run(files.map(({ file }) => file));
        }}
      >
        <Upload className="size-4" />
        {t('aiChatViewer.upload')}
      </FileDropzone>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {t('aiChatViewer.limits')}
        </p>
        {task.busy && (
          <div className="flex items-center gap-2">
            <span role="status" className="text-sm">
              {t('aiChatViewer.importing')}
            </span>
            <Button size="sm" variant="outline" onClick={task.cancel}>
              {t('aiChatViewer.cancel')}
            </Button>
          </div>
        )}
        {(task.result || task.error) && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              task.clear();
              resetView();
            }}
          >
            {t('aiChatViewer.clear')}
          </Button>
        )}
      </div>
      {task.error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {t('aiChatViewer.failed', {
            reason: t(`aiChatViewer.errors.${task.error}`, {
              defaultValue: t('aiChatViewer.errors.WORKER_ERROR'),
            }),
          })}
        </p>
      )}
      {!!task.result?.issues.length && (
        <details
          className="rounded-md border px-3 py-2 text-sm"
          open={!task.result.chats.length}
        >
          <summary className="cursor-pointer">
            {t('aiChatViewer.importIssues', {
              count: task.result.issues.length,
            })}
          </summary>
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto wrap-anywhere text-muted-foreground">
            {task.result.issues.map(({ name, reason }, index) => (
              <li key={index}>
                {name} · {t(`aiChatViewer.errors.${reason}`)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {task.result && !task.result.chats.length && (
        <p className="text-sm text-muted-foreground">
          {t('aiChatViewer.noChats')}
        </p>
      )}
      {!!task.result?.chats.length && (
        <div className="grid items-start gap-4 md:grid-cols-[minmax(14rem,1fr)_minmax(0,2fr)]">
          <Card className="gap-3 py-4">
            <CardContent className="space-y-3 px-4">
              <Input
                aria-label={t('aiChatViewer.search')}
                placeholder={t('aiChatViewer.search')}
                value={search}
                maxLength={300}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(0);
                  setSelected(null);
                }}
              />
              <p role="status" className="text-xs text-muted-foreground">
                {t('aiChatViewer.results', {
                  matches: hits.length,
                  total: task.result.chats.length,
                })}
              </p>
              {visible.length ? (
                <ul className="max-h-96 space-y-1 overflow-y-auto">
                  {visible.map(({ chat, message }) => (
                    <li key={chat.id}>
                      <Button
                        type="button"
                        variant={
                          active?.chat.id === chat.id ? 'secondary' : 'ghost'
                        }
                        aria-pressed={active?.chat.id === chat.id}
                        className="h-auto w-full flex-col items-start gap-1 px-2 py-2 text-left whitespace-normal"
                        onClick={() => setSelected(chat.id)}
                      >
                        <span className="line-clamp-2 w-full wrap-anywhere">
                          {chat.title || t('aiChatViewer.untitled')}
                        </span>
                        {chat.date > 0 && (
                          <span className="text-xs text-muted-foreground">
                            {dates.format(chat.date)}
                          </span>
                        )}
                        {message && (
                          <span className="line-clamp-2 w-full text-xs wrap-anywhere text-muted-foreground">
                            {messageSnippet(message, search)}
                          </span>
                        )}
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t('aiChatViewer.empty')}
                </p>
              )}
              <Pagination
                label={t('aiChatViewer.pagesLabel')}
                page={page}
                pages={Math.ceil(hits.length / LIST_PAGE_SIZE)}
                onPageChange={(value) => {
                  setPage(value);
                  setSelected(null);
                }}
              />
            </CardContent>
          </Card>
          {active && (
            <ChatTranscript
              key={JSON.stringify([active.chat.id, search])}
              hit={active}
            />
          )}
        </div>
      )}
    </div>
  );
}
