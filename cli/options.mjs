import { AppError } from '../lib/errors.ts';

// Reject misspelled options before opening a workspace. Agent commands use
// their own strict schema and machine-readable error protocol.
const globalOptions = ['path', 'lang', 'json', 'help', 'timezone'];
const restoreOptions = ['preview', 'expect-review', 'details', 'backup'];
const known = new Set([
  ...globalOptions,
  ...restoreOptions,
  ...`allow-overlap amount apply at bound branch budget category color date days deadline
  deleted discard estimate file fixed-zone format frequency from git goal-alert group
  habit icon id keep kind limit match match-id merge-workspace minutes month name note
  notes offset output parallel plan project remind remind-at remind-deadline repeat
  replace rollback scope search step switch tag tag-mode tags target task text through
  title to type unit until upper use view week weekdays weekly-budget`.split(
    /\s+/,
  ),
]);

export function checkOptions(pos, flags, duplicate) {
  const [cmd, sub] = pos;
  const keys = Object.keys(flags);
  const badOption = () => {
    throw new AppError('cli.invalidOption');
  };
  if (duplicate || keys.some((k) => !known.has(k))) badOption();
  if (flags.help || cmd === 'help') return;
  const snapshot = cmd === 'backup' && sub === 'restore';
  if (cmd !== 'import' && !snapshot) {
    if (
      flags.replace !== undefined ||
      flags.details !== undefined ||
      (cmd !== 'migrate-paths' &&
        (flags.preview !== undefined || flags['expect-review'] !== undefined))
    )
      badOption();
    return;
  }

  const allowed = new Set([...globalOptions, ...restoreOptions]);
  if (!snapshot) allowed.add('replace');
  if (
    pos.length !== (snapshot ? 3 : 2) ||
    keys.some((k) => !allowed.has(k)) ||
    ['preview', 'details', 'replace'].some(
      (k) => flags[k] !== undefined && flags[k] !== true,
    ) ||
    (flags.path !== undefined &&
      (typeof flags.path !== 'string' || !flags.path.trim()))
  )
    badOption();

  const replacing = snapshot || flags.replace === true;
  const preview = flags.preview === true;
  const review = flags['expect-review'];
  if (!replacing) {
    if (preview || review !== undefined || flags.details)
      throw new AppError('backup.reviewUsage');
    return;
  }
  // A read-only preview and a confirmed write are mutually exclusive.
  if (
    preview
      ? review !== undefined || flags.backup !== undefined
      : flags.details ||
        typeof review !== 'string' ||
        !/^[a-f0-9]{64}$/.test(review)
  )
    throw new AppError('backup.reviewRequired');
}
