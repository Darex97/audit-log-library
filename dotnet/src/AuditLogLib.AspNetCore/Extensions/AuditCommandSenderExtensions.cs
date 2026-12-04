namespace AuditLogLib.AspNetCore
{
    /// <summary>Shortcuts for the built-in commands, sent to all tabs of one user.</summary>
    public static class AuditCommandSenderExtensions
    {
        /// <summary>Asks the user's browsers to send queued entries now.</summary>
        public static Task<string> PullAsync(this IAuditCommandSender sender, string userId, CancellationToken cancelToken = default)
        {
            var task = sender.SendToUserAsync(userId, new AuditCommand { Type = AuditCommandTypes.Pull }, cancelToken);
            return task;
        }

        /// <summary>Deletes all local entries in the user's browsers, including unsent ones.</summary>
        public static Task<string> ClearAsync(this IAuditCommandSender sender, string userId, CancellationToken cancelToken = default)
        {
            var task = sender.SendToUserAsync(userId, new AuditCommand { Type = AuditCommandTypes.Clear }, cancelToken);
            return task;
        }

        /// <summary>Stops sending from the user's browsers, also after a reload; they keep logging locally.</summary>
        public static Task<string> PauseAsync(this IAuditCommandSender sender, string userId, CancellationToken cancelToken = default)
        {
            var task = sender.SendToUserAsync(userId, new AuditCommand { Type = AuditCommandTypes.Pause }, cancelToken);
            return task;
        }

        /// <summary>Starts sending again after <see cref="PauseAsync"/>.</summary>
        public static Task<string> ResumeAsync(this IAuditCommandSender sender, string userId, CancellationToken cancelToken = default)
        {
            var task = sender.SendToUserAsync(userId, new AuditCommand { Type = AuditCommandTypes.Resume }, cancelToken);
            return task;
        }

        /// <summary>
        /// Sets the minimum level (<c>debug</c>, <c>info</c>, <c>warn</c>, <c>error</c>) in the user's browsers;
        /// kept across reloads. Null returns to the app's configured level. An invalid level comes back as a
        /// failed ack.
        /// </summary>
        public static Task<string> SetLevelAsync(this IAuditCommandSender sender, string userId, string? level, CancellationToken cancelToken = default)
        {
            var command = new AuditCommand { Type = AuditCommandTypes.SetLevel, Payload = level };
            var task = sender.SendToUserAsync(userId, command, cancelToken);
            return task;
        }
    }
}
