import { createFileRoute } from '@tanstack/react-router';
import { Fragment, useId, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDropzone } from '../components/file-dropzone';
import { ReportPagination } from '../components/performance-report-file';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../components/ui/tabs';
import { Textarea } from '../components/ui/textarea';
import { StringParam, useQueryParams } from '../hooks/useQueryParams';
import { useBoundedWorker } from '../hooks/use-bounded-worker';
import {
  compareThreadDumps,
  THREAD_STATES,
  type DumpLock,
  type DumpSource,
  type DumpThread,
  type ThreadChange,
  type ThreadDump,
  type ThreadState,
} from '../lib/thread-dump';

export const Route = createFileRoute('/thread-dump')({
  component: ThreadDumpPage,
});

const EXAMPLE_BEFORE = `Full thread dump OpenJDK 64-Bit Server VM:

"invoice-worker" #23 prio=5 tid=0x123 nid=0x2a waiting for monitor entry
    java.lang.Thread.State: BLOCKED (on object monitor)
        at demo.InvoiceStore.read(InvoiceStore.java:41)
        - waiting to lock <0x0000000000000042> (a java.lang.Object)
        - locked <0x0000000000000041> (a java.lang.Object)

"report-worker" #24 prio=5 tid=0x124 nid=0x2b waiting for monitor entry
    java.lang.Thread.State: BLOCKED (on object monitor)
        at demo.ReportStore.write(ReportStore.java:71)
        - waiting to lock <0x0000000000000041> (a java.lang.Object)
        - locked <0x0000000000000042> (a java.lang.Object)

"main" #1 prio=5 tid=0x101 nid=0x21 runnable
    java.lang.Thread.State: RUNNABLE
        at demo.Main.run(Main.java:16)`;

const EXAMPLE_AFTER = `Full thread dump OpenJDK 64-Bit Server VM:

"invoice-worker" #23 prio=5 tid=0x123 nid=0x2a runnable
    java.lang.Thread.State: RUNNABLE
        at demo.InvoiceStore.write(InvoiceStore.java:64)

"export-worker" #25 prio=5 tid=0x125 nid=0x2c runnable
    java.lang.Thread.State: RUNNABLE
        at demo.ExportStore.save(ExportStore.java:12)

"main" #1 prio=5 tid=0x101 nid=0x21 runnable
    java.lang.Thread.State: RUNNABLE
        at demo.Main.run(Main.java:16)`;

type StateFilter = ThreadState | 'all';
type QueryState = { tab: 'analyze' | 'compare'; state: StateFilter };
const QUERY_PARAMS = { tab: StringParam, state: StringParam };
const PAGE_SIZE = 100;

function createWorker(): Worker {
  return new Worker(
    new URL('../workers/thread-dump.worker.ts', import.meta.url),
    { type: 'module' },
  );
}

