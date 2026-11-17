import { a2uiActionSchema } from './a2ui-action';
import { z } from 'zod';
import { permissionSchema } from './permission';
import { localReadSchema } from './local-read';

export const sourceSchema = z
  .object({
    url: z
      .string()
      .url()
      .refine((value) => /^https?:\/\//i.test(value)),
    title: z.string().nullish(),
  })
  .passthrough();
export type Source = z.infer<typeof sourceSchema>;

export const serverToolCallSchema = z
  .object({
    index: z.number().int().nonnegative(),
    id: z.string(),
    type: z.string(),
    kind: z.string().optional(),
    action: z
      .object({
        type: z.string(),
        url: z.string().optional(),
        queries: z.array(z.string()).optional(),
      })
      .passthrough(),
    status: z.string().optional(),
    page: sourceSchema.optional(),
    sources: z.array(sourceSchema).optional(),
    signature: z.string().optional(),
    error: z.object({ code: z.string() }).optional(),
  })
  .passthrough();
export const serverToolStepsSchema = z.array(
  z
    .object({
      index: z.number().int().nonnegative(),
      reasoning_content: z.string().optional(),
      calls: z.array(serverToolCallSchema),
    })
    .passthrough(),
);
export type ServerToolSteps = z.infer<typeof serverToolStepsSchema>;

export const modelMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(250000),
  server_tool_calls: serverToolStepsSchema.optional(),
});
export const chatRequestSchema = z
  .object({
    messages: z.array(modelMessageSchema).min(1).max(100),
    action: a2uiActionSchema.optional(),
    surfaceId: z.string().min(1).max(200).optional(),
    surface: z.array(z.unknown()).max(500).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.action && value.action.surfaceId !== value.surfaceId)
      ctx.addIssue({ code: 'custom', message: 'Action surface does not match the snapshot.' });
    if (value.messages.at(-1)?.role !== 'user')
      ctx.addIssue({ code: 'custom', message: 'Last message must be from the user.' });
    if (
      Boolean(value.surfaceId) !== Boolean(value.surface) ||
      Boolean(value.action) !== Boolean(value.surface)
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Surface ID and snapshot must be supplied together.',
      });
  });
export type ChatRequest = z.infer<typeof chatRequestSchema>;

export const chatEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('permission'), request: permissionSchema }),
  z.object({ type: z.literal('permission_end'), id: z.string().uuid() }),
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('ui'), messages: z.array(z.unknown()) }),
  z.object({ type: z.literal('progress'), message: z.string() }),
  z.object({ type: z.literal('notice'), message: z.string() }),
  z.object({ type: z.literal('error'), message: z.string() }),
  z.object({
    type: z.literal('web'),
    sources: z.array(sourceSchema),
    steps: serverToolStepsSchema,
  }),
  z.object({ type: z.literal('local_read'), result: localReadSchema }),
  z.object({ type: z.literal('done') }),
]);
export type ChatEvent = z.infer<typeof chatEventSchema>;
export const configSchema = z.object({
  model: z.string(),
  configured: z.boolean(),
  webSupported: z.boolean(),
});
