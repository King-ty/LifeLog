import {
  initializeApplication,
  type Target,
  type Transport,
} from '../application.ts';
import type { MessageKey } from '../i18n/index.ts';

// A provider belongs to exactly one host. A failed handshake never attempts
// another runtime or opens the workspace.
export async function requireCore(
  tr: (key: MessageKey) => string,
  provider: Transport | Promise<Transport | null>,
  target: Target = 'native',
) {
  try {
    const transport = await provider;
    if (transport) {
      await initializeApplication(transport, target);
      return true;
    }
  } catch {
    // The raw transport error may include host paths or account details.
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
