// Every Rust comparison and Web test reads the same file as the Vite entry.
// Keep the compiler output intact for incremental builds and size comparison.
export const webCore = new URL(
  '../native/core/target/web/lifelog_core.wasm',
  import.meta.url,
);
