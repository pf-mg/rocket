/** FIFO semaphores keyed by provider (or by a shared resource such as the browser). */
export class ExecutionSlots {
  private readonly active = new Map<string, number>();
  private readonly waiting = new Map<string, Array<{ limit: () => number; grant: () => void }>>();

  async acquire(key: string, limit: () => number, signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) throw new Error("aborted");
    const queue = this.waiting.get(key) ?? [];
    this.waiting.set(key, queue);
    if (queue.length > 0 || (this.active.get(key) ?? 0) >= limit()) {
      await new Promise<void>((resolve, reject) => {
        const entry = {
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
        queue.push(entry);
      });
    } else {
      this.active.set(key, (this.active.get(key) ?? 0) + 1);
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active.set(key, Math.max(0, (this.active.get(key) ?? 1) - 1));
      this.drain(key);
    };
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
