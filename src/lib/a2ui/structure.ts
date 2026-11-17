import { A2uiMessageListSchema } from '@a2ui/web_core/v0_9';
import Ajv2020 from 'ajv/dist/2020.js';
import catalog from './catalog.json';
import common from './common_types.json';

const ajv = new Ajv2020({ strict: false, validateFormats: false });
ajv.addSchema(common);
ajv.addSchema(catalog, 'https://a2ui.org/specification/v0_9/catalog.json');
const schemas = catalog.components as Record<string, unknown>;
const validators = new Map(
  Object.keys(schemas).map((name) => [
    name,
    ajv.compile<Json>({ $ref: `${catalog.$id}#/components/${name}` }),
  ]),
);
interface Json {
  id: string;
  component: string;
  [key: string]: unknown;
}
interface Schema {
  $ref?: string;
  type?: string;
  allOf?: Schema[];
  properties?: Record<string, Schema>;
  items?: Schema;
}
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Follow only schema-declared component references; text/data strings are not references.
function references(schema: Schema, value: unknown, property?: string): string[] {
  if (value == null) return [];
  // The shadcn extension schemas encode these ComponentId fields as plain strings.
  if (schema.type === 'string' && (property === 'child' || property === 'trigger'))
    return typeof value === 'string' ? [value] : [];
  if (schema.$ref?.endsWith('/ComponentId')) return typeof value === 'string' ? [value] : [];
  if (schema.$ref?.endsWith('/ChildList'))
    return (Array.isArray(value) ? value : isObject(value) ? [value.componentId] : []).filter(
      (item): item is string => typeof item === 'string',
    );
  const refs: string[] = [];
  for (const part of schema.allOf ?? []) refs.push(...references(part, value, property));
  for (const [key, part] of Object.entries(schema.properties ?? {}))
    if (key !== 'id' && isObject(value)) refs.push(...references(part, value[key], key));
  if (schema.items && Array.isArray(value))
    for (const item of value) refs.push(...references(schema.items, item));
  return refs.filter(Boolean);
}

export function validateStructure(
  messages: unknown[],
  previous: unknown[] = [],
): string | undefined {
  const surfaces = new Map<string, Map<string, Json>>();
  const parsed = A2uiMessageListSchema.safeParse([...previous, ...messages]);
  if (!parsed.success) return 'Invalid A2UI message history.';
  for (const message of parsed.data) {
    if ('createSurface' in message) surfaces.set(message.createSurface.surfaceId, new Map());
    if ('deleteSurface' in message) surfaces.delete(message.deleteSurface.surfaceId);
    const update = 'updateComponents' in message ? message.updateComponents : undefined;
    if (!update) continue;
    const components = surfaces.get(update.surfaceId) ?? new Map<string, Json>();
    surfaces.set(update.surfaceId, components);
    for (const raw of update.components) {
      const component: Record<string, unknown> = raw;
      if (typeof component.component !== 'string') return 'Component name must be a string.';
      const validate = validators.get(component.component);
      if (!validate) return `Unknown component ${component.component}.`;
      if (!validate(component))
        return `${component.id} (${component.component}): ${validate.errors
          ?.map(
            (issue) =>
              `${issue.instancePath || '/'} ${issue.message} ${JSON.stringify(issue.params)}`,
          )
          .join('; ')}.`;
      components.set(component.id, component);
    }
  }
  for (const [surfaceId, components] of surfaces) {
    const visited = new Set<string>();
    const active = new Set<string>();
    const visit = (id: string): string | undefined => {
      if (active.has(id)) return `Component cycle at ${id}.`;
      if (visited.has(id)) return;
      const component = components.get(id);
      if (!component) return `Missing referenced component ${id}.`;
      visited.add(id);
      active.add(id);
      for (const child of references(schemas[component.component] as Schema, component)) {
        const error = visit(child);
        if (error) return error;
      }
      active.delete(id);
    };
    const error = visit('root');
    if (error) return error;
    // In updates, previously detached nodes may be retained. Newly supplied nodes must be reachable.
    const supplied = parsed.data
      .slice(previous.length)
      .flatMap((message) =>
        'updateComponents' in message && message.updateComponents.surfaceId === surfaceId
          ? message.updateComponents.components
          : [],
      );
    const orphan = supplied.find((c) => components.has(c.id) && !visited.has(c.id));
    if (orphan)
      return `Component ${orphan.id} is not reachable from root. Attach new content to its parent's child/children references.`;
  }
}
