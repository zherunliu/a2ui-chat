export const DEFAULT_AGENT_LIMITS = { rounds: 24, calls: 64, timeoutMs: 30 * 60_000 };
export const MAX_AGENT_CALLS = 128;
export type AgentLimits = typeof DEFAULT_AGENT_LIMITS;
