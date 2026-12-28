import { ApiError } from "./response";

type Bucket = {
  timestamps: number[];
};

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export type RateLimitConfig = {
  /** Logical endpoint identifier, e.g. "rides:book". */
  key: string;
  /** Caller identifier, e.g. user ID or client IP. */
  identifier: string;
  /** Maximum requests allowed within windowMs. */
  maxRequests: number;
  /** Sliding window length in milliseconds. */
  windowMs: number;
};

/**
 * Extract a best-effort client IP from standard proxy headers for rate limiting
 * public/unauthenticated routes.
 */
export function getClientIp(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "unknown";
}

function pruneIfNeeded(now: number, windowMs: number) {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [id, bucket] of buckets) {
    const active = bucket.timestamps.filter((ts) => now - ts < windowMs);
    if (active.length === 0) {
      buckets.delete(id);
    } else {
      bucket.timestamps = active;
    }
  }
}

/**
 * Sliding-window in-memory rate limiter for single-instance / lab deployments.
 * Throws a 429 ApiError with Retry-After metadata when the limit is exceeded.
 * For multi-instance production deployments, replace the backing Map with Redis.
 */
export function enforceRateLimit(
  config: RateLimitConfig,
  now = Date.now()
): { remaining: number; resetSeconds: number } {
  const bucketKey = `${config.key}:${config.identifier}`;
  const existing = buckets.get(bucketKey);
  const recent = (existing?.timestamps ?? []).filter(
    (ts) => now - ts < config.windowMs
  );

  if (recent.length >= config.maxRequests) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((config.windowMs - (now - oldest)) / 1000)
    );
    buckets.set(bucketKey, { timestamps: recent });
    throw new ApiError(
      "RATE_LIMITED",
      "Too many requests. Please wait a moment and try again.",
      429,
      undefined,
      retryAfterSeconds
    );
  }

  recent.push(now);
  pruneIfNeeded(now, config.windowMs);
  buckets.set(bucketKey, { timestamps: recent });

  return {
    remaining: Math.max(0, config.maxRequests - recent.length),
    resetSeconds: Math.max(1, Math.ceil(config.windowMs / 1000)),
  };
}

export function resetRateLimitsForTests() {
  buckets.clear();
}
