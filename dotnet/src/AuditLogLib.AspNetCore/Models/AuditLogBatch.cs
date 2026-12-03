using System.Security.Claims;

namespace AuditLogLib.AspNetCore
{
    /// <summary>
    /// One upload from one browser, with facts stamped by the server. Store <see cref="UserId"/> from here,
    /// never a user id the client put in an entry's context.
    /// </summary>
    public class AuditLogBatch
    {
        /// <summary>The entries, in the order the client sent them.</summary>
        public List<AuditLogEntry> Entries { get; set; } = [];

        /// <summary>Authenticated user id (SignalR's user identifier, else the NameIdentifier or sub claim); null when anonymous.</summary>
        public string? UserId { get; set; }

        /// <summary>The authenticated principal, for other claims (tenant, roles…).</summary>
        public ClaimsPrincipal? User { get; set; }

        /// <summary>SignalR connection id; null for HTTP uploads.</summary>
        public string? ConnectionId { get; set; }

        /// <summary>Remote IP as the server sees it (behind a proxy, configure forwarded headers).</summary>
        public string? RemoteIp { get; set; }

        /// <summary>When the server received the batch.</summary>
        public DateTimeOffset ReceivedAt { get; set; }

        /// <summary><c>signalr</c> or <c>http</c>.</summary>
        public string Transport { get; set; } = string.Empty;

        internal static string? UserIdOf(ClaimsPrincipal? user)
        {
            var userId = user?.FindFirstValue(ClaimTypes.NameIdentifier) ?? user?.FindFirstValue("sub");
            return userId;
        }
    }
}
