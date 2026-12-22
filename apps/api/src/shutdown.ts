/**
 * One signal handler for the whole process: in all-in-one mode a handler per
 * module let the server exit while the worker was still finishing a job.
 */
const tasks: Array<() => Promise<unknown>> = [];
let registered = false;

async function shutdown(): Promise<never> {
  await Promise.allSettled(tasks.map((task) => task()));
  process.exit(0);
}

export function onShutdown(task: () => Promise<unknown>): void {
  tasks.push(task);
  if (!registered) {
    registered = true;
    process.once('SIGTERM', () => void shutdown());
    process.once('SIGINT', () => void shutdown());
  }
}
