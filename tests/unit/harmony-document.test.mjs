// Executes the document reader algorithm, not the Harmony SDK or system picker.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = fs.readFileSync(
  new URL(
    '../../harmonyos/entry/src/main/ets/host/DocumentIO.ets',
    import.meta.url,
  ),
  'utf8',
);
const compiled = ts.transpileModule(
  source.replace(/^import .*;\n/gm, '').replaceAll('export ', ''),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  },
).outputText;
function reader(
  bytes,
  { size = bytes.length, shortRead = Infinity, truncate = false } = {},
) {
  const calls = [];
  const read = vm.runInNewContext(compiled + '\nreadImportedDocument;', {
    Uint8Array,
    ArrayBuffer,
    Math,
    Error,
    fs: {
      statSync: () => ({ size }),
      readSync(fd, buffer, { offset }) {
        calls.push(buffer.byteLength);
        if (truncate) return 0;
        const count = Math.min(
          buffer.byteLength,
          bytes.length - offset,
          shortRead,
        );
        new Uint8Array(buffer).set(bytes.subarray(offset, offset + count));
        return count;
      },
    },
    util: {
      TextDecoder: {
        create: (label, options) => ({
          decodeToString: (data) =>
            new TextDecoder(label, options).decode(data),
        }),
      },
    },
  });
  return { read: () => read(1), calls };
}

void test('Harmony document reader accepts more than 20 MB with bounded read buffers', () => {
  const text = '中文😀'.repeat(2200000);
  const { read, calls } = reader(Buffer.from(text));
  assert.equal(read(), text);
  assert.ok(calls.length > 1);
  assert.ok(calls.every((bytes) => bytes <= 8192));
});

void test('Harmony document reader preserves UTF-8 across short reads and rejects broken input', () => {
  const text = '备份😀\n'.repeat(1000);
  assert.equal(reader(Buffer.from(text), { shortRead: 7 }).read(), text);
  assert.throws(reader(Buffer.from([0xc3, 0x28])).read);
  assert.throws(
    reader(Buffer.from('content'), { truncate: true }).read,
    /mobile.operation/,
  );
  const tooLarge = reader(Buffer.from('small'), { size: 64 * 1024 * 1024 + 1 });
  assert.throws(tooLarge.read, /file.importTooLarge/);
  assert.equal(tooLarge.calls.length, 0);
});
