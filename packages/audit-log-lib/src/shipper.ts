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
 * them synced on success. Failures are retried with exponential backoff and a
 * halved batch size, and because un-synced entries live in IndexedDB the queue
 * survives reloads and offline periods automatically. log() doesn't trigger a
 * send itself: entries leave on the timer, or when flush() is called. Sending
 * runs under a Web Lock, so several tabs sharing one store don't ship the same
 * entries twice.
 */
export class Shipper {
  private batchSize: number;
  private flushIntervalMs: number;
  private retryBaseMs: number;
  private retryMaxMs: number;

  /** Size actually used for the next batch: halves on failure, regrows on success. */
  private currentBatchSize: number;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  /** The flush currently running, so concurrent callers can wait for it. */
  private inFlight: Promise<void> | null = null;
  private paused = false;
  private stopped = false;

  constructor(
    private storage: AuditLogStorage,
    private transport: RemoteTransport,
    private emitter: Emitter<AuditEvents>,
    options?: ShipperOptions,
  ) {
    this.batchSize = options?.batchSize ?? 50;
    this.currentBatchSize = this.batchSize;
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
   * reschedules. Safe to call concurrently: a call made while a flush is
   * running joins it and resolves when it ends, so `await flush()` never
   * returns before that send has finished. A call that finds another tab
   * holding the lock sends nothing this round.
   */
  flush(): Promise<void> {
    if (this.paused || this.stopped) return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.exclusive(() => this.sendBatch()).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  /**
   * Waits for a running flush, then flushes once more, so entries logged while
   * that flush was already sending its batch go out too. Used by destroy().
   */
  async drain(): Promise<void> {
    if (this.inFlight) await this.inFlight.catch(() => {});
    await this.flush();
  }

  /**
   * Every tab has its own shipper over the same IndexedDB store, so without
   * this two tabs read the same un-synced entries and both send them. A Web
   * Lock named after the store lets one tab at a time read → send → mark
   * synced; a tab that finds the lock taken skips this round. Browsers without
   * Web Locks (Safari < 15.4) fall back to the old unguarded behavior.
   */
  private async exclusive(fn: () => Promise<void>): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.locks) return fn();
    await navigator.locks.request(
      this.storage.lockName,
      { ifAvailable: true },
      async (lock) => {
        if (lock) await fn();
        else this.scheduleNext(this.flushIntervalMs);
      },
    );
  }

  private async sendBatch(): Promise<void> {
    const limit = this.currentBatchSize;
    let batch: AuditLogEntry[] = [];
    // The read is inside the try too: a failed IndexedDB read must retry with backoff like a
    // failed send, not leave the loop without a next timer.
    try {
      batch = await this.storage.getUnsynced(limit);
      if (batch.length === 0) {
        this.scheduleNext(this.flushIntervalMs);
        return;
      }

      await this.transport.send(batch);
      await this.storage.markSynced(
        batch.map((e) => e.id!).filter((id) => id !== undefined),
      );
      this.failures = 0;
      this.currentBatchSize = Math.min(this.batchSize, this.currentBatchSize * 2);
      this.emitter.emit('shipped', batch);
      // More may be waiting — drain quickly when there's a full batch.
      const delay = batch.length === limit ? 0 : this.flushIntervalMs;
      this.scheduleNext(delay);
    } catch (err) {
      this.failures++;
      // Retrying the same batch forever blocks the queue when the batch itself
      // is the problem (e.g. larger than the server's message limit), so halve
      // it. Nothing is dropped: while offline it merely shrinks to 1 and grows
      // back after the connection returns. A single entry the server always
      // rejects still blocks — that needs a server-side limit, not a retry.
      // A failed read has no batch, so the size stays as it was.
      if (batch.length > 0) {
        this.currentBatchSize = Math.max(1, Math.floor(batch.length / 2));
      }
      this.emitter.emit(
        'shipError',
        err instanceof Error ? err : new Error(String(err)),
      );
      this.scheduleNext(this.backoff());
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
