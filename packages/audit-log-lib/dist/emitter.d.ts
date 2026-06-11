/**
 * Minimal typed event emitter — no dependencies, browser-safe.
 * Used so the UI can subscribe to backend commands and shipping events:
 *
 *   audit.on('command', (cmd) => ...)
 *   const off = audit.on('shipped', (batch) => ...); off();
 */
export declare class Emitter<Events extends Record<keyof Events, unknown>> {
    private handlers;
    on<K extends keyof Events>(event: K, handler: (payload: Events[K]) => void): () => void;
    off<K extends keyof Events>(event: K, handler: (payload: Events[K]) => void): void;
    emit<K extends keyof Events>(event: K, payload: Events[K]): void;
    clear(): void;
}
//# sourceMappingURL=emitter.d.ts.map