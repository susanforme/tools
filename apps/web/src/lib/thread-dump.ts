export const THREAD_DUMP_MAX_BYTES = 8 * 1024 * 1024;

export const THREAD_STATES = [
  'NEW',
  'RUNNABLE',
  'BLOCKED',
  'WAITING',
  'TIMED_WAITING',
  'TERMINATED',
  'UNKNOWN',
] as const;

export type ThreadState = (typeof THREAD_STATES)[number];
export type DumpSource = { line: number; text: string };
type LockKind = 'monitor' | 'synchronizer';
type LockAction = 'holds' | 'acquire' | 'notify' | 'park';
type LockEvidence = DumpSource & {
  kind: LockKind;
  action: LockAction;
  address: string;
  className: string;
};

export type DumpThread = {
  name: string;
  javaId: string | null;
  tid: string | null;
  nid: string | null;
  header: DumpSource;
  state: ThreadState;
  stack: DumpSource[];
  frames: string[];
  locks: LockEvidence[];
};

type LockParticipant = { thread: number; evidence: LockEvidence };
export type DumpLock = {
  kind: LockKind;
  address: string;
  className: string;
  owners: LockParticipant[];
  waiters: LockParticipant[];
};

export type DumpWait = {
  waiter: number;
  holder: number;
  waiting: LockEvidence;
  holding: LockEvidence;
};

export type ThreadDump = {
  threads: DumpThread[];
  states: Record<ThreadState, number>;
  locks: DumpLock[];
  waits: DumpWait[];
  cycles: DumpWait[][];
  jvmDeadlocks: DumpSource[][];
};

