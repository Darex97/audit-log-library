import { describe, expect, it, vi } from 'vitest';
import { AuditLogStorage } from '../src/storage';
import type { AuditLogEntry } from '../src';
import { uniqueDb } from './helpers';

const entry = (over: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  action: 'a',
  level: 'info',
  timestamp: Date.now(),
  synced: 0,
  ...over,
});

// Runs every case against IndexedDB and against the in-memory fallback.
describe.each([
  ['IndexedDB', false],
  ['memory fallback', true],
])('AuditLogStorage (%s)', (_name, memory) => {
  const open = () => {
    if (memory) vi.stubGlobal('indexedDB', undefined);
    return new AuditLogStorage({ dbName: uniqueDb() });
  };

  it('assigns ids and returns what was added', async () => {
    const s = open();
    const a = await s.add(entry({ action: 'one' }));
    const b = await s.add(entry({ action: 'two' }));
    expect(typeof a.id).toBe('number');
    expect(b.id).not.toBe(a.id);
    expect((await s.getAll()).map((e) => e.action)).toEqual(['one', 'two']);
  });

  it('getUnsynced honours the limit and markSynced removes entries from it', async () => {
    const s = open();
    const ids: number[] = [];
    for (let i = 0; i < 5; i++) ids.push((await s.add(entry({ action: `e${i}` }))).id!);
    expect(await s.getUnsynced(3)).toHaveLength(3);
    await s.markSynced(ids.slice(0, 4));
    expect((await s.getUnsynced(10)).map((e) => e.action)).toEqual(['e4']);
  });

  it('deleteOlderThan removes only older entries', async () => {
    const s = open();
    await s.add(entry({ action: 'old', timestamp: 1000, synced: 1 }));
    await s.add(entry({ action: 'new', timestamp: 5000, synced: 1 }));
    expect(await s.deleteOlderThan(3000)).toBe(1);
    expect((await s.getAll()).map((e) => e.action)).toEqual(['new']);
  });

  it('deleteOlderThan keeps an old unsent entry however old it is', async () => {
    const s = open();
    await s.add(entry({ action: 'old-unsent', timestamp: 1000, synced: 0 }));
    await s.add(entry({ action: 'old-sent', timestamp: 1000, synced: 1 }));
    expect(await s.deleteOlderThan(3000)).toBe(1);
    expect((await s.getAll()).map((e) => e.action)).toEqual(['old-unsent']);
  });

  it('trimToMax deletes the oldest synced entries and never unsynced ones', async () => {
    const s = open();
    await s.add(entry({ action: 'unsent-old', synced: 0 }));
    await s.add(entry({ action: 'sent-1', synced: 1 }));
    await s.add(entry({ action: 'sent-2', synced: 1 }));
    await s.add(entry({ action: 'unsent-new', synced: 0 }));
    expect(await s.trimToMax(1)).toBe(2);
    expect((await s.getAll()).map((e) => e.action)).toEqual(['unsent-old', 'unsent-new']);
  });

  it('clearAll empties the store', async () => {
    const s = open();
    await s.add(entry());
    await s.clearAll();
    expect(await s.count()).toBe(0);
  });
});

describe('AuditLogStorage specifics', () => {
  it('#7 falls back to memory without IndexedDB and caps it at 1000 entries', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const s = new AuditLogStorage({ dbName: uniqueDb() });
    for (let i = 0; i < 1005; i++) await s.add(entry({ action: `e${i}` }));
    const all = await s.getAll();
    expect(all).toHaveLength(1000);
    expect(all[0].action).toBe('e5');
  });

  it('migrates a v1 store (no keyPath) and marks old entries as already sent', async () => {
    const dbName = uniqueDb();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore('logs', { autoIncrement: true });
        store.add({ action: 'v1-a', level: 'info', timestamp: 1 });
        store.add({ action: 'v1-b', level: 'info', timestamp: 2 });
      };
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error);
    });

    const s = new AuditLogStorage({ dbName });
    const all = await s.getAll();
    expect(all.map((e) => e.action)).toEqual(['v1-a', 'v1-b']);
    expect(all.every((e) => typeof e.id === 'number' && e.synced === 1)).toBe(true);
    expect(await s.getUnsynced(10)).toEqual([]);
  });

  it('lockName is the same for every instance on the same store', () => {
    const a = new AuditLogStorage({ dbName: 'x', storeName: 'y' });
    const b = new AuditLogStorage({ dbName: 'x', storeName: 'y' });
    expect(a.lockName).toBe(b.lockName);
    expect(a.lockName).not.toBe(new AuditLogStorage({ dbName: 'x', storeName: 'z' }).lockName);
  });

  it('close() releases the connection so the database can be deleted', async () => {
    const dbName = uniqueDb();
    const s = new AuditLogStorage({ dbName });
    await s.add(entry());
    await s.close();
    const result = await new Promise<string>((resolve) => {
      const req = indexedDB.deleteDatabase(dbName);
      req.onsuccess = () => resolve('deleted');
      req.onblocked = () => resolve('blocked');
    });
    expect(result).toBe('deleted');
  });
});
