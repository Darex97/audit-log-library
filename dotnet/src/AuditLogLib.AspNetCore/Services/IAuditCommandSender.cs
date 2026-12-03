namespace AuditLogLib.AspNetCore
{
    /// <summary>
    /// Sends commands to browsers connected to <see cref="AuditHub"/>. Each method returns the command id,
    /// to match against <see cref="IAuditCommandAckHandler"/> acks. Every tab of the target gets the command.
    /// </summary>
    public interface IAuditCommandSender
    {
        /// <summary>All tabs of one user (SignalR user identifier, by default the NameIdentifier claim).</summary>
        Task<string> SendToUserAsync(string userId, AuditCommand command, CancellationToken cancelToken = default);

        /// <summary>One connection (tab).</summary>
        Task<string> SendToConnectionAsync(string connectionId, AuditCommand command, CancellationToken cancelToken = default);

        /// <summary>Every connected browser.</summary>
        Task<string> SendToAllAsync(AuditCommand command, CancellationToken cancelToken = default);
    }
}
