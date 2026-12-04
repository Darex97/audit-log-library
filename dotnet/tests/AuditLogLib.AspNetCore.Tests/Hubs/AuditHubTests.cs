using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;

namespace AuditLogLib.AspNetCore.Tests
{
    /// <summary>AuditHub preko pravog SignalR klijenta, kako ga zove SignalRTransport (docs/contract.md §2).</summary>
    public class AuditHubTests
    {
        private const string UserId = "user-1";

        #region UploadLogs

        /// <summary>
        /// Batch stize u sink sa cinjenicama sa servera: prijavljeni korisnik, id konekcije i transport signalr.
        /// </summary>
        [Fact]
        public async Task UploadLogs_Batch_SinkGetsEntriesWithServerFacts()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync(UserId);

            // Act
            await connection.InvokeAsync("UploadLogs", TestData.Entries(2), TestContext.Current.CancellationToken);

            // Assert
            var batch = Assert.Single(app.Sink.Batches);
            Assert.Equal(2, batch.Entries.Count);
            Assert.Equal(UserId, batch.UserId);
            Assert.Equal(connection.ConnectionId, batch.ConnectionId);
            Assert.Equal("signalr", batch.Transport);
        }

        /// <summary>Prazan batch se prima bez greske i ne poziva sink.</summary>
        [Fact]
        public async Task UploadLogs_EmptyBatch_SinkNotCalled()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync();

            // Act
            await connection.InvokeAsync("UploadLogs", new List<AuditLogEntry>(), TestContext.Current.CancellationToken);

            // Assert
            Assert.Empty(app.Sink.Batches);
        }

        /// <summary>Batch null (stize samo od tudjeg klijenta) se prima bez greske i ne poziva sink.</summary>
        [Fact]
        public async Task UploadLogs_NullBatch_SinkNotCalled()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync();

            // Act
            await connection.InvokeAsync("UploadLogs", (List<AuditLogEntry>?)null, TestContext.Current.CancellationToken);

            // Assert
            Assert.Empty(app.Sink.Batches);
        }

        /// <summary>
        /// Batch preko MaxBatchSize vraca HubException (klijent tada salje upola manji) i nista ne upisuje.
        /// </summary>
        [Fact]
        public async Task UploadLogs_OverMaxBatchSize_ThrowsHubException()
        {
            // Arrange
            await using var app = await TestApp.StartAsync(o => o.MaxBatchSize = 3);
            await using var connection = await app.ConnectAsync();

            // Act
            var action = async () => await connection.InvokeAsync("UploadLogs", TestData.Entries(4), TestContext.Current.CancellationToken);

            // Assert
            var exception = await Assert.ThrowsAsync<HubException>(action);
            Assert.Contains("over the limit of 3", exception.Message);
            Assert.Empty(app.Sink.Batches);
        }

        #endregion

        #region Limit poruke

        /// <summary>
        /// Poruka od 100 KB prolazi, iako je SignalR-ov podrazumevani limit 32 KB: paket ga za ovaj hub
        /// podize na 1 MB (bag sa AddHubOptions, nadjen 2026-12-03).
        /// </summary>
        [Fact]
        public async Task UploadLogs_MessageAbove32KB_Accepted()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync();
            var entries = new List<AuditLogEntry> { TestData.Entry(new string('a', 100_000), "big") };

            // Act
            await connection.InvokeAsync("UploadLogs", entries, TestContext.Current.CancellationToken);

            // Assert
            Assert.Single(app.Sink.Batches);
        }

        /// <summary>
        /// Poruka veca od MaxReceiveMessageSize zatvara konekciju i nista ne upisuje; dokaz da se
        /// podesavanje zaista primenjuje na hub.
        /// </summary>
        [Fact]
        public async Task UploadLogs_MessageAboveConfiguredLimit_Rejected()
        {
            // Arrange
            await using var app = await TestApp.StartAsync(o => o.MaxReceiveMessageSize = 50_000);
            await using var connection = await app.ConnectAsync();
            var entries = new List<AuditLogEntry> { TestData.Entry(new string('a', 100_000), "big") };

            // Act
            var action = async () => await connection.InvokeAsync("UploadLogs", entries, TestContext.Current.CancellationToken);

            // Assert
            await Assert.ThrowsAnyAsync<Exception>(action);
            Assert.Empty(app.Sink.Batches);
        }

        #endregion

        #region AckCommand

        /// <summary>
        /// Ack sa klijenta stize do handler-a sa id-jem komande, ishodom, korisnikom i konekcijom;
        /// redovi pokrivaju uspeh i neuspeh sa porukom.
        /// </summary>
        [Theory]
        [InlineData(true, null)]
        [InlineData(false, "setLevel: invalid level")]
        public async Task AckCommand_FromClient_HandlerGetsAck(bool ok, string? error)
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync(UserId);

            // Act
            await connection.InvokeAsync("AckCommand", "cmd-1", ok, error, TestContext.Current.CancellationToken);

            // Assert
            var ack = Assert.Single(app.Acks.Acks);
            Assert.Equal("cmd-1", ack.CommandId);
            Assert.Equal(ok, ack.Ok);
            Assert.Equal(error, ack.Error);
            Assert.Equal(UserId, ack.UserId);
            Assert.Equal(connection.ConnectionId, ack.ConnectionId);
        }

        #endregion
    }
}
