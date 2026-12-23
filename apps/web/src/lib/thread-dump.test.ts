import { describe, expect, it } from 'vitest';
import { compareThreadDumps, parseThreadDump } from './thread-dump';

describe('HotSpot thread dump analysis', () => {
  it('links monitor waits across zero-padded addresses and keeps JVM evidence separate', () => {
    const dump = parseThreadDump(`Full thread dump OpenJDK:
"one" #23 prio=5 tid=0x123 nid=0x2a
   java.lang.Thread.State: BLOCKED (on object monitor)
      at demo.Main.first(Main.java:1)
      - waiting to lock <0x000000000042> (a java.lang.Object)
      - locked <0x41> (a java.lang.Object)
"two" #24 prio=5 tid=0x124 nid=0x2b
   java.lang.Thread.State: BLOCKED (on object monitor)
      at demo.Main.second(Main.java:2)
      - waiting to lock <0x0041> (a java.lang.Object)
      - locked <0x42> (a java.lang.Object)
Found one Java-level deadlock:
"one":
    waiting to lock monitor 0xAB (object 0x42, a java.lang.Object),
    which is held by "two"
Found 1 deadlock.`);
    expect(dump.states.BLOCKED).toBe(2);
    expect(dump.cycles).toHaveLength(1);
    expect(dump.cycles[0]).toHaveLength(2);
    expect(
      dump.waits.map((wait) => [wait.waiting.line, wait.holding.line]),
    ).toEqual([
      [5, 11],
      [10, 6],
    ]);
    expect(dump.jvmDeadlocks[0]?.[0]?.line).toBe(12);
    expect(dump.threads).toHaveLength(2);
  });

  it('excludes a released Object.wait monitor from owners and dependency edges', () => {
    const dump = parseThreadDump(`"listener" #1 tid=0x10
   java.lang.Thread.State: WAITING (on object monitor)
      at java.lang.Object.wait(Native Method)
      - waiting on <0x1> (a java.lang.Object)
      at demo.Main.listen(Main.java:1)
      - locked <0x1> (a java.lang.Object)
"owner" #2 tid=0x20
   java.lang.Thread.State: RUNNABLE
      - locked <0x0001> (a java.lang.Object)`);
    expect(dump.locks[0]?.owners.map((owner) => owner.thread)).toEqual([1]);
    expect(dump.locks[0]?.waiters[0]?.evidence.action).toBe('notify');
    expect(dump.waits).toEqual([]);
  });

  it('detects indefinite ownable synchronizer cycles without promoting timed parks', () => {
    const source = `"left" #11 tid=0x10
   java.lang.Thread.State: WAITING (parking)
      - parking to wait for <0x2> (a java.util.concurrent.locks.ReentrantLock$NonfairSync)

   Locked ownable synchronizers:
      - <0x1> (a java.util.concurrent.locks.ReentrantLock$NonfairSync)

"right" #12 tid=0x20
   java.lang.Thread.State: WAITING (parking)
      - parking to wait for <0x1> (a java.util.concurrent.locks.ReentrantLock$NonfairSync)

   Locked ownable synchronizers:
      - <0x2> (a java.util.concurrent.locks.ReentrantLock$NonfairSync)`;
    expect(parseThreadDump(source).cycles[0]).toHaveLength(2);
    const timed = parseThreadDump(source.replace('WAITING', 'TIMED_WAITING'));
    expect(timed.waits).toHaveLength(2);
    expect(timed.cycles).toEqual([]);
  });

  it('compares duplicate thread names by Java ID and detects a changed wait owner', () => {
    const before = parseThreadDump(`"worker" #1 nid=0x10
   java.lang.Thread.State: RUNNABLE
      - locked <0x2> (a java.lang.Object)
"worker" #2 nid=0x20
   java.lang.Thread.State: BLOCKED
      at demo.Main.run(Main.java:1)
      - waiting to lock <0x2> (a java.lang.Object)`);
    const after = parseThreadDump(`"worker" #3 nid=0x10
   java.lang.Thread.State: RUNNABLE
      - locked <0x5> (a java.lang.Object)
"worker" #2 nid=0x20
   java.lang.Thread.State: BLOCKED
      at demo.Main.run(Main.java:1)
      - waiting to lock <0x5> (a java.lang.Object)`);
    const changes = compareThreadDumps(before, after);
    expect(changes.map((change) => change.kind)).toEqual([
      'removed',
      'added',
      'changed',
    ]);
    expect(changes[2]).toMatchObject({
      before: { javaId: '2' },
      after: { javaId: '2' },
    });
  });

  it('rejects unrecognized input and concatenated full snapshots', () => {
    expect(() => parseThreadDump('no data')).toThrow('invalidFormat');
    expect(() =>
      parseThreadDump(`Full thread dump OpenJDK:
"main" #1 tid=0x10
   java.lang.Thread.State: RUNNABLE

Full thread dump OpenJDK:
"main" #1 tid=0x10`),
    ).toThrow('multipleDumps');
  });
});
