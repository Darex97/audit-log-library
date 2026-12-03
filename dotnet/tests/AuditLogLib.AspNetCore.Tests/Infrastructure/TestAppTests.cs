using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;

namespace AuditLogLib.AspNetCore.Tests
{
    /// <summary>Prvi testovi koji padaju kad infrastruktura ne radi (DI, host, konekcija na hub).</summary>
    public class TestAppTests
    {
        /// <summary>
        /// Svaki servis koji paket registruje razresava se iz pravog DI-ja; redovi pokrivaju sink, slanje
        /// komandi i podesavanja.
        /// </summary>
        [Theory]
        [InlineData(typeof(IAuditLogSink))]
        [InlineData(typeof(IAuditCommandSender))]
        [InlineData(typeof(Microsoft.Extensions.Options.IOptions<AuditLogOptions>))]
        public async Task Services_RegisteredType_Resolves(Type serviceType)
        {
            // Arrange
            await using var app = await TestApp.StartAsync();
            await using var scope = app.Services.CreateAsyncScope();

            // Act
            var service = scope.ServiceProvider.GetService(serviceType);

            // Assert
            Assert.NotNull(service);
        }

        /// <summary>Browser (SignalR klijent) moze da se poveze na mapiran hub.</summary>
        [Fact]
        public async Task ConnectAsync_MappedHub_Connects()
        {
            // Arrange
            await using var app = await TestApp.StartAsync();

            // Act
            await using var connection = await app.ConnectAsync();

            // Assert
            Assert.Equal(HubConnectionState.Connected, connection.State);
        }
    }
}
