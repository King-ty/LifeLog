// Tests outside the confirmation flow use synthetic targets and explicitly
// accept prompts. Tests of the gate itself import the application entrypoint.
import { syncGithub as sync } from '../../lib/github.ts';
export {
  adoptRemote,
  readRemote,
  recoverSyncOwnership,
} from '../../lib/github.ts';
export const syncGithub = (token, options) =>
  sync(token, { review: async () => {}, ...options });
