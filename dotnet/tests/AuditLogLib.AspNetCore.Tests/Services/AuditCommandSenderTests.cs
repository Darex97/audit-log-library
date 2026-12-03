using System.Text.Json;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;

namespace AuditLogLib.AspNetCore.Tests
{
    /// <summary>
    /// IAuditCommandSender kroz pravi hub: komanda se cita na klijentu kao sirov JSON, pa test proverava i
    /// imena polja iz ugovora (type, payload, id).
    /// </summary>
    public class AuditCommandSenderTests
    {
        private const string UserId = "user-1";
        private const string OtherUserId = "user-2";

        /// <summary>Koliko test najduze ceka da komanda stigne do klijenta.</summary>
        private static readonly TimeSpan ReceiveTimeout = TimeSpan.FromSeconds(10);

        public static TheoryData<Func<IAuditCommandSender, string, Task<string>>, string> Shortcuts { get; } = new()
        {
            { (sender, userId) => sender.PullAsync(userId, TestContext.Current.CancellationToken), "pull" },
            { (sender, userId) => sender.ClearAsync(userId, TestContext.Current.CancellationToken), "clear" },
            { (sender, userId) => sender.PauseAsync(userId, TestContext.Current.CancellationToken), "pause" },
            { (sender, userId) => sender.ResumeAsync(userId, TestContext.Current.CancellationToken), "resume" },
        };

        #region SendToUserAsync

        /// <summary>
        /// Komanda za jednog korisnika ne stize drugom: drugi korisnik kao prvu komandu dobija tek onu
        /// poslatu svima posle nje (redosled po konekciji je garantovan).
        /// </summary>
        [Fact]
        public async Task SendToUserAsync_TwoUsers_OnlyTargetReceives()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var target = await app.ConnectAsync(UserId);
            await using var other = await app.ConnectAsync(OtherUserId);
            var targetReceived = ListenForCommand(target);
            var otherReceived = ListenForCommand(other);
            var sender = app.Services.GetRequiredService<IAuditCommandSender>();

            // Act
            await sender.SendToUserAsync(UserId, new AuditCommand { Type = "for-target" }, TestContext.Current.CancellationToken);

            // Assert
            await sender.SendToAllAsync(new AuditCommand { Type = "marker" }, TestContext.Current.CancellationToken);
            Assert.Equal("for-target", (await WaitAsync(targetReceived)).GetProperty("type").GetString());
            Assert.Equal("marker", (await WaitAsync(otherReceived)).GetProperty("type").GetString());
        }

        /// <summary>
        /// Komanda bez id-ja dobija novi id; vraceni id je onaj koji je klijent dobio, a objekat pozivaoca
        /// ostaje nepromenjen.
        /// </summary>
        [Fact]
        public async Task SendToUserAsync_CommandWithoutId_AssignsIdAndKeepsOriginal()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync(UserId);
            var received = ListenForCommand(connection);
            var sender = app.Services.GetRequiredService<IAuditCommandSender>();
            var command = new AuditCommand { Type = AuditCommandTypes.Pull };

            // Act
            var commandId = await sender.SendToUserAsync(UserId, command, TestContext.Current.CancellationToken);

