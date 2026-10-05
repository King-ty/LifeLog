import { DEVICE_KEYS } from '../device-settings.ts';
import { AppError } from '../errors.ts';
import { invokeDesktop } from './native-bridge.ts';
export const CREDENTIAL_REVISION_KEY = DEVICE_KEYS.credential;
export type Credential = {
  key: string;
  token: string;
  remembered: boolean;
  generation: string;
};
export type CredentialPort = {
  bootstrap(): Promise<void>;
  read(key: string): Credential;
  revision(): string;
  save(value: Omit<Credential, 'generation'>): Promise<Credential>;
  error(): string;
  observe(change: () => void): () => void;
};
const empty = (key: string, generation = ''): Credential => ({
  key,
  token: '',
  remembered: true,
  generation,
});
export function webRevision(storage?: Pick<Storage, 'getItem'>) {
  try {
    const value = JSON.parse(
      (storage || localStorage).getItem(CREDENTIAL_REVISION_KEY) || 'null',
    );
    return typeof value?.generation === 'string' ? value.generation : '';
  } catch {
    return '';
  }
}
export function readWebCredential(
  key: string,
  storage?: Pick<Storage, 'getItem'>,
): Credential {
  let generation = '';
  try {
    const value = JSON.parse(
      (storage || localStorage).getItem(CREDENTIAL_REVISION_KEY) || 'null',
    );
    generation = typeof value?.generation === 'string' ? value.generation : '';
    if (value?.key === key && typeof value.token === 'string' && value.token)
      return { key, token: value.token, remembered: true, generation };
  } catch {
    /* Unavailable browser storage must not prevent local use. */
  }
  return empty(key, generation);
}
export function writeWebCredential(
  value: Omit<Credential, 'generation'>,
  storage?: Pick<Storage, 'setItem'>,
): Credential {
  const generation = crypto.randomUUID();
  try {
    (storage || localStorage).setItem(
      CREDENTIAL_REVISION_KEY,
      JSON.stringify({
        key: value.remembered ? value.key : '',
        token: value.remembered ? value.token : '',
        generation,
      }),
    );
  } catch {
    throw new Error('浏览器无法保存或清除令牌，请检查站点存储权限后重试');
  }
  return { ...value, generation };
}
export const webCredentials: CredentialPort = {
  async bootstrap() {},
  read: readWebCredential,
  revision: webRevision,
  async save(value) {
    return writeWebCredential(value);
  },
  error: () => '',
  observe(change) {
    const receive = (e: StorageEvent) => {
      if (e.key === null || e.key === CREDENTIAL_REVISION_KEY) change();
    };
    window.addEventListener('storage', receive);
    return () => window.removeEventListener('storage', receive);
  },
};
export function createNativeCredentials(
  invoke: typeof invokeDesktop,
  mobile = false,
): CredentialPort {
  let cached: Credential | null = null;
  let failure = '';
  return {
    async bootstrap() {
      try {
        const value = await invoke<Credential | null>('credential_read');
        if (
          value &&
          (typeof value.key !== 'string' ||
            typeof value.token !== 'string' ||
            typeof value.generation !== 'string')
        )
          throw new Error('保存的令牌格式无法识别，请重新保存连接');
        cached = value ? { ...value, remembered: true } : null;
        failure = '';
      } catch (error) {
        cached = null;
        failure = mobile
          ? new AppError('mobile.credential').message
          : '无法读取系统钥匙串中的令牌：' +
            (error instanceof Error ? error.message : String(error));
      }
    },
    read: (key) =>
      cached?.key === key ? { ...cached } : empty(key, cached?.generation),
    revision: () => cached?.generation || '',
    error: () => failure,
    async save(value) {
      const next = { ...value, generation: crypto.randomUUID() };
      try {
        await invoke('credential_write', {
          value: {
            ...next,
            key: value.remembered ? value.key : '',
            token: value.remembered ? value.token : '',
          },
        });
      } catch (error) {
        failure = mobile
          ? new AppError('mobile.credential').message
          : '无法保存或清除系统钥匙串中的令牌：' +
            (error instanceof Error ? error.message : String(error));
        throw new Error(failure);
      }
      // Failed native writes leave the previous in-memory lease valid. Never
      // fall back to browser storage, including when the keychain is locked.
      cached = next;
      failure = '';
      return { ...next };
    },
    observe: () => () => {},
  };
}
export const nativeCredentials = createNativeCredentials(invokeDesktop);
