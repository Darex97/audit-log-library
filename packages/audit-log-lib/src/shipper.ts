import type { Emitter } from './emitter';
import type { AuditLogStorage } from './storage';
import type {
  AuditEvents,
  AuditLogEntry,
  RemoteTransport,
  ShipperOptions,
} from './types';

/**
 * Owns the "outbox" loop: on an interval (and on demand) it pulls un-synced
 * entries from storage, sends them through the transport in batches, and marks
 * them synced on success. Failures are retried with exponential backoff, and
 * because un-synced entries live in IndexedDB the queue survives reloads and
 * offline periods automatically.
 */
export class Shipper {
  private batchSize: number;
  private flushIntervalMs: number;
  private retryBaseMs: number;
  private retryMaxMs: number;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private flushing = false;
  private paused = false;
  private stopped = false;

  constructor(
    private storage: AuditLogStorage,
    private transport: RemoteTransport,
    private emitter: Emitter<AuditEvents>,
    options?: ShipperOptions,
  ) {
    this.batchSize = options?.batchSize ?? 50;
    this.flushIntervalMs = options?.flushIntervalMs ?? 5000;
    this.retryBaseMs = options?.retryBaseMs ?? 2000;
    this.retryMaxMs = options?.retryMaxMs ?? 60000;
  }

  start(): void {
    this.stopped = false;
    this.scheduleNext(this.flushIntervalMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    void this.flush();
  }

  private scheduleNext(delay: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), delay);
  }

  /**
   * Sends one batch. Drains greedily while full batches keep coming, then
   * reschedules. Safe to call concurrently — re-entrant calls are coalesced.
   */
  async flush(): Promise<void> {
    if (this.flushing || this.paused || this.stopped) return;
    this.flushing = true;
    try {
      const batch = await this.storage.getUnsynced(this.batchSize);
      if (batch.length === 0) {
        this.scheduleNext(this.flushIntervalMs);
        return;
      }

      try {
        await this.transport.send(batch);
        await this.storage.markSynced(
          batch.map((e) => e.id!).filter((id) => id !== undefined),
        );
        this.failures = 0;
        this.emitter.emit('shipped', batch);
        // More may be waiting — drain quickly when there's a full batch.
        const delay = batch.length === this.batchSize ? 0 : this.flushIntervalMs;
        this.scheduleNext(delay);
      } catch (err) {
        this.failures++;
        this.emitter.emit(
          'shipError',
          err instanceof Error ? err : new Error(String(err)),
        );
        this.scheduleNext(this.backoff());
      }
    } finally {
      this.flushing = false;
    }
  }

  private backoff(): number {
    const exp = this.retryBaseMs * 2 ** Math.min(this.failures - 1, 10);
    const capped = Math.min(exp, this.retryMaxMs);
    // Full jitter to avoid thundering-herd reconnects.
    return Math.round(capped * (0.5 + Math.random() * 0.5));
  }
}

/** Helper used by AuditLog when there is no transport but a one-off onLog sink. */
export async function deliverViaCallback(
  entry: AuditLogEntry,
  onLog: (e: AuditLogEntry) => void | Promise<void>,
  storage: AuditLogStorage,
): Promise<void> {
  try {
    await onLog(entry);
  } catch (err) {
    await storage.add({
      action: 'onLog.failed',
      payload: { error: err instanceof Error ? err.message : String(err) },
      level: 'error',
      timestamp: Date.now(),
      synced: 1,
    });
  }
}
