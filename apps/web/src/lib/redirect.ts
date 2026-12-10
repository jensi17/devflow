const DEFAULT_PATH = '/dashboard';

/**
 * Where to go after signing in. The `next` value comes from the URL, so it is untrusted:
 * only same-site absolute paths are allowed. "//evil.com" and "/\evil.com" are treated by
 * browsers as other sites (an open redirect), so they fall back to the default.
 */
export function safeNextPath(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return DEFAULT_PATH;
  }
  return raw;
}

/** Appends the `next` parameter to a login/register link so the destination survives the detour. */
export function withNext(path: string, next: string | null | undefined): string {
  return next ? `${path}?next=${encodeURIComponent(safeNextPath(next))}` : path;
}
