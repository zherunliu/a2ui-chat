import 'dotenv/config';
import { DEFAULT_AGENT_LIMITS, MAX_AGENT_CALLS, type AgentLimits } from '../shared/agent';
import { z } from 'zod';
import { parseAllowlist } from './local-tools/policy';

const envSchema = z.object({
  AGENT_MAX_ROUNDS: z.coerce.number().int().min(1).max(128).default(DEFAULT_AGENT_LIMITS.rounds),
  AGENT_MAX_CALLS: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_AGENT_CALLS)
    .default(DEFAULT_AGENT_LIMITS.calls),
  AGENT_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(120).default(30),
  PORT: z.coerce.number().int().min(1).max(65535).default(4317),
  DEEPSEEK_MODEL: z.string().min(1).default('deepseek-flash'),
  DEEPSEEK_API_KEY: z.string().optional(),
  BROWSER_EXECUTABLE_PATH: z.string().min(1).optional(),
  LOCAL_READ_ALLOWLIST: z.string().default('[]'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
});
const env = envSchema.parse(process.env);
export const config = {
  port: env.PORT,
  agentLimits: {
    rounds: env.AGENT_MAX_ROUNDS,
    calls: env.AGENT_MAX_CALLS,
    timeoutMs: env.AGENT_TIMEOUT_MINUTES * 60_000,
  },
  ...(env.BROWSER_EXECUTABLE_PATH ? { browserExecutablePath: env.BROWSER_EXECUTABLE_PATH } : {}),
  model: env.DEEPSEEK_MODEL,
  apiKey: env.DEEPSEEK_API_KEY,
  production: env.NODE_ENV === 'production',
  localReadGrants: parseAllowlist(env.LOCAL_READ_ALLOWLIST),
  webSupported: env.DEEPSEEK_MODEL === 'deepseek-flash',
};
export type Config = Omit<typeof config, 'agentLimits'> & { agentLimits?: AgentLimits };
