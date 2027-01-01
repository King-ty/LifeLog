import { AppError, isErrorCode } from '../errors.ts';

type HarmonyProxy = { postMessage(raw: string): void };
const replyPorts = new WeakMap<Window, MessagePort>();

function receivePort(event: MessageEvent) {
  // ArkWeb native messages have no source window or web origin.
  if (
    !event.isTrusted ||
    event.source !== null ||
    event.origin !== '' ||
    event.data !== 'lifelog-native-v1' ||
    event.ports.length !== 1
  )
    return;
  const port = event.ports[0];
  replyPorts.get(window)?.close();
  replyPorts.set(window, port);
  port.onmessage = ({ data }) => {
    if (replyPorts.get(window) !== port || typeof data !== 'string') return;
    let detail: unknown;
    try {
      detail = JSON.parse(data);
    } catch {
      return;
    }
    window.dispatchEvent(new CustomEvent('timeflow-native-result', { detail }));
  };
  port.start();
}

function proxy(): HarmonyProxy | undefined {
  return typeof window === 'undefined'
    ? undefined
    : (window as unknown as { TimeFlowNative?: HarmonyProxy }).TimeFlowNative;
}
export function isHarmonyOS() {
  return (
    !!proxy() ||
    (typeof document !== 'undefined' &&
      typeof Reflect.get(document, 'querySelector') === 'function' &&
      document
        .querySelector('meta[name="timeflow-platform"]')
        ?.getAttribute('content') === 'harmonyos')
  );
}
// ArkWeb API 12 async proxy methods have no return value. Correlate replies
// explicitly instead of assuming a native Promise crosses the proxy.
export async function invokeHarmony<T>(
  command: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const bridge = proxy();
  if (!bridge || typeof bridge.postMessage !== 'function')
    throw new AppError('mobile.bridge');
  window.addEventListener('message', receivePort);
  const id = crypto.randomUUID();
  return new Promise<T>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener('timeflow-native-result', receive);
    };
    const receive = (event: Event) => {
      const response = (event as CustomEvent).detail;
      if (!response || response.id !== id) return;
      finish();
      if (response.ok === true) resolve(response.data as T);
      else
        reject(
          new AppError(
            isErrorCode(response.code) ? response.code : 'mobile.operation',
          ),
        );
    };
    // File pickers and notification authorization await human input.
    // A large transfer prepares immutable files across many UI turns.
    const timer = setTimeout(
      () => {
        finish();
        reject(new AppError('mobile.bridge'));
      },
      command === 'archive_choose' ||
        command === 'archive_save' ||
        command === 'import_file' ||
        command === 'export_file' ||
        command === 'git_cache' ||
        (command === 'workspace_transfer' &&
          (args.transfer as { op?: string } | undefined)?.op === 'commit') ||
        (command === 'reminder_system_status' && args.authorize === true)
        ? 10 * 60_000
        : 30_000,
    );
    window.addEventListener('timeflow-native-result', receive);
    try {
      bridge.postMessage(JSON.stringify({ id, command, args }));
    } catch {
      finish();
      reject(new AppError('mobile.bridge'));
    }
  });
}

// The API fallback uses the existing CORS transport. Reject redirects before
// following them, and never send credentials to an arbitrary URL.
export async function harmonyFetch(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const parsed = new URL(url);
  if (
    !(
      parsed.origin === 'https://api.github.com' ||
      (parsed.origin === 'https://gitee.com' &&
        parsed.pathname.startsWith('/api/v5/'))
    ) ||
    parsed.username ||
    parsed.password ||
    parsed.hash
  )
    throw new AppError('mobile.operation');
  return fetch(parsed.href, {
    ...init,
    redirect: 'error',
    credentials: 'omit',
  });
}
