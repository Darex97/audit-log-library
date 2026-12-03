using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace AuditLogLib.AspNetCore
{
    /// <summary>Registration and endpoint mapping.</summary>
    public static class AuditLogExtensions
    {
        /// <summary>
        /// Registers SignalR, the default <see cref="LoggerAuditLogSink"/> and <see cref="IAuditCommandSender"/>.
        /// Register your own <see cref="IAuditLogSink"/> (scoped) before or after this call; yours wins.
        /// </summary>
        public static IServiceCollection AddAuditLog(this IServiceCollection services, Action<AuditLogOptions>? configure = null)
        {
            var optionsBuilder = services.AddOptions<AuditLogOptions>();
            if (configure is not null)
            {
                optionsBuilder.Configure(configure);
            }

            // Raise the message limit for the audit hub only; the app's other hubs keep their own.
            // AddHubOptions is what makes SignalR use HubOptions<AuditHub> at all (it registers the
            // per-hub setup); without it the Configure below is silently ignored and the 32 KB default stays.
            services.AddSignalR().AddHubOptions<AuditHub>(_ => { });
            services.AddOptions<HubOptions<AuditHub>>()
                .Configure<IOptions<AuditLogOptions>>((hubOptions, auditOptions) =>
                {
                    hubOptions.MaximumReceiveMessageSize = auditOptions.Value.MaxReceiveMessageSize;
                });

            services.TryAddScoped<IAuditLogSink, LoggerAuditLogSink>();
            services.TryAddSingleton<IAuditCommandSender, AuditCommandSender>();
            return services;
        }

        /// <summary>Maps <see cref="AuditHub"/> for <c>SignalRTransport</c>. Chain <c>RequireAuthorization()</c> as needed.</summary>
        public static HubEndpointConventionBuilder MapAuditLogHub(this IEndpointRouteBuilder endpoints, string pattern = "/hubs/audit")
        {
            var builder = endpoints.MapHub<AuditHub>(pattern);
            return builder;
        }

        /// <summary>
        /// Maps <c>POST</c> for <c>HttpTransport</c> (docs/contract.md §3): a JSON array of entries, 204 on success,
        /// 413 over <see cref="AuditLogOptions.MaxBatchSize"/>. Chain <c>RequireAuthorization()</c> as needed.
        /// </summary>
        public static RouteHandlerBuilder MapAuditLogEndpoint(this IEndpointRouteBuilder endpoints, string pattern = "/api/audit-logs")
        {
            var builder = endpoints.MapPost(pattern, UploadAsync);
            return builder;
        }

        private static async Task<IResult> UploadAsync(
            List<AuditLogEntry> entries,
            HttpContext httpContext,
            IAuditLogSink sink,
            IOptions<AuditLogOptions> options,
            CancellationToken cancelToken)
        {
            if (entries.Count == 0)
            {
                return Results.NoContent();
            }

            var maxBatchSize = options.Value.MaxBatchSize;
            if (entries.Count > maxBatchSize)
            {
                var tooLarge = Results.Problem(
                    $"Batch of {entries.Count} entries is over the limit of {maxBatchSize}.",
                    statusCode: StatusCodes.Status413PayloadTooLarge);
                return tooLarge;
            }

            var user = httpContext.User;
            var batch = new AuditLogBatch
            {
                Entries = entries,
                UserId = AuditLogBatch.UserIdOf(user),
                User = user,
                RemoteIp = httpContext.Connection.RemoteIpAddress?.ToString(),
                ReceivedAt = DateTimeOffset.UtcNow,
                Transport = "http",
            };

            await sink.WriteAsync(batch, cancelToken);
            return Results.NoContent();
        }
    }
}
