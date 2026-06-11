import type { RedactionOptions, RedactStrategy } from './types';
/** Sensible defaults so users get GDPR-friendly behavior out of the box. */
export declare const DEFAULT_REDACT_KEYS: string[];
/** Common PII value patterns (email, credit-card-ish, long digit runs). */
export declare const DEFAULT_REDACT_PATTERNS: RegExp[];
interface CompiledRedaction {
    keySet: Set<string>;
    patterns: RegExp[];
    strategy: RedactStrategy;
    replacement: string;
}
export declare function compileRedaction(options?: RedactionOptions): CompiledRedaction | null;
/**
 * Deep-clone `data`, replacing values whose key matches `keys` and string
 * values matching `patterns`. Never mutates the input. Cycle-safe.
 */
export declare function redact(data: unknown, cfg: CompiledRedaction | null): unknown;
export {};
//# sourceMappingURL=redact.d.ts.map