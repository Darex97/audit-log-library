using System.Net;
using System.Net.Http.Json;
using System.Text;

namespace AuditLogLib.AspNetCore.Tests
{
    /// <summary>POST /api/audit-logs, kako ga zove HttpTransport iz browser biblioteke (docs/contract.md §3).</summary>
    public class AuditLogEndpointTests
    {
        private const string UserId = "user-1";

        #region Prijem

        /// <summary>Ispravan batch vraca 204, a sink dobija sve unose redom kako su poslati.</summary>
        [Fact]
        public async Task Post_ValidBatch_Returns204AndSinkGetsEntries()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            using var client = app.CreateClient();
            var entries = new List<AuditLogEntry> { TestData.Entry("user.login", "a"), TestData.Entry("user.logout", "b") };

            // Act
            var response = await client.PostAsJsonAsync(TestApp.EndpointPath, entries, TestContext.Current.CancellationToken);

            // Assert
            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
            var batch = Assert.Single(app.Sink.Batches);
            Assert.Equal(["user.login", "user.logout"], batch.Entries.Select(e => e.Action));
        }

        /// <summary>
        /// UserId u batch-u je prijavljeni korisnik sa servera, a ne ono sto browser upise u context;
        /// Transport je http, a ConnectionId ne postoji.
        /// </summary>
        [Fact]
        public async Task Post_AuthenticatedUser_StampsServerFacts()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            using var client = app.CreateClient(UserId);
            var json = """[{"entryId":"a","action":"x","level":"info","timestamp":1,"context":{"userId":"someone-else"}}]""";

            // Act
            await PostJsonAsync(client, json);

            // Assert
            var batch = Assert.Single(app.Sink.Batches);
            Assert.Equal(UserId, batch.UserId);
            Assert.Equal("http", batch.Transport);
            Assert.Null(batch.ConnectionId);
        }

        /// <summary>Anoniman zahtev se prima, a UserId ostaje prazan.</summary>
        [Fact]
        public async Task Post_Anonymous_UserIdIsNull()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            using var client = app.CreateClient();

            // Act
            await client.PostAsJsonAsync(TestApp.EndpointPath, TestData.Entries(1), TestContext.Current.CancellationToken);

            // Assert
            var batch = Assert.Single(app.Sink.Batches);
            Assert.Null(batch.UserId);
        }

        /// <summary>Unos iz primera u ugovoru mapira se polje po polje; payload i context ostaju sirov JSON.</summary>
        [Fact]
        public async Task Post_ContractExample_MapsEveryField()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            using var client = app.CreateClient();
            var json = """
                [{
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
                }]
                """;

            // Act
            await PostJsonAsync(client, json);

            // Assert
            var entry = Assert.Single(Assert.Single(app.Sink.Batches).Entries);
            Assert.Equal("3f6c2a8e-5b1d-4e0a-9c7f-2d8b1e4a6c90", entry.EntryId);
            Assert.Equal("payment.failed", entry.Action);
            Assert.Equal("error", entry.Level);
            Assert.Equal(1764770400000, entry.Timestamp);
            Assert.Equal(456, entry.Payload!.Value.GetProperty("orderId").GetInt32());
            Assert.Equal("https://app.example.com/checkout", entry.Context!.Value.GetProperty("url").GetString());
            Assert.Equal("9a1b7c3d-0e2f-4a5b-8c6d-7e8f9a0b1c2d", entry.SessionId);
            Assert.Equal(1, entry.SchemaVersion);
        }

        /// <summary>
        /// Unos iz biblioteke 2.0 (bez entryId i schemaVersion), sa nepoznatim nivoom i poljima, prima se,
        /// jer odbijen batch blokira red na klijentu.
        /// </summary>
        [Fact]
        public async Task Post_OldShapeWithUnknownFields_Accepted()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            using var client = app.CreateClient();
            var json = """[{"action":"legacy","level":"weird","timestamp":1,"extra":true}]""";

            // Act
            var response = await PostJsonAsync(client, json);

            // Assert
            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
            var entry = Assert.Single(Assert.Single(app.Sink.Batches).Entries);
            Assert.Null(entry.EntryId);
            Assert.Null(entry.SchemaVersion);
            Assert.Equal("weird", entry.Level);
        }

        /// <summary>Prazan niz vraca 204 i ne poziva sink.</summary>
        [Fact]
        public async Task Post_EmptyArray_Returns204WithoutSink()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            using var client = app.CreateClient();

            // Act
            var response = await PostJsonAsync(client, "[]");

            // Assert
            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
            Assert.Empty(app.Sink.Batches);
        }

        /// <summary>Telo koje nije JSON vraca 400 i ne poziva sink.</summary>
        [Fact]
        public async Task Post_InvalidJson_Returns400()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            using var client = app.CreateClient();

            // Act
            var response = await PostJsonAsync(client, "not json");

            // Assert
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.Empty(app.Sink.Batches);
        }

        #endregion

        #region Limit batch-a

        /// <summary>Granica MaxBatchSize: tacno na limitu prolazi, jedan preko vraca 413.</summary>
        [Theory]
        [InlineData(3, HttpStatusCode.NoContent)]
        [InlineData(4, HttpStatusCode.RequestEntityTooLarge)]
        public async Task Post_BatchSizeAroundLimit_ReturnsExpectedStatus(int count, HttpStatusCode expected)
        {
            // Arrange
            await using var app = await TestApp.StartAsync(o => o.MaxBatchSize = 3);
            using var client = app.CreateClient();

            // Act
            var response = await client.PostAsJsonAsync(TestApp.EndpointPath, TestData.Entries(count), TestContext.Current.CancellationToken);

            // Assert
            Assert.Equal(expected, response.StatusCode);
        }

        /// <summary>Batch preko limita se odbija ceo: nista ne stize u sink.</summary>
        [Fact]
        public async Task Post_OverLimit_SinkNotCalled()
        {
            // Arrange
            await using var app = await TestApp.StartAsync(o => o.MaxBatchSize = 3);
            using var client = app.CreateClient();

            // Act
            await client.PostAsJsonAsync(TestApp.EndpointPath, TestData.Entries(4), TestContext.Current.CancellationToken);

            // Assert
            Assert.Empty(app.Sink.Batches);
        }

        #endregion

        #region Pomocne metode

        private static async Task<HttpResponseMessage> PostJsonAsync(HttpClient client, string json)
        {
            using var content = new StringContent(json, Encoding.UTF8, "application/json");
            var response = await client.PostAsync(TestApp.EndpointPath, content, TestContext.Current.CancellationToken);
            return response;
        }

        #endregion
    }
}
