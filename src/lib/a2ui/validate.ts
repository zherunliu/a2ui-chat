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
  const created = new Set<string>();
  const roots = new Set<string>();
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
