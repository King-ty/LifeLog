// No executable discovery or child process in packaged builds.
export const resolveHostBinary = () => 'embedded';
export async function startCliHost({ dir, cacheDir, ephemeralVault }) {
  __session(dir, cacheDir, !!ephemeralVault);
  return {
    async invoke(command, args) {
      if (process.env.LIFELOG_HOST_TRACE === '1') {
        const op =
          command === 'git_cache' ? args?.operation?.command?.op : null;
        console.error('[lifelog-host] -> ' + command + (op ? ':' + op : ''));
      }
      const raw = __invoke(command, JSON.stringify(args ?? null));
      if (raw.startsWith('!')) throw new Error(raw.slice(1));
      return JSON.parse(raw);
    },
    async close() {
      __finish();
    },
  };
}
