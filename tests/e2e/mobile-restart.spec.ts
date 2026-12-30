import { test, expect } from '@playwright/test';
import { addEntry, uid } from '../../lib/core';
import { loadPlans, scheduledWorkspace, exported } from './plan-scenarios';
import { TEST_TODAY, expectNoHorizontalOverflow } from './helpers';

test('手机时间轴从已结束记录再做一次，原时段和日程不变，已有计时可并行', async ({
  page,
}, info) => {
  const w = scheduledWorkspace(['晨读'], '00:00', '00:40');
  const source = addEntry(
    w,
    {
      description: '精读笔记',
      categoryId: w.categories[1].id,
      tags: ['练习'],
      planId: w.plans[0].id,
      startedAt: TEST_TODAY + 'T00:00:00.000Z',
      endedAt: TEST_TODAY + 'T00:40:00.000Z',
      timeZone: 'Asia/Shanghai',
    },
    uid(),
  );
  await loadPlans(page, w);
  await page.setViewportSize({ width: 320, height: 740 });
  const timeline = page.locator('.timeline');
  const repeat = timeline.getByRole('button', { name: '再做一次' });
  await expect(repeat).toHaveCount(1);
  await repeat.scrollIntoViewIfNeeded();
  await expectNoHorizontalOverflow(page);
  await expect(page.locator('.gap-list button').first()).toBeVisible();
  await timeline.locator('.timeline-open-entry').click();
  const editor = page.getByRole('dialog');
  await expect(editor.getByLabel('做了什么')).toHaveValue('精读笔记');
  await editor.getByRole('button', { name: '取消', exact: true }).click();
  await repeat.click();
  await expect(timeline.locator('article')).toHaveCount(2);
  await expect(repeat).toHaveCount(1);
  await page.clock.fastForward(6000);
  await repeat.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  await timeline.screenshot({
    path: info.outputPath('mobile-repeat.png'),
    animations: 'disabled',
  });
  await repeat.click();
  await page
    .getByRole('button', { name: '同时计时', exact: true })
    .last()
    .click();
  await expect(timeline.locator('article')).toHaveCount(3);
  await page.setViewportSize({ width: 1280, height: 850 });
  const saved = await exported(page);
  const running = saved.entries.filter((e) => !e.endedAt);
  expect(running).toHaveLength(2);
  expect(new Set(saved.entries.map((e) => e.id)).size).toBe(3);
  expect(saved.entries.find((e) => e.id === source.id)).toEqual(source);
  for (const e of running) {
    expect(e.description).toBe(source.description);
    expect(e.tagIds).toEqual(source.tagIds);
    expect(e.categoryId).toBe(source.categoryId);
    expect(e.planId).toBeNull();
    expect(Date.parse(e.startedAt)).toBeGreaterThanOrEqual(
      Date.parse(TEST_TODAY + 'T02:00Z'),
    );
  }
});