const THREAD_HEADER =
  /^"(.*?)"\s+((?:#\d+\b|(?:daemon\s+)?(?:prio|os_prio|tid|nid)=).*)$/;
const LOCK_LINE =
  /^-\s+(locked|waiting to lock|waiting to re-lock(?: in wait\(\))?|waiting on|parking to wait for)\s+<(0x[\da-f]+)>(?:\s+\((?:a |an )?(.+)\))?/i;
const OWNABLE_LINE = /^-\s+<(0x[\da-f]+)>(?:\s+\((?:a |an )?(.+)\))?/i;
const DEADLOCK_HEADER = /^Found (?:one|\d+) Java-level deadlocks?:/i;

function normalizeAddress(address: string): string {
  return address.toLowerCase().replace(/^0x0+(?=[\da-f])/, '0x');
}

function countStates(threads: DumpThread[]): Record<ThreadState, number> {
  const states = {
    NEW: 0,
    RUNNABLE: 0,
    BLOCKED: 0,
    WAITING: 0,
    TIMED_WAITING: 0,
    TERMINATED: 0,
    UNKNOWN: 0,
  };
  for (const thread of threads) states[thread.state]++;
  return states;
}

function readLock(
  source: DumpSource,
  ownableSection: boolean,
): LockEvidence | null {
  const trimmed = source.text.trim();
  const monitor = LOCK_LINE.exec(trimmed);
  if (monitor?.[1] && monitor[2]) {
    const label = monitor[1].toLowerCase();
    const action: LockAction =
      label === 'locked'
        ? 'holds'
        : label === 'waiting on'
          ? 'notify'
          : label === 'parking to wait for'
            ? 'park'
            : 'acquire';
    return {
      ...source,
      address: normalizeAddress(monitor[2]),
      className: monitor[3] ?? '',
      kind: action === 'park' ? 'synchronizer' : 'monitor',
      action,
    };
  }
  if (!ownableSection) return null;
  const ownable = OWNABLE_LINE.exec(trimmed);
  return ownable?.[1]
    ? {
        ...source,
        address: normalizeAddress(ownable[1]),
        className: ownable[2] ?? '',
        kind: 'synchronizer',
        action: 'holds',
      }
    : null;
}

function collectLocks(threads: DumpThread[]): DumpLock[] {
  const locks = new Map<string, DumpLock>();
  threads.forEach((thread, index) => {
    // Object.wait 释放本线程原先持有的监视器，直到重新获得锁。
    const released = new Set(
      thread.locks
        .filter(
          (lock) => lock.action === 'notify' || /re-lock/i.test(lock.text),
        )
        .map((lock) => lock.address),
    );
    const recorded = new Set<string>();
    for (const evidence of thread.locks) {
      if (
        evidence.kind === 'monitor' &&
        evidence.action === 'holds' &&
        released.has(evidence.address)
      )
        continue;
      const key = `${evidence.kind}:${evidence.address}`;
      const occurrence = `${key}:${evidence.action}`;
      if (recorded.has(occurrence)) continue;
      recorded.add(occurrence);
      let lock = locks.get(key);
      if (!lock) {
        lock = {
          kind: evidence.kind,
          address: evidence.address,
          className: evidence.className,
          owners: [],
          waiters: [],
        };
        locks.set(key, lock);
      }
      const participants =
        evidence.action === 'holds' ? lock.owners : lock.waiters;
      participants.push({ thread: index, evidence });
    }
  });
  return [...locks.values()].sort(
    (a, b) => b.waiters.length - a.waiters.length,
  );
}

function collectWaits(locks: DumpLock[]): DumpWait[] {
  return locks.flatMap((lock) => {
    const owner = lock.owners[0];
    if (!owner || lock.owners.length !== 1) return [];
    return lock.waiters.flatMap((waiter) => {
      if (waiter.thread === owner.thread || waiter.evidence.action === 'notify')
        return [];
      return [
        {
          waiter: waiter.thread,
          holder: owner.thread,
          waiting: waiter.evidence,
          holding: owner.evidence,
        },
      ];
    });
  });
}

function findCycles(threads: DumpThread[], waits: DumpWait[]): DumpWait[][] {
  const edgeByThread = new Map<number, DumpWait>();
  const ambiguous = new Set<number>();
  for (const edge of waits) {
    const state = threads[edge.waiter]?.state;
    if (edge.waiting.action === 'park' && state !== 'WAITING') continue;
    if (edgeByThread.has(edge.waiter)) ambiguous.add(edge.waiter);
    edgeByThread.set(edge.waiter, edge);
  }
  for (const thread of ambiguous) edgeByThread.delete(thread);

  // 每个线程最多取一条可确定的等待边，迭代查找环避免深栈溢出。
  const done = new Set<number>();
  const cycles: DumpWait[][] = [];
  for (const start of edgeByThread.keys()) {
    const inPath = new Map<number, number>();
    const path: DumpWait[] = [];
    let current = start;
    let edge: DumpWait | undefined;
    while (!done.has(current) && (edge = edgeByThread.get(current))) {
      const startOfCycle = inPath.get(current);
      if (startOfCycle !== undefined) {
        cycles.push(path.slice(startOfCycle));
        break;
      }
      inPath.set(current, path.length);
      path.push(edge);
      current = edge.holder;
    }
    for (const step of path) done.add(step.waiter);
  }
  return cycles;
}

export function parseThreadDump(input: string): ThreadDump {
  if (
    input.length > THREAD_DUMP_MAX_BYTES ||
    new TextEncoder().encode(input).byteLength > THREAD_DUMP_MAX_BYTES
  )
    throw new Error('sizeLimit');

  const threads: DumpThread[] = [];
  const jvmDeadlocks: DumpSource[][] = [];
  let thread: DumpThread | null = null;
  let jvmDeadlock: DumpSource[] | null = null;
  let inDeadlockSection = false;
  let ownableSection = false;
  let sawFullHeader = false;
  const lines = input.split(/\r\n|\n|\r/);
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    const source = { line: index + 1, text: line };
    if (/^Full thread dump\b/i.test(trimmed)) {
      if (sawFullHeader || threads.length) throw new Error('multipleDumps');
      sawFullHeader = true;
    }
    if (DEADLOCK_HEADER.test(trimmed)) {
      thread = null;
      inDeadlockSection = true;
      jvmDeadlock = [source];
      jvmDeadlocks.push(jvmDeadlock);
      continue;
    }
    if (inDeadlockSection) {
      if (/^Found \d+ deadlocks?\./i.test(trimmed)) {
        jvmDeadlock = null;
      } else if (trimmed) {
        jvmDeadlock?.push(source);
      }
      continue;
    }

    const header = THREAD_HEADER.exec(line.trimStart());
    if (header && header[1] !== undefined && header[2]) {
      const attrs = header[2];
      thread = {
        name: header[1],
        javaId: /^#(\d+)/.exec(attrs)?.[1] ?? null,
        tid: /\btid=(\S+)/i.exec(attrs)?.[1] ?? null,
        nid: /\bnid=(\S+)/i.exec(attrs)?.[1] ?? null,
        header: source,
        state: 'UNKNOWN',
        stack: [],
        frames: [],
        locks: [],
      };
      threads.push(thread);
      ownableSection = false;
      continue;
    }

    if (!thread || !trimmed) continue;
    if (/^(?:JNI (?:global|weak)|Heap\b)/i.test(trimmed)) {
      thread = null;
      continue;
    }
    const state = /^java\.lang\.Thread\.State:\s+(\w+)/.exec(trimmed)?.[1];
    const knownState = THREAD_STATES.find((candidate) => candidate === state);
    if (knownState) thread.state = knownState;
    if (trimmed === 'Locked ownable synchronizers:') ownableSection = true;
    if (!/^\s/.test(line)) continue;
    thread.stack.push(source);
    if (trimmed.startsWith('at ')) thread.frames.push(trimmed);
    const lock = readLock(source, ownableSection);
    if (lock) thread.locks.push(lock);
  }
  if (!threads.length) throw new Error('invalidFormat');

  const locks = collectLocks(threads);
  const waits = collectWaits(locks);
  return {
    threads,
    states: countStates(threads),
    locks,
    waits,
    cycles: findCycles(threads, waits),
    jvmDeadlocks,
  };
}

export type ThreadChange =
  | { kind: 'added'; after: DumpThread }
  | { kind: 'removed'; before: DumpThread }
  | { kind: 'changed'; before: DumpThread; after: DumpThread };

function threadKey(thread: DumpThread): string {
  if (thread.javaId !== null) return `java:${thread.javaId}`;
  // 旧版 HotSpot 无 Java ID，线程名与其余 ID 共同降低线程重用时的误配。
  return `native:${thread.tid ?? ''}:${thread.nid ?? ''}:${thread.name}`;
}

function keysByThread(threads: DumpThread[]): Map<string, DumpThread | null> {
  const keys = new Map<string, DumpThread | null>();
  for (const thread of threads) {
    const key = threadKey(thread);
    keys.set(key, keys.has(key) ? null : thread);
  }
  return keys;
}

function waitOwners(dump: ThreadDump): Map<DumpThread, string[]> {
  const byThread = new Map<DumpThread, string[]>();
  for (const edge of dump.waits) {
    const waiter = dump.threads[edge.waiter];
    const holder = dump.threads[edge.holder];
    if (!waiter || !holder) continue;
    const owners = byThread.get(waiter) ?? [];
    owners.push(threadKey(holder));
    byThread.set(waiter, owners);
  }
  for (const owners of byThread.values()) owners.sort();
  return byThread;
}

function listChanged<T>(old: T[], next: T[]): boolean {
  return (
    old.length !== next.length ||
    old.some((item, index) => item !== next[index])
  );
}

export function compareThreadDumps(
  before: ThreadDump,
  after: ThreadDump,
): ThreadChange[] {
  const previous = keysByThread(before.threads);
  const current = keysByThread(after.threads);
  const previousOwners = waitOwners(before);
  const currentOwners = waitOwners(after);
  const changes: ThreadChange[] = [];
  for (const thread of before.threads) {
    const key = threadKey(thread);
    if (!previous.get(key) || !current.get(key)) {
      changes.push({ kind: 'removed', before: thread });
    }
  }
  for (const thread of after.threads) {
    const key = threadKey(thread);
    const old = current.get(key) ? previous.get(key) : null;
    if (!old) {
      changes.push({ kind: 'added', after: thread });
    } else if (
      old.name !== thread.name ||
      old.state !== thread.state ||
      listChanged(old.frames, thread.frames) ||
      listChanged(
        previousOwners.get(old) ?? [],
        currentOwners.get(thread) ?? [],
      )
    ) {
      changes.push({ kind: 'changed', before: old, after: thread });
    }
  }
  return changes;
}
