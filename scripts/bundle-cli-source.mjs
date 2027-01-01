import { build } from 'esbuild';
import { resolve } from 'node:path';

// Keep the Node development entry and the native entry on one command graph.
// The explicit allow list makes new Node dependencies fail the packaged build.
await build({
  entryPoints: ['cli/embedded/start.mjs'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  outfile: 'native/cli-host/target/embedded/lifelog.js',
  define: { 'import.meta.url': '"file:///lifelog.mjs"' },
  plugins: [
    {
      name: 'lifelog-native',
      setup(builder) {
        builder.onResolve(
          { filter: /^@zip\.js\/zip\.js\/index-native\.js$/ },
          () => ({ path: resolve('cli/embedded/zip.mjs') }),
        );
        builder.onResolve(
          { filter: /\/local-checksum\.ts$/ },
          () => ({ path: resolve('cli/embedded/checksum.mjs') }),
        );
        builder.onResolve(
          {
            filter:
              /^node:(?:fs|fs\/promises|crypto|path|os|readline\/promises)$/,
          },
          () => ({ path: resolve('cli/embedded/io.mjs') }),
        );
        builder.onResolve(
          { filter: /^\.\/host-(?:process|resolver)\.ts$/ },
          () => ({ path: resolve('cli/embedded/host.mjs') }),
        );
      },
    },
  ],
});
