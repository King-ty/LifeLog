import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { FakeRemote } from './fake-remote';
import {
  addManualEntry,
  button,
  openApp,
  pickOption,
  TEST_TODAY,
  waitForMidMinute,
} from './helpers';

function todayAt(hhmm: string) {
  return `${TEST_TODAY}T${hhmm}`;
}

async function nav(page: Page, label: string | RegExp) {
  await page
    .locator('.sidebar-nav')
    .getByRole('button', { name: label })
    .click();
}

test.describe('随手记与全局搜索', () => {
  test('随手记：新增、编辑、搜索、删除，未保存时刷新有离开提醒且切页保留草稿', async ({
    page,
  }) => {
    await openApp(page);
    await nav(page, '每日随手记');
    const compose = page.getByLabel('随手记内容');
    await compose.fill('第一条灵感');
    await button(page, '保存一条').click();
    await expect(page.getByText('第一条灵感')).toBeVisible();

    await page
      .getByRole('button', { name: '编辑', exact: true })
      .first()
      .click();
    const editBox = page.getByRole('textbox').filter({ hasText: '第一条灵感' });
    await editBox.fill('第一条灵感（改）');
    await button(page, '保存修改').click();
    await expect(page.getByText('第一条灵感（改）').first()).toBeVisible();

    await page.getByPlaceholder('搜索文字内容').fill('灵感（改）');
    await expect(page.getByText('第一条灵感（改）').first()).toBeVisible();
    await page.getByPlaceholder('搜索文字内容').fill('不存在的关键词');
    await expect(page.getByText('第一条灵感（改）')).toHaveCount(0);
    await page.getByPlaceholder('搜索文字内容').fill('');

    // Unsaved draft survives in-app navigation and triggers beforeunload on reload.
    await compose.fill('还没保存的草稿');
    await nav(page, '今天');
    await nav(page, '每日随手记');
    await expect(page.getByLabel('随手记内容')).toHaveValue('还没保存的草稿');
    // A full-history destination must keep the hidden editor mounted too.
    await nav(page, '今天');
    await nav(page, '时间分析');
    await expect(
      page.getByRole('tab', { name: '今天', exact: true }),
    ).toBeVisible();
    await nav(page, '每日随手记');
    await expect(compose).toHaveValue('还没保存的草稿');
    let beforeUnload = 0;
    page.on('dialog', (dialog) => {
      if (dialog.type() === 'beforeunload') beforeUnload++;
      void dialog.dismiss();
    });
    await page.reload({ waitUntil: 'commit', timeout: 3000 }).catch(() => {});
    expect(beforeUnload).toBeGreaterThan(0);
    await expect(page.getByLabel('随手记内容')).toHaveValue('还没保存的草稿');

    await page.getByLabel('随手记内容').fill('');
    await page.getByRole('button', { name: '删除随手记' }).first().click();
    await expect(page.getByText('第一条灵感（改）')).toHaveCount(0);
  });

  test('全局搜索跨类型查找并按类型筛选，点击结果打开对应内容', async ({
    page,
  }) => {
    await openApp(page);
    await addManualEntry(page, {
      text: '量子计算阅读',
      start: '2026-09-18T09:00',
      end: '2026-09-18T09:30',
    });
    await nav(page, '每日随手记');
    await page.getByLabel('随手记内容').fill('量子计算笔记');
    await button(page, '保存一条').click();
    await expect(page.getByText('量子计算笔记')).toBeVisible();

    await nav(page, '全局搜索');
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder('输入关键词、分类或标签…').fill('量子计算');
    const results = dialog.locator('.workspace-search-result');
    await expect(results).toHaveCount(2);

    await dialog.getByRole('combobox').selectOption({ label: '时间记录' });
    await expect(results).toHaveCount(1);
    await results.first().click();
    await expect(page.getByRole('dialog').getByLabel('做了什么')).toHaveValue(
      '量子计算阅读',
    );
  });
});

