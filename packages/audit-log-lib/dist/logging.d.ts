import type { AuditLog } from '.';
export interface GlobalLoggingOptions {
    /** Patch console.log/warn/error. Default: true. */
    console?: boolean;
    /** Capture window.onerror / unhandledrejection. Default: true. */
    errors?: boolean;
}
/**
 * Mirrors console output and uncaught errors into the audit log. Returns a
 * teardown function that restores the original console + handlers, so it is
 * safe under HMR and component unmount.
 */
export declare function setupGlobalLogging(logger: AuditLog, options?: GlobalLoggingOptions): () => void;
//# sourceMappingURL=logging.d.ts.map