            // Assert
            Assert.False(string.IsNullOrEmpty(commandId));
            Assert.Equal(commandId, (await WaitAsync(received)).GetProperty("id").GetString());
            Assert.Null(command.Id);
        }

        /// <summary>Id koji je pozivalac zadao se zadrzava.</summary>
        [Fact]
        public async Task SendToUserAsync_CommandWithId_KeepsId()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync(UserId);
            var received = ListenForCommand(connection);
            var sender = app.Services.GetRequiredService<IAuditCommandSender>();

            // Act
            var commandId = await sender.SendToUserAsync(UserId, new AuditCommand { Type = "pull", Id = "cmd-42" }, TestContext.Current.CancellationToken);

            // Assert
            Assert.Equal("cmd-42", commandId);
            Assert.Equal("cmd-42", (await WaitAsync(received)).GetProperty("id").GetString());
        }

        #endregion

        #region SendToConnectionAsync i SendToAllAsync

        /// <summary>Komanda za jednu konekciju (tab) ne stize drugom tabu istog korisnika.</summary>
        [Fact]
        public async Task SendToConnectionAsync_TwoTabsOfOneUser_OnlyThatTabReceives()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var tab = await app.ConnectAsync(UserId);
            await using var otherTab = await app.ConnectAsync(UserId);
            var tabReceived = ListenForCommand(tab);
            var otherTabReceived = ListenForCommand(otherTab);
            var sender = app.Services.GetRequiredService<IAuditCommandSender>();

            // Act
            await sender.SendToConnectionAsync(tab.ConnectionId!, new AuditCommand { Type = "for-tab" }, TestContext.Current.CancellationToken);

            // Assert
            await sender.SendToAllAsync(new AuditCommand { Type = "marker" }, TestContext.Current.CancellationToken);
            Assert.Equal("for-tab", (await WaitAsync(tabReceived)).GetProperty("type").GetString());
            Assert.Equal("marker", (await WaitAsync(otherTabReceived)).GetProperty("type").GetString());
        }

        /// <summary>Komanda za sve stize i anonimnoj konekciji.</summary>
        [Fact]
        public async Task SendToAllAsync_AnonymousConnection_Receives()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync();
            var received = ListenForCommand(connection);
            var sender = app.Services.GetRequiredService<IAuditCommandSender>();

            // Act
            await sender.SendToAllAsync(new AuditCommand { Type = "pull" }, TestContext.Current.CancellationToken);

            // Assert
            Assert.Equal("pull", (await WaitAsync(received)).GetProperty("type").GetString());
        }

        #endregion

        #region Precice

        /// <summary>Svaka precica salje svoj ugradjeni tip komande; redovi pokrivaju pull, clear, pause i resume.</summary>
        [Theory]
        [MemberData(nameof(Shortcuts))]
        public async Task Shortcut_User_SendsBuiltInType(Func<IAuditCommandSender, string, Task<string>> send, string expectedType)
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync(UserId);
            var received = ListenForCommand(connection);
            var sender = app.Services.GetRequiredService<IAuditCommandSender>();

            // Act
            await send(sender, UserId);

            // Assert
            Assert.Equal(expectedType, (await WaitAsync(received)).GetProperty("type").GetString());
        }

        /// <summary>SetLevelAsync salje setLevel sa nivoom u payload-u.</summary>
        [Fact]
        public async Task SetLevelAsync_Level_SendsSetLevelWithPayload()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync(UserId);
            var received = ListenForCommand(connection);
            var sender = app.Services.GetRequiredService<IAuditCommandSender>();

            // Act
            await sender.SetLevelAsync(UserId, "warn", TestContext.Current.CancellationToken);

            // Assert
            var command = await WaitAsync(received);
            Assert.Equal("setLevel", command.GetProperty("type").GetString());
            Assert.Equal("warn", command.GetProperty("payload").GetString());
        }

        /// <summary>SetLevelAsync sa null salje payload null (klijent se vraca na nivo iz podesavanja aplikacije).</summary>
        [Fact]
        public async Task SetLevelAsync_Null_SendsNullPayload()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var connection = await app.ConnectAsync(UserId);
            var received = ListenForCommand(connection);
            var sender = app.Services.GetRequiredService<IAuditCommandSender>();

            // Act
            await sender.SetLevelAsync(UserId, null, TestContext.Current.CancellationToken);

            // Assert
            Assert.Equal(JsonValueKind.Null, (await WaitAsync(received)).GetProperty("payload").ValueKind);
        }

        #endregion

        #region Pomocne metode

        // Prva komanda koju konekcija primi, kao sirov JSON.
        private static TaskCompletionSource<JsonElement> ListenForCommand(HubConnection connection)
        {
            var received = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
            connection.On<JsonElement>(AuditHub.CommandMethod, command => received.TrySetResult(command));
            return received;
        }

        private static async Task<JsonElement> WaitAsync(TaskCompletionSource<JsonElement> received)
        {
            var command = await received.Task.WaitAsync(ReceiveTimeout, TestContext.Current.CancellationToken);
            return command;
        }

        #endregion
    }
}
