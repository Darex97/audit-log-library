using Microsoft.Extensions.Logging;

namespace AuditLogLib.AspNetCore
{
    /// <summary>
    /// Default sink: writes every entry to <see cref="ILogger"/> (category <c>AuditLogLib</c>). Fine for a
    /// start or when logs already go to a central store; replace it with your own <see cref="IAuditLogSink"/>.
    /// </summary>
    public class LoggerAuditLogSink(ILoggerFactory loggerFactory) : IAuditLogSink
    {
        private readonly ILogger logger = loggerFactory.CreateLogger("AuditLogLib");

        /// <inheritdoc />
        public Task WriteAsync(AuditLogBatch batch, CancellationToken cancelToken = default)
        {
            foreach (var entry in batch.Entries)
            {
                logger.Log(
                    ToLogLevel(entry.Level),
                    "Audit {Action} user={UserId} entry={EntryId} at={CreatedAt:o} payload={Payload}",
                    entry.Action,
                    batch.UserId,
                    entry.EntryId,
                    entry.CreatedAt,
                    entry.Payload?.GetRawText());
            }

            return Task.CompletedTask;
        }

        private static LogLevel ToLogLevel(string? level)
        {
            var logLevel = level switch
            {
                "debug" => LogLevel.Debug,
                "warn" => LogLevel.Warning,
                "error" => LogLevel.Error,
                _ => LogLevel.Information,
            };
            return logLevel;
        }
    }
}
