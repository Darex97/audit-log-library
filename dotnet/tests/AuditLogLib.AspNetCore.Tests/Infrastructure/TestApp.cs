using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace AuditLogLib.AspNetCore.Tests
{
    /// <summary>
    /// Prava ASP.NET aplikacija u memoriji (TestServer): AddAuditLog, hub i HTTP endpoint mapirani kao u
    /// pravoj aplikaciji. Lazni su samo sink i ack handler (umesto baze korisnika) i autentifikacija
    /// (korisnik iz zaglavlja X-Test-User). Svaki test pravi svoju aplikaciju.
    /// </summary>
    public class TestApp : IAsyncDisposable
    {
        public const string HubPath = "/hubs/audit";

        public const string EndpointPath = "/api/audit-logs";

        private readonly WebApplication app;

        private TestApp(WebApplication app, RecordingAuditLogSink sink, RecordingAckHandler acks)
        {
            this.app = app;
            Sink = sink;
            Acks = acks;
        }

        /// <summary>Batch-evi koje je server predao sink-u.</summary>
        public RecordingAuditLogSink Sink { get; }

        /// <summary>Ack-ovi koje je hub predao handler-u.</summary>
        public RecordingAckHandler Acks { get; }

        public TestServer Server
        {
            get
            {
                var server = app.GetTestServer();
                return server;
            }
        }

        public IServiceProvider Services
        {
            get
            {
                var services = app.Services;
                return services;
            }
        }

        public static async Task<TestApp> StartAsync(Action<AuditLogOptions>? configure = null)
        {
            var sink = new RecordingAuditLogSink();
            var acks = new RecordingAckHandler();

            var builder = WebApplication.CreateBuilder();
            builder.WebHost.UseTestServer();

            builder.Services.AddAuthentication(TestAuthHandler.SchemeName)
                .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>(TestAuthHandler.SchemeName, null);
            builder.Services.AddAuditLog(configure);
            builder.Services.AddScoped<IAuditLogSink>(_ => sink);
            builder.Services.AddSingleton<IAuditCommandAckHandler>(acks);

            var app = builder.Build();
            app.UseAuthentication();
            app.MapAuditLogHub(HubPath);
            app.MapAuditLogEndpoint(EndpointPath);

            await app.StartAsync(TestContext.Current.CancellationToken);

            var testApp = new TestApp(app, sink, acks);
            return testApp;
        }

        /// <summary>HTTP klijent ka aplikaciji; sa userId salje se kao prijavljen korisnik.</summary>
        public HttpClient CreateClient(string? userId = null)
        {
            var client = Server.CreateClient();
            if (userId is not null)
            {
                client.DefaultRequestHeaders.Add(TestAuthHandler.UserHeader, userId);
            }

            return client;
        }

        /// <summary>
        /// SignalR klijent povezan na hub, kao browser. Long polling, jer TestServer nema pravu mrezu;
        /// limit poruke i protokol su isti kao za WebSocket.
        /// </summary>
        public async Task<HubConnection> ConnectAsync(string? userId = null)
        {
            var server = Server;
            var connection = new HubConnectionBuilder()
                .WithUrl(new Uri(server.BaseAddress, HubPath), options =>
                {
                    options.HttpMessageHandlerFactory = _ => server.CreateHandler();
                    options.Transports = HttpTransportType.LongPolling;
                    if (userId is not null)
                    {
                        options.Headers[TestAuthHandler.UserHeader] = userId;
                    }
                })
                .Build();

            await connection.StartAsync(TestContext.Current.CancellationToken);
            return connection;
        }

        public async ValueTask DisposeAsync()
        {
            await app.StopAsync();
            await app.DisposeAsync();
            GC.SuppressFinalize(this);
        }
    }
}
