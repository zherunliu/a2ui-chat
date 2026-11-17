import { test, expect } from '@playwright/test';
import { permissionRequest, terminalPermissionRequest } from '../../shared/permission';

// Mock only the model/permission transport; render the real A2UI catalog and actions.
test.beforeEach(async ({ page }, info) => {
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { model: 'deepseek-flash', configured: true, webSupported: true } }),
  );
  await page.addInitScript(
    (permission) => {
      const original = window.fetch.bind(window);
      let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
      const emit = (event: unknown) =>
        stream?.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
      window.fetch = async (input, init) => {
        if (input === '/api/chat') {
          localStorage.setItem('test-request', String(init?.body));
          return new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                stream = controller;
                emit({ type: 'permission', request: permission });
                init?.signal?.addEventListener(
                  'abort',
                  () => {
                    controller.error(new DOMException('Aborted', 'AbortError'));
                    stream = undefined;
                  },
                  { once: true },
                );
              },
            }),
            { headers: { 'Content-Type': 'application/x-ndjson' } },
          );
        }
        if (typeof input === 'string' && input.startsWith('/api/permissions/')) {
          const { approved, scope } = JSON.parse(String(init?.body));
          localStorage.setItem(
            'test-decision',
            JSON.stringify(scope === 'task' ? { approved, scope } : { approved }),
          );
          emit({ type: 'permission_end', id: permission.id });
          emit({
            type: 'local_read',
            result: {
              id: 'read',
              url: permission.url,
              status: approved ? 'success' : 'error',
              ...(approved
                ? { text: '{"pending":7}', truncated: false }
                : { error: '用户拒绝了本次读取。' }),
            },
          });
          emit({
            type: 'text',
            text: approved ? '本机返回 7 项待处理。' : '已拒绝读取，未访问目标。',
          });
          emit({ type: 'done' });
          stream?.close();
          stream = undefined;
          return new Response(null, { status: 204 });
        }
        return original(input, init);
      };
    },
    info.title.includes('terminal permission')
      ? terminalPermissionRequest(
          'b73ca15c-4f4a-4224-b6a1-afda38159f36',
          "node -e 'console.log(2 + 3)'",
          '/project',
        )
      : permissionRequest(
          'b73ca15c-4f4a-4224-b6a1-afda38159f36',
          info.title.includes('browser permission')
            ? 'http://localhost:4399'
            : 'http://localhost:4399/status',
          info.title.includes('browser permission') ? 'browser' : 'http',
        ),
  );
});

async function ask(
  page: import('@playwright/test').Page,
  expected = 'http://localhost:4399/status',
) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: '公网', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '本机', exact: true })).toHaveCount(0);
  await page
    .getByRole('textbox', { name: '消息', exact: true })
    .fill('读取 http://localhost:4399/status');
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page.getByRole('dialog')).toContainText(expected);
}

test('tools are automatic; A2UI approval resumes the request and is not restored from history', async ({
  page,
}) => {
  await ask(page);
  await expect(page.getByRole('dialog')).toContainText('读取内容会发送给 DeepSeek');
  await expect(page.getByText('本机返回 7 项待处理。', { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'outputs/permission-mobile.png' });
  await page.getByRole('button', { name: '允许本次读取', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('本机返回 7 项待处理。', { exact: true })).toBeVisible();
  const body = await page.evaluate(() => JSON.parse(localStorage.getItem('test-request')!));
  expect(body).not.toHaveProperty('webEnabled');
  expect(body).not.toHaveProperty('localEnabled');
  await page.getByText('本机读取 · 1').click();
  await expect(
    page.getByRole('link', { name: 'http://localhost:4399/status', exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('本机读取 · 1')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const choice of ['拒绝', 'Escape']) {
  test(`${choice} rejects the pending read`, async ({ page }) => {
    await ask(page);
    await expect(page.getByRole('button', { name: '拒绝', exact: true })).toBeVisible();
    if (choice === 'Escape') await page.keyboard.press('Escape');
    else await page.getByRole('button', { name: '拒绝', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('已拒绝读取，未访问目标。', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('test-decision')!))).toEqual({
      approved: false,
    });
  });
}

test('reload cancels permission waiting without persisting approval', async ({ page }) => {
  await ask(page);
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('test-decision'))).toBeNull();
});

test('browser permission displays origin scope through A2UI without adding tool switches', async ({
  page,
}) => {
  await ask(page, 'http://localhost:4399');
  await expect(page.getByRole('dialog')).toContainText('浏览器读取权限');
  await expect(page.getByRole('dialog')).toContainText('同源资源');
  await expect(page.getByRole('dialog')).toContainText('其他来源会另行询问');
  await expect(page.getByRole('dialog')).toContainText('不继承你的登录');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'outputs/browser-permission-mobile.png' });
  await page.getByRole('button', { name: '允许本次读取', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('本机返回 7 项待处理。', { exact: true })).toBeVisible();
});

test('terminal permission is in the lower right and leaves the conversation interactive', async ({
  page,
}) => {
  await ask(page, "node -e 'console.log(2 + 3)'");
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('终端执行权限');
  await expect(dialog).toContainText('/project');
  await expect(dialog).toContainText('沙箱禁止联网');
  await expect(page.locator('[data-slot="dialog-overlay"]')).toHaveCount(0);
  const bounds = await dialog.boundingBox();
  const viewport = page.viewportSize()!;
  expect(bounds!.x).toBeGreaterThan(viewport.width / 2);
  expect(Math.abs(bounds!.y + bounds!.height - (viewport.height - 16))).toBeLessThan(2);
  await page.mouse.click(40, 100);
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: 'outputs/terminal-permission-desktop.png' });
  await page.getByRole('button', { name: '允许执行一次', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('terminal permission can authorize the current task explicitly', async ({ page }) => {
  await ask(page, "node -e 'console.log(2 + 3)'");
  await expect(page.getByRole('dialog')).toContainText('停止或任务结束后失效');
  await page.getByRole('button', { name: '允许本轮任务', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('test-decision')!))).toEqual({
    approved: true,
    scope: 'task',
  });
});
