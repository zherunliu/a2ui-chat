import type { LocalRead } from './local-read';

/** Keep request context bounded while preserving complete records in local history. */
export function toolContext(results: LocalRead[]): LocalRead[] {
  const perResult = Math.max(500, Math.floor(100_000 / Math.max(1, results.length)));
  return results.map((result) =>
    result.text && result.text.length > perResult
      ? { ...result, text: result.text.slice(0, perResult), truncated: true }
      : result,
  );
}
