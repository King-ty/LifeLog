import { invokeDesktop } from './native-bridge.ts';
import { invokeHarmony, isHarmonyOS } from './harmony-bridge.ts';

export function nativeCommand(data: string) {
  const invoke = isHarmonyOS() ? invokeHarmony : invokeDesktop;
  return invoke<string>('core_command', { data });
}
