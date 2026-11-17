import { A2uiMessageListSchema, type A2uiMessage } from '@a2ui/web_core/v0_9';

export function messageSurfaceId(message: A2uiMessage): string {
  if ('createSurface' in message) return message.createSurface.surfaceId;
  if ('updateComponents' in message) return message.updateComponents.surfaceId;
  if ('updateDataModel' in message) return message.updateDataModel.surfaceId;
  return message.deleteSurface.surfaceId;
}

/** Keep action snapshots scoped to the selected surface, as in the reference action pipeline. */
export function surfaceMessages(messages: unknown[], surfaceId: string): A2uiMessage[] {
  return A2uiMessageListSchema.parse(messages).filter((m) => messageSurfaceId(m) === surfaceId);
}

export function replaceSurfaceMessages(
  messages: unknown[],
  surfaceId: string,
  replacement: unknown[],
): unknown[] {
  const parsed = A2uiMessageListSchema.parse(messages);
  const index = parsed.findIndex((m) => messageSurfaceId(m) === surfaceId);
  const remaining = parsed.filter((m) => messageSurfaceId(m) !== surfaceId);
  remaining.splice(
    index < 0 ? remaining.length : index,
    0,
    ...A2uiMessageListSchema.parse(replacement),
  );
  return remaining;
}
