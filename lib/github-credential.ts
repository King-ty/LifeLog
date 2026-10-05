// Compatibility API for existing callers and custom-storage tests.
import { getPlatform } from './platform/index.ts';
import {
  readWebCredential,
  writeWebCredential,
  webRevision,
  type Credential,
} from './platform/credentials.ts';
export {
  CREDENTIAL_REVISION_KEY,
  type Credential,
} from './platform/credentials.ts';
export const getCredentialError = () => getPlatform().credentials.error();
export const bootstrapDesktopCredential = async () => {
  await getPlatform().credentials.bootstrap();
};
export const credentialRevision = (storage?: Pick<Storage, 'getItem'>) =>
  storage ? webRevision(storage) : getPlatform().credentials.revision();
export const credentialIsCurrent = (
  value: Credential,
  storage?: Pick<Storage, 'getItem'>,
) =>
  !!value.token &&
  !!value.generation &&
  credentialRevision(storage) === value.generation;
export const readCredential = (
  key: string,
  storage?: Pick<Storage, 'getItem'>,
): Credential =>
  storage
    ? readWebCredential(key, storage)
    : getPlatform().credentials.read(key);
export function writeCredential(
  value: Omit<Credential, 'generation'>,
  storage?: Pick<Storage, 'setItem'>,
): Credential {
  if (!storage && getPlatform().kind !== 'web')
    throw new Error('桌面令牌必须通过系统钥匙串保存');
  return writeWebCredential(value, storage);
}
export const saveCredential = (value: Omit<Credential, 'generation'>) =>
  getPlatform().credentials.save(value);
