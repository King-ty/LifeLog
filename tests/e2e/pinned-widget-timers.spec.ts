import { expect, test } from '@playwright/test';
import { addEntry, createWorkspace, uid } from '../../lib/core';
import { expectNoHorizontalOverflow, TEST_TODAY } from './helpers';
import { exported, loadPlans, home } from './plan-scenarios';

test('本机置顶保留跨设备目标，重开、导出和取消不改动计时正文', async ({
  page,
}, info) => {
  const workspace = createWorkspace();
  for (const [description, start] of [
    ['合成阅读', '00:58'],
    ['合成散步', '01:18'],
  ]) {
    const entry = addEntry(
      workspace,
      {
        description,
        startedAt: TEST_TODAY + 'T' + start + ':00Z',
        endedAt: null,
        timeZone: 'UTC',
      },
      uid(),
    );
    entry.extensions = { deviceName: '合成平板' };
  }
  await loadPlans(page, workspace);
  const card = page.locator('.timer-card');
  const pin = card.getByRole('button', { name: /在小组件置顶.*合成阅读/ });
  const unpin = card.getByRole('button', { name: /取消小组件置顶.*合成阅读/ });
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.click();
  await expect(unpin).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(unpin).toHaveAttribute('aria-pressed', 'true');
  await expect(
    card.getByRole('button', { name: /在小组件置顶.*合成散步/ }),
  ).toHaveAttribute('aria-pressed', 'false');
  await page.setViewportSize({ width: 320, height: 690 });
  await expectNoHorizontalOverflow(page);
  for (const item of await card
    .locator('.parallel-elapsed, .timer-parallel-row strong')
    .all()) {
    expect(await item.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  }
  await card.screenshot({ path: info.outputPath('pinned-timer.png') });
  await page.setViewportSize({ width: 1216, height: 850 });
  const backup = await exported(page);
  expect(JSON.stringify(backup)).not.toContain('pinnedTimers');
  expect(backup.entries.sort((a, b) => a.id.localeCompare(b.id))).toEqual(
    workspace.entries.sort((a, b) => a.id.localeCompare(b.id)),
  );
  await home(page);
  await unpin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
});
