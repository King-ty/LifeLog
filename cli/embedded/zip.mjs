// zip.js uses its fallback compressor at the archive's explicit level 3.
// Reuse the bounded Rust deflate stream instead of interpreting zlib in JS.
import { configure } from '@zip.js/zip.js/lib/zip-core-native.js';
export * from '@zip.js/zip.js/lib/zip-core-native.js';

configure({ CompressionStreamFallback: globalThis.CompressionStream });
