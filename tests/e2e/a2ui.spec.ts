import { test, expect } from '@playwright/test';
import { formExample, weatherExample } from '../../src/lib/examples';

test('model-generated weather card refreshes in place without adding chat messages', async ({
  page,
}) => {
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { model: 'test', configured: true, webSupported: true } }),
  );
  let chatCalls = 0;
  let weatherCalls = 0;
  await page.route('**/api/chat', (route) => {
    chatCalls++;
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        [
          { type: 'text', text: '请选择要查询的城市。' },
          { type: 'ui', messages: weatherExample() },
          { type: 'done' },
        ]
          .map((event) => JSON.stringify(event))
          .join('\n') + '\n',
    });
  });
  await page.route('**/api/ui-actions', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      name: 'lookup_weather',
      surfaceId: 'example-weather',
      context: { cityId: 'shenzhen' },
    });
    if (++weatherCalls === 1) {
      return route.fulfill({ status: 502, json: { error: '暂时无法获取天气，请重试。' } });
    }
    return route.fulfill({
      json: {
        version: 'v0.9',
        updateDataModel: {
          surfaceId: 'example-weather',
          path: '/weatherResult',
          value: '深圳 · 气温 24.5 °C',
        },
      },
    });
  });
  await page.goto('/');
  await page.getByRole('textbox', { name: '消息', exact: true }).fill('生成一个天气查询卡片');
  await page.getByRole('button', { name: '发送消息' }).click();
  const surface = page.getByRole('group', { name: '交互界面' });
  await surface.getByRole('combobox').click();
  await page.getByRole('option', { name: '深圳' }).click();
  const query = surface.getByRole('button', { name: '查询天气' });
  const messages = page.locator('.messages > article');
  await query.click();
  await page.getByRole('alert').filter({ hasText: '暂时无法获取天气，请重试。' }).waitFor();
  await expect(messages).toHaveCount(2);
  await query.click();
  await expect(surface.getByText('深圳 · 气温 24.5 °C')).toBeVisible();
  await expect(messages).toHaveCount(2);
  expect(weatherCalls).toBe(2);
  expect(chatCalls).toBe(1);
  await page.getByRole('textbox', { name: '消息', exact: true }).fill('未提交草稿');
  const recorded = JSON.parse((await page.locator('.source-details pre').textContent()) ?? '[]');
  expect(recorded.slice(-2)).toMatchObject([
    { updateDataModel: { path: '/', value: { cityId: 'shenzhen', weatherResult: '' } } },
    { updateDataModel: { path: '/weatherResult', value: '深圳 · 气温 24.5 °C' } },
  ]);
  await page.reload();
  await expect(surface.getByRole('combobox').locator('[data-slot=select-value]')).toHaveText(
    '深圳',
  );
  await expect(surface.getByText('深圳 · 气温 24.5 °C')).toBeVisible();
  await expect(messages).toHaveCount(2);
});

test('form edits survive in-place updates and reload, with current values sent to the model', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { model: 'test', configured: true, webSupported: true } }),
  );
  let actionBody: Record<string, unknown> | undefined;
  await page.route('**/api/chat', async (route) => {
    const body = route.request().postDataJSON();
    const action = Boolean(body.surfaceId);
    if (action) actionBody = body;
    const events = [
      { type: 'text', text: action ? '已生成建议。' : '请填写。' },
      {
        type: 'ui',
        messages: action
          ? [
              {
                version: 'v0.9',
                updateDataModel: { surfaceId: 'example-form', path: '/status', value: 'Ready' },
              },
            ]
          : formExample(),
      },
      { type: 'done' },
    ];
    await route.fulfill({
      contentType: 'application/x-ndjson',
      body: events.map((event) => JSON.stringify(event)).join('\n') + '\n',
    });
  });
  await page.goto('/');
  await page.getByRole('textbox', { name: '消息', exact: true }).fill('生成表单');
  await page.getByRole('button', { name: '发送消息' }).click();
  await page.getByLabel('学习主题', { exact: true }).fill('TLS');
  await page.getByLabel('可用时间（分钟）').fill('45');
  await page.getByRole('button', { name: '生成学习计划', exact: true }).click();
  await expect(page.getByText('已生成建议。', { exact: true })).toBeVisible();
  expect(actionBody?.surfaceId).toBe('example-form');
  const surface = actionBody?.surface as { updateDataModel?: { value: unknown } }[];
  expect(surface.at(-1)?.updateDataModel?.value).toEqual({ topic: 'TLS', minutes: '45' });
  await expect
    .poll(async () => page.evaluate(() => localStorage.getItem('a2ui-chat:sessions:v1')))
    .toContain('TLS');
  await page.reload();
  await expect(page.getByLabel('学习主题', { exact: true })).toHaveValue('TLS');
  await expect(page.getByLabel('可用时间（分钟）')).toHaveValue('45');
  expect(errors).toEqual([]);
});

