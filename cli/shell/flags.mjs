export const globalOptions = ['path', 'lang', 'json', 'help', 'timezone'];
export const hostBinaryOption = 'host-bin';
export const convertOptions = [...globalOptions, hostBinaryOption, 'output'];
export const restoreOptions = ['preview', 'expect-review', 'details', 'backup'];
export const known = new Set([
  ...globalOptions,
  hostBinaryOption,
  ...restoreOptions,
  ...`allow-overlap amount apply at bound branch budget category color date days deadline
  deleted discard estimate file fixed-zone format frequency from git goal-alert group
  habit icon id keep kind limit match match-id merge-workspace minutes month name note
  notes offset output parallel plan project remind remind-at remind-deadline repeat
  replace rollback scope search step switch tag tag-mode tags target task text through
  title to type unit until upper use view week weekdays weekly-budget
  provider owner repo token remember forget-token yes url`.split(/\s+/),
]);
