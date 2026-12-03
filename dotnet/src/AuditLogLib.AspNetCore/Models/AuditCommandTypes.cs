namespace AuditLogLib.AspNetCore
{
    /// <summary>Command types the browser library runs itself.</summary>
    public static class AuditCommandTypes
    {
        /// <summary>Send queued entries now.</summary>
        public const string Pull = "pull";

        /// <summary>Delete all local entries, including unsent ones.</summary>
        public const string Clear = "clear";

        /// <summary>Stop sending (logging continues locally).</summary>
        public const string Pause = "pause";

        /// <summary>Start sending again.</summary>
        public const string Resume = "resume";

        /// <summary>Set the minimum level (payload <c>debug|info|warn|error</c>, or null for the app's default).</summary>
        public const string SetLevel = "setLevel";
    }
}
