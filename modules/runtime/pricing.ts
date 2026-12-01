import type { ModelBinding, TokenUsage } from '@simpleswarm/swarm';

export const PRICING_EVIDENCE = '2026-12-01: https://platform.claude.com/docs/en/about-claude/pricing ; https://developers.openai.com/api/docs/models/gpt-6.1-sol ; https://developers.openai.com/api/docs/pricing ; https://help.openai.com/en/articles/20001415-chatgpt-rate-card-token-based-enterprise-pricing ; Pi v1.7.0 SSE, no retries, standard/global speed, no server tools. GPT-6.1 Sol long-context premium persists per Pi session; 30-minute cache writes priced, 12-hour writes refused. USD equivalent for OAuth.';

export class RuntimeError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = 'RuntimeError'; }
}

export function reservationCeiling(model: ModelBinding, maxOutputTokens: number): number {
  if (model.thinking !== 'high') throw new RuntimeError('unsupported_model', 'This audited tariff requires High reasoning.');
  // 1,050,000 input tokens at the long 30-minute cache-write rate plus 128,000 output at the long output rate.
  if (model.provider === 'openai-codex' && model.id === 'gpt-6.1-sol') return 7_170_000;
  if (model.provider === 'anthropic' && model.id === 'claude-opus-4-8') {
    if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 1024 || maxOutputTokens > 128_000) {
      throw new RuntimeError('output_limit', 'Opus output limit must be between 1024 and 128000 tokens.');
    }
    return 5_000_000 + maxOutputTokens * 25;
  }
  throw new RuntimeError('unsupported_model', 'No audited tariff exists for this exact model.');
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new RuntimeError('payload_invalid', 'Expected an object payload.');
  return Object.fromEntries(Object.entries(value));
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new RuntimeError('payload_invalid', 'Expected a list in the payload.');
  return value;
}

function onlyKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>, what: string): void {
  for (const [key, item] of Object.entries(value)) {
    // Pi spreads optional fields as undefined; JSON serialization drops them, so they never reach the provider.
    if (item !== undefined && !allowed.has(key)) throw new RuntimeError('payload_invalid', `Unaudited ${what} field.`);
  }
}

function rejectCacheMarkers(value: unknown): void {
  if (Array.isArray(value)) { for (const item of value) rejectCacheMarkers(item); return; }
  if (typeof value !== 'object' || value === null) return;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'cache_control') throw new RuntimeError('payload_invalid', 'Cache writes are disabled by this tariff.');
    rejectCacheMarkers(item);
  }
}

/** Beta features Pi 1.7.0 sends for an OAuth Opus session with tool changes; any other names unaudited server behavior. */
export const AUDITED_ANTHROPIC_BETAS: ReadonlySet<string> = new Set(['claude-code-20250219', 'oauth-2025-04-20', 'inline-tools-2026-09-15']);

export function validateAnthropicBetas(features: readonly string[]): void {
  for (const feature of features) {
    if (!AUDITED_ANTHROPIC_BETAS.has(feature.trim())) throw new RuntimeError('payload_invalid', 'An unaudited Anthropic beta feature was requested.');
  }
}

const codexTopLevel = new Set(['model', 'store', 'stream', 'instructions', 'input', 'text', 'include', 'prompt_cache_key', 'tool_choice', 'parallel_tool_calls', 'max_output_tokens', 'reasoning', 'tools']);
// The item kinds Pi 1.7.0's Codex request builder emits; TRANSPORT.md lists where each comes from.
const codexInputTypes = new Set(['message', 'reasoning', 'function_call', 'function_call_output', 'custom_tool_call', 'custom_tool_call_output', 'additional_tools', 'tool_search_call', 'tool_search_output', 'configuration_update']);
const codexInputRoles = new Set(['developer', 'system', 'user']);
const opusTopLevel = new Set(['model', 'messages', 'max_tokens', 'stream', 'system', 'tools', 'thinking', 'output_config', 'betas']);
const DEFERRED_PLACEHOLDER = '__pi_deferred_placeholder__';

function codexTools(value: unknown): void {
  for (const tool of list(value)) {
    const type = object(tool).type;
    if (type !== 'function' && type !== 'custom') throw new RuntimeError('payload_invalid', 'Paid server tools are forbidden.');
  }
}

function anthropicTool(value: unknown): void {
  const tool = object(value);
  if (tool.type !== undefined && tool.type !== 'custom') throw new RuntimeError('payload_invalid', 'Paid server tools are forbidden.');
  if (tool.defer_loading !== undefined && tool.name !== DEFERRED_PLACEHOLDER) throw new RuntimeError('payload_invalid', 'Only Pi\'s own deferred placeholder may be deferred.');
}

