// Injected only into an opt-in debug iOS Simulator build with synthetic data.
void (async () => {
  if (window.__lifelogIOSSmokeStarted) return;
  window.__lifelogIOSSmokeStarted = true;
  const phase = window.__lifelogIOSSmokePhase;
  const invoke = (command, args) =>
    window.__TAURI_INTERNALS__.invoke(command, args);
  const checks = [];
  const report = (stage, extra = {}) =>
    invoke('plugin:event|emit', {
      event: 'ios-smoke-report',
      payload: {
        stage,
        phase,
        runId: window.__lifelogIOSSmokeRun,
        checks,
        ...extra,
      },
    });
  const wait = async (fn, label) => {
    const until = Date.now() + 25000;
    while (Date.now() < until) {
      const value = await fn();
      if (value) return value;
      await new Promise((done) => setTimeout(done, 150));
    }
    throw new Error('Timed out: ' + label);
  };
  const snapshot = () => invoke('workspace_read');
  const entries = (state) =>
    Object.entries(state.files)
      .filter(([name]) => name.startsWith('entries/'))
      .flatMap(([name, value]) => {
        const day = JSON.parse(value);
        if (
          !Array.isArray(day) ||
          !day.length ||
          day.some((entry) => {
            const date = new Date(entry.startedAt).toISOString().slice(0, 10);
            return name !== 'entries/' + date.replaceAll('-', '/') + '.json';
          })
        )
          throw new Error('Unexpected UTC day file in iOS test workspace');
        return day;
      });
  const credential = {
    key: 'github:ios-smoke/synthetic:main',
    token: 'synthetic-ios-smoke-only',
    generation: 'ios-smoke',
    remembered: true,
  };
  const click = async (labels) => {
    const button = await wait(
      () =>
        [...document.querySelectorAll('button')].find(
          (item) =>
            !item.disabled &&
            item.getClientRects().length &&
            labels.includes(
              item.getAttribute('aria-label') || item.innerText.trim(),
            ),
        ),
      labels.join('/'),
    );
    button.click();
  };
  try {
    await wait(
      () =>
        document.querySelector('nav.mobile-nav button[aria-current="page"]') &&
        [
          ...document.querySelectorAll(
            '.mobile-record-primary, .timer-card .timer-clock',
          ),
        ].some((item) => item.getClientRects().length),
      'WebView UI',
    );
    await wait(
      async () => (await snapshot()).meta?.deviceId,
      'native workspace',
    );
    checks.push('real-wkwebview-and-native-storage');
    const before = entries(await snapshot());
    if (phase === 'start') {
      if (before.length || (await invoke('credential_read')))
        throw new Error(
          'Refusing to replace an existing workspace or credential',
        );
      await invoke('credential_write', { value: credential });
      const stored = await invoke('credential_read');
      if (stored?.token !== credential.token)
        throw new Error('Keychain write/read failed');
      checks.push('keychain-write-read');
      await click(['开始计时', 'Start timer']);
      const entry = await wait(
        async () => entries(await snapshot()).find((item) => !item.endedAt),
        'start timer save',
      );
      localStorage.setItem('lifelog-ios-smoke-entry', entry.id);
      checks.push('timer-start-persisted');
    } else {
      const id = localStorage.getItem('lifelog-ios-smoke-entry');
      if (!id || before.length !== 1 || before[0].id !== id)
        throw new Error('Record did not survive relaunch');
      if (phase === 'resume') {
        if (before[0].endedAt) throw new Error('Timer unexpectedly ended');
        const stored = await invoke('credential_read');
        if (
          stored?.token !== credential.token ||
          stored.generation !== credential.generation
        )
          throw new Error('Keychain did not survive relaunch');
        checks.push('running-timer-and-keychain-survive-relaunch');
        await click(['结束计时', 'Stop timer']);
        const keepElapsed = await wait(
          async () =>
            entries(await snapshot()).some(
              (item) => item.id === id && item.endedAt,
            ) ||
            [...document.querySelectorAll('button')].find(
              (button) =>
                !button.disabled &&
                ['保留实际时长', 'Save elapsed time'].includes(
                  button.textContent?.trim() ?? '',
                ),
            ),
          'short timer prompt or saved stop',
        );
        if (typeof keepElapsed !== 'boolean') keepElapsed.click();
        await wait(
          async () =>
            entries(await snapshot()).find(
              (item) => item.id === id && item.endedAt,
            ),
          'stop timer save',
        );
        await invoke('credential_write', {
          value: { ...credential, token: '', remembered: false },
        });
        if (await invoke('credential_read'))
          throw new Error('Keychain clear failed');
        checks.push('timer-stop-and-keychain-clear');
      } else {
        if (!before[0].endedAt || (await invoke('credential_read')))
          throw new Error('Saved state did not survive final relaunch');
        checks.push('finished-record-and-cleared-keychain-survive-relaunch');
        checks.push('same-record-in-utc-start-day-file');
        const date = document.querySelector('.today-analysis .date-nav input');
        const next = date?.closest('.home-date')?.nextElementSibling;
        if (
          !date ||
          !next ||
          date.getBoundingClientRect().right >
            next.getBoundingClientRect().left + 1
        )
          throw new Error('iOS date field overlaps the navigation button');
        if (document.documentElement.scrollWidth > window.innerWidth + 1)
          throw new Error('iOS homepage overflows the viewport');
        checks.push('homepage-date-controls-and-horizontal-bounds');
        const tabs = [
          ['计划', 'Plan'],
          ['随记', 'Notes'],
          ['统计', 'Insights'],
          ['更多', 'More'],
          ['记录', 'Record'],
        ];
        for (const labels of tabs) {
          const button = await wait(
            () =>
              [...document.querySelectorAll('nav.mobile-nav button')].find(
                (item) => labels.includes(item.innerText.trim()),
              ),
            `mobile tab ${labels[0]}`,
          );
          button.click();
          await wait(
            () => button.getAttribute('aria-current') === 'page',
            `mobile tab ${labels[0]} active`,
          );
          await wait(
            () =>
              (document.querySelector('main')?.innerText || '').trim().length >
              8,
            `mobile tab ${labels[0]} content`,
          );
          if (document.documentElement.scrollWidth > window.innerWidth + 1)
            throw new Error(`iOS tab overflows the viewport: ${labels[0]}`);
        }
        checks.push('mobile-five-tabs-render-without-overflow');
        const created = await invoke('backups_create');
        const listed = await invoke('backups_list');
        if (!created?.id || !listed.some((item) => item.id === created.id))
          throw new Error('iOS local backup was not listed after creation');
        const raw = await invoke('backups_read', { id: created.id });
        JSON.parse(raw);
        if (!raw.includes(id))
          throw new Error('iOS local backup does not contain the saved record');
        checks.push('native-backup-create-list-read');
      }
    }
    const lock = await invoke('sync_acquire');
    await invoke('sync_release', { token: lock });
    checks.push('native-sync-lock');
    await report('passed');
  } catch (error) {
    await report('failed', {
      error: String(error),
      body: document.body.innerText.slice(0, 2500),
    });
  }
})();
