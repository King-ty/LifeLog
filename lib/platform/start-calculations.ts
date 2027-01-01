// Keep the existing sweep during startup or if the browser cannot load Wasm.
// The optional calculation engine never opens or writes a workspace.
void import('./load-core').then(({ loadCore }) => loadCore()).catch(() => {});
