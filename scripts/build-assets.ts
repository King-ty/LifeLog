import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { assertRuntimeModule } from './runtime-boundary.mjs';
import type { Plugin } from 'vite';
import { version } from '../package.json';

// Short git commit shown beside the version so users can tell which build
// they are running. Empty in source archives without git metadata.
function buildCommit() {
  const fromEnv = process.env.LIFELOG_COMMIT?.trim();
  if (fromEnv) return fromEnv.slice(0, 7);
  try {
    return execSync('git rev-parse --short=7 HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return '';
  }
}

export function buildAssets(target: 'web' | 'desktop' | 'mobile'): Plugin {
  return {
    name: 'lifelog-build-assets',
    apply: 'build',
    enforce: 'post',
    config() {
      return {
        define: { __LIFELOG_COMMIT__: JSON.stringify(buildCommit()) },
      };
    },
    applyToEnvironment: (environment) => environment.name === 'client',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        for (const id of this.getModuleIds()) assertRuntimeModule(id);
        const files = Object.values(bundle)
          .filter(
            (output) =>
              output.type === 'chunk' ||
              output.fileName.endsWith('.css') ||
              output.fileName.endsWith('.wasm'),
          )
          .map((output) => {
            const source =
              output.type === 'chunk' ? output.code : output.source;
            const bytes = Buffer.from(source);
            return {
              path: output.fileName,
              bytes: bytes.length,
              gzipBytes: gzipSync(bytes).length,
              sha256: createHash('sha256').update(bytes).digest('hex'),
              imports: output.type === 'chunk' ? output.imports : [],
              dynamicImports:
                output.type === 'chunk' ? output.dynamicImports : [],
              entry: output.type === 'chunk' && output.isEntry,
            };
          })
          .sort((a, b) => a.path.localeCompare(b.path));
        const buildId = createHash('sha256')
          .update(JSON.stringify(files))
          .digest('hex')
          .slice(0, 16);
        this.emitFile({
          type: 'asset',
          fileName: 'lifelog-build.json',
          source: JSON.stringify(
            {
              version,
              target,
              platform:
                target === 'mobile'
                  ? process.env.TIMEFLOW_MOBILE_TARGET || 'harmonyos'
                  : undefined,
              buildId,
              files,
            },
            null,
            2,
          ),
        });
        if (target === 'web') {
          const template = readFileSync(
            new URL('../public/sw.js', import.meta.url),
            'utf8',
          );
          this.emitFile({
            type: 'asset',
            fileName: 'sw.js',
            source: template
              .replace('__LIFELOG_BUILD__', buildId)
              .replace(
                '/* LIFELOG_PRECACHE */ []',
                JSON.stringify(files.map((file) => file.path)),
              ),
          });
        }
      },
    },
  };
}

// Keep the framework cacheable. Let the bundler split controls by consumer:
// a single shared UI chunk loads all form pickers before the timer can render.
export const nativeChunks = {
  codeSplitting: {
    groups: [
      {
        name: 'react-runtime',
        test: /node_modules\/(?:react|react-dom|scheduler)\//,
        priority: 20,
      },
    ],
  },
};
