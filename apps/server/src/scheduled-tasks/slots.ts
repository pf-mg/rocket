export const SLOT_PRIORITY = { task: 0, batch: 1 } as const;

type Waiting = { priority: number; limit: () => number; grant: () => void };

/**
 * Semaphores keyed by provider (or by a shared resource such as the browser).
 * Within a priority the order is first come, first served; a scheduled task
 * goes ahead of the next file of a batch.
 */
export class ExecutionSlots {
  private readonly active = new Map<string, number>();
  private readonly waiting = new Map<string, Waiting[]>();

  async acquire(
    key: string,
    limit: () => number,
    signal: AbortSignal,
    priority: number = SLOT_PRIORITY.task,
  ): Promise<() => void> {
    if (signal.aborted) throw new Error("aborted");
    const queue = this.waiting.get(key) ?? [];
    this.waiting.set(key, queue);
    await new Promise<void>((resolve, reject) => {
      const entry: Waiting = {
        priority,
        limit,
        grant: () => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        },
      };
      const onAbort = () => {
        const index = queue.indexOf(entry);
        if (index >= 0) queue.splice(index, 1);
        reject(new Error("aborted"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      const position = queue.findIndex((other) => other.priority > priority);
      queue.splice(position < 0 ? queue.length : position, 0, entry);
      this.drain(key);
    });
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active.set(key, Math.max(0, (this.active.get(key) ?? 1) - 1));
      this.drain(key);
    };
  }

  hasWaiting(): boolean {
    return [...this.waiting.values()].some((queue) => queue.length > 0);
  }

  /** Re-checks the queues, for example after a limit was raised. */
  drain(key?: string): void {
    for (const current of key === undefined ? [...this.waiting.keys()] : [key]) {
      const queue = this.waiting.get(current);
      while (queue?.length && (this.active.get(current) ?? 0) < queue[0]!.limit()) {
        this.active.set(current, (this.active.get(current) ?? 0) + 1);
        queue.shift()!.grant();
      }
    }
  }
}

const OVERLOAD = /\b(?:429|503|529)\b|too many requests|rate.?limit|overloaded|service unavailable|at capacity|server is busy/i;

export function isOverloadMessage(message: string): boolean {
  return OVERLOAD.test(message);
}

const REDUCTION_INTERVAL_MS = 10_000;

/** Halves the parallelism of an overloaded provider and raises it one by one. */
export class ProviderCongestion {
  private readonly providers = new Map<string, { limit: number; reducedAt: number; successes: number }>();

  constructor(private readonly now: () => number) {}

  limit(providerID: string, configured: number): number {
    return Math.min(configured, this.providers.get(providerID)?.limit ?? configured);
  }

  overloaded(providerID: string, configured: number): void {
    const current = this.providers.get(providerID);
    // Requests sent together fail together: that is one overload, not four.
    if (current && this.now() - current.reducedAt < REDUCTION_INTERVAL_MS) return;
    this.providers.set(providerID, {
      limit: Math.max(1, Math.floor(this.limit(providerID, configured) / 2)),
      reducedAt: this.now(),
      successes: 0,
    });
  }

  /** True when the limit went up. */
  succeeded(providerID: string, configured: number): boolean {
    const current = this.providers.get(providerID);
    if (!current) return false;
    current.successes += 1;
    if (current.successes < current.limit * 2) return false;
    current.successes = 0;
    current.limit += 1;
    if (current.limit >= configured) this.providers.delete(providerID);
    return true;
  }
}
