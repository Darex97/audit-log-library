import type { Emitter } from './emitter';
import type { AuditLogStorage } from './storage';
import type { AuditEvents, AuditLogEntry, RemoteTransport, ShipperOptions } from './types';
/**
 * Owns the "outbox" loop: on an interval (and on demand) it pulls un-synced
 * entries from storage, sends them through the transport in batches, and marks
 * them synced on success. Failures are retried with exponential backoff, and
 * because un-synced entries live in IndexedDB the queue survives reloads and
 * offline periods automatically.
 */
export declare class Shipper {
    private storage;
    private transport;
    private emitter;
    private batchSize;
    private flushIntervalMs;
    private retryBaseMs;
    private retryMaxMs;
    private timer;
    private failures;
    private flushing;
    private paused;
    private stopped;
    constructor(storage: AuditLogStorage, transport: RemoteTransport, emitter: Emitter<AuditEvents>, options?: ShipperOptions);
    start(): void;
    stop(): void;
    pause(): void;
    resume(): void;
    private scheduleNext;
    /**
     * Sends one batch. Drains greedily while full batches keep coming, then
     * reschedules. Safe to call concurrently — re-entrant calls are coalesced.
     */
    flush(): Promise<void>;
    private backoff;
}
/** Helper used by AuditLog when there is no transport but a one-off onLog sink. */
export declare function deliverViaCallback(entry: AuditLogEntry, onLog: (e: AuditLogEntry) => void | Promise<void>, storage: AuditLogStorage): Promise<void>;
//# sourceMappingURL=shipper.d.ts.map