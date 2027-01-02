import { execute } from './application.ts';
import { actionRule, type Operations } from './action-engine.ts';
import { AppError } from './errors.ts';

type Key = keyof Operations;
type Request = { op: Key; args: Operations[Key][0] };
export type Operation<T> = Generator<Request, T, unknown>;

// Callers describe the sequence once. The foreground awaits IPC. A native
// widget executes the same sequence synchronously under its own binding.
export function* request<K extends Key>(
  op: K,
  args: Operations[K][0],
): Operation<Operations[K][1]> {
  return (yield { op, args }) as Operations[K][1];
}

export async function run<T>(program: Operation<T>): Promise<T> {
  let step = program.next();
  while (!step.done) {
    const { op, args } = step.value;
    step = program.next(await execute(op, args));
  }
  return step.value;
}

export function runInline<T>(program: Operation<T>): T {
  let step = program.next();
  while (!step.done) {
    const { op, args } = step.value;
    const result = actionRule(op, args);
    if (result === undefined) throw new AppError('core.command');
    step = program.next(result);
  }
  return step.value;
}
