# audit-log-lib

[![npm version](https://img.shields.io/npm/v/audit-log-lib.svg)](https://www.npmjs.com/package/audit-log-lib)
[![npm downloads](https://img.shields.io/npm/dm/audit-log-lib.svg)](https://www.npmjs.com/package/audit-log-lib)
[![types](https://img.shields.io/npm/types/audit-log-lib.svg)](https://www.npmjs.com/package/audit-log-lib)
[![license](https://img.shields.io/npm/l/audit-log-lib.svg)](./LICENSE)

Audit logging from the browser to your backend. The client records what users
do, keeps it in IndexedDB while the network is down, and delivers it to your
server in batches over SignalR or HTTP. Sensitive fields are redacted before
anything leaves the browser. Over SignalR, the server can also send commands
back, for example "send your logs now".

**[Live demo](https://audit-log-lib-demo.pages.dev)**: runs in your browser with a simulated backend,
no install needed.

The library is the client half of an audit trail.
The server half receives the entries, deduplicates them and stores them. Use the
[`AuditLogLib.AspNetCore`](https://www.nuget.org/packages/AuditLogLib.AspNetCore) NuGet package for ASP.NET Core, or implement the
[contract](https://github.com/Darex97/audit-log-library/blob/main/docs/contract.md)
in any stack. It is one endpoint or hub method.

Features:

- Batched delivery over SignalR or HTTP, with an offline queue (IndexedDB) and retry with backoff
- Survives reloads, backend downtime and several open tabs without losing or duplicating entries
- PII redaction before storing or sending (passwords, tokens, emails, card numbers, ...)
- Commands from the server over SignalR (`pull`, `setLevel`, `clear`, custom), with acknowledgements
- Optional capture of `console.*` and uncaught errors
- TypeScript types included, no framework required

## Installation

```bash
npm install audit-log-lib
```

For `SignalRTransport` also install the SignalR client:

```bash
npm install @microsoft/signalr
```

## Quick start

```typescript
import { AuditLog, SignalRTransport, setupGlobalLogging } from 'audit-log-lib';

const audit = new AuditLog({
  transport: new SignalRTransport({
    url: 'https://your-api.com/hubs/audit',
    accessTokenFactory: () => localStorage.getItem('token') ?? '',
  }),
});

// optional: also log console.* and uncaught errors
setupGlobalLogging(audit);

await audit.log('user.login', { userId: 123 });
await audit.log('payment.failed', { orderId: 456 }, 'error');
```

Entries are saved locally first and reach the server within a few seconds, or
as soon as it is reachable again.

## Set it up with an AI coding assistant

Paste this into your AI coding assistant, in the frontend project:

```text
Add audit logging to this frontend app with the npm package "audit-log-lib".
Docs: https://github.com/Darex97/audit-log-library/blob/main/packages/audit-log-lib/README.md
Server contract: https://github.com/Darex97/audit-log-library/blob/main/docs/contract.md

Before writing code, ask me:
1. Which backend receives the logs: a SignalR hub URL (usually .../hubs/audit)
   or an HTTP endpoint (usually .../api/audit-logs). The library needs a
   backend. If there is none yet, stop and tell me.
2. How the app gets its auth token, if the backend requires one.
3. Which user actions to audit (e.g. login, logout, create/update/delete of
   records, exports, permission changes, failed payments).

Then:
- Install "audit-log-lib", plus "@microsoft/signalr" when using SignalR.
- Create ONE shared AuditLog instance in its own module (e.g. src/audit.ts)
  and import it where needed. Never create it inside a component, a render
  function or per request.
- Use SignalRTransport or HttpTransport. Set accessTokenFactory to read the
  current token each time it is called, not once at startup.
- Pass redaction: {} (the defaults mask passwords, tokens, emails and card
  numbers). For extra sensitive keys use
  keys: [...DEFAULT_REDACT_KEYS, 'iban', ...] (exported by the package),
  because "keys" replaces the defaults.
- Use getContext for non-sensitive context only: app version, current route,
  tenant. Never put tokens in it. The server identifies the user from the
  token, so don't rely on a client-sent user id.
- Call setupGlobalLogging(audit) once at startup to capture uncaught errors.
  Use { console: false } if the app logs a lot to the console.
- At each chosen action call audit.log('<area>.<action>', payload, level):
  lowercase dot-separated names (e.g. 'invoice.deleted'), small payloads with
  ids instead of whole objects, 'warn' or 'error' for failures. Never log
  secrets or whole form contents.
- With SSR (Next.js, Nuxt, SvelteKit, Angular SSR), create the instance only
  in the browser (typeof window !== 'undefined').
- On logout, await audit.flush() before clearing the token, so queued entries
  are sent while auth is still valid.
- Don't call destroy() when a component unmounts, only when the whole app
  shuts down.
- Keep the default batching unless I ask otherwise.

At the end, list the files you changed and every action name you added.
```

## Backend

### ASP.NET Core

The `AuditLogLib.AspNetCore` NuGet package provides the hub, the HTTP endpoint,
the entry model and a service for sending commands. You implement one interface
that stores a batch. Setup is in its
[README](https://github.com/Darex97/audit-log-library/blob/main/dotnet/src/AuditLogLib.AspNetCore/README.md).

### Any other stack

Implement the [contract](https://github.com/Darex97/audit-log-library/blob/main/docs/contract.md):
a SignalR hub with `UploadLogs`, or a `POST` endpoint that accepts a JSON array.
Store entries with a unique index on `entryId`.

## Transports

### SignalR (recommended)

The client uploads batches to your hub, and the hub can send commands back.

```typescript
import { AuditLog, SignalRTransport } from 'audit-log-lib';

const audit = new AuditLog({
  transport: new SignalRTransport({
    url: 'https://your-api.com/hubs/audit',
    accessTokenFactory: () => localStorage.getItem('token') ?? '',
  }),
  shipper: { batchSize: 50, flushIntervalMs: 5000 }, // optional
});
```

Delivery behavior:

- Entries are sent in batches every `flushIntervalMs`, or right away with
  `audit.flush()` / the `pull` command.
- If the backend is down at startup, or the connection closes for good, the
  client keeps reconnecting with backoff (2s up to 60s). Queued entries are
  sent as soon as it is back.
- When a batch fails, the next one is half the size, so a batch larger than
  the server's message limit still gets through. SignalR's server default is
  32 KB (`MaximumReceiveMessageSize`).
- With several tabs open, only one tab sends at a time (Web Locks), so entries
  are not sent twice.
- Every entry has an `entryId` (UUID). A retry after a lost acknowledgement
  sends the same entry again, so store `entryId` with a unique index to
  ignore duplicates.
- The connection built from `url` writes nothing to the console, so
  `setupGlobalLogging` does not turn reconnect attempts into audit entries.
  Watch the `state` and `shipError` events instead. Other SignalR connections
  in your app are not affected. For SignalR logs, pass your own `connection`.

### HTTP

`HttpTransport` POSTs each batch as a JSON array, with the same batching,
offline queue and retry as SignalR:

```typescript
import { AuditLog, HttpTransport } from 'audit-log-lib';

const audit = new AuditLog({
  transport: new HttpTransport({
    url: 'https://your-api.com/api/audit-logs',
    accessTokenFactory: () => localStorage.getItem('token') ?? '', // optional
    // headers: { 'X-Tenant': 'acme' }, credentials: 'include'     // optional
  }),
});
```

Any non-2xx response counts as a failure and the batch is retried. HTTP is
one-way, so the backend cannot send commands. Use SignalR if you need them.

### Your own callback

If neither transport fits, `onLog` hands you each entry to send yourself:

```typescript
const audit = new AuditLog({
  onLog: async (entry) => {
    await fetch('https://your-api.com/api/logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    });
  },
});
```

`onLog` sends one entry at a time with no batching or retry, and it is ignored
when a `transport` is set. Prefer a transport for anything that matters.

## Commands from the backend

These commands are handled by the library:

| Command | Effect |
|---|---|
| `pull` / `flush` | sends queued entries now |
| `clear` | deletes local entries |
| `pause` / `resume` | stops / restarts sending; a pause is kept after a reload (`localStorage`) until `resume` |
| `setLevel` (`payload: LogLevel`) | changes the minimum level and keeps it after a reload (`localStorage`); `payload: null` goes back to `minLevel` |

When a command has an `id`, the client acknowledges it after running it by
calling the hub method `AckCommand(id, ok, error)`. `ok` is `false` when the
command failed, for example `setLevel` with an invalid level. Commands of other
types are acknowledged when received.

Every command is passed to your handler, after a built-in one has been
applied, so re-reading the logs or the level there shows the result. For
`pull` / `flush` that means after the send has finished or failed. Any other
command type is only passed to your handler:

```typescript
audit.on('command', (cmd) => {
  if (cmd.type === 'pull') showToast('Logs requested by the server');
  if (cmd.type === 'toast') showToast(String(cmd.payload));
});
```

## PII redaction

Redaction runs before an entry is stored or sent. It is off unless you pass
`redaction`:

```typescript
const audit = new AuditLog({
  redaction: {
    strategy: 'mask',          // 'mask' | 'remove' | 'hash'
    replacement: '[REDACTED]', // used by 'mask'
  },
});

await audit.log('user.signup', { email: 'ana@example.com', password: 'hunter2' });
// saved as { email: '[REDACTED]', password: '[REDACTED]' }
```

| Strategy | Result |
|---|---|
| `mask` | value replaced with `replacement` |
| `remove` | key removed |
| `hash` | value replaced with a deterministic hash, so entries can still be matched |

The default keys cover password, token, secret, apiKey, card, ssn and similar,
plus email and card number patterns. A card number is 15–19 digits that pass the
Luhn check, so timestamps and other long numbers are left alone.

With redaction on, a `Date` in the payload is saved as an ISO string, an `Error`
as `{ name, message, stack }` (redacted too) and a `Set` or `Map` as an array.

`keys` and `patterns` **replace** the defaults. To add to them, spread the
exported lists:

```typescript
import { DEFAULT_REDACT_KEYS, DEFAULT_REDACT_PATTERNS } from 'audit-log-lib';

redaction: {
  keys: [...DEFAULT_REDACT_KEYS, 'iban', 'taxId'],
  patterns: [...DEFAULT_REDACT_PATTERNS, /\b\d{3}-\d{2}-\d{4}\b/g],
  strategy: 'hash',
}
```

## API

### `new AuditLog(options?)`

| Option | Type | Default | Description |
|---|---|---|---|
| `dbName` | `string` | `'audit-log-db'` | IndexedDB database name |
| `storeName` | `string` | `'logs'` | IndexedDB object store name |
| `maxDays` | `number` | `30` | Deletes older sent entries on startup and once a day; unsent ones stay until delivered |
| `maxEntries` | `number` | `undefined` | Entry limit; above it the oldest already sent entries are deleted, unsent ones are kept |
| `minLevel` | `LogLevel` | `'debug'` | Entries below this level are ignored |
| `redaction` | `RedactionOptions` | `undefined` | See [PII redaction](#pii-redaction) |
| `transport` | `RemoteTransport` | `undefined` | Backend connection: `SignalRTransport`, `HttpTransport` or your own. Without it, entries only stay in the browser |
| `shipper` | `ShipperOptions` | see below | Batching and retry settings |
| `getContext` | `() => object` | `undefined` | Added to every entry's `context` (userId, app version, ...) |
| `onLog` | `(entry) => void \| Promise` | `undefined` | Called for each entry; ignored when `transport` is set |

`ShipperOptions`: `batchSize` (50), `flushIntervalMs` (5000), `retryBaseMs` (2000), `retryMaxMs` (60000).

### Methods

```typescript
await audit.log(action, payload?, level?, context?); // level: 'debug' | 'info' | 'warn' | 'error'
await audit.flush();          // send queued entries now
await audit.getLogs();        // all stored entries, oldest first
await audit.getLogs({ minLevel: 'warn', action: 'user.login', from, to, limit: 100 });
await audit.downloadLogs('json' | 'excel' | 'both'); // legacy, see Local export
await audit.clearLogs();
audit.getSessionId();         // session id added to every entry
await audit.destroy();        // sends what is queued, then stops timers and closes the transport and DB
```

All `getLogs` filters are optional. `minLevel` keeps that level and above,
`from`/`to` are epoch milliseconds (inclusive), and `limit` returns the newest
N entries, still oldest first.

Queued entries are also sent when the tab is hidden (switching tabs, closing,
the app going to the background on mobile). This is best effort. Entries that
don't make it stay queued for the next visit.

To link entries with backend traces, add the id through `getContext`, e.g.
`getContext: () => ({ traceId: currentTraceId() })`.

### Events

`audit.on(event, handler)` returns a function that removes the handler.

| Event | Payload | When |
|---|---|---|
| `command` | `AuditCommand` | the backend sends a command |
| `log` | `AuditLogEntry` | an entry is saved locally |
| `shipped` | `AuditLogEntry[]` | a batch is sent |
| `shipError` | `Error` | sending failed (it will be retried) |
| `state` | `TransportState` | connection state changes |

```typescript
const off = audit.on('shipped', (batch) => console.log('sent', batch.length));
off();
```

### `setupGlobalLogging(audit, options?)`

Logs `console.log/warn/error` calls and `window` errors. Returns a function that
turns it off.

```typescript
const stop = setupGlobalLogging(audit, { console: true, errors: true, dedupeMs: 10000 });
stop();
```

`dedupeMs` (default 10 s): a captured message that repeats within this time of
its last occurrence is logged only once. Only the text (the first argument) is
compared: `console.error('Request failed', url)` twice within 10 s gives one
entry even with different URLs. Put the detail in the text, or call
`audit.log()` directly, when every call matters. This stops render loops, where a UI
that re-renders on new logs prints the same warning on every render. `0` logs
every repeat.

## Custom transports

To use something other than the built-in transports (SSE, WebSocket, ...),
implement `RemoteTransport`:

```typescript
interface RemoteTransport {
  start(): Promise<void>;                        // rejecting makes the client retry with backoff
  stop(): Promise<void>;
  send(entries: AuditLogEntry[]): Promise<void>; // must throw on failure so the batch is retried
  onCommand(handler: (cmd: AuditCommand) => void): void;
  onStateChange?(handler: (state: TransportState) => void): void; // 'disconnected' triggers a reconnect
  ack?(commandId: string, result: { ok: boolean; error?: string }): Promise<void>;
}
```

## Local export (legacy)

A user or support agent can download the entries stored in the browser, for
example when the backend was unreachable:

```typescript
await audit.downloadLogs('json');  // no extra packages
await audit.downloadLogs('excel'); // needs: npm install exceljs
await audit.downloadLogs('both');  // JSON + Excel in a ZIP, needs exceljs
```

This is a legacy feature from before backend delivery. It stays and gets bug
fixes, but no new features. The backend is where audit data belongs. Without
`exceljs` installed, `'excel'` and `'both'` throw an error you can catch.

## Types

```typescript
type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface AuditLogEntry {
  id?: number;        // local IndexedDB key, repeats across browsers
  entryId?: string;   // UUID, unique across all clients (missing on v2.0 entries)
  action: string;
  payload?: unknown;
  timestamp: number;
  level: LogLevel;
  context?: Record<string, unknown>;
  sessionId?: string;
  schemaVersion?: number; // entry shape version (SCHEMA_VERSION, currently 1); missing before v2.1
  synced?: 0 | 1;
}

interface AuditCommand {
  type: 'flush' | 'pull' | 'clear' | 'pause' | 'resume' | 'setLevel' | (string & {});
  payload?: unknown;
  id?: string;
}
```

## Upgrading from 2.0

2.1 is a drop-in upgrade. Behavior changes to know about:

- **Entries are sent in batches.** 2.0 sent every entry right after `log()`.
  Now they go out every `flushIntervalMs` (default 5 s), or right away with
  `flush()` / `pull`.
- **`destroy()` returns a Promise.** It sends what is queued before closing.
  Calling it without `await` still works.
- **`setLevel` from the backend is kept after a reload.** Send `setLevel` with
  `payload: null` to go back to `minLevel`.
- **Card redaction needs 15–19 digits that pass the Luhn check.** 13–14 digit
  numbers and timestamps are no longer masked.
- **New entry fields `entryId` and `schemaVersion`.** Add them to your backend
  model. Entries queued by 2.0 arrive without them.
- **`setupGlobalLogging` skips repeats.** The same console message or error
  repeated within 10 s is logged once. Set `dedupeMs: 0` for the 2.0 behavior.
- **`file-saver` is no longer a dependency.**

## Upgrading from v1

`^1` installs are not upgraded automatically. To upgrade, run
`npm install audit-log-lib@2`. Changes:

- **IndexedDB is migrated on first run.** Existing entries get an `id` and are
  marked as sent, so they are not uploaded again.
- **`onStorageFull` is removed.** v1 deleted all entries when `maxEntries` was
  reached. v2 deletes only the oldest entries that were already sent.
- **`onLog` is ignored when a `transport` is set.** Without a transport it works
  as before, and the entry now includes `timestamp`.
- **`timestamp` and `level` are required in `AuditLogEntry`.** This matters
  only if you create entries yourself in TypeScript.

`log()`, `getLogs()`, `downloadLogs()`, `clearLogs()`, `destroy()` and
`setupGlobalLogging()` work the same as in v1.

## Browser support

Any browser with IndexedDB: Chrome, Firefox, Edge, Safari.

Without IndexedDB (server-side rendering, some private modes) entries are kept
in memory, up to the latest 1000. They are lost on reload.

## Support

If you find this library useful, you can support it via
[PayPal](https://paypal.me/darex97).

## License

Apache 2.0, see [LICENSE](./LICENSE).

Dependency: `jszip` (MIT option). The optional peer dependencies
`@microsoft/signalr` and `exceljs` are both MIT.
