import type { AuditCommand, AuditLogEntry, RemoteTransport, TransportState } from '../types';
/**
 * `@microsoft/signalr` is an optional peer dependency. We type only the slice
 * we use and import it dynamically so the core bundle stays free of it for
 * users who bring their own transport.
 */
interface HubConnection {
    start(): Promise<void>;
    stop(): Promise<void>;
    invoke(methodName: string, ...args: unknown[]): Promise<unknown>;
    on(methodName: string, handler: (...args: unknown[]) => void): void;
    onreconnecting(handler: () => void): void;
    onreconnected(handler: () => void): void;
    onclose(handler: () => void): void;
    state: string;
}
export interface SignalRTransportOptions {
    /** Hub URL, e.g. "https://localhost:5001/hubs/audit". Ignored if `connection` is given. */
    url?: string;
    /** Bring your own configured HubConnection instead of `url`. */
    connection?: HubConnection;
    /** Returns a bearer token for the connection. */
    accessTokenFactory?: () => string | Promise<string>;
    /** Hub method the client invokes to upload a batch. Default: 'UploadLogs'. */
    uploadMethod?: string;
    /** Hub method the server calls to push a command. Default: 'AuditCommand'. */
    commandMethod?: string;
    /** Enable SignalR automatic reconnect. Default: true. */
    automaticReconnect?: boolean;
}
/**
 * Two-way SignalR channel: uploads log batches to the backend and receives
 * commands the backend pushes (the "backend fires an event the UI listens to"
 * piece). Lazy-loads `@microsoft/signalr` on `start()`.
 */
export declare class SignalRTransport implements RemoteTransport {
    private options;
    private connection;
    private commandHandler;
    private stateHandler;
    private readonly uploadMethod;
    private readonly commandMethod;
    constructor(options: SignalRTransportOptions);
    start(): Promise<void>;
    stop(): Promise<void>;
    send(entries: AuditLogEntry[]): Promise<void>;
    onCommand(handler: (cmd: AuditCommand) => void): void;
    onStateChange(handler: (state: TransportState) => void): void;
    private setState;
    private build;
}
export {};
//# sourceMappingURL=signalr.d.ts.map