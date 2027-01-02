import React from 'react';
import { writeCredential } from '../../lib/github-credential';
import { createRoot } from 'react-dom/client';
import TimeFlowApp from '../../components/timeflow-app';
import { LanguageProvider } from '../../components/i18n-provider';
import {
  readState,
  transact,
  initialState,
  mutateWorkspace,
  backup,
  restoreBackupState,
  listLocalBackups,
  readLocalBackup,
} from '../../lib/browser-store';
import { mixedWorkspace } from '../fixtures/mixed-workspace.mjs';
import { getPlatform } from '../../lib/platform';
import { workspaceFingerprint, loadReport } from '../../lib/core';
import { updateEntryProgram } from '../../lib/entry-commands';
import { run } from '../../lib/operation';
import { initializeApplication } from '../../lib/application';
import { loadCore } from '../../lib/platform/load-core';
import { buildSearchIndex, searchWorkspace } from '../../lib/workspace-search';
import { expandedPlans } from '../../lib/recurrence';
import '../../app/globals.css';
await initializeApplication(await loadCore(), 'wasm');
const platform = getPlatform();
platform.fetch = async (url, options) => {
  const helper = (
    window as Window & {
      syntheticGit?: (url: string, init?: RequestInit) => Response;
    }
  ).syntheticGit;
  if (helper) return helper(url, options);
  throw Error('Synthetic QA: network disabled');
};
const metrics: Record<string, number[]> = {
  reads: [],
  transactions: [],
  callbacks: [],
  renders: [],
};
const track = (key: string, value: number) => {
  metrics[key].push(value);
  // The instrumentation must not itself look like an application memory leak.
  if (metrics[key].length > 1000) metrics[key].shift();
};
const originalRead = platform.workspace.read.bind(platform.workspace),
  originalTransact = platform.workspace.transact.bind(platform.workspace);
