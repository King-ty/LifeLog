import { connection } from '@kit.NetworkKit';

// A default network is a hint, not proof that GitHub is reachable. Unknown
// permits a real request, whose timeout/retry policy handles reachability.
export class NetworkState {
  private listener: connection.NetConnection | null = null;
  private changed: (online: boolean | null) => void;
  constructor(changed: (online: boolean | null) => void) { this.changed = changed; }
  refresh(): boolean | null {
    let online: boolean | null = null;
    try { online = connection.hasDefaultNetSync(); } catch (_) {}
    this.changed(online);
    return online;
  }
  start(): void {
    if (this.listener) return;
    this.refresh();
    try {
      const listener = connection.createNetConnection();
      this.listener = listener;
      const update = (): void => {
        if (this.listener === listener) this.refresh();
      };
      // Re-read the default network: losing Wi-Fi does not imply that the
      // replacement cellular network is offline.
      listener.on('netAvailable', update);
      listener.on('netLost', update);
      listener.on('netUnavailable', update);
      listener.on('netCapabilitiesChange', update);
      listener.register((error) => {
        if (this.listener !== listener) {
          if (!error) this.release(listener);
          return;
        }
        if (error) this.listener = null;
        this.refresh();
      });
    } catch (_) { this.stop(); }
  }
  private release(listener: connection.NetConnection): void {
    try { listener.unregister(() => {}); } catch (_) {}
  }
  stop(): void {
    const listener = this.listener;
    this.listener = null;
    if (listener) this.release(listener);
  }
}
