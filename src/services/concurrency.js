/**
 * Splits an array into fixed-size chunks (used for Firestore `in` queries <= 30
 * and `writeBatch` commits <= 500).
 */
export function chunkArray(items = [], size = 450) {
  if (!Array.isArray(items) || items.length === 0 || size <= 0) return [];
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Executes async tasks with bounded concurrency so bulk operations run in parallel
 * without exhausting browser sockets or hitting rate limits.
 */
export async function runWithConcurrency(items = [], concurrency = 3, worker) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      try {
        const value = await worker(items[currentIndex], currentIndex);
        results[currentIndex] = { status: 'fulfilled', value };
      } catch (reason) {
        results[currentIndex] = { status: 'rejected', reason };
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}
