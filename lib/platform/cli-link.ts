import { AppError } from '../errors.ts';
import { invokeDesktop } from './native-bridge.ts';

export type CliLinkState =
  | 'linked'
  | 'blocked'
  | 'unlinked'
  | 'transient'
  | 'unavailable'
  | 'unsupported';

export type CliLinkReport = {
  supported: boolean;
  managedBy: 'app' | 'installer' | 'none';
  state: CliLinkState;
  bundleAvailable: boolean;
  linkPresent: boolean;
  linkOwned: boolean;
  transientLocation: boolean;
  managedProfiles: string[];
  reason?: string;
};

const STATES = new Set<CliLinkState>([
  'linked',
  'blocked',
  'unlinked',
  'transient',
  'unavailable',
  'unsupported',
]);

/** Validate the host JSON shape before exposing it to UI (fail closed). */
export function parseCliLinkReport(value: unknown): CliLinkReport | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const managed = v.managed_by;
  if (
    typeof v.state !== 'string' ||
    !STATES.has(v.state as CliLinkState) ||
    (managed !== 'app' && managed !== 'installer' && managed !== 'none') ||
    typeof v.supported !== 'boolean' ||
    typeof v.bundle_available !== 'boolean' ||
    typeof v.link_present !== 'boolean' ||
    typeof v.link_owned !== 'boolean' ||
    typeof v.transient_location !== 'boolean' ||
    !Array.isArray(v.managed_profiles) ||
    !v.managed_profiles.every((p) => typeof p === 'string' && !p.includes('/'))
  )
    return null;
  return {
    supported: v.supported,
    managedBy: managed,
    state: v.state as CliLinkState,
    bundleAvailable: v.bundle_available,
    linkPresent: v.link_present,
    linkOwned: v.link_owned,
    transientLocation: v.transient_location,
    managedProfiles: [...(v.managed_profiles as string[])],
    ...(typeof v.reason === 'string' ? { reason: v.reason } : {}),
  };
}

export type CliLinkPort = {
  status(): Promise<CliLinkReport>;
  ensure(): Promise<CliLinkReport>;
  remove(): Promise<CliLinkReport>;
};

async function call(command: string): Promise<CliLinkReport> {
  let raw: unknown;
  try {
    raw = await invokeDesktop<unknown>(command);
  } catch {
    throw new AppError('cli.linkFailed');
  }
  const parsed = parseCliLinkReport(raw);
  if (!parsed) throw new AppError('cli.linkFailed');
  return parsed;
}

export const desktopCliLink: CliLinkPort = {
  status: () => call('cli_link_status'),
  ensure: () => call('cli_link_ensure'),
  remove: () => call('cli_link_remove'),
};
