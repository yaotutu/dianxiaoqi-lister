/** 优先派给当前任务数最少的店，达到限制后等任一任务完成再继续。 */
export async function runStoreDraftQueue<T>(
  tasks: readonly T[],
  options: {
    concurrency: number;
    perStore: number;
    storeId: (task: T) => string;
    shouldStop: () => boolean;
    run: (task: T) => Promise<'pause-store' | void>;
  },
) {
  const pending = [...tasks];
  const active = new Map<Promise<void>, string>();
  const storeCounts = new Map<string, number>();
  const pausedStores = new Set<string>();
  while (pending.length || active.size) {
    if (!options.shouldStop() && active.size < options.concurrency) {
      let bestIndex = -1;
      let bestCount = options.perStore;
      for (const [index, task] of pending.entries()) {
        const id = options.storeId(task);
        const count = storeCounts.get(id) ?? 0;
        if (!pausedStores.has(id) && count < bestCount) {
          bestIndex = index;
          bestCount = count;
          if (!count) break;
        }
      }
      if (bestIndex >= 0) {
        const [task] = pending.splice(bestIndex, 1);
        const id = options.storeId(task!);
        storeCounts.set(id, bestCount + 1);
        const job = Promise.resolve().then(() => options.run(task!)).then(outcome => {
          if (outcome === 'pause-store') pausedStores.add(id);
        }).finally(() => {
          active.delete(job);
          storeCounts.set(id, (storeCounts.get(id) ?? 1) - 1);
        });
        active.set(job, id);
        continue;
      }
    }
    if (!active.size) break;
    await Promise.race(active.keys());
  }
  return { pending, pausedStores };
}
