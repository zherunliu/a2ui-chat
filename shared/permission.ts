import { z } from 'zod';
import { CATALOG_ID } from '../src/lib/a2ui/constants';

export const permissionSchema = z.object({
  id: z.string().uuid(),
  mode: z.enum(['http', 'browser']).default('http'),
  url: z.string().url().optional(),
  surfaceId: z.string(),
  messages: z.array(z.unknown()),
});
export type PermissionRequest = z.infer<typeof permissionSchema>;

// Created by the server, never by the model. This surface has a separate action handler.
export function permissionRequest(
  id: string,
  url: string,
  mode: 'http' | 'browser' = 'http',
): PermissionRequest {
  const surfaceId = `permission-${id}`;
  return {
    id,
    mode,
    url,
    surfaceId,
    messages: [
      { version: 'v0.9', createSurface: { surfaceId, catalogId: CATALOG_ID } },
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId,
          components: [
            { id: 'root', component: 'Column', children: ['method', 'url', 'notice', 'actions'] },
            {
              id: 'method',
              component: 'Text',
              variant: 'caption',
              text:
                mode === 'browser'
                  ? 'GET / HEAD · 当前轮次内，此网站及同源资源'
                  : 'GET · 仅限当前这轮请求及此准确地址',
            },
            { id: 'url', component: 'Text', variant: 'h5', text: url },
            {
              id: 'notice',
              component: 'Text',
              text:
                mode === 'browser'
                  ? '浏览器将执行网页脚本，读取页面及同源接口；其他来源会另行询问。不继承你的登录，不提交表单。读取内容会发送给 DeepSeek 并保存在对话中；请只允许可信网站。'
                  : '读取内容会发送给 DeepSeek，并保存在浏览器对话中。不携带登录信息；请确认此接口不会修改数据。',
            },
            { id: 'actions', component: 'Row', children: ['deny', 'allow'] },
            {
              id: 'deny',
              component: 'Button',
              child: 'deny-label',
              action: { event: { name: 'deny' } },
            },
            { id: 'deny-label', component: 'Text', text: '拒绝' },
            {
              id: 'allow',
              component: 'Button',
              variant: 'primary',
              child: 'allow-label',
              action: { event: { name: 'allow' } },
            },
            { id: 'allow-label', component: 'Text', text: '允许本次读取' },
          ],
        },
      },
    ],
  };
}
