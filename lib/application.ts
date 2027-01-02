import { checkedClock, installClock } from './time-policy.ts';
import { checkedAgenda, installAgenda } from './agenda-policy.ts';
import { installReplicaPolicy } from './replica-policy.ts';
import type { Operations } from './action-engine.ts';
import { AppError } from './errors.ts';

// The application projection is explicit. Neither transport gets a store,
// credentials, filesystem handles or permission to commit the result.
export type Transport = (
  request: string,
) => string | null | Promise<string | null>;
export type Target = 'native' | 'wasm';
type Operation = keyof Operations;
type Invoke = <K extends Operation>(
  op: K,
  args: Operations[K][0],
) => Promise<Operations[K][1]>;

async function exchange(
  transport: Transport,
  request: string,
): Promise<unknown> {
  try {
    const raw = await transport(request);
    if (typeof raw !== 'string') throw new Error();
    return JSON.parse(raw);
  } catch {
    // Host diagnostics can include file paths. Expose a stable error only.
    throw new AppError('core.command');
  }
}

export async function connect(
  transport: Transport,
  target: Target,
): Promise<Invoke> {
  const identity = await exchange(transport, '{"op":"identify"}');
  if (
    !identity ||
    typeof identity !== 'object' ||
    !('protocol' in identity) ||
    identity.protocol !== 1 ||
    !('target' in identity) ||
    identity.target !== target
  )
    throw new AppError('core.command');

  return async <K extends Operation>(op: K, args: Operations[K][0]) => {
    const result = await exchange(transport, JSON.stringify({ ...args, op }));
    if (
      (op === 'publication' || op === 'transfer') &&
      typeof result !== 'boolean'
    )
      throw new AppError('core.command');
    return result as Operations[K][1];
  };
}

let active: Invoke | undefined;

export async function initializeApplication(
  transport: Transport,
  target: Target,
) {
  if (active) throw new AppError('core.command');
  const invoke = await connect(transport, target);
  const [policy, schedule, timing] = await Promise.all([
    invoke('replicaPolicy', {}),
    invoke('agendaPolicy', {}),
    invoke('clockPolicy', {}),
  ]);
  const agenda = checkedAgenda(schedule);
  const clock = checkedClock(timing);
  if (active) throw new AppError('core.command');
  installReplicaPolicy(policy);
  installAgenda(agenda);
  installClock(clock);
  active = invoke;
}

export const execute: Invoke = async (op, args) => {
  if (!active) throw new AppError('core.command');
  return active(op, args);
};