platform.workspace.read = async () => {
  const t = performance.now();
  try {
    return await originalRead();
  } finally {
    track('reads', performance.now() - t);
  }
};
platform.workspace.transact = async (fn, opts) => {
  const t = performance.now();
  try {
    return await originalTransact(async (s) => {
      const c = performance.now();
      try {
        return await fn(s);
      } finally {
        track('callbacks', performance.now() - c);
      }
    }, opts);
  } finally {
    track('transactions', performance.now() - t);
  }
};
const box = document.getElementById('qa')!;
const out = document.createElement('pre');
out.style.cssText = 'max-height:160px;overflow:auto;white-space:pre-wrap';
const write = (s: unknown) => (out.textContent = JSON.stringify(s, null, 2));
const button = (label: string, fn: () => Promise<void>) => {
  const b = document.createElement('button');
  b.textContent = label;
  b.style.cssText = 'margin:4px;border:1px solid gray;padding:4px';
  b.onclick = async () => {
    b.disabled = true;
    try {
      await fn();
    } catch (e) {
      write({ error: String(e) });
    } finally {
      b.disabled = false;
    }
  };
  box.appendChild(b);
};
const seed = async (count: number) => {
  await transact((s) =>
    Object.assign(s, {
      ...initialState(),
      workspace: mixedWorkspace(count),
      autoSync: false,
      deviceId: 'bench-device-0001',
    }),
  );
  write({ seeded: count + 1 });
  location.reload();
};
button('Seed 10000 synthetic records', () => seed(10000));
button('Seed 50000 synthetic records', () => seed(50000));
button('Measure storage and recovery', async () => {
  for (const key of Object.keys(metrics)) metrics[key] = [];
  await readState();
  const samples: Record<string, number[]> = {};
  const measure = async (name: string, fn: () => Promise<unknown>) => {
    const t = performance.now();
    const v = await fn();
    (samples[name] ??= []).push(performance.now() - t);
    return v;
  };
  for (let i = 0; i < 5; i++) {
    await measure('read', readState);
    await measure('save', () =>
      mutateWorkspace((w) =>
        run(
          updateEntryProgram(w, w.entries[1].id, {
            description: 'QA saved ' + i,
          }),
        ),
      ),
    );
  }
  const before = await readState(),
    raw = backup(before),
    fingerprint = workspaceFingerprint(before.workspace);
  await measure('backup', () => platform.workspace.backups.create());
  await mutateWorkspace((w) =>
    run(
      updateEntryProgram(w, w.entries[1].id, {
        description: 'QA before restore',
      }),
    ),
  );
  await measure('restore', () =>
    transact((s) => restoreBackupState(s, raw), { forceBackup: true }),
  );
  const restored = await readState();
  const items = await listLocalBackups();
  const protection = JSON.parse(await readLocalBackup(items[0].id));
  write({
    samplesMs: samples,
    restoredEqual: workspaceFingerprint(restored.workspace) === fingerprint,
    protectionFound:
      protection.workspace.entries[1].description === 'QA before restore',
    entries: restored.workspace.entries.length,
    metrics,
    source: 'real Chrome IndexedDB; synthetic only',
  });
});
button('Measure app load', async () => {
  sessionStorage.setItem('load-start', String(Date.now()));
  location.reload();
});
let stopSoak = false;
let soakRunning = false;
const soakKey = 'timeflow-synthetic-soak-v1';
button('Start 2-hour stability run', async () => {
  if (soakRunning) return;
  const initial = await readState();
  if (initial.workspace.manifest.workspaceId !== 'bench-workspace-0001')
    throw Error('Seed synthetic records before running stability checks');
  const entryId = initial.workspace.entries[1].id;
  const count = initial.workspace.entries.length;
  const began = Date.now();
  const deadline = began + 2 * 60 * 60 * 1000;
  const result = {
    startedAt: new Date(began).toISOString(),
    updatedAt: '',
    elapsedMinutes: 0,
    cycles: 0,
    entries: count,
    status: 'running',
    failures: [] as string[],
    saveMs: [] as number[],
    readMs: [] as number[],
    heapMiB: [] as { minute: number; used: number }[],
    latestBackupVerified: false,
    reportChecks: 0,
    searchChecks: 0,
    calendarChecks: 0,
    longTasks: 0,
    longestTaskMs: 0,
    source: 'real browser IndexedDB; synthetic data; network disabled',
  };
  const observer = PerformanceObserver.supportedEntryTypes.includes('longtask')
    ? new PerformanceObserver((list) => {
        for (const item of list.getEntries()) {
          result.longTasks++;
          result.longestTaskMs = Math.max(result.longestTaskMs, item.duration);
        }
      })
    : null;
  observer?.observe({ type: 'longtask', buffered: false });
  const publish = () => {
    result.updatedAt = new Date().toISOString();
    result.elapsedMinutes = +(Date.now() - began).toFixed(0) / 60000;
    localStorage.setItem(soakKey, JSON.stringify(result));
    write(result);
  };
  const measure = async <T,>(times: number[], fn: () => Promise<T>) => {
    const start = performance.now();
    const value = await fn();
    times.push(+(performance.now() - start).toFixed(1));
    return value;
  };
  stopSoak = false;
  soakRunning = true;
  try {
    publish();
    while (Date.now() < deadline && !stopSoak) {
      const description = `Synthetic stability cycle ${result.cycles + 1}`;
      const saved = await measure(result.saveMs, () =>
        mutateWorkspace((w) => {
          if (
            w.manifest.workspaceId !== 'bench-workspace-0001' ||
            w.entries.length !== count
          )
            throw Error('Synthetic workspace changed; stability run stopped');
          return run(updateEntryProgram(w, entryId, { description }));
        }),
      );
      const read = await measure(result.readMs, readState);
      if (
        workspaceFingerprint(saved.workspace) !==
        workspaceFingerprint(read.workspace)
      )
        throw Error('Saved workspace differs from the subsequent read');
      if (
        read.workspace.entries.find((entry) => entry.id === entryId)
          ?.description !== description
      )
        throw Error('Latest record edit was not persisted');
      result.cycles++;
      if (result.cycles % 6 === 1) {
        const monthly = await loadReport(
          read.workspace,
          '2026-08-01',
          '2026-08-31',
          'Asia/Shanghai',
        );
        if (!Number.isFinite(monthly.totalMs) || monthly.totalMs <= 0)
          throw Error('Monthly report returned an invalid total');
        result.reportChecks++;
        const hits = searchWorkspace(
          buildSearchIndex(read.workspace),
          description,
        );
        if (!hits.items.some((hit) => hit.id === entryId))
          throw Error('Latest record edit did not appear in search');
        result.searchChecks++;
        expandedPlans(
          read.workspace,
          '2026-08-01',
          '2026-08-31',
          'Asia/Shanghai',
        );
        result.calendarChecks++;
        const memory = (
          performance as Performance & { memory?: { usedJSHeapSize: number } }
        ).memory;
        if (memory)
          result.heapMiB.push({
            minute: +result.elapsedMinutes.toFixed(1),
            used: +(memory.usedJSHeapSize / 2 ** 20).toFixed(1),
          });
      }
      if (result.cycles % 60 === 1) {
        await platform.workspace.backups.create();
        const backups = await listLocalBackups();
        const newest = JSON.parse(await readLocalBackup(backups[0].id));
        if (
          workspaceFingerprint(newest.workspace) !==
          workspaceFingerprint(read.workspace)
        )
          throw Error(
            'The newest manual backup does not match the current workspace',
          );
        result.latestBackupVerified = true;
      }
      publish();
      await new Promise((resolve) => setTimeout(resolve, 10000));
    }
    result.status = stopSoak ? 'stopped' : 'passed';
  } catch (error) {
    result.status = 'failed';
    result.failures.push(String(error));
  } finally {
    observer?.disconnect();
    soakRunning = false;
    publish();
  }
});
button('Stop stability run', async () => {
  stopSoak = true;
});
button('Show saved stability result', async () => {
  write(JSON.parse(localStorage.getItem(soakKey) || 'null'));
});
button('Show navigation measurements', async () => {
  write({ navigationMs, renders: metrics.renders });
});
const navigationMs: Record<string, number[]> = {};
document.addEventListener(
  'click',
  (event) => {
    const target = (event.target as Element).closest('button');
    if (
      !target ||
      !target.closest(
        '[aria-label="工作区导航"], [aria-label="Workspace navigation"]',
      )
    )
      return;
    const label = target.textContent?.trim() || '';
    const began = performance.now();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const samples = (navigationMs[label] ??= []);
        samples.push(performance.now() - began);
        if (samples.length > 100) samples.shift();
      }),
    );
  },
  true,
);
box.appendChild(out);
const started = Number(sessionStorage.getItem('load-start') || 0);
const t = performance.now();
createRoot(document.getElementById('root')!).render(
  <LanguageProvider>
    <React.Profiler
      id="app"
      onRender={(_id, _phase, duration) => track('renders', duration)}
    >
      <TimeFlowApp />
    </React.Profiler>
  </LanguageProvider>,
);
const obs = new MutationObserver(() => {
  if (
    document.querySelector('textarea[aria-label]') ||
    document.querySelector('.timer-card')
  ) {
    write({
      renderAfterModuleMs: +(performance.now() - t).toFixed(1),
      reloadToRenderMs: started ? Date.now() - started : null,
    });
    sessionStorage.removeItem('load-start');
    obs.disconnect();
  }
});
obs.observe(document.getElementById('root')!, {
  childList: true,
  subtree: true,
});