test('list and table previews render on mobile and list actions resolve relative bindings', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: '组件', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '列表', exact: true }).click();
  await expect(dialog.getByText('HTTP 缓存', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '展开说明', exact: true }).first().click();
  await expect(dialog.getByRole('status')).toContainText('HTTP 缓存');
  await dialog.getByRole('button', { name: '表格', exact: true }).click();
  await expect(dialog.getByRole('table')).toContainText('TLS 握手');
  await page.screenshot({ path: 'outputs/a2ui-table-mobile.png' });
});

test('multiple web tool results accumulate sources and survive reload', async ({ page }) => {
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { model: 'test', configured: true, webSupported: true } }),
  );
  await page.route('**/api/chat', (route) =>
    route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        [
          {
            type: 'web',
            sources: [{ url: 'https://example.com/', title: 'First source' }],
            steps: [],
          },
          {
            type: 'web',
            sources: [{ url: 'https://nodejs.org/', title: 'Second source' }],
            steps: [],
          },
          { type: 'web', sources: [], steps: [] },
          { type: 'text', text: 'Both sources retained.' },
          { type: 'done' },
        ]
          .map((e) => JSON.stringify(e))
          .join('\n') + '\n',
    }),
  );
  await page.goto('/');
  await page.getByRole('textbox', { name: '消息', exact: true }).fill('Search two sources');
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page.getByText('网页来源 · 2')).toBeVisible();
  await page.reload();
  await page.getByText('网页来源 · 2').click();
  await expect(page.getByRole('link', { name: 'First source', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Second source', exact: true })).toBeVisible();
});

test('surface-specific actions preserve sibling forms and invalid dates do not crash', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { model: 'test', configured: true, webSupported: true } }),
  );
  const sibling = JSON.parse(
    JSON.stringify(formExample()).replaceAll('example-form', 'sibling-form'),
  );
  const original = formExample();
  const dateMessages = [
    {
      version: 'v0.9',
      createSurface: { surfaceId: 'date', catalogId: 'urn:a2ui-chat:shadcn:v0.9' },
    },
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId: 'date',
        components: [
          {
            id: 'root',
            component: 'DateTimeInput',
            label: '日期',
            enableDate: true,
            enableTime: false,
            value: { path: '/date' },
          },
        ],
      },
    },
    {
      version: 'v0.9',
      updateDataModel: { surfaceId: 'date', path: '/', value: { date: '2026-99-99' } },
    },
  ];
  await page.route('**/api/chat', (route) => {
    const request = route.request().postDataJSON();
    if (request.action) {
      expect(request.action.surfaceId).toBe('example-form');
      expect(JSON.stringify(request.surface)).not.toContain('sibling-form');
      expect(JSON.stringify(request.surface)).not.toContain('"surfaceId":"date"');
    }
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        [
          {
            type: 'ui',
            messages: request.action
              ? [
                  {
                    version: 'v0.9',
                    updateDataModel: {
                      surfaceId: 'example-form',
                      path: '/topic',
                      value: 'Updated',
                    },
                  },
                ]
              : [...original, ...sibling, ...dateMessages],
          },
          { type: 'done' },
        ]
          .map((e) => JSON.stringify(e))
          .join('\n') + '\n',
    });
  });
  await page.goto('/');
  await expect(page).toHaveTitle('对话');
  await expect(page.getByText('见形', { exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: '消息', exact: true }).fill('Show two forms');
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page.getByLabel('学习主题', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('button', { name: '日期', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '生成学习计划', exact: true }).first().click();
  await expect(page.getByLabel('学习主题', { exact: true }).first()).toHaveValue('Updated');
  await expect(page.getByLabel('学习主题', { exact: true }).nth(1)).toHaveValue('HTTP 缓存');
  await page.reload();
  await expect(page.getByLabel('学习主题', { exact: true })).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('unreadable history is backed up and the repaired session survives reload', async ({
  page,
}) => {
  const key = 'a2ui-chat:sessions:v1';
  await page.addInitScript((key) => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem(key, 'broken-json');
      sessionStorage.setItem('seeded', '1');
    }
  }, key);
  await page.goto('/');
  await expect(page.getByText('部分历史记录无法读取，原始数据已保留。')).toBeVisible();
  const stored = await page.evaluate(
    (key) => ({
      repaired: localStorage.getItem(key)!,
      backups: Object.keys(localStorage)
        .filter((k) => k.startsWith(key + ':backup:'))
        .map((k) => localStorage.getItem(k)),
    }),
    key,
  );
  expect(stored.backups).toEqual(['broken-json']);
  await page.reload();
  await expect(page.getByRole('textbox', { name: '消息', exact: true })).toBeVisible();
  await expect(page.getByText('部分历史记录无法读取，原始数据已保留。')).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(stored.repaired);
});

