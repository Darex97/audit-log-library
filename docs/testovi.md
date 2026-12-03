# Testovi (`packages/audit-log-lib`)

Pokretanje: `npm test` (jednom) ili `npm run test:watch`, iz `packages/audit-log-lib`.
`npm publish` ih pokreće sam (`prepublishOnly`), i objava pada ako neki test padne.

## Alati

- **Vitest**, sa sopstvenim `vitest.config.ts`. Ne koristi `vite.config.ts`, da se u testovima ne pokreće `vite-plugin-dts`.
- **happy-dom** daje `document`, `window`, `localStorage` i `visibilitychange`.
- **fake-indexeddb** daje pravu IndexedDB logiku u Node-u: transakcije, indekse, upgrade verzija. Učitava se u `test/setup.ts`.

Testovi su u `test/`, van `src`, da ne završe u `dist` ni u `.d.ts` fajlovima.

## Šta je pravo, a šta lažno

| Pravo | Lažno (u `test/helpers.ts`) |
|---|---|
| `AuditLog`, `Shipper`, `AuditLogStorage`, redakcija, `HttpTransport`, `SignalRTransport` | backend: `fakeTransport()` beleži batch-eve, potvrde i pokretanja, i ume da padne |
| IndexedDB (fake-indexeddb ima stvarnu semantiku) | SignalR konekcija: `fakeHubConnection()` |
| | `fetch` (`vi.stubGlobal`), Web Locks (`installWebLocks()`) |

## Pravila

- **Svaki test koristi svoju bazu** (`createAudit()` / `uniqueDb()`). Posle svakog testa sve instance
  idu kroz `destroy()`, a `localStorage` se briše.
- **Pravo vreme, bez lažnih tajmera.** fake-indexeddb zavisi od pravog event loop-a, pa lažni tajmeri
  zaustavljaju IndexedDB. Vremena se zato skraćuju opcijama (`FAST`: flush 50 ms, retry 10–40 ms), a
  na ishod se čeka sa `waitFor()`. Samo testovi ponovnog povezivanja čekaju pravi backoff od 2 s.
- Test proverava ponašanje kroz javni API (`log`, `getLogs`, događaje, ono što je stiglo u lažni
  transport), ne privatna polja.
- Testovi za ispravljene bagove u nazivu imaju broj iz plana v2.1 (`#4` …), da se zna šta čuvaju.
