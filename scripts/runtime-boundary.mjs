import { fileURLToPath } from 'node:url';
import { posix } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url)).replaceAll(
  '\\',
  '/',
);

// Inspect resolved inputs, including tree-shaken modules. A filename such as
// legacy-json.ts is a supported import tool, not a reference implementation.
export function assertRuntimeModule(id) {
  const path = id.replaceAll('\\', '/').split(/[?#]/, 1)[0].replace(/^@\//, '');
  const absolute = posix.normalize(
    path.startsWith('/') || /^[A-Za-z]:\//.test(path) ? path : root + path,
  );
  if (absolute.toLowerCase().startsWith(root.toLowerCase() + 'legacy/'))
    throw new Error(
      'Production code cannot import the legacy/ reference implementation.',
    );
}

export const widgetBoundary = {
  name: 'lifelog-runtime-boundary',
  setup(builder) {
    builder.onLoad({ filter: /.*/ }, ({ path }) => {
      assertRuntimeModule(path);
    });
  },
};
