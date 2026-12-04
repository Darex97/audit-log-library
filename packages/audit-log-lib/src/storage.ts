import type { AuditLogEntry, AuditLogOptions } from './types';

const DB_VERSION = 2;
/** Entry cap for the in-memory fallback used when IndexedDB is unavailable. */
const MEMORY_CAP = 1000;

function addIndexes(store: IDBObjectStore): void {
  if (!store.indexNames.contains('timestamp')) {
    store.createIndex('timestamp', 'timestamp');
  }
  if (!store.indexNames.contains('synced')) {
    store.createIndex('synced', 'synced');
  }
}

/**
 * IndexedDB-backed store. Entries keep an auto-increment `id` and are indexed
 * by `timestamp` (for age-based pruning) and `synced` (so the shipper can find
 * un-delivered entries after a reload — this is what gives us a durable,
 * offline-surviving outbox without a second store).
 *
 * Where IndexedDB is missing or refuses to open (SSR, some private modes) it
 * falls back to an in-memory list capped at MEMORY_CAP, so logging keeps
 * working without durability instead of every log() rejecting.
 */
export class AuditLogStorage {
  private db: IDBDatabase | null = null;
  private memory: AuditLogEntry[] | null = null;
  private nextMemoryId = 1;
  private dbName: string;
  private storeName: string;
  private ready: Promise<void>;
  /** Same for every tab using this store; names the Web Lock the shipper takes. */
  readonly lockName: string;

  constructor(options?: AuditLogOptions) {
    this.dbName = options?.dbName || 'audit-log-db';
    this.storeName = options?.storeName || 'logs';
    this.lockName = `audit-log:${this.dbName}/${this.storeName}`;
    this.ready = this.init().catch(() => {
      this.memory = [];
    });
  }

  /** Resolves once the DB is open; every public method awaits it. */
  whenReady(): Promise<void> {
    return this.ready;
  }