function DumpInput({
  title,
  example,
  task,
}: {
  title: string;
  example: string;
  task: ReturnType<typeof useBoundedWorker<File | string, ThreadDump>>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [source, setSource] = useState('');
  const [filename, setFilename] = useState<string | null>(null);

  function runText(text: string): void {
    setFilename(null);
    task.run(text);
  }

  return (
    <Card className="min-w-0 gap-4 py-4">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <FileDropzone
          className="block break-all rounded-md p-3 text-sm"
          accept=".txt,.log,.dump,.jstack,text/plain"
          onFiles={(files) => {
            const file = files[0]?.file;
            if (!file) return;
            setSource('');
            setFilename(file.name);
            task.run(file);
          }}
        >
          {filename || t('threadDump.upload')}
        </FileDropzone>
        <Label htmlFor={id} className="sr-only">
          {t('threadDump.paste')}
        </Label>
        <Textarea
          id={id}
          className="h-32 resize-y font-mono"
          placeholder={t('threadDump.paste')}
          value={source}
          onChange={(event) => {
            setSource(event.target.value);
            setFilename(null);
            task.clear();
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!source.trim() || task.busy}
            onClick={() => runText(source)}
          >
            {t('threadDump.analyze')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSource(example);
              runText(example);
            }}
          >
            {t('threadDump.sample')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (task.busy) {
                task.cancel();
                return;
              }
              setFilename(null);
              setSource('');
              task.clear();
            }}
          >
            {t(task.busy ? 'threadDump.cancel' : 'threadDump.clear')}
          </Button>
        </div>
        {task.busy && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('threadDump.loading')}
          </p>
        )}
        {task.error && (
          <div
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {t('threadDump.failed', {
              message: t(`threadDump.errors.${task.error}`, {
                defaultValue: task.error,
              }),
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function stateLabel(
  state: ThreadState,
  t: ReturnType<typeof useTranslation>['t'],
): string {
  return state === 'UNKNOWN' ? t('threadDump.unknown') : state;
}

function ThreadIds({ thread }: { thread: DumpThread }): ReactNode {
  return (
    <div className="break-all font-mono text-xs text-muted-foreground">
      {[
        thread.javaId && `#${thread.javaId}`,
        thread.tid && `tid=${thread.tid}`,
        thread.nid && `nid=${thread.nid}`,
      ]
        .filter(Boolean)
        .join(' · ')}
    </div>
  );
}

function Evidence({ lines }: { lines: DumpSource[] }): ReactNode {
  const { t } = useTranslation();
  return (
    <pre className="max-h-80 overflow-auto rounded-md bg-muted p-3 text-xs">
      {lines.map((source, index) => (
        <span className="block" key={`${source.line}-${index}`}>
          <span
            className="mr-3 inline-block min-w-10 select-none text-right text-muted-foreground"
            title={t('threadDump.sourceLine', { line: source.line })}
          >
            {source.line}
          </span>
          {source.text}
        </span>
      ))}
    </pre>
  );
}

function Expandable({
  title,
  children,
}: {
  title: ReactNode;
  children: () => ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="min-w-0 rounded-md border px-3 py-2"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer break-words text-sm">{title}</summary>
      {open && <div className="mt-3 min-w-0 space-y-3">{children()}</div>}
    </details>
  );
}

function Paged<T>({
  records,
  children,
}: {
  records: T[];
  children: (page: T[]) => ReactNode;
}): ReactNode {
  const [page, setPage] = useState(0);
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(records.length / PAGE_SIZE) - 1),
  );
  return (
    <div className="min-w-0 space-y-2">
      {children(records.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE))}
      {records.length > PAGE_SIZE && (
        <ReportPagination
          page={current}
          count={records.length}
          onPage={setPage}
        />
      )}
    </div>
  );
}

function DumpStats({ dump }: { dump: ThreadDump }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap gap-2">
      <Badge variant="secondary">
        {t('threadDump.threads')} · {dump.threads.length}
      </Badge>
      <Badge variant="secondary">
        {t('threadDump.locks')} · {dump.locks.length}
      </Badge>
      <Badge variant="secondary">
        {t('threadDump.waits')} · {dump.waits.length}
      </Badge>
      {THREAD_STATES.filter((state) => dump.states[state] > 0).map((state) => (
        <Badge variant="outline" key={state}>
          {stateLabel(state, t)} · {dump.states[state]}
        </Badge>
      ))}
    </div>
  );
}

function Deadlocks({ dump }: { dump: ThreadDump }) {
  const { t } = useTranslation();
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{t('threadDump.deadlocks')}</h2>
      {!dump.cycles.length && !dump.jvmDeadlocks.length && (
        <p className="text-sm text-muted-foreground">
          {t('threadDump.noDeadlocks')}
        </p>
      )}
      {dump.jvmDeadlocks.map((section, index) => (
        <Expandable
          key={section[0]?.line ?? index}
          title={t('threadDump.jvmDeadlock')}
        >
          {() => <Evidence lines={section} />}
        </Expandable>
      ))}
      {dump.cycles.map((cycle, index) => (
        <Expandable
          key={cycle[0]?.waiting.line ?? index}
          title={t('threadDump.inferredCycle')}
        >
          {() => (
            <ul className="space-y-3">
              {cycle.map((edge) => (
                <li className="min-w-0 space-y-1" key={edge.waiting.line}>
                  <p className="break-words text-sm">
                    {t('threadDump.waitsFor', {
                      waiter: dump.threads[edge.waiter]?.name,
                      holder: dump.threads[edge.holder]?.name,
                    })}
                  </p>
                  <Evidence lines={[edge.waiting, edge.holding]} />
                </li>
              ))}
            </ul>
          )}
        </Expandable>
      ))}
    </section>
  );
}

