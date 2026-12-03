# Client ↔ server contract

What the browser library (`audit-log-lib`, npm) and a backend must agree on. The
ASP.NET Core package (`AuditLogLib.AspNetCore`, NuGet) implements the server side
of this document. A backend in another stack can implement it by hand.

**Rule:** change this document first, then both packages, and release them with
the same version number.

Current schema version: **1** (`SCHEMA_VERSION`, library 2.1).

## 1. Log entry

JSON, camelCase. The client sends entries in batches as a JSON array.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `entryId` | string (UUID) | yes¹ | Unique across all clients. **Dedup key.** |
| `action` | string | yes | What happened, e.g. `"user.login"`. |
| `level` | `"debug"` \| `"info"` \| `"warn"` \| `"error"` | yes | Severity, lowercase. |
| `timestamp` | integer (int64) | yes | Unix epoch **milliseconds**, set on the client when the entry was created. Client clock, not trusted for ordering across users. |
| `payload` | any JSON | no | Data for the action. Already redacted on the client. |
| `context` | object | no | Extra fields (url, app version, traceId…). Already redacted. **Untrusted** (see §5). |
| `sessionId` | string | no | Id of one AuditLog instance (one page load), for grouping. |
| `schemaVersion` | integer | yes¹ | Shape version, currently `1`. |
| `id` | integer | no | Local IndexedDB key. Repeats across browsers. **Ignore on the server.** |
| `synced` | `0` \| `1` | no | Local delivery flag. **Ignore on the server.** |

¹ Entries queued by library 2.0 and delivered after an upgrade have no
`entryId` and no `schemaVersion`. Accept them, and treat a missing
`schemaVersion` as "before 1". They cannot be deduplicated.

Unknown fields must be ignored, not rejected. New fields can be added without
changing `schemaVersion` (§7).

Example:

```json
{
  "entryId": "3f6c2a8e-5b1d-4e0a-9c7f-2d8b1e4a6c90",
  "action": "payment.failed",
  "level": "error",
  "timestamp": 1764770400000,
  "payload": { "orderId": 456, "card": "[REDACTED]" },
  "context": { "url": "https://app.example.com/checkout" },
  "sessionId": "9a1b7c3d-0e2f-4a5b-8c6d-7e8f9a0b1c2d",
  "schemaVersion": 1,
  "id": 17,
  "synced": 0
}
```

## 2. SignalR

Default hub path: `/hubs/audit`. JSON hub protocol (camelCase).

| Direction | Method | Arguments |
|---|---|---|
| client → server | `UploadLogs` | `entries: Entry[]` |
| server → client | `AuditCommand` | `command: Command` (§4); a bare string is read as `{ "type": "<string>" }` |
| client → server | `AckCommand` | `id: string, ok: boolean, error: string \| null` |

`UploadLogs`:

- Returns normally → the client marks the batch as delivered.
- Throws (e.g. `HubException`) → the client keeps the batch, waits with
  backoff (2 s → 60 s, jittered) and retries with a batch **half the size**.
  It grows back after successful sends.
- A message over the server's `MaximumReceiveMessageSize` closes the
  connection. The client reconnects and retries with smaller batches. The
  SignalR default is 32 KB, which is too small for batches. Set at least 1 MB
  on this hub.

## 3. HTTP

Default route: `POST /api/audit-logs`.

- Body: JSON array of entries (§1), `Content-Type: application/json`.
- Auth: `Authorization: Bearer <token>` when the client has an
  `accessTokenFactory`; cookies when it uses `credentials: 'include'`.
- Small bodies are sent with `keepalive`, so the request can finish after the
  tab closes.

| Response | Client does |
|---|---|
| any 2xx | marks the batch delivered (the body is ignored) |
| anything else, or a network error | retries with backoff and a halved batch |

HTTP is one-way: the server cannot send commands (§4) over it.

## 4. Commands (server → client, SignalR only)

```json
{ "type": "setLevel", "payload": "warn", "id": "cmd-42" }
```

| `type` | `payload` | Client does |
|---|---|---|
| `pull`, `flush` | — | sends queued entries now |
| `clear` | — | deletes all local entries, **including unsent ones** |
| `pause` / `resume` | — | stops / restarts sending (logging continues locally) |
| `setLevel` | `"debug"` \| `"info"` \| `"warn"` \| `"error"`, or `null` | sets the minimum level and keeps it across reloads; `null` goes back to the app's configured `minLevel` |
| anything else | anything | nothing built in; passed to the app's `audit.on('command')` handlers |

**Ack:** when `id` is present, the client calls
`AckCommand(id, ok, error)` after running the command:

- `ok: true, error: null`: the command ran. For custom types it only means the
  command was received.
- `ok: false, error: "..."`: the command failed, e.g. `setLevel` with an
  invalid level.
- No ack arrives if the connection drops before the command was handled.
  Treat a missing ack as unknown.

Every connected tab receives the commands sent to its user. Each tab acks on
its own.

## 5. Server rules

- **Dedup on `entryId`** (unique index). The client may send an entry more than
  once: the server stored it, but the acknowledgement was lost.
- **Do not trust `context`, `payload` or `timestamp`** for identity or
  authorization. They come from the browser. Stamp server-side facts on the
  stored record: user id from the authenticated principal, connection id,
  remote IP, receive time.
- **Accept, don't reject, entries you choose to drop** (malformed, too old,
  unwanted level). The client retries anything that is not a success, so
  rejecting a whole batch for one bad entry blocks that client's queue.
  Reject only for real failures (database down, unauthorized).
- **Limit the batch size.** The client default is 50 entries. The .NET package
  rejects batches over 200 by default. The client halves its batch and retries
  after a rejection.

## 6. Defaults

| Setting | Client default | Server (.NET package) default |
|---|---|---|
| batch size | 50 | max 200 accepted |
| flush interval | 5 s | — |
| retry backoff | 2 s → 60 s | — |
| SignalR message size | — | 1 MB (SignalR's own default is 32 KB) |
| hub path / HTTP route | set by the app | `/hubs/audit`, `/api/audit-logs` |

## 7. Versioning

- **Adding** an optional field, a command type or a hub method keeps
  `schemaVersion`. The other side ignores what it doesn't know.
- **Renaming, removing or changing the meaning** of a field bumps
  `SCHEMA_VERSION` in the library and the server's supported range, in the same
  release. The server keeps accepting the previous version for at least one
  minor release.
- npm and NuGet packages share the version number (`2.1.0` ↔ `2.1.0`).
