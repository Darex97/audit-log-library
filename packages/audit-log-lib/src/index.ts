import { Emitter } from './emitter';
import { deliverViaCallback, Shipper } from './shipper';
import { AuditLogStorage } from './storage';
import { compileRedaction, redact } from './redact';
import { downloadLogs } from './utils';
import { LEVEL_SEVERITY } from './types';
import type {
  AuditCommand,
  AuditEvents,
  AuditLogEntry,
  AuditLogOptions,
  DownloadFormat,
  LogLevel,
  RemoteTransport,
} from './types';

export { setupGlobalLogging } from './logging';
export { SignalRTransport } from './transport/signalr';
export type { SignalRTransportOptions } from './transport/signalr';
export type {
  AuditCommand,
  AuditEvents,
  AuditLogEntry,
  AuditLogOptions,
  DownloadFormat,
  LogLevel,
  RedactionOptions,
  RedactStrategy,
  RemoteTransport,
  ShipperOptions,
  TransportState,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

export class AuditLog {
  private storage: AuditLogStorage;
  private emitter = new Emitter<AuditEvents>();
  private redaction = compileRedaction(undefined);
  private maxDays: number;
  private maxEntries?: number;
  private minSeverity: number;
  private sessionId = generateSessionId();
  private getContext?: () => Record<string, unknown>;
  private onLog?: (entry: AuditLogEntry) => void | Promise<void>;
  private transport?: RemoteTransport;
  private shipper?: Shipper;
  private pruneTimer: ReturnType<typeof setInterval>;
  private writesSinceTrim = 0;

  constructor(options?: AuditLogOptions) {
    this.storage = new AuditLogStorage(options);
    this.maxDays = options?.maxDays ?? 30;
    this.maxEntries = options?.maxEntries;
    this.minSeverity = LEVEL_SEVERITY[options?.minLevel ?? 'debug'];
    this.redaction = compileRedaction(options?.redaction);
    this.getContext = options?.getContext;
    this.onLog = options?.onLog;
    this.transport = options?.transport;

    // Prune on startup (the old version only pruned after 24h), then daily.
    void this.maintenance();
    this.pruneTimer = setInterval(() => void this.maintenance(), DAY_MS);

    if (this.transport) {
      this.transport.onCommand((cmd) => this.handleCommand(cmd));
      this.transport.onStateChange?.((state) => this.emitter.emit('state', state));
      this.shipper = new Shipper(
        this.storage,
        this.transport,
        this.emitter,
        options?.shipper,
      );
      void this.transport
        .start()
        .then(() => this.shipper!.start())
        .catch((err) => this.emitter.emit('shipError', toError(err)));
    }
  }

  /** Subscribe to library events. Returns an unsubscribe function. */
  on<K extends keyof AuditEvents>(
    event: K,
    handler: (payload: AuditEvents[K]) => void,
  ): () => void {
    return this.emitter.on(event, handler);
  }

  /** The id auto-attached to every entry so the backend can correlate a session. */
  getSessionId(): string {
    return this.sessionId;
  }

  async log(
    action: string,
    payload?: unknown,
    level: LogLevel = 'info',
    context?: Record<string, unknown>,
  ): Promise<void> {
    if (LEVEL_SEVERITY[level] < this.minSeverity) return;

    const mergedContext = {
      ...this.getContext?.(),
      ...context,
    };

    const entry: AuditLogEntry = {
      action,
      payload: redact(payload, this.redaction),
      level,
      timestamp: Date.now(),
      sessionId: this.sessionId,
      context: redact(mergedContext, this.redaction) as Record<string, unknown>,
      synced: 0,
    };

    const stored = await this.storage.add(entry);
    this.emitter.emit('log', stored);

    // Bound storage during a long session: maintenance() only runs daily, so a
    // chatty app could otherwise grow IndexedDB unchecked until the next prune.
    this.maybeTrim();

    // Transport path: the shipper batches and delivers asynchronously.
    // Fallback path: fire the one-off onLog sink immediately.
    if (!this.transport && this.onLog) {
      await deliverViaCallback(stored, this.onLog, this.storage);
    } else {
      void this.shipper?.flush();
    }
  }

  /** Periodically enforce `maxEntries` without doing a count() on every log. */
  private maybeTrim(): void {
    if (this.maxEntries === undefined) return;
    const threshold = Math.max(1, Math.min(200, Math.floor(this.maxEntries / 5)));
    if (++this.writesSinceTrim < threshold) return;
    this.writesSinceTrim = 0;
    void this.storage
      .trimToMax(this.maxEntries)
      .catch((err) => this.emitter.emit('shipError', toError(err)));
  }

  /** Force an immediate delivery of any buffered (un-synced) entries. */
  async flush(): Promise<void> {
    await this.shipper?.flush();
  }

  async getLogs(): Promise<AuditLogEntry[]> {
    const logs = await this.storage.getAll();
    return logs.sort((a, b) => a.timestamp - b.timestamp);
  }

  async downloadLogs(format: DownloadFormat = 'json'): Promise<void> {
    await downloadLogs(await this.getLogs(), format);
  }

  async clearLogs(): Promise<void> {
    await this.storage.clearAll();
  }

  destroy(): void {
    clearInterval(this.pruneTimer);
    this.shipper?.stop();
    void this.transport?.stop();
    this.emitter.clear();
  }

  /** Age-based pruning + max-entries trimming. Never drops un-synced entries. */
  private async maintenance(): Promise<void> {
    try {
      await this.storage.deleteOlderThan(Date.now() - this.maxDays * DAY_MS);
      if (this.maxEntries !== undefined) {
        await this.storage.trimToMax(this.maxEntries);
      }
    } catch (err) {
      this.emitter.emit('shipError', toError(err));
    }
  }

  /** Reacts to a backend-pushed command and re-emits it for UI listeners. */
  private handleCommand(cmd: AuditCommand): void {
    this.emitter.emit('command', cmd);
    switch (cmd.type) {
      case 'flush':
      case 'pull':
        void this.flush();
        break;
      case 'clear':
        void this.clearLogs();
        break;
      case 'pause':
        this.shipper?.pause();
        break;
      case 'resume':
        this.shipper?.resume();
        break;
      case 'setLevel':
        if (isLogLevel(cmd.payload)) {
          this.minSeverity = LEVEL_SEVERITY[cmd.payload];
        }
        break;
      // Unknown command types are still emitted above for the UI to handle.
    }
  }
}

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isLogLevel(value: unknown): value is LogLevel {
  return (
    value === 'debug' || value === 'info' || value === 'warn' || value === 'error'
  );
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}
