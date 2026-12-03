namespace AuditLogLib.AspNetCore
{
    /// <summary>A browser's reply to a command that had an id.</summary>
    public class AuditCommandAck
    {
        /// <summary>The command's <see cref="AuditCommand.Id"/>.</summary>
        public string CommandId { get; set; } = string.Empty;

        /// <summary>Whether the command ran; for custom types only that it was received.</summary>
        public bool Ok { get; set; }

        /// <summary>Why it failed, when <see cref="Ok"/> is false.</summary>
        public string? Error { get; set; }

        /// <summary>Who acked (server-side identity).</summary>
        public string? UserId { get; set; }

        /// <summary>Which connection (tab) acked; each tab acks on its own.</summary>
        public string ConnectionId { get; set; } = string.Empty;
    }
}
