using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace AuditLogLib.AspNetCore.Tests
{
    /// <summary>AddAuditLog nad praznom kolekcijom servisa, bez hosta.</summary>
    public class AuditLogExtensionsTests
    {
        /// <summary>SignalR-ov podrazumevani limit poruke za ostale hub-ove aplikacije.</summary>
        private const long SignalRDefaultLimit = 32 * 1024;

        #region Sink

        /// <summary>Bez sopstvenog sink-a aplikacija dobija LoggerAuditLogSink.</summary>
        [Fact]
        public async Task AddAuditLog_NoCustomSink_UsesLoggerSink()
        {
            // Arrange
            var services = NewServices();
            services.AddAuditLog();

            // Act
            var sink = await ResolveSinkAsync(services);

            // Assert
            Assert.IsType<LoggerAuditLogSink>(sink);
        }

        /// <summary>Sopstveni sink registrovan pre AddAuditLog pobedjuje podrazumevani.</summary>
        [Fact]
        public async Task AddAuditLog_SinkRegisteredBefore_CustomWins()
        {
            // Arrange
            var services = NewServices();
            services.AddScoped<IAuditLogSink, RecordingAuditLogSink>();
            services.AddAuditLog();

            // Act
            var sink = await ResolveSinkAsync(services);

            // Assert
            Assert.IsType<RecordingAuditLogSink>(sink);
        }

        /// <summary>Sopstveni sink registrovan posle AddAuditLog pobedjuje podrazumevani.</summary>
        [Fact]
        public async Task AddAuditLog_SinkRegisteredAfter_CustomWins()
        {
            // Arrange
            var services = NewServices();
            services.AddAuditLog();
            services.AddScoped<IAuditLogSink, RecordingAuditLogSink>();

            // Act
            var sink = await ResolveSinkAsync(services);

            // Assert
            Assert.IsType<RecordingAuditLogSink>(sink);
        }

        #endregion

        #region Limit poruke

        /// <summary>Bez podesavanja audit hub prima poruke do 1 MB.</summary>
        [Fact]
        public void AddAuditLog_Default_AuditHubLimitIs1MB()
        {
            // Arrange
            var services = NewServices();
            services.AddAuditLog();
            using var provider = services.BuildServiceProvider();

            // Act
            var hubOptions = provider.GetRequiredService<IOptions<HubOptions<AuditHub>>>().Value;

            // Assert
            Assert.Equal(1_048_576, hubOptions.MaximumReceiveMessageSize);
        }

        /// <summary>MaxReceiveMessageSize iz AddAuditLog postaje limit audit hub-a.</summary>
        [Fact]
        public void AddAuditLog_Configured_AuditHubLimitFollowsOption()
        {
            // Arrange
            var services = NewServices();
            services.AddAuditLog(o => o.MaxReceiveMessageSize = 2_000_000);
            using var provider = services.BuildServiceProvider();

            // Act
            var hubOptions = provider.GetRequiredService<IOptions<HubOptions<AuditHub>>>().Value;

            // Assert
            Assert.Equal(2_000_000, hubOptions.MaximumReceiveMessageSize);
        }

        /// <summary>Limit se podize samo za audit hub; globalni limit za ostale hub-ove ostaje SignalR-ov.</summary>
        [Fact]
        public void AddAuditLog_Default_GlobalHubLimitUnchanged()
        {
            // Arrange
            var services = NewServices();
            services.AddAuditLog();
            using var provider = services.BuildServiceProvider();

            // Act
            var globalOptions = provider.GetRequiredService<IOptions<HubOptions>>().Value;

            // Assert
            Assert.Equal(SignalRDefaultLimit, globalOptions.MaximumReceiveMessageSize);
        }

        #endregion

        #region Pomocne metode

        private static ServiceCollection NewServices()
        {
            var services = new ServiceCollection();
            services.AddLogging();
            return services;
        }

        private static async Task<IAuditLogSink> ResolveSinkAsync(ServiceCollection services)
        {
            await using var provider = services.BuildServiceProvider();
            await using var scope = provider.CreateAsyncScope();
            var sink = scope.ServiceProvider.GetRequiredService<IAuditLogSink>();
            return sink;
        }

        #endregion
    }
}
