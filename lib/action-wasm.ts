import type { Exchange } from './action-engine.ts';

interface Rules extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  rule_prepare: (length: number) => number;
  rule_run: () => number;
  rule_result: () => number;
}

export function wasmActions(instance: WebAssembly.Instance): Exchange {
  const core = instance.exports as Rules;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const exchange = (input: string) => {
    const bytes = encoder.encode(input);
    const ptr = core.rule_prepare(bytes.length);
    if (!ptr) return null;
    new Uint8Array(core.memory.buffer, ptr, bytes.length).set(bytes);
    const size = core.rule_run();
    if (!size) return null;
    const result = core.rule_result();
    return decoder.decode(new Uint8Array(core.memory.buffer, result, size));
  };
  if (exchange('{"op":"links","selection":{}}') !== '{"projectId":null}')
    throw new Error('lifelog_actions');
  return exchange;
}