// Keep recent history and all references identical across sizes. Only older
// entry bodies vary. This control is only bundled in the synthetic QA build.
Object.assign(window, {
  async seedHistory(count: number, connected = false) {
    const workspace = mixedWorkspace(1000);
    const key = 'github:example/synthetic:main';
    // A confirmed join has already normalized the feature list. Count
    // only the timer change, not a one-off manifest reorder.
    if (connected) workspace.manifest.requiredFeatures.sort();
    workspace.entries.pop();
    for (let i = 1000; i < count; i++) {
      const sample = workspace.entries[i % 1000];
      const end = Date.UTC(2022, 0, 1) - i * 3600000;
      workspace.entries.push({
        ...sample,
        id: 'history-' + i,
        startedAt: new Date(end - 900000).toISOString(),
        endedAt: new Date(end).toISOString(),
      });
    }
    await transact((s) =>
      Object.assign(s, {
        ...initialState(),
        workspace,
        autoSync: connected,
        deviceId: 'bench-device-0001',
        ...(connected
          ? {
              remote: {
                provider: 'github',
                owner: 'example',
                repo: 'synthetic',
                branch: 'main',
              },
              linkedWorkspaceId: workspace.manifest.workspaceId,
              linkedRemoteKey: key,
              approvedTarget: { key, visibility: 'private' },
              baseline: structuredClone(workspace),
              baselineLocations: {},
              baselineHead: 'fixture0',
              lastSyncedAt: new Date(Date.now() - 60000).toISOString(),
            }
          : {}),
      }),
    );
    if (connected)
      writeCredential({
        key,
        token: 'synthetic',
        remembered: true,
      });
  },
  async verifyHistory(count: number, expected = 23, head?: string) {
    const { workspace, baseline, baselineHead, flight } = await readState();
    if (
      head &&
      (flight ||
        baselineHead !== head ||
        !baseline ||
        workspaceFingerprint(workspace) !== workspaceFingerprint(baseline))
    )
      throw Error('Unconfirmed local state');
    const added = workspace.entries.filter((e) => e.source === 'timer');
    if (
      workspace.entries.length !== count + added.length ||
      added.length !== expected ||
      new Set(workspace.entries.map((e) => e.id)).size !==
        workspace.entries.length ||
      added.some(
        (e) =>
          !e.endedAt ||
          e.deletedAt ||
          Date.parse(e.endedAt) <= Date.parse(e.startedAt),
      )
    )
      throw Error('Restart mismatch');
    return { entries: workspace.entries.length, stopped: added.length };
  },
});
