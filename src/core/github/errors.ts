/** What a failed GitHub request means for a fetch */

type RequestError = {
  message?: string;
  response?: { headers?: Record<string, string> };
};

/**
 * Check if an error is a GitHub rate limit error
 */
export function isRateLimitError(error: unknown): error is RequestError {
  if (!error || typeof error !== 'object' || !('status' in error)) {
    return false;
  }
  // GitHub signals rate limits with 429, or 403 plus rate-limit headers
  if (error.status === 429) return true;
  if (error.status !== 403) return false;
  const reqError = error as RequestError;
  return (
    reqError.response?.headers?.['x-ratelimit-remaining'] === '0' ||
    reqError.message?.includes('rate limit') === true
  );
}

/**
 * Thrown when GitHub rate limits the token. Fetching cannot make progress, so
 * callers rethrow it instead of treating it as a per-repo or per-report failure.
 */
export class RateLimitError extends Error {
  override name = 'RateLimitError';

  constructor(
    message: string,
    /** When GitHub answers again, if it said so */
    readonly resetsAt: Date | null = null,
  ) {
    super(message);
  }
}

/**
 * Whether a failed request points at the org name or token scope (as opposed
 * to a network, server, or local write failure)
 */
export function isAccessError(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'status' in error &&
    (error.status === 401 || error.status === 403 || error.status === 404)
  );
}

/**
 * Check if an error is a GitHub rate limit error and handle it
 */
export function handleRateLimitError(error: unknown): never {
  if (isRateLimitError(error)) {
    const rateLimitReset = error.response?.headers?.['x-ratelimit-reset'];
    const resetsAt = rateLimitReset
      ? new Date(Number.parseInt(rateLimitReset, 10) * 1000)
      : null;
    let message = 'GitHub API rate limit exceeded.';
    if (resetsAt) {
      message += ` Rate limit resets at: ${resetsAt.toLocaleString()}`;
    }
    message += '\nTip: Use --cache flag to avoid re-fetching existing PRs.';
    throw new RateLimitError(message, resetsAt);
  }
  throw error;
}