import complexUi from '../fixtures/complex-a2ui.json' with { type: 'json' };
test('complex dashboard renders all chart variants and accordion children across multiple UI blocks', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { model: 'test', configured: true, webSupported: true } }),
  );
  await page.route('**/api/chat', (route) =>
    route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        [
          { type: 'ui', messages: complexUi },
          { type: 'ui', messages: formExample() },
          { type: 'done' },
        ]
          .map((e) => JSON.stringify(e))
          .join('\n') + '\n',
    }),
  );
  await page.goto('/');
  await page
    .getByRole('textbox', { name: '消息', exact: true })
    .fill('mock 一些复杂数据，给我呈现你所有可以呈现的图表和组件等等');
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page.getByText('月活跃用户', { exact: true })).toBeVisible();
  await expect(page.getByLabel('学习主题', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '图表', exact: true }).click();
  await expect(page.locator('[data-slot="chart"]')).toHaveCount(4);
  await page.getByRole('tab', { name: '展示', exact: true }).click();
  await page.getByRole('button', { name: '什么是 A2UI？', exact: true }).click();
  await expect(
    page.getByText('A2UI 是一种让智能体动态构建 UI 的协议。', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByText('月活跃用户', { exact: true })).toBeVisible();
  await expect(page.getByLabel('学习主题', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Base UI orientation styles keep narrow-screen tabs horizontal and sliders visible', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { model: 'test', configured: true, webSupported: true } }),
  );
  await page.route('**/api/chat', (route) =>
    route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        [{ type: 'ui', messages: complexUi }, { type: 'done' }]
          .map((e) => JSON.stringify(e))
          .join('\n') + '\n',
    }),
  );
  await page.goto('/');
  await page.getByRole('textbox', { name: '消息', exact: true }).fill('组件布局核对');
  await page.getByRole('button', { name: '发送消息' }).click();
  const tabs = page.locator('[data-slot="tabs"]');
  await expect(tabs).toBeVisible();
  await expect(tabs).toHaveCSS('flex-direction', 'column');
  const tabList = page.getByRole('tablist');
  await expect(tabList).toHaveCSS('height', '36px');
  const bounds = await tabList.boundingBox();
  expect(bounds!.width).toBeGreaterThan(150);
  await page.getByRole('tab', { name: '表单', exact: true }).click();
  const track = page.locator('[data-slot="slider-track"]');
  await expect(track).toBeVisible();
  const size = await track.boundingBox();
  expect(size!.width).toBeGreaterThan(200);
  expect(size!.height).toBeGreaterThan(0);
  const rows = await page
    .locator('a2ui-react-row > div')
    .evaluateAll((elements) => elements.map((e) => getComputedStyle(e).flexWrap));
  expect(rows.every((wrap) => wrap === 'wrap')).toBe(true);
  const overflow = await page
    .locator('.surface')
    .evaluateAll((elements) =>
      elements.map((e) => ({ client: e.clientWidth, scroll: e.scrollWidth })),
    );
  expect(overflow.every(({ client, scroll }) => scroll <= client + 1)).toBe(true);
  await page.screenshot({ path: 'outputs/a2ui-layout-mobile-fixed.png' });
});
