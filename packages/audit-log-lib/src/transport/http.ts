import type { AuditCommand, AuditLogEntry, RemoteTransport } from '../types';

export interface HttpTransportOptions {
  /** Endpoint that receives a POSTed JSON array of entries, e.g. "https://api.example.com/api/audit-logs". */
  url: string;
  /** Returns a bearer token, sent as `Authorization: Bearer <token>`. */
  accessTokenFactory?: () => string | Promise<string>;
  /** Extra headers sent with every request. */
  headers?: Record<string, string>;
  /** Fetch credentials mode, e.g. 'include' for cookie auth. Default: 'same-origin'. */
  credentials?: RequestCredentials;
}

/**
 * Sends batches with `fetch` POST. Batching, retry and the offline queue come
 * from the shipper, same as with SignalR. HTTP is one-way: the backend cannot
 * push commands over it, so `onCommand` never fires — use SignalRTransport
 * when the backend needs to send `pull`, `setLevel` and the like.
 */
export class HttpTransport implements RemoteTransport {
  constructor(private options: HttpTransportOptions) {}

  async start(): Promise<void> {}

  async stop(): Promise<void> {}

  async send(entries: AuditLogEntry[]): Promise<void> {
    const body = JSON.stringify(entries);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...this.options.headers,
    };
    const token = await this.options.accessTokenFactory?.();
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(this.options.url, {
      method: 'POST',
      headers,
      body,
      credentials: this.options.credentials ?? 'same-origin',
      // keepalive lets the request finish after the tab closes (flush on
      // hide), but browsers reject keepalive bodies over 64 KB (bytes, not chars).
      keepalive: new TextEncoder().encode(body).length < 60_000,
    });
    // Throwing makes the shipper retry (and halve the batch, e.g. on 413).
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
  }

  onCommand(_handler: (cmd: AuditCommand) => void): void {}
}