test.describe('分析与回顾', () => {
  test('时间分析：周期与七种图表切换、点色块查看记录、导出分析', async ({
    page,
  }) => {
    await openApp(page);
    await addManualEntry(page, {
      text: '分析用记录',
      start: todayAt('01:00'),
      end: todayAt('02:00'),
    });
    await nav(page, '时间分析');
    await page.getByRole('tab', { name: '今天', exact: true }).click();
    await expect(
      page.getByText('1 小时', { exact: true }).first(),
    ).toBeVisible();

    // Toolbar pickers must size to their labels instead of truncating to "所有..."
    // (WKWebView otherwise clamps the flex value slot below the text's width).
    for (const name of ['分析分类', '分析标签']) {
      const trigger = page.getByRole('combobox', { name, exact: true });
      await expect
        .poll(() =>
          trigger.evaluate((el) => {
            const text = el.querySelector('.picker-option-text');
            if (!text) return false;
            const probe = text.cloneNode(true) as HTMLElement;
            probe.style.cssText =
              'position:absolute;visibility:hidden;width:max-content;max-width:none;overflow:visible;white-space:nowrap;';
            text.parentElement!.appendChild(probe);
            const natural = probe.getBoundingClientRect().width;
            probe.remove();
            return text.getBoundingClientRect().width >= natural - 1;
          }),
        )
        .toBe(true);
    }

    const chartTabs = page.getByRole('group', { name: '统计图表' });
    for (const tab of [
      '分类分布',
      '周期对比',
      '时钟图',
      '折线图',
      '时间分布图',
      '年度回顾',
      '每日投入',
    ]) {
      const tabButton = chartTabs.getByRole('button', {
        name: tab,
        exact: true,
      });
      await tabButton.click();
      await expect(tabButton).toHaveAttribute('aria-pressed', 'true');
    }

    await page
      .getByRole('button', { name: /查看记录/ })
      .first()
      .click();
    await expect(
      page.locator('.insight-entry', { hasText: '分析用记录' }).first(),
    ).toBeVisible();

    await nav(page, '时间分析');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      button(page, '导出分析').click(),
    ]);
    const analysis = JSON.parse(
      await readFile(await download.path(), 'utf8'),
    ) as { definitionVersion: number; entries?: unknown };
    expect(analysis.definitionVersion).toBe(1);
    expect(analysis.entries).toBeUndefined();
  });

  test('计划复盘导出与每日回顾展示时间线、往年今日与随手记', async ({
    page,
  }) => {
    await openApp(page);
    await nav(page, '日历');
    await button(page, '新建日程').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('做什么').fill('复盘用日程');
    const day = todayAt('09:00').split('T')[0];
    await dialog.getByLabel('开始时间：日期').fill(day);
    await dialog.getByLabel('开始时间：时间').fill('09:00');
    await dialog.getByRole('button', { name: '30 分钟', exact: true }).click();
    await dialog.getByRole('button', { name: '保存日程' }).click();
    await expect(dialog).toBeHidden();

    await nav(page, '今天');
    await addManualEntry(page, {
      text: '回顾用记录',
      start: todayAt('01:00'),
      end: todayAt('01:30'),
    });
    await nav(page, '每日随手记');
    await page.getByLabel('随手记内容').fill('今天的总结随手记');
    await button(page, '保存一条').click();
    await expect(page.getByText('今天的总结随手记')).toBeVisible();

    await nav(page, '计划复盘');
    await expect(page.getByText('复盘用日程').first()).toBeVisible();
    const [reviewCsv] = await Promise.all([
      page.waitForEvent('download'),
      button(page, '导出复盘').click(),
    ]);
    expect(await readFile(await reviewCsv.path(), 'utf8')).toContain(
      '复盘用日程',
    );

    await nav(page, '每日回顾');
    await expect(
      page.getByRole('heading', { name: '实际时间线' }),
    ).toBeVisible();
    await expect(page.getByText('回顾用记录').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: '往年今日' })).toBeVisible();
    await expect(page.getByText('今天的总结随手记').first()).toBeVisible();
  });
});