  /** Rejects when IndexedDB is unavailable; the constructor then switches to memory. */
  private init(): Promise<void> {
    return new Promise((resolve, reject) => {
      // Throws ReferenceError under SSR, which the executor turns into a rejection.
      const request = indexedDB.open(this.dbName, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        const upgradeTx = (event.target as IDBOpenDBRequest).transaction!;

        // Fresh install — create the v2 store directly.
        if (!db.objectStoreNames.contains(this.storeName)) {
          addIndexes(
            db.createObjectStore(this.storeName, {
              keyPath: 'id',
              autoIncrement: true,
            }),
          );
          return;
        }

        const existing = upgradeTx.objectStore(this.storeName);

        // v1 stores were created without a keyPath. A keyPath can't be added to
        // an existing store, and v2 relies on an in-line `id`, so we migrate:
        // read the old records, recreate the store with keyPath 'id', and re-add
        // them. Old entries are marked synced:1 so they are never re-shipped as
        // duplicates to a backend that already has them.
        if (existing.keyPath !== 'id') {
          const getAllReq = existing.getAll();
          getAllReq.onsuccess = () => {
            const oldRecords = (getAllReq.result ?? []) as AuditLogEntry[];
            db.deleteObjectStore(this.storeName);
            const store = db.createObjectStore(this.storeName, {
              keyPath: 'id',
              autoIncrement: true,
            });
            addIndexes(store);
            for (const rec of oldRecords) {
              const { id: _drop, ...rest } = rec;
              store.add({ ...rest, synced: 1 });
            }
          };
          return;
        }

        // Same-version-family upgrade: just ensure indexes exist.
        addIndexes(existing);
      };

      request.onsuccess = (event) => {
        this.db = (event.target as IDBOpenDBRequest).result;
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
  }

  private tx(mode: IDBTransactionMode): IDBObjectStore {
    if (!this.db) throw new Error('audit-log DB not initialized');
    return this.db.transaction(this.storeName, mode).objectStore(this.storeName);
  }

  /** Adds an entry and returns it with its assigned `id`. */
  async add(entry: AuditLogEntry): Promise<AuditLogEntry> {
    await this.ready;
    if (this.memory) {
      const stored = { ...entry, id: this.nextMemoryId++ };
      this.memory.push(stored);
      // Memory isn't durable anyway, so drop the oldest regardless of `synced`
      // — otherwise a server process without a transport would grow forever.
      if (this.memory.length > MEMORY_CAP) this.memory.shift();
      return { ...stored };
    }
    return new Promise((resolve, reject) => {
      const store = this.tx('readwrite');
      const req = store.add(entry);
      req.onsuccess = () => resolve({ ...entry, id: req.result as number });
      req.onerror = () => reject(req.error);
    });
  }

  async getAll(): Promise<AuditLogEntry[]> {
    await this.ready;
    if (this.memory) return this.memory.map((e) => ({ ...e }));
    return new Promise((resolve, reject) => {
      const req = this.tx('readonly').getAll();
      req.onsuccess = () => resolve(req.result as AuditLogEntry[]);
      req.onerror = () => reject(req.error);
    });
  }

  /** Up to `limit` entries that haven't been acknowledged by the backend yet. */
  async getUnsynced(limit: number): Promise<AuditLogEntry[]> {
    await this.ready;
    if (this.memory) {
      return this.memory
        .filter((e) => e.synced === 0)
        .slice(0, limit)
        .map((e) => ({ ...e }));
    }
    return new Promise((resolve, reject) => {
      const index = this.tx('readonly').index('synced');
      const req = index.getAll(IDBKeyRange.only(0), limit);
      req.onsuccess = () => resolve(req.result as AuditLogEntry[]);
      req.onerror = () => reject(req.error);
    });
  }

  /** Marks the given ids as delivered. */
  async markSynced(ids: number[]): Promise<void> {
    await this.ready;
    if (ids.length === 0) return;
    if (this.memory) {
      const set = new Set(ids);
      for (const e of this.memory) if (set.has(e.id!)) e.synced = 1;
      return;
    }
    return new Promise((resolve, reject) => {
      const store = this.tx('readwrite');
      for (const id of ids) {
        const getReq = store.get(id);
        getReq.onsuccess = () => {
          const entry = getReq.result as AuditLogEntry | undefined;
          if (entry) {
            entry.synced = 1;
            store.put(entry);
          }
        };
      }
      store.transaction.oncomplete = () => resolve();
      store.transaction.onerror = () => reject(store.transaction.error);
    });
  }

  /**
   * Deletes synced entries with `timestamp < cutoff`. Unsent ones stay, however old, so an
   * entry is never lost before the backend has it. Returns how many were removed.
   */
  async deleteOlderThan(cutoff: number): Promise<number> {
    await this.ready;
    if (this.memory) {
      const before = this.memory.length;
      this.memory = this.memory.filter((e) => e.timestamp >= cutoff || e.synced === 0);
      return before - this.memory.length;
    }
    return new Promise((resolve, reject) => {
      const index = this.tx('readwrite').index('timestamp');
      const range = IDBKeyRange.upperBound(cutoff, true);
      let removed = 0;
      const req = index.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          if ((cursor.value as AuditLogEntry).synced === 1) {
            cursor.delete();
            removed++;
          }
          cursor.continue();
        }
      };
      req.transaction!.oncomplete = () => resolve(removed);
      req.transaction!.onerror = () => reject(req.transaction!.error);
    });
  }

  async count(): Promise<number> {
    await this.ready;
    if (this.memory) return this.memory.length;
    return new Promise((resolve, reject) => {
      const req = this.tx('readonly').count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  /**
   * Trims the store down to `maxEntries` by deleting the oldest entries,
   * but never deletes an entry that hasn't been synced yet (so nothing is
   * lost before the backend has it). Returns how many were removed.
   */
  async trimToMax(maxEntries: number): Promise<number> {
    await this.ready;
    const total = await this.count();
    if (total <= maxEntries) return 0;
    const toRemove = total - maxEntries;
    if (this.memory) {
      let removed = 0;
      this.memory = this.memory.filter((e) => {
        if (removed < toRemove && e.synced === 1) {
          removed++;
          return false;
        }
        return true;
      });
      return removed;
    }
    return new Promise((resolve, reject) => {
      const req = this.tx('readwrite').openCursor(); // ascending = oldest first
      let removed = 0;
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor && removed < toRemove) {
          const entry = cursor.value as AuditLogEntry;
          if (entry.synced === 1) {
            cursor.delete();
            removed++;
          }
          cursor.continue();
        }
      };
      req.transaction!.oncomplete = () => resolve(removed);
      req.transaction!.onerror = () => reject(req.transaction!.error);
    });
  }

  /** Closes the IndexedDB connection; the store is unusable afterwards. */
  async close(): Promise<void> {
    await this.ready;
    this.db?.close();
    this.db = null;
  }

  async clearAll(): Promise<void> {
    await this.ready;
    if (this.memory) {
      this.memory = [];
      return;
    }
    return new Promise((resolve, reject) => {
      const store = this.tx('readwrite');
      store.clear();
      store.transaction.oncomplete = () => resolve();
      store.transaction.onerror = () => reject(store.transaction.error);
    });
  }
}
