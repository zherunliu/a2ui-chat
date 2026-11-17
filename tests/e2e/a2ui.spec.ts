import { test, expect } from '@playwright/test';
import { formExample } from '../../src/lib/examples';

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