function validateCodex(model: ModelBinding, maxOutputTokens: number, payload: Record<string, unknown>): void {
  onlyKeys(payload, codexTopLevel, 'Codex request');
  if (payload.store !== false) throw new RuntimeError('payload_invalid', 'Codex responses must not be stored.');
  if (payload.prompt_cache_key !== undefined) throw new RuntimeError('payload_invalid', 'A Codex prompt cache key is outside this transport.');
  if (payload.max_output_tokens !== maxOutputTokens) throw new RuntimeError('payload_invalid', 'Codex output ceiling changed.');
  const reasoning = object(payload.reasoning);
  onlyKeys(reasoning, new Set(['effort', 'summary']), 'Codex reasoning');
  if (reasoning.effort !== 'high') throw new RuntimeError('payload_invalid', 'Codex High reasoning changed.');
  if (payload.text !== undefined) onlyKeys(object(payload.text), new Set(['verbosity']), 'Codex text');
  if (payload.include !== undefined && list(payload.include).some(item => item !== 'reasoning.encrypted_content')) throw new RuntimeError('payload_invalid', 'Unaudited Codex include.');
  if (payload.tool_choice !== undefined && payload.tool_choice !== 'auto') throw new RuntimeError('payload_invalid', 'Unaudited Codex tool choice.');
  if (payload.tools !== undefined) codexTools(payload.tools);
  for (const value of list(payload.input)) {
    const item = object(value);
    if (item.type === undefined) {
      if (typeof item.role !== 'string' || !codexInputRoles.has(item.role)) throw new RuntimeError('payload_invalid', 'Unaudited Codex input role.');
      continue;
    }
    if (typeof item.type !== 'string' || !codexInputTypes.has(item.type)) throw new RuntimeError('payload_invalid', 'Unaudited Codex input item.');
    if (item.type === 'additional_tools' || item.type === 'tool_search_output') codexTools(item.tools);
    if (item.type === 'configuration_update') {
      onlyKeys(item, new Set(['type', 'reasoning']), 'Codex configuration update');
      const update = object(item.reasoning);
      onlyKeys(update, new Set(['effort']), 'Codex configuration update');
      if (update.effort !== 'high') throw new RuntimeError('payload_invalid', 'Codex High reasoning changed.');
    }
  }
}

function validateOpus(maxOutputTokens: number, payload: Record<string, unknown>): void {
  onlyKeys(payload, opusTopLevel, 'Opus request');
  if (payload.max_tokens !== maxOutputTokens) throw new RuntimeError('payload_invalid', 'Opus output ceiling or High adaptive reasoning changed.');
  const thinking = object(payload.thinking); const outputConfig = object(payload.output_config);
  onlyKeys(thinking, new Set(['type', 'display']), 'Opus thinking');
  onlyKeys(outputConfig, new Set(['effort']), 'Opus output');
  if (thinking.type !== 'adaptive' || outputConfig.effort !== 'high') throw new RuntimeError('payload_invalid', 'Opus output ceiling or High adaptive reasoning changed.');
  if (payload.betas !== undefined) {
    const betas = list(payload.betas);
    if (!betas.every(feature => typeof feature === 'string')) throw new RuntimeError('payload_invalid', 'Invalid Anthropic beta list.');
    validateAnthropicBetas(betas as string[]);
  }
  if (payload.tools !== undefined) for (const tool of list(payload.tools)) anthropicTool(tool);
  for (const message of list(payload.messages)) {
    const content = object(message).content;
    if (!Array.isArray(content)) continue;
    for (const value of content) {
      const block = object(value);
      if (block.type === 'tool_addition') anthropicTool(object(object(block.tool).definition));
    }
  }
  rejectCacheMarkers(payload);
}

export function validatePayload(model: ModelBinding, maxOutputTokens: number, value: unknown): void {
  reservationCeiling(model, maxOutputTokens);
  const payload = object(value);
  if (payload.model !== model.id || payload.stream !== true) throw new RuntimeError('payload_invalid', 'Model or stream mode changed.');
  if (model.provider === 'anthropic') validateOpus(maxOutputTokens, payload);
  else validateCodex(model, maxOutputTokens, payload);
}

/** Owned by one actual Pi session; crossing the threshold affects its later requests. */
export class SessionPricing {
  private tariff: 'standard' | 'long-context' = 'standard';
  constructor(private readonly model: ModelBinding) {}

  price(usage: TokenUsage): number {
    const price = priceUsage(this.model, usage, this.tariff);
    if (this.model.provider === 'openai-codex' && codexContext(usage) > 272_000) this.tariff = 'long-context';
    return price;
  }
}

function codexContext(usage: TokenUsage): number { return usage.input + usage.cacheRead + usage.cacheWrite; }

export function priceUsage(model: ModelBinding, usage: TokenUsage, tariff: 'standard' | 'long-context' = 'standard'): number {
  for (const count of Object.values(usage)) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RuntimeError('usage_invalid', 'Provider usage is incomplete or invalid.');
  }
  if (usage.input + usage.output + usage.cacheRead + usage.cacheWrite === 0) {
    throw new RuntimeError('usage_invalid', 'A zero-usage inference response cannot release its reservation.');
  }
  if (model.provider === 'anthropic') {
    if (usage.cacheWrite !== 0 || usage.input + usage.cacheRead > 1_000_000) throw new RuntimeError('usage_invalid', 'Usage exceeds the frozen Opus envelope.');
    return Math.ceil(usage.input * 5 + usage.output * 25 + usage.cacheRead * 0.5);
  }
  if (codexContext(usage) > 1_050_000 || usage.output > 128_000) {
    throw new RuntimeError('usage_invalid', 'Usage exceeds the frozen Codex envelope.');
  }
  const longContext = tariff === 'long-context' || codexContext(usage) > 272_000;
  // Rates in tenths of a micro per token keep the sum exact before the single rounding up.
  const tenths = longContext
    ? usage.input * 40 + usage.cacheRead * 2 + usage.cacheWrite * 50 + usage.output * 150
    : usage.input * 20 + usage.cacheRead * 1 + usage.cacheWrite * 25 + usage.output * 100;
  return Math.ceil(tenths / 10);
}
