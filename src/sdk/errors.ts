/** WS-F client error taxonomy. Every SDK failure carries one of these codes. */
export const ErrorCode = [
  "VALIDATION_ERROR",
  "SIGNATURE_INVALID",
  "IDENTITY_UNKNOWN",
  "CONSENT_DENIED",
  "SCOPE_EXCEEDED",
  "NOT_FOUND",
  "TRANSPORT_ERROR",
  "RATE_LIMITED",
  "UNAUTHORIZED",
] as const;
export type ErrorCode = (typeof ErrorCode)[number];

export class WsfError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, options: { retryable?: boolean; cause?: unknown } = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "WsfError";
    this.code = code;
    this.retryable = options.retryable ?? false;
  }
}

/** Retryable codes: safe to replay the identical envelope (same id + payload). */
export function isRetryable(code: ErrorCode): boolean {
  return code === "TRANSPORT_ERROR" || code === "RATE_LIMITED";
}
