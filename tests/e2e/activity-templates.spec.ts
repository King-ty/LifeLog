import { test, expect } from '@playwright/test';
import {
  button,
  openApp,
  pickOption,
  expectNoHorizontalOverflow,
  TEST_TODAY,
} from './helpers';
import { loadPlans, scheduledWorkspace, exported } from './plan-scenarios';
import { addEntry, uid } from '../../lib/core';
import { addProject } from '../../lib/projects';

test('在小屏新建和编辑模板、置顶与绑定，重开后一键开始，删除模板不动计时', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await button(page, '管理活动模板').click();
  const dialog = page.getByRole('dialog');
  await button(page, '新建模板').click();
  await dialog.getByLabel('模板名称').fill('晨读');
  await dialog.getByLabel('计时描述').fill('读书');
  await dialog.getByLabel('标签', { exact: true }).fill('英文，阅读');
  await pickOption(page, '分类', '学习');
  await dialog.getByLabel('在本机置顶').check();
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('create-template.png'),
  });
  await button(page, '保存模板').click();
  await expect(button(page, '取消置顶晨读')).toBeVisible();
  await button(page, '编辑模板').click();
  await dialog.getByLabel('模板名称').fill('读原著');
  await button(page, '保存模板').click();
  await button(page, '绑定小组件').click();
  await expect(button(page, '取消绑定')).toBeVisible();
  await page.reload();
  await expect(page.locator('.activity-pick')).toContainText('读原著');
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await button(page, '管理活动模板').click();
  await expect(button(page, '取消绑定')).toBeVisible();
  await expect(button(page, '取消置顶读原著')).toBeVisible();
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('manage-compact.png'),
  });
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await page.locator('.activity-pick').click();
  await expect(page.getByLabel('正在做什么', { exact: true })).toHaveValue(
    '读书',
  );
  await expect(page.getByRole('combobox', { name: '计时分类' })).toContainText(
    '学习',
  );
  await expectNoHorizontalOverflow(page);
  await button(page, '管理活动模板').click();
  await button(page, '删除模板').click();
  await button(page, '确认删除').click();
  await expect(button(page, '新建模板')).toBeVisible();
  await expect(button(page, '编辑模板')).toHaveCount(0);
  await page.reload();
  await expect(button(page, '结束计时')).toBeVisible();
  await expect(button(page, '管理活动模板')).toBeVisible();
  await expect(page.locator('.activity-pick')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 850 });
  const saved = await exported(page);
  expect(saved.templates).toHaveLength(1);
  expect(saved.templates[0].deletedAt).toBeTruthy();
  expect(saved.entries[0].description).toBe('读书');
  expect(saved.entries[0].tagIds).toHaveLength(2);
  expect(saved.entries[0].endedAt).toBeNull();
});

test('从已结束的时间轴保存模板，复用描述与标签，保留具体日程原关联', async ({
  page,
}) => {
  const w = scheduledWorkspace(['早课'], '00:00', '00:40');
  const entry = addEntry(
    w,
    {
      startedAt: TEST_TODAY + 'T00:01:00Z',
      endedAt: TEST_TODAY + 'T00:44:00Z',
      description: '听课',
      timeZone: 'Asia/Shanghai',
      categoryId: w.categories[1].id,
      planId: w.plans[0].id,
      tags: ['练习'],
    },
    uid(),
  );
  await loadPlans(page, w);
  await page
    .locator('.timeline-row')
    .filter({ hasText: '听课' })
    .getByRole('button', { name: '保存为模板' })
    .click();
  await expect(page.getByLabel('模板名称')).toHaveValue('听课');
  await button(page, '保存模板').click();
  await page.locator('.activity-pick').click();
  await expect(button(page, '结束计时')).toBeVisible();
  const saved = await exported(page);
  const active = saved.entries.find((e) => e.endedAt === null)!;
  expect(active.id).not.toBe(entry.id);
  expect(active.startedAt).not.toBe(entry.startedAt);
  expect(active.description).toBe(entry.description);
  expect(active.tagIds).toEqual(entry.tagIds);
  expect(active.planId).toBeNull();
  expect(saved.entries.find((e) => e.id === entry.id)?.planId).toBe(
    entry.planId,
  );
  expect(saved.templates[0]).not.toHaveProperty('planId');
});

test('同名活动分项目推荐，隐藏后本机重开保留，固定一项不会影响另一项', async ({
  page,
}, info) => {
  const w = scheduledWorkspace([]);
  const d = uid();
  for (const name of ['课程甲', '课程乙']) {
    const project = addProject(w, { name }, d);
    for (let i = 0; i < 3; i++)
      addEntry(
        w,
        {
          startedAt: '2026-09-1' + (2 + i) + 'T06:00:00Z',
          endedAt: '2026-09-1' + (2 + i) + 'T06:30:00Z',
          description: '读原著',
          categoryId: w.categories[1].id,
          projectId: project.id,
          timeZone: 'Asia/Shanghai',
        },
        d,
      );
  }
  await loadPlans(page, w);
  const picks = page.locator('.activity-pick');
  await expect(picks).toHaveCount(2);
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('suggestions.png'),
  });
  await button(page, '管理活动模板').click();
  await page
    .locator('.template-row')
    .filter({ hasText: '课程乙' })
    .getByRole('button', { name: '不再推荐' })
    .click();
  await expect(button(page, '恢复已隐藏推荐')).toBeVisible();
  await page.reload();
  await expect(picks).toHaveCount(1);
  await expect(picks).toContainText('课程甲');
  await button(page, '管理活动模板').click();
  await button(page, '固定为模板').click();
  await expect(page.getByLabel('在本机置顶')).toBeChecked();
  await button(page, '保存模板').click();
  await expect(button(page, '取消置顶读原著')).toBeVisible();
  await button(page, '恢复已隐藏推荐').click();
  await expect(page.locator('.template-row')).toHaveCount(2);
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('template-list.png'),
  });
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '关闭', exact: true })
    .click();
  await picks.filter({ hasText: '课程乙' }).click();
  await expect(button(page, '结束计时')).toBeVisible();
  const saved = await exported(page);
  expect(saved.templates).toHaveLength(1);
  expect(saved.templates[0].projectId).toBe(
    w.projects.find((p) => p.name === '课程甲')!.id,
  );
  expect(saved.entries.find((e) => !e.endedAt)!.projectId).toBe(
    w.projects.find((p) => p.name === '课程乙')!.id,
  );
});
