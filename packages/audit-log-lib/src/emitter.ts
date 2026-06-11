/**
 * Minimal typed event emitter — no dependencies, browser-safe.
 * Used so the UI can subscribe to backend commands and shipping events:
 *
 *   audit.on('command', (cmd) => ...)
 *   const off = audit.on('shipped', (batch) => ...); off();
 */
export class Emitter<Events extends Record<keyof Events, unknown>> {
  private handlers: {
    [K in keyof Events]?: Set<(payload: Events[K]) => void>;
  } = {};

  on<K extends keyof Events>(
    event: K,
    handler: (payload: Events[K]) => void,
  ): () => void {
    (this.handlers[event] ??= new Set()).add(handler);
    return () => this.off(event, handler);
  }

  off<K extends keyof Events>(
    event: K,
    handler: (payload: Events[K]) => void,
  ): void {
    this.handlers[event]?.delete(handler);
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    this.handlers[event]?.forEach((handler) => {
      try {
        handler(payload);
      } catch (err) {
        // A listener throwing must never break logging.
        console.error('[audit-log] listener for', String(event), 'threw', err);
      }
    });
  }

  clear(): void {
    this.handlers = {};
  }
}
