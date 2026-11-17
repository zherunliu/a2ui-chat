import { A2uiMessageListSchema } from '@a2ui/web_core/v0_9';
import { messageSurfaceId } from './action';
import { parseA2uiBlock, type A2uiParseResult } from './extract';
import { validateStructure } from './structure';
import { CATALOG_ID } from './constants';

// Each reply owns its processor. Only explicit UI actions can update an existing surface.
export function validateBlock(
  raw: string,
  target?: string,
  previous: unknown[] = [],
): A2uiParseResult {
  const parsed = parseA2uiBlock(raw);
  if (!parsed.messages) return parsed;
  const prior = A2uiMessageListSchema.safeParse(previous);
  if (!prior.success) return { error: 'Invalid A2UI message history.' };
  const created = new Set(
    prior.data.flatMap((message) =>
      'createSurface' in message ? [message.createSurface.surfaceId] : [],
    ),
  );
  const roots = new Set(
    prior.data.flatMap((message) =>
      'updateComponents' in message &&
      message.updateComponents.components.some((component) => component.id === 'root')
        ? [message.updateComponents.surfaceId]
        : [],
    ),
  );
  for (const message of parsed.messages) {
    const update =
      'updateComponents' in message
        ? message.updateComponents
        : 'updateDataModel' in message
          ? message.updateDataModel
          : undefined;
    if (target) {
      if (!update || update.surfaceId !== target)
        return {
          error: `Only updateComponents/updateDataModel for surfaceId ${target} are permitted.`,
        };
    } else if ('createSurface' in message) {
      if (message.createSurface.catalogId !== CATALOG_ID)
        return { error: `catalogId must be ${CATALOG_ID}.` };
      if (created.has(message.createSurface.surfaceId))
        return { error: 'Duplicate createSurface.' };
      created.add(message.createSurface.surfaceId);
    } else {
      if (!update || !created.has(update.surfaceId))
        return {
          error:
            'This is a NEW reply. Start with createSurface for a NEW surfaceId; do not update an earlier reply.',
        };
      if (
        'updateComponents' in message &&
        message.updateComponents.components.some((component) => component.id === 'root')
      )
        roots.add(update.surfaceId);
    }
  }
  if (!target && (!created.size || [...created].some((id) => !roots.has(id))))
    return { error: 'Every new surface needs updateComponents containing id root.' };
  if (!parsed.messages.length) return { error: 'Expected at least one A2UI message.' };
  const error = validateStructure(parsed.messages, previous);
  return error ? { error } : parsed;
}

/** A full action snapshot can retain components detached by earlier updates. */
export function validateSurfaceSnapshot(messages: unknown[], target: string): string | undefined {
  const parsed = A2uiMessageListSchema.safeParse(messages);
  if (!parsed.success) return 'Invalid A2UI snapshot.';
  let created = false;
  for (const message of parsed.data) {
    if (messageSurfaceId(message) !== target || 'deleteSurface' in message)
      return 'Snapshot must contain only the active target surface.';
    if ('createSurface' in message) {
      if (created || message.createSurface.catalogId !== CATALOG_ID)
        return 'Invalid snapshot catalog or duplicate surface.';
      created = true;
    } else if (!created) return 'Snapshot must start with createSurface.';
  }
  if (!created) return 'Snapshot must include createSurface.';
  return validateStructure([], parsed.data);
}
