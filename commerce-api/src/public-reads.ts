/** Share overlapping public reads per worker. Never retain completed or failed results. */
export function coalescePublicReads<Args extends [] | [string] | [string?], Result>(
  read: (...args: Args) => Promise<Result>,
): (...args: Args) => Promise<Result> {
  const pending = new Map<string | undefined, Promise<Result>>();
  return (...args) => {
    const key = args[0];
    const current = pending.get(key);
    if (current) return current;
    if (pending.size >= 256) return read(...args);
    const result = Promise.resolve().then(() => read(...args)).finally(() => pending.delete(key));
    pending.set(key, result);
    return result;
  };
}