function LockRecords({ dump }: { dump: ThreadDump }) {
  const { t } = useTranslation();

  function participants(lock: DumpLock, role: 'owners' | 'waiters'): ReactNode {
    const entries = lock[role];
    return (
      <div className="min-w-0 space-y-2">
        <h3 className="text-sm font-medium">
          {t(
            role === 'owners'
              ? 'threadDump.lockOwners'
              : 'threadDump.lockWaiters',
          )}
        </h3>
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t(
              role === 'owners'
                ? 'threadDump.noOwners'
                : 'threadDump.noWaiters',
            )}
          </p>
        ) : (
          <Paged records={entries}>
            {(page) =>
              page.map(({ thread, evidence }) => (
                <div className="min-w-0 space-y-1" key={evidence.line}>
                  <p className="break-words text-sm">
                    {dump.threads[thread]?.name} ·{' '}
                    {t(`threadDump.actions.${evidence.action}`)}
                  </p>
                  <Evidence lines={[evidence]} />
                </div>
              ))
            }
          </Paged>
        )}
      </div>
    );
  }

  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{t('threadDump.locks')}</h2>
      {dump.locks.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t('threadDump.noLocks')}
        </p>
      )}
      <Paged records={dump.locks}>
        {(page) =>
          page.map((lock) => (
            <Expandable
              key={`${lock.kind}:${lock.address}`}
              title={
                <>
                  <code>{lock.address}</code> · {t(`threadDump.${lock.kind}`)}
                  {lock.className && ` · ${lock.className}`} ·{' '}
                  {t('threadDump.ownerCount', { count: lock.owners.length })} ·{' '}
                  {t('threadDump.waiterCount', { count: lock.waiters.length })}
                </>
              }
            >
              {() => (
                <div className="grid gap-4 md:grid-cols-2">
                  {participants(lock, 'owners')}
                  {participants(lock, 'waiters')}
                </div>
              )}
            </Expandable>
          ))
        }
      </Paged>
    </section>
  );
}

