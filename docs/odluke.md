# Odluke

## 2026-12-03 [testovi] .NET paket se testira nad pravom aplikacijom u memoriji

**Odluka:** testovi za `AuditLogLib.AspNetCore` podižu pravu ASP.NET aplikaciju kroz TestServer i
povezuju se pravim SignalR klijentom. Lažni su samo sink, ack handler i prijava korisnika.

**Zašto:** paket je tanak sloj nad SignalR-om, minimal API-jem i DI-jem; greške su u tome kako se oni
povezuju (primer: limit poruke koji se tiho ne primenjuje bez `AddHubOptions`), a to unit test sa
lažnim `IHubContext`-om ne vidi.

**Odbačeno:** lažni `IHubContext` / NSubstitute (ne vidi stvarnu registraciju ni protokol); Docker i
baza (paket nema bazu).

**Cena:** svaki test podiže svoju aplikaciju (~50 ms); SignalR u testu ide preko long polling-a umesto
WebSocket-a.
