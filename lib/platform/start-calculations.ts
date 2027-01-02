import { initializeApplication, type Transport } from '../application.ts';
import type { MessageKey } from '../i18n/index.ts';

// Start loading alongside localization. No workspace, credentials or pending
// actions may be inspected before the core has passed all its self-checks.
const ready = import('./load-core')
  .then(({ loadCore }) => loadCore())
  .catch(() => null);

export async function requireCore(
  tr: (key: MessageKey) => string,
  runtime: Transport | 'wasm',
) {
  // During migration the existing synchronous view calculations still need
  // their own adapter. They cannot service a failed native command.
  const calculations = await ready;
  if (calculations) {
    try {
      if (runtime === 'wasm') await initializeApplication(calculations, 'wasm');
      else await initializeApplication(runtime, 'native');
      return true;
    } catch {
      // Never open the workspace with an unknown or mismatched runtime.
    }
  }
  const failure = document.createElement('main');
  failure.setAttribute('role', 'alert');
  failure.className = 'startup-failure';
  const message = document.createElement('p');
  message.textContent = tr('无法加载 LifeLog 核心。请重试。');
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = tr('重试');
  retry.onclick = () => window.location.reload();
  failure.append(message, retry);
  document.getElementById('root')!.replaceChildren(failure);
  return false;
}
