# Testovi

Dva odvojena skupa: browser biblioteka (npm) i ASP.NET Core paket (NuGet, deo „.NET" niže).

# Browser biblioteka (`packages/audit-log-lib`)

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

# .NET (`dotnet/tests/AuditLogLib.AspNetCore.Tests`)

Pokretanje iz korena repoa: `dotnet test --project dotnet/tests/AuditLogLib.AspNetCore.Tests`.
`global.json` u korenu uključuje Microsoft.Testing.Platform; bez njega `dotnet test` na .NET 10 odbija
projekat. Docker nije potreban: paket nema bazu.

## Alati

- **xUnit v3** (`xunit.v3.mtp-v2`), projekat je `Exe`.
- **Microsoft.AspNetCore.TestHost**: prava ASP.NET aplikacija u memoriji, bez mreže.
- **Microsoft.AspNetCore.SignalR.Client**: test se povezuje na hub kao browser.

Bez NSubstitute, FluentAssertions i sličnih: lažnjaci su male klase, tvrdnje su xUnit `Assert`.

## Šta je pravo, a šta lažno

| Pravo | Lažno (u `Infrastructure/`) |
|---|---|
| `AddAuditLog`, `MapAuditLogHub`, `MapAuditLogEndpoint`, DI, options | sink: `RecordingAuditLogSink` pamti batch-eve (umesto baze korisnika) |
| `AuditHub`, SignalR protokol i limit poruke, HTTP endpoint i JSON | ack handler: `RecordingAckHandler` |
| `AuditCommandSender` preko pravog `IHubContext` | prijava: `TestAuthHandler`, korisnik iz zaglavlja `X-Test-User` |

## Infrastruktura

- `TestApp.StartAsync(o => …)` podiže novu aplikaciju za svaki test (`await using`). Ima
  `CreateClient(userId)` za HTTP, `ConnectAsync(userId)` za SignalR klijent, `Sink`, `Acks` i `Services`.
- SignalR klijent koristi long polling, jer TestServer nema mrežu. Limit poruke važi isto kao za WebSocket
  (dokazuje ga `UploadLogs_MessageAboveConfiguredLimit_Rejected`).
- `TestData.Entry(action, entryId)` i `TestData.Entries(count)`, sa fiksnim vremenom.
- `AddAuditLog` registracija se testira nad praznim `ServiceCollection`, bez hosta.

## Pravila

- `/// <summary>` na srpskom iznad svakog testa, `Metoda_Scenario_Ocekivanje`,
  Arrange/Act/Assert, `TestContext.Current.CancellationToken`, bez `if`/`for` u testu i bez `Task.Delay`.
- Komanda se na klijentu čita kao sirov `JsonElement`, pa test proverava i imena polja iz ugovora.
- „Ne stiže drugom" se dokazuje redosledom, ne čekanjem: posle prave komande ide „marker" svima, i
  drugi klijent mora prvo da dobije marker (SignalR čuva redosled po konekciji).
- Provereno namernim kvarenjem (2026-12-03): bez `AddHubOptions`, bez limita batch-a u hub-u, bez
  dodele id-ja komandi i bez `UserId` u HTTP-u — svaki put pao je tačno odgovarajući test.

## Nije pokriveno

- `LoggerAuditLogSink` (mapiranje nivoa na `ILogger`): traži lažni logger, mala vrednost.
- Sample aplikacija (`dotnet/samples`): služi za ručnu proveru sa demom.
