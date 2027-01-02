// Run outside the test suite. The fixture, provider and ZIP producer live
// in Node, outside the measured Chromium renderer. No external requests.
import './test-core.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { promisify } from 'node:util';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { addEntry } from '../lib/core.ts';
import { initialState } from '../lib/local-state.ts';
import { writeArchive } from '../lib/archive-backup.ts';
import { config, server } from '../tests/fixtures/github-server.mjs';

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
    import { transact,readRecordingView } from './lib/browser-store.ts';
    import { syncGithub } from './tests/fixtures/approved-sync.mjs';
    import { previewArchive } from './lib/bulk-restore.ts';
    import { applyRestore } from './lib/restore-workspace.ts';
    import { writeArchive } from './lib/archive-backup.ts';
    import { database } from './lib/platform/web-store.ts';
    import { request } from './lib/platform/web-entries.ts';
    import { entryPath } from './lib/entry-path.ts';
    globalThis.fetch = async (url, {method,body,cache}={})=>{
      const r=await globalThis.provider(String(url),{method,body,cache});
      return new Response(r.body,{status:r.status,headers:r.headers});
    };
    let review;
    const metrics = {pageBytes:0,pageRecords:0};
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(value,key){
      if(key?.[0]==='transfer-v1'){
        metrics.pageBytes=Math.max(metrics.pageBytes,new TextEncoder().encode(value).length);
        metrics.pageRecords=Math.max(metrics.pageRecords,JSON.parse(value).length);
      }
      return add.apply(this,arguments);
    };
    const view = (s)=>({total:s.workspace.entryWindow?.total,visible:s.workspace.entries.length});
    globalThis.probe = {
      init:remote=>transact(s=>{s.remote=remote}).then(()=>true),
      async sync() {
        let early=false;
        const s=await syncGithub('synthetic',{onDownload:p=>{if(p.ready && p.downloaded<p.total)early=true}});
        return {...view(s),early,...metrics};
      },
      async preview(){
        review=await previewArchive(document.querySelector('input').files[0]);
        return {counts:review.counts,total:review.paged?.count,...metrics};
      },
      async restore(){
        let bytes=0;
        const result=await applyRestore(review,(state,streams)=>writeArchive(state,new WritableStream({write(data){bytes+=data.length}}),undefined,streams));
        review=undefined;
        return {...view(result),bytes,...metrics};
      },
      async verify({count,now,restored}){
        const db=await database();
        const s=await readRecordingView(true);
        const tx=db.transaction(['entries','state']);
        const rows=tx.objectStore('entries');
        const temporary=await request(tx.objectStore('state').count(IDBKeyRange.bound(['transfer-v1'],['transfer-v1',[]])));
        let i=0,after;
        while(true){
          const page=await request(rows.getAll(after?IDBKeyRange.lowerBound(after,true):undefined,300));
          if(!page.length)break;
          for(const {entry:e,day} of page){
            const time=now-(count-i)*2880000;
            if(e.id!=='sample-'+String(i).padStart(8,'0')||day!==entryPath(e)||
               e.startedAt!==new Date(time).toISOString()||
               e.endedAt!==(i===count-1?null:new Date(time+600000).toISOString())||
               Boolean(e.deletedAt)!==(i===7)||
               e.description!==(i===23&&restored?'revised':'synthetic '+i))throw Error('record '+i);
            after=e.id;i++;
          }
        }
        return {...view(s),records:i,temporary};
      }
    };
  `,
  },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  write: false,
});
const executablePath = process.env.CHROME_PATH || undefined;
const heapLimit = Number(process.env.LIFELOG_TEST_HEAP_MIB || 0);
assert.ok(Number.isSafeInteger(heapLimit) && heapLimit >= 0);
const run = promisify(execFile);
const mb = (n) => Math.ceil(n / 1048576);
async function check(count) {
  assert.ok(Number.isSafeInteger(count) && count >= 1000);
  const now = Date.now();
  const state = initialState();
  const e = addEntry(
    state.workspace,
    {
      startedAt: '2020-01-01T00:00Z',
      endedAt: '2020-01-01T01:00Z',
      description: 'example',
      timeZone: 'UTC',
    },
    'fixture',
  );
  state.workspace.entries = Array.from({ length: count }, (_, i) => {
    const time = now - (count - i) * 2880000;
    return {
      ...e,
      id: 'sample-' + String(i).padStart(8, '0'),
      description: 'synthetic ' + i,
      startedAt: new Date(time).toISOString(),
      endedAt: i === count - 1 ? null : new Date(time + 600000).toISOString(),
      deletedAt: i === 7 ? new Date(now).toISOString() : null,
    };
  });
  const saved = globalThis.fetch;
  const api = server(state.workspace);
  const mock = globalThis.fetch;
  globalThis.fetch = saved;
  state.workspace.entries[23].description = 'revised';
  const dir = await mkdtemp(join(tmpdir(), 'lifelog-synthetic-'));
  let browser;
  try {
    const file = join(dir, 'source.zip');
    await writeArchive(state, Writable.toWeb(createWriteStream(file)));
    state.workspace.entries = [];
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: heapLimit ? ['--js-flags=--max-old-space-size=' + heapLimit] : [],
    });
    const page = await browser.newPage();
    await page.route('**/*', (r) =>
      r.request().url() === 'http://127.0.0.1/'
        ? r.fulfill({ contentType: 'text/html', body: '<input type=file>' })
        : r.abort(),
    );
    await page.exposeFunction('provider', async (url, init) => {
      const response = await mock(url, init);
      return {
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: await response.text(),
      };
    });
    const cdp = await page.context().newCDPSession(page);
    const inspector = await browser.newBrowserCDPSession();
    async function open() {
      await page.goto('http://127.0.0.1/');
      await page.addScriptTag({ content: outputFiles[0].text });
    }
    await open();
    await page.evaluate((remote) => globalThis.probe.init(remote), config);
    async function measure(stage) {
      const start = performance.now();
      let heap = 0,
        rss = 0,
        active = false,
        external = 0;
      async function sample() {
        if (active) return;
        active = true;
        try {
          const { usedSize, embedderHeapUsedSize, backingStorageSize } =
            await cdp.send('Runtime.getHeapUsage');
          heap = Math.max(heap, usedSize);
          external = Math.max(
            external,
            (embedderHeapUsedSize || 0) + (backingStorageSize || 0),
          );
          if (process.platform !== 'win32') {
            const { processInfo } = await inspector.send(
              'SystemInfo.getProcessInfo',
            );
            const ids = processInfo
              .filter((p) => p.type === 'renderer')
              .map((p) => p.id);
            if (ids.length) {
              const { stdout } = await run('ps', [
                '-o',
                'rss=',
                '-p',
                ids.join(','),
              ]);
              rss = Math.max(
                rss,
                ...stdout
                  .trim()
                  .split(/\s+/)
                  .map((n) => Number(n) * 1024),
              );
            }
          }
        } finally {
          active = false;
        }
      }
      await sample();
      const timer = setInterval(() => sample().catch(() => {}), 250);
      try {
        const result = await page.evaluate(
          (stage) => globalThis.probe[stage](),
          stage,
        );
        await sample();
        const ms = Math.round(performance.now() - start);
        clearInterval(timer);
        await cdp.send('HeapProfiler.collectGarbage');
        const kept = await cdp.send('Runtime.getHeapUsage');
        console.log(
          JSON.stringify({
            count,
            stage,
            ms,
            heapLimit,
            heapMiB: mb(heap),
            retainedMiB: mb(kept.usedSize),
            externalMiB: mb(external),
            rendererMiB: rss ? mb(rss) : null,
            ...result,
          }),
        );
        assert.equal(result.total, count);
        assert.ok(result.pageBytes > 0 && result.pageBytes <= 524288);
        return result;
      } finally {
        clearInterval(timer);
      }
    }
    async function verify(restored) {
      await open();
      const result = await page.evaluate(
        (args) => globalThis.probe.verify(args),
        { count, now, restored },
      );
      assert.equal(result.records, count);
      assert.equal(result.temporary, 0);
      console.log(
        JSON.stringify({
          count,
          stage: restored ? 'reopened restore' : 'reopened sync',
          ...result,
        }),
      );
    }
    const sync = await measure('sync');
    assert.ok(sync.visible < count);
    if (count >= 10000) assert.ok(sync.early);
    assert.equal(api.publications, 0);
    await verify(false);
    await page.locator('input').setInputFiles(file);
    assert.deepEqual((await measure('preview')).counts, {
      added: 0,
      removed: 0,
      changed: 1,
    });
    assert.ok((await measure('restore')).bytes > 0);
    await verify(true);
  } finally {
    await browser?.close();
    await rm(dir, { recursive: true, force: true });
  }
}
const sizes = process.argv.slice(2).map(Number);
for (const size of sizes.length ? sizes : [10000, 100000, 330000])
  await check(size);
