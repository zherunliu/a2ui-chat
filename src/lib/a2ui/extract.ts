import { A2uiMessageListSchema, type A2uiMessageList } from '@a2ui/web_core/v0_9';

import { A2UI_CLOSE_TAG, A2UI_OPEN_TAG } from './constants';

export interface A2uiParseResult {
  messages?: A2uiMessageList;
  error?: string;
}

export interface A2uiExtractResult extends A2uiParseResult {
  cleanText: string;
}

export function validateA2uiMessages(messages: unknown[]): A2uiParseResult {
  const result = A2uiMessageListSchema.safeParse(messages);
  if (!result.success) {
    return {
      error: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    };
  }
  return { messages: result.data };
}

export function parseA2uiBlock(raw: string): A2uiParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim());
  } catch (e) {
    return {
      error: `invalid JSON: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
  return validateA2uiMessages(Array.isArray(parsed) ? parsed : [parsed]);
}

export function extractA2ui(text: string): A2uiExtractResult {
  const filter = createA2uiStreamFilter();
  const output = filter.push(text);
  const tail = filter.flush();
  const cleanText = ((output.text ?? '') + (tail.startsWith(A2UI_OPEN_TAG) ? '' : tail)).trim();
  if (tail.startsWith(A2UI_OPEN_TAG))
    return {
      cleanText,
      error: `output opened ${A2UI_OPEN_TAG} but never closed it with ${A2UI_CLOSE_TAG}`,
    };
  const messages: A2uiMessageList = [];
  for (const block of output.blocks) {
    const result = parseA2uiBlock(block);
    if (!result.messages) return { cleanText, error: result.error };
    messages.push(...result.messages);
  }
  return { cleanText, ...(output.blocks.length ? { messages } : {}) };
}

export interface A2uiFilterOutput {
  text?: string;
  blocks: string[];
}

// Tags inside JSON strings are data, not stream delimiters.
function blockEnd(value: string): number {
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (value.startsWith(A2UI_CLOSE_TAG, index)) return index;
  }
  return -1;
}

function partialTagSuffixLength(s: string, tag: string): number {
  const max = Math.min(s.length, tag.length - 1);
  for (let k = max; k > 0; k--) {
    if (s.endsWith(tag.slice(0, k))) {
      return k;
    }
  }
  return 0;
}

export function createA2uiStreamFilter(): {
  push(chunk: string): A2uiFilterOutput;
  flush(): string;
} {
  let buffer = '';
  let inBlock = false;

  return {
    push(chunk: string): A2uiFilterOutput {
      buffer += chunk;
      let text = '';
      const blocks: string[] = [];
      while (true) {
        if (inBlock) {
          const closeIdx = blockEnd(buffer);
          if (closeIdx === -1) {
            break;
          }
          blocks.push(buffer.slice(0, closeIdx));
          buffer = buffer.slice(closeIdx + A2UI_CLOSE_TAG.length);
          inBlock = false;
        } else {
          const openIdx = buffer.indexOf(A2UI_OPEN_TAG);
          if (openIdx === -1) {
            const hold = partialTagSuffixLength(buffer, A2UI_OPEN_TAG);
            text += buffer.slice(0, buffer.length - hold);
            buffer = buffer.slice(buffer.length - hold);
            break;
          }
          text += buffer.slice(0, openIdx);
          buffer = buffer.slice(openIdx + A2UI_OPEN_TAG.length);
          inBlock = true;
        }
      }
      return { text: text || undefined, blocks };
    },
    flush(): string {
      const rest = inBlock ? A2UI_OPEN_TAG + buffer : buffer;
      buffer = '';
      inBlock = false;
      return rest;
    },
  };
}
