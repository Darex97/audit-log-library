import type { AuditEvents, AuditLogEntry, AuditLogOptions, DownloadFormat, LogLevel } from './types';
export { setupGlobalLogging } from './logging';
export { SignalRTransport } from './transport/signalr';
export type { SignalRTransportOptions } from './transport/signalr';
export type { AuditCommand, AuditEvents, AuditLogEntry, AuditLogOptions, DownloadFormat, LogLevel, RedactionOptions, RedactStrategy, RemoteTransport, ShipperOptions, TransportState, } from './types';
export declare class AuditLog {
    private storage;
    private emitter;
    private redaction;
    private maxDays;
    private maxEntries?;
    private minSeverity;
    private sessionId;
    private getContext?;
    private onLog?;
    private transport?;
    private shipper?;
    private pruneTimer;
    private writesSinceTrim;
    constructor(options?: AuditLogOptions);
    /** Subscribe to library events. Returns an unsubscribe function. */
    on<K extends keyof AuditEvents>(event: K, handler: (payload: AuditEvents[K]) => void): () => void;
    /** The id auto-attached to every entry so the backend can correlate a session. */
    getSessionId(): string;
    log(action: string, payload?: unknown, level?: LogLevel, context?: Record<string, unknown>): Promise<void>;
    /** Periodically enforce `maxEntries` without doing a count() on every log. */
    private maybeTrim;
    /** Force an immediate delivery of any buffered (un-synced) entries. */
    flush(): Promise<void>;
    getLogs(): Promise<AuditLogEntry[]>;
    downloadLogs(format?: DownloadFormat): Promise<void>;
    clearLogs(): Promise<void>;
    destroy(): void;
    /** Age-based pruning + max-entries trimming. Never drops un-synced entries. */
    private maintenance;
    /** Reacts to a backend-pushed command and re-emits it for UI listeners. */
    private handleCommand;
}
//# sourceMappingURL=index.d.ts.map