function ThreadRecords({
  dump,
  state,
  setState,
}: {
  dump: ThreadDump;
  state: StateFilter;
  setState: (state: StateFilter) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<DumpThread | null>(null);
  const needle = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      dump.threads.filter((thread) => {
        if (state !== 'all' && state !== thread.state) return false;
        return (
          !needle ||
          [thread.header.text, ...thread.frames].some((line) =>
            line.toLowerCase().includes(needle),
          )
        );
      }),
    [dump, needle, state],
  );

  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{t('threadDump.threads')}</h2>
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label={t('threadDump.threadSearch')}
          placeholder={t('threadDump.threadSearch')}
          value={search}
          className="max-w-md"
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          value={state}
          onValueChange={(value) => setState(value as StateFilter)}
        >
          <SelectTrigger aria-label={t('threadDump.state')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('threadDump.all')}</SelectItem>
            {THREAD_STATES.map((option) => (
              <SelectItem key={option} value={option}>
                {stateLabel(option, t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {filtered.length ? (
        <Paged key={`${state}:${needle}`} records={filtered}>
          {(page) => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('threadDump.name')}</TableHead>
                  <TableHead>{t('threadDump.state')}</TableHead>
                  <TableHead>{t('threadDump.identity')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.map((thread) => (
                  <Fragment key={thread.header.line}>
                    <TableRow
                      data-state={selected === thread ? 'selected' : undefined}
                    >
                      <TableCell className="max-w-80 whitespace-normal">
                        <Button
                          variant="link"
                          className="h-auto px-0 text-left"
                          onClick={() =>
                            setSelected(selected === thread ? null : thread)
                          }
                          aria-expanded={selected === thread}
                        >
                          <span className="max-w-full whitespace-normal break-all">
                            {thread.name || '""'}
                          </span>
                        </Button>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">
                          {stateLabel(thread.state, t)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <ThreadIds thread={thread} />
                      </TableCell>
                    </TableRow>
                    {selected === thread && (
                      <TableRow>
                        <TableCell colSpan={3} className="max-w-0 space-y-1">
                          <p className="text-sm font-medium">
                            {t('threadDump.details')}
                          </p>
                          <Evidence lines={[thread.header, ...thread.stack]} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          )}
        </Paged>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t('threadDump.noMatches')}
        </p>
      )}
    </section>
  );
}

function ChangeRecord({ change }: { change: ThreadChange }): ReactNode {
  const { t } = useTranslation();
  const before = 'before' in change ? change.before : null;
  const after = 'after' in change ? change.after : null;
  const thread = after ?? before;
  if (!thread) return null;
  return (
    <Expandable
      title={
        <>
          {thread.name} · {t(`threadDump.${change.kind}`)}
          {before &&
            after &&
            ` · ${stateLabel(before.state, t)} → ${stateLabel(after.state, t)}`}
        </>
      }
    >
      {() => (
        <div className="grid gap-3 md:grid-cols-2">
          {before && (
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">{t('threadDump.before')}</p>
              <Evidence lines={[before.header, ...before.stack]} />
            </div>
          )}
          {after && (
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">{t('threadDump.after')}</p>
              <Evidence lines={[after.header, ...after.stack]} />
            </div>
          )}
        </div>
      )}
    </Expandable>
  );
}

function DumpComparison({
  before,
  after,
}: {
  before: ThreadDump;
  after: ThreadDump;
}) {
  const { t } = useTranslation();
  const changes = useMemo(
    () => compareThreadDumps(before, after),
    [before, after],
  );
  const counts = { added: 0, removed: 0, changed: 0 };
  for (const change of changes) counts[change.kind]++;
  return (
    <section className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        {[
          { dump: before, key: 'before' },
          { dump: after, key: 'after' },
        ].map(({ dump, key }) => (
          <div className="min-w-0 space-y-2" key={key}>
            <h2 className="text-lg font-semibold">{t(`threadDump.${key}`)}</h2>
            <DumpStats dump={dump} />
            <Deadlocks dump={dump} />
          </div>
        ))}
      </div>
      <h2 className="text-lg font-semibold">{t('threadDump.changes')}</h2>
      <div className="flex flex-wrap gap-2">
        {(['added', 'removed', 'changed'] as const).map((kind) => (
          <Badge variant="outline" key={kind}>
            {t(`threadDump.${kind}`)} · {counts[kind]}
          </Badge>
        ))}
      </div>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('threadDump.noChanges')}
        </p>
      ) : (
        <Paged records={changes}>
          {(page) =>
            page.map((change) => (
              <ChangeRecord
                key={`${change.kind}:${'after' in change ? change.after.header.line : change.before.header.line}`}
                change={change}
              />
            ))
          }
        </Paged>
      )}
    </section>
  );
}

function ThreadDumpPage() {
  const { t } = useTranslation();
  const [query, setQuery] = useQueryParams<QueryState>(QUERY_PARAMS);
  const tab = query.tab === 'compare' ? 'compare' : 'analyze';
  const state = THREAD_STATES.find((value) => value === query.state) ?? 'all';
  const before = useBoundedWorker<File | string, ThreadDump>(
    createWorker,
    20_000,
  );
  const after = useBoundedWorker<File | string, ThreadDump>(
    createWorker,
    20_000,
  );

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold">{t('threadDump.title')}</h1>
        <p className="text-sm text-muted-foreground">
          {t('threadDump.formatHint')}
        </p>
      </header>
      <Tabs
        className="gap-4"
        value={tab}
        onValueChange={(value) =>
          setQuery({ tab: value === 'compare' ? 'compare' : 'analyze' })
        }
      >
        <TabsList>
          <TabsTrigger value="analyze">
            {t('threadDump.analyzeTab')}
          </TabsTrigger>
          <TabsTrigger value="compare">
            {t('threadDump.compareTab')}
          </TabsTrigger>
        </TabsList>
        {tab === 'compare' && (
          <p className="text-sm text-muted-foreground">
            {t('threadDump.compareHint')}
          </p>
        )}
        <div
          className={
            tab === 'compare' ? 'grid gap-3 md:grid-cols-2' : undefined
          }
        >
          <DumpInput
            title={t(
              tab === 'compare'
                ? 'threadDump.before'
                : 'threadDump.mainSnapshot',
            )}
            task={before}
            example={EXAMPLE_BEFORE}
          />
          <div hidden={tab !== 'compare'}>
            <DumpInput
              title={t('threadDump.after')}
              task={after}
              example={EXAMPLE_AFTER}
            />
          </div>
        </div>
        <TabsContent value="analyze" className="space-y-4">
          {before.result && (
            <>
              <DumpStats dump={before.result} />
              <Deadlocks dump={before.result} />
              <ThreadRecords
                dump={before.result}
                state={state}
                setState={(next) =>
                  setQuery({ state: next === 'all' ? undefined : next })
                }
              />
              <LockRecords dump={before.result} />
            </>
          )}
        </TabsContent>
        <TabsContent value="compare">
          {before.result && after.result ? (
            <DumpComparison before={before.result} after={after.result} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t('threadDump.compareEmpty')}
            </p>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
