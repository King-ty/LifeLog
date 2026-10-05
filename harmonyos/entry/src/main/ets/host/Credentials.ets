import { asset } from '@kit.AssetStoreKit';
import { util } from '@kit.ArkTS';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

export interface Credential { key: string; token: string; generation: string; remembered: boolean; }
const alias = new util.TextEncoder().encodeInto('timeflow.github.v1');
export class Credentials {
  private failed(operation: string, error: BusinessError): void {
    // Never log the asset attributes, token, alias payload or SDK message.
    const code = typeof error.code === 'number' ? error.code : 0;
    hilog.error(0, 'TimeFlow', 'Credential %{public}s failed; code=%{public}d', operation, code);
  }
  read(): Credential | null {
    const query: asset.AssetMap = new Map();
    query.set(asset.Tag.ALIAS, alias);
    query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
    try {
      const rows = asset.querySync(query);
      if (!rows.length) return null;
      const bytes = rows[0].get(asset.Tag.SECRET) as Uint8Array;
      return JSON.parse(util.TextDecoder.create('utf-8').decodeToString(bytes)) as Credential;
    } catch (error) {
      if ((error as BusinessError).code === asset.ErrorCode.NOT_FOUND) return null;
      this.failed('read', error as BusinessError);
      throw new Error('mobile.credential');
    }
  }
  write(value: Credential): void {
    const attrs: asset.AssetMap = new Map();
    attrs.set(asset.Tag.ALIAS, alias);
    try {
      if (!value.token || !value.remembered) {
        asset.removeSync(attrs);
        return;
      }
      const bytes = new util.TextEncoder().encodeInto(JSON.stringify(value));
      if (bytes.byteLength > 1024) throw new Error('mobile.credential');
      attrs.set(asset.Tag.SECRET, bytes);
      attrs.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_UNLOCKED);
      attrs.set(asset.Tag.SYNC_TYPE, asset.SyncType.NEVER);
      // Omit IS_PERSISTENT: its default is false. Supplying the tag (even
      // false) requires STORE_PERSISTENT_DATA, which this app does not need.
      attrs.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.OVERWRITE);
      asset.addSync(attrs);
    } catch (error) {
      if ((!value.token || !value.remembered) &&
        (error as BusinessError).code === asset.ErrorCode.NOT_FOUND) return;
      this.failed('write', error as BusinessError);
      throw new Error('mobile.credential');
    }
  }
}
