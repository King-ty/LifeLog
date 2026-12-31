import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const hooks = new URL('../../src-tauri/windows/hooks.nsh', import.meta.url);

void test('NSIS installer hooks expand quote escapes instead of writing literal $"', async () => {
  const source = await readFile(hooks, 'utf8');
  // NSIS only expands $" inside double-quoted strings. Single-quoted values
  // wrote literal $" into HKCU\Software\Classes\timeflow, breaking toast
  // activation and every timeflow:// link on Windows.
  const singleQuotedEscape = source
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith(';'))
    .filter((line) => /'[^']*\$"/.test(line));
  assert.deepEqual(singleQuotedEscape, []);

  const command = source
    .split(/\r?\n/)
    .find(
      (line) =>
        line.includes('shell\\open\\command') && line.includes('WriteRegStr'),
    );
  assert.ok(command, 'protocol open command must be registered');
  assert.match(
    command,
    /"\$\\"\$INSTDIR\\\$\{MAINBINARYNAME\}\.exe\$\\" \$\\"%1\$\\""/,
  );
});
