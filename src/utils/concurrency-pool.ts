// Runs `worker(item, index)` over `items` with at most `limit` calls in flight.
// Resolves once every item has been processed. Worker errors are propagated
// (the first rejection wins; remaining workers finish their in-flight items).
export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const effectiveLimit = Math.max(1, Math.min(limit, items.length));
  let nextIndex = 0;
  const consumeOne = async (): Promise<void> => {
    while (true) {
      const currentIndex = nextIndex++;
      if (currentIndex >= items.length) return;
      await worker(items[currentIndex], currentIndex);
    }
  };
  const workers = Array.from({ length: effectiveLimit }, () => consumeOne());
  await Promise.all(workers);
}