test.describe('分类标签、提醒与设置', () => {
  test('分类与标签：新建标签、归档与恢复分类、点分类查看记录', async ({
    page,
  }) => {
    await openApp(page);
    await button(page, '补记').first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('做了什么').fill('分类统计用');
    await dialog.getByLabel('开始时间', { exact: true }).fill(todayAt('03:00'));
    await dialog.getByLabel('结束时间', { exact: true }).fill(todayAt('03:20'));
    await dialog.getByRole('button', { name: '工作', exact: true }).click();
    await dialog.getByRole('button', { name: '保存记录' }).click();
    await expect(dialog).toBeHidden();

    await nav(page, '分类与标签');
    await page.getByPlaceholder('新标签名称').fill('深度学习');
    await button(page, '添加标签').click();
    await expect(
      page.getByText('#深度学习').or(page.getByText('深度学习')).first(),
    ).toBeVisible();

    const restCard = page.locator('.category-title-link', { hasText: '休息' });
    await expect(restCard).toBeVisible();
    const restPanel = page
      .locator('article, .panel, .category-card')
      .filter({ has: restCard })
      .first();
    await restPanel.getByRole('button', { name: '归档', exact: true }).click();
    await expect(restPanel.getByText('已归档')).toBeVisible();
    await restPanel.getByRole('button', { name: '恢复', exact: true }).click();
    await expect(restPanel.getByText('已归档')).toHaveCount(0);

    const workPanel = page
      .locator('article, .panel, .category-card')
      .filter({
        has: page.locator('.category-title-link', { hasText: '工作' }),
      })
      .first();
    await workPanel.getByRole('button', { name: '查看记录' }).click();
    await expect(page.getByRole('row', { name: /分类统计用/ })).toBeVisible();
  });

  test('提醒中心：到期提醒可稍后提醒或标为已处理，设置页可打开', async ({
    page,
  }) => {
    await openApp(page);
    await nav(page, /^待办/);
    await button(page, '新建待办').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('待办名称').fill('到期提醒测试');
    const past = new Date(await page.evaluate(() => Date.now() - 5 * 60000));
    const local = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(past);
    const [remindDate, remindTime] = local.split(' ');
    await dialog.getByRole('combobox', { name: '待办提醒' }).click();
    await page.getByRole('option', { name: '自选提醒时间' }).click();
    await dialog.getByLabel('提醒时间：日期').fill(remindDate);
    await dialog.getByLabel('提醒时间：时间').fill(remindTime);
    await dialog.getByRole('button', { name: '保存待办' }).click();
    await expect(dialog).toBeHidden();

    await page
      .locator('.top-actions')
      .getByRole('button', { name: /提醒/ })
      .click();
    const center = page.getByRole('dialog');
    await expect(center.getByText('到期提醒测试')).toBeVisible();
    await center.getByRole('button', { name: '10 分钟后' }).click();
    await expect(center.getByText('到期提醒测试')).toHaveCount(0);
    await center.getByRole('tab', { name: /即将提醒/ }).click();
    await expect(center.getByText('到期提醒测试')).toBeVisible();

    await center
      .getByRole('button', { name: '提醒设置' })
      .or(center.locator('button:has(svg.lucide-sliders-horizontal)'))
      .first()
      .click();
    await expect(center.getByText(/通知/).first()).toBeVisible();
    // The notification toggle must not share its accessible name with the
    // dialog's own Close button (screen readers and automation cannot tell
    // two "关闭" buttons apart).
    await expect(
      center.getByRole('button', { name: '开启通知' }),
    ).toBeVisible();
    await expect(
      center.getByRole('button', { name: '关闭', exact: true }),
    ).toHaveCount(1);
  });

  test('设置：设备名称写入计时、固定时区、本机备份恢复、示例数据隔离', async ({
    page,
  }) => {
    await openApp(page);
    await nav(page, '数据与设置');
    await page.getByLabel(/设备名称/).fill('测试Mac');
    await button(page, '保存设备名称').click();
    await expect(page.locator('.notice-floating')).toContainText(
      '设备名称已保存',
    );

    await pickOption(page, '时区模式', '固定时区');
    await page.getByLabel('IANA 时区名称').fill('UTC');
    await button(page, '保存时区').click();
    await expect(page.locator('.notice-floating')).toContainText(
      '固定时区已更新',
    );
    await pickOption(page, '时区模式', '自动跟随当前设备');

    await nav(page, '今天');
    await waitForMidMinute(page);
    await page.getByLabel('正在做什么').fill('设备名称计时');
    await button(page, '开始计时').click();
    await button(page, '结束计时').click();
    const shortStop = page.getByRole('alertdialog');
    await shortStop.getByRole('button', { name: '保留实际时长' }).click();
    await expect(shortStop).toBeHidden();
    await addManualEntry(page, {
      text: '备份前的记录',
      start: todayAt('04:00'),
      end: todayAt('04:30'),
    });
    await nav(page, '数据与设置');
    const [backupJson] = await Promise.all([
      page.waitForEvent('download'),
      button(page, '完整 JSON 备份').click(),
    ]);
    const exported = JSON.parse(
      await readFile(await backupJson.path(), 'utf8'),
    ) as {
      workspace: {
        entries: {
          description: string;
          extensions?: { deviceName?: string };
        }[];
      };
    };
    expect(
      exported.workspace.entries.find((e) => e.description === '设备名称计时')
        ?.extensions?.deviceName,
    ).toBe('测试Mac');

    await button(page, '立即创建备份').click();
    const restoreButton = page
      .getByRole('button', { name: /^恢复 .+ 的备份$/ })
      .first();
    await expect(restoreButton).toBeVisible();
    await nav(page, '今天');
    await addManualEntry(page, {
      text: '备份后的记录',
      start: todayAt('05:00'),
      end: todayAt('05:30'),
    });
    await nav(page, '数据与设置');
    await page
      .getByRole('button', { name: /^恢复 .+ 的备份$/ })
      .first()
      .click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button').last().click();
    await expect(confirm).toBeHidden();
    await nav(page, '所有记录');
    await expect(page.getByRole('row', { name: /备份前的记录/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /备份后的记录/ })).toHaveCount(
      0,
    );

    await button(page, '体验示例数据').click();
    await expect(page.getByText('正在体验独立示例')).toBeVisible();
    await button(page, '返回我的数据').first().click();
    await nav(page, '所有记录');
    await expect(page.getByRole('row', { name: /备份前的记录/ })).toBeVisible();
  });

  test('设置：记住令牌后刷新可复用，清除令牌后需重新填写', async ({
    browser,
  }) => {
    const remote = new FakeRemote();
    const context = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      serviceWorkers: 'block',
    });
    await remote.install(context);
    const page = await context.newPage();
    try {
      await openApp(page);
      await nav(page, '数据与设置');
      await page.getByLabel('仓库所有者').fill(remote.owner);
      await page.getByLabel('仓库名称').fill(remote.repo);
      await page.getByLabel('分支').fill(remote.branch);
      await page.getByLabel(/访问令牌/).fill(remote.token);
      await page.getByRole('checkbox', { name: /记住此设备的令牌/ }).check();
      await button(page, '保存连接').click();
      await expect(page.locator('.notice-floating')).toContainText(
        '连接已保存',
      );

      await page.reload();
      await nav(page, '数据与设置');
      await expect(page.getByText(/留空会复用/)).toBeVisible();
      await button(page, '清除已保存的令牌').click();
      await expect(page.getByText(/未找到此仓库的本机令牌/)).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('设置（移动端）：历史备份列表默认 5 份、可展开全部，且不锁内层滚动', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page);
    await page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('button', { name: '更多' })
      .click();
    await page.getByRole('button', { name: /同步与数据/ }).click();
    for (let i = 0; i < 6; i++) {
      await button(page, '立即创建备份').click();
      await page.clock.fastForward(1_000);
    }
    const restores = page.getByRole('button', { name: /^恢复 .+ 的备份$/ });
    await expect(restores).toHaveCount(5);
    const list = restores.first().locator('xpath=..').locator('xpath=..');
    await expect
      .poll(() =>
        list.evaluate((el) => ({
          overflowY: getComputedStyle(el).overflowY,
          scrolls: el.scrollHeight > el.clientHeight + 1,
        })),
      )
      .toEqual({ overflowY: 'visible', scrolls: false });

    await button(page, '查看全部 6 份备份').click();
    await expect(restores).toHaveCount(6);
    await button(page, '收起').click();
    await expect(restores).toHaveCount(5);
  });
});
