import type { AuditLogEntry, AuditLogOptions } from './types';
/**
 * IndexedDB-backed store. Entries keep an auto-increment `id` and are indexed
 * by `timestamp` (for age-based pruning) and `synced` (so the shipper can find
 * un-delivered entries after a reload — this is what gives us a durable,
 * offline-surviving outbox without a second store).
 */
export declare class AuditLogStorage {
    private db;
    private dbName;
    private storeName;
    private ready;
    constructor(options?: AuditLogOptions);
    /** Resolves once the DB is open; every public method awaits it. */
    whenReady(): Promise<void>;
    private init;
    private tx;
    /** Adds an entry and returns it with its assigned `id`. */
    add(entry: AuditLogEntry): Promise<AuditLogEntry>;
    getAll(): Promise<AuditLogEntry[]>;
    /** Up to `limit` entries that haven't been acknowledged by the backend yet. */
    getUnsynced(limit: number): Promise<AuditLogEntry[]>;
    /** Marks the given ids as delivered. */
    markSynced(ids: number[]): Promise<void>;
    /** Deletes entries with `timestamp < cutoff`. Returns how many were removed. */
    deleteOlderThan(cutoff: number): Promise<number>;
    count(): Promise<number>;
    /**
     * Trims the store down to `maxEntries` by deleting the oldest entries,
     * but never deletes an entry that hasn't been synced yet (so nothing is
     * lost before the backend has it). Returns how many were removed.
     */
    trimToMax(maxEntries: number): Promise<number>;
    clearAll(): Promise<void>;
}
//# sourceMappingURL=storage.d.ts.map