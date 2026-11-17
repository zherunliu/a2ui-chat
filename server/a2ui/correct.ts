// Adapted from .ref/yukino-dev-agent/lib/ai/a2ui/correct.ts for Yukino.
import type { Config } from '../config';
import { runHarness, type HarnessOptions } from '../harness';
import { extractA2ui } from '../../src/lib/a2ui/extract';
import { validateBlock } from '../../src/lib/a2ui/validate';
import { A2UI_CLOSE_TAG, A2UI_OPEN_TAG } from '../../src/lib/a2ui/constants';
import type { ChatEvent } from '../../shared/chat-api';

export async function correctA2uiBlock(params: {
  config: Config;
  system: string;
  history: NonNullable<HarnessOptions['history']>;
  error: string;
  rawBlock?: string;
  signal: AbortSignal;
  send: (event: ChatEvent) => void;
  surfaceId?: string;
  surface?: unknown[];
}) {
  let answer = '';
  for await (const text of runHarness(
    params.config,
    [
      {
        role: 'user',
        content: `Your A2UI block was invalid: ${params.error}. Reply with ONLY the corrected JSON array of A2UI v0.9 messages wrapped between ${A2UI_OPEN_TAG} and ${A2UI_CLOSE_TAG} — no other text. Preserve the actual tool results and requested functionality. Correct only the failing block below; do not regenerate other surfaces already emitted.
Failing block:
${params.rawBlock ?? 'No block returned; provide the required in-place update.'}`,
      },
    ],
    params.system,
    params.signal,
    params.send,
    { tools: false, history: params.history },
  ))
    answer += text;
  const result = extractA2ui(answer);
  return result.messages
    ? validateBlock(JSON.stringify(result.messages), params.surfaceId, params.surface)
    : result;
}
