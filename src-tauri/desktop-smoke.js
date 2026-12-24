// Runs in the actual native WebView, using an isolated TIMEFLOW_DIR.
void (async () => {
  if (window.__timeflowSmokeStarted) return;
  window.__timeflowSmokeStarted = true;
  const invoke = (c, a) => window.__TAURI_INTERNALS__.invoke(c, a);
  const emit = (event, payload) =>
    invoke('plugin:event|emit', { event, payload });
  const checks = [];
  const report = (stage, extra = {}) =>
    emit('desktop-smoke-report', { stage, checks, ...extra });
  const wait = async (fn, label, timeout = 20000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const result = await fn();
      if (result) return result;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('Timed out: ' + label);
  };
  const snapshot = () => invoke('workspace_read');
  const entries = (s) =>
    Object.entries(s.files)
      .filter(([p]) => p.startsWith('entries/'))
      .map(([, raw]) => JSON.parse(raw));
  try {
    await wait(
      () =>
        document.querySelector('button') &&
        document.body.innerText.includes('LifeLog'),
      'UI bootstrap',
    );
    await wait(
      async () => (await snapshot()).meta?.deviceId,
      'workspace initialization',
    );
    checks.push('native-render-and-files');
    if ((await invoke('credential_read')) !== null)
      throw new Error(
        'Smoke workspace already has a credential; refusing to replace it',
      );
    const value = {
      key: 'github:timeflow-smoke/local:main',
      token: 'synthetic-smoke-value',
      remembered: true,
      generation: crypto.randomUUID(),
    };
    await invoke('credential_write', { value });
    const stored = await invoke('credential_read');
    if (stored.token !== value.token || stored.generation !== value.generation)
      throw new Error('Credential vault roundtrip mismatch');
    await invoke('credential_write', {
      value: { ...value, token: '', remembered: false },
    });
    if ((await invoke('credential_read')) !== null)
      throw new Error('Credential vault clear failed');
    checks.push('real-credential-vault-roundtrip-clear');
    await new Promise((r) => setTimeout(r, 500));
    await emit('desktop-smoke-control', 'start');
    await wait(
      async () => entries(await snapshot()).find((e) => !e.endedAt),
      'native menu start',
    );
    checks.push('native-menu-start');
    await report('awaiting-cli-stop');
    await wait(
      async () =>
        entries(await snapshot()).find(
          (e) => e.endedAt && e.description === 'CLI 原生联测',
        ),
      'external CLI stop',
      90000,
    );
    await wait(
      () => document.body.innerText.includes('CLI 原生联测'),
      'native watcher UI refresh',
    );
    checks.push('cli-stop-and-native-live-refresh');
    await emit('desktop-smoke-control', 'hide');
    await new Promise((r) => setTimeout(r, 400));
    await emit('desktop-smoke-control', 'start');
    const hiddenTimer = await wait(
      async () => entries(await snapshot()).find((e) => !e.endedAt),
      'hidden menu start',
    );
    // Right after a round-up, the next timer starts at that whole-minute end.
    await wait(
      () => Date.now() > Date.parse(hiddenTimer.startedAt),
      'hidden timer start minute',
      70000,
    );
    await emit('desktop-smoke-control', 'stop');
    const roundUp = await wait(
      () =>
        [...document.querySelectorAll('button')].find(
          (button) =>
            !button.disabled &&
            ['补足到 1 分钟', 'Round up to 1 min'].includes(
              button.textContent?.trim() ?? '',
            ),
        ),
      'short timer round-up action',
    );
    roundUp.click();
    await wait(
      async () =>
        entries(await snapshot()).length === 2 &&
        entries(await snapshot()).every((e) => e.endedAt),
      'hidden menu stop',
    );
    checks.push('hidden-native-menu-start-stop');
    await report('passed');
    await emit('desktop-smoke-control', 'quit');
  } catch (error) {
    await report('failed', {
      error: String(error),
      body: document.body.innerText.slice(0, 2000),
    });
    await invoke('app_quit');
  }
})();
