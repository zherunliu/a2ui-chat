import { z } from 'zod';

// Adapted from .ref/yukino-dev-agent/lib/ai/a2ui/prompt.ts.
export const a2uiActionSchema = z.object({
  name: z.string().min(1).max(200),
  surfaceId: z.string().min(1).max(200),
  sourceComponentId: z.string().min(1).max(200).optional(),
  context: z.record(z.unknown()).optional(),
});
export type A2uiActionPayload = z.infer<typeof a2uiActionSchema>;

export function buildA2uiActionPrompt(
  action: A2uiActionPayload,
  surfaceMessages: unknown[],
): string {
  return `The user triggered this action:

${JSON.stringify(action)}

Current A2UI messages of surface "${action.surfaceId}" (its full state):

${JSON.stringify(surfaceMessages)}

Return ONLY the A2UI block that updates surface "${action.surfaceId}" in place.`;
}
