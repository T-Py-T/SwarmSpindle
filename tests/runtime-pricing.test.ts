import { describe, expect, test } from 'bun:test';
import { priceUsage, reservationCeiling, validatePayload } from '../modules/runtime/pricing.ts';
import type { ModelBinding } from '@simpleswarm/swarm';
const opus: ModelBinding = { provider: 'anthropic', id: 'claude-opus-4-8', thinking: 'high' };
const codex: ModelBinding = { provider: 'openai-codex', id: 'gpt-6.1-sol', thinking: 'high' };
// Both payloads are what Pi 1.7.0's own adapters handed onPayload for a one-tool request, as recorded by the upgrade probe.
const readTool = { type: 'function', name: 'read', description: 'Read shared files', parameters: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } }, strict: null };
const codexPayload = (): Record<string, unknown> => ({
  model: codex.id, store: false, stream: true,
  input: [
    { type: 'additional_tools', role: 'developer', tools: [readTool] },
    { role: 'developer', content: 'Synthetic transport verification.' },
    { role: 'user', content: [{ type: 'input_text', text: 'Say OK' }] },
  ],
  text: { verbosity: 'low' }, include: ['reasoning.encrypted_content'], prompt_cache_key: undefined, tool_choice: 'auto', parallel_tool_calls: true,
  max_output_tokens: 16000, reasoning: { effort: 'high', summary: 'auto' },
});
const opusPayload = (): Record<string, unknown> => ({
  model: opus.id, messages: [{ role: 'user', content: 'Say OK' }], max_tokens: 16000, stream: true,
  betas: ['claude-code-20250219', 'oauth-2025-04-20', 'inline-tools-2026-09-15'],
  system: [{ type: 'text', text: 'You are Claude Code, Anthropic\'s official CLI for Claude.' }, { type: 'text', text: 'Synthetic transport verification.' }],
  tools: [
    { name: 'Read', description: 'Read shared files', eager_input_streaming: true, input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
    { name: '__pi_deferred_placeholder__', description: 'Reserved placeholder. Never available. Never call this.', input_schema: { type: 'object', properties: {}, required: [] }, defer_loading: true },
  ],
  thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: 'high' },
});
const withInput = (item: unknown) => ({ ...codexPayload(), input: [...(codexPayload().input as unknown[]), item] });
const withBlock = (block: unknown) => ({ ...opusPayload(), messages: [{ role: 'user', content: [{ type: 'text', text: 'Say OK' }, block] }] });

describe('audited exact model accounting', () => {
  // Source: Pi upgrade plan tariff. 1,050,000 input at the long 30-minute cache-write rate ($5/M) plus 128,000 output at $15/M.
  test('reserves the full GPT-6.1 Sol envelope even when requested output is small', () => {
    expect(reservationCeiling(codex, 1024)).toBe(7_170_000);
    expect(reservationCeiling(opus, 16000)).toBe(5_400_000);
    expect(() => reservationCeiling({ ...codex, id: 'gpt-5.5' }, 16000)).toThrow('No audited tariff');
    expect(() => reservationCeiling({ ...opus, id: 'claude-sonnet-4-5' }, 16000)).toThrow('No audited tariff');
  });
  // Source: Pi upgrade plan worked values for GPT-6.1 Sol; Opus values are unchanged from the earlier tariff.
  test('freezes prices, prices 30-minute cache writes, and rounds microdollars up', () => {
    expect(priceUsage(opus, { input: 100, output: 200, cacheRead: 3, cacheWrite: 0 })).toBe(5502);
    expect(priceUsage(codex, { input: 100, output: 200, cacheRead: 3, cacheWrite: 0 })).toBe(2201);
    expect(priceUsage(codex, { input: 273_000, output: 200, cacheRead: 3, cacheWrite: 0 })).toBe(1_095_001);
    expect(priceUsage(codex, { input: 1000, output: 100, cacheRead: 0, cacheWrite: 2000 })).toBe(8000);
    // 30 cached tokens at 0.1 micro are exactly 3 micros; rounding must not add one.
    expect(priceUsage(codex, { input: 0, output: 0, cacheRead: 30, cacheWrite: 0 })).toBe(3);
  });
  test('unknown, zero, or impossible usage never refunds an attempted request', () => {
    expect(() => priceUsage(opus, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })).toThrow();
    expect(() => priceUsage(opus, { input: NaN, output: 1, cacheRead: 0, cacheWrite: 0 })).toThrow();
    expect(() => priceUsage(opus, { input: 1, output: 1, cacheRead: 0, cacheWrite: 1 })).toThrow();
    expect(() => priceUsage(codex, { input: 1, output: 128_001, cacheRead: 0, cacheWrite: 0 })).toThrow();
    expect(() => priceUsage(codex, { input: 1_000_000, output: 1, cacheRead: 1, cacheWrite: 49_999 })).not.toThrow();
    expect(() => priceUsage(codex, { input: 1_000_000, output: 1, cacheRead: 1, cacheWrite: 50_000 })).toThrow('Codex envelope');
  });
});

describe('payload allowlist for Pi 1.7.0 request shapes', () => {
  test('accepts the requests Pi 1.7.0 actually builds', () => {
    expect(() => validatePayload(opus, 16000, opusPayload())).not.toThrow();
    expect(() => validatePayload(codex, 16000, codexPayload())).not.toThrow();
    expect(() => validatePayload(codex, 16000, withInput({ type: 'configuration_update', reasoning: { effort: 'high' } }))).not.toThrow();
    expect(() => validatePayload(codex, 16000, withInput({ type: 'tool_search_output', call_id: 'pi_tool_load_x', execution: 'client', status: 'completed', tools: [{ ...readTool, defer_loading: true }] }))).not.toThrow();
    expect(() => validatePayload(opus, 16000, withBlock({ type: 'tool_addition', tool: { type: 'tool_definition', definition: { name: 'Write', input_schema: { type: 'object' } } } }))).not.toThrow();
  });

  // Source: Pi upgrade plan probe, the 9 risky Pi 1.7 shapes; the old denylist on main let 8 of them through.
  const probed: Array<[string, ModelBinding, Record<string, unknown>]> = [
    ['GPT top-level paid web search', codex, { ...codexPayload(), tools: [{ type: 'web_search' }] }],
    ['GPT web search inside additional_tools', codex, withInput({ type: 'additional_tools', role: 'developer', tools: [{ type: 'web_search' }] })],
    ['GPT configuration_update lowering effort', codex, withInput({ type: 'configuration_update', reasoning: { effort: 'low' } })],
    ['GPT unknown top-level field', codex, { ...codexPayload(), previous_response_id: 'resp_fixture' }],
    ['GPT 24-hour prompt cache retention', codex, { ...codexPayload(), prompt_cache_retention: '24h' }],
    ['Opus web search through tool_addition', opus, withBlock({ type: 'tool_addition', tool: { type: 'tool_definition', definition: { type: 'web_search_20250305', name: 'web_search' } } })],
    ['Opus server-side thread continuation', opus, { ...opusPayload(), thread: { type: 'continue', previous_message_id: 'msg_fixture' } }],
    ['Opus server-side model fallbacks', opus, { ...opusPayload(), fallbacks: [{ model: 'claude-sonnet-4-5' }] }],
    ['Opus message-threads beta', opus, { ...opusPayload(), betas: ['claude-code-20250219', 'oauth-2025-04-20', 'message-threads-2026-08-12'] }],
  ];
  for (const [name, binding, payload] of probed) {
    test(`refuses ${name}`, () => { expect(() => validatePayload(binding, 16000, payload)).toThrow(); });
  }

  test('refuses Codex fields outside the audited envelope', () => {
    const refused: Record<string, unknown>[] = [
      { ...codexPayload(), max_output_tokens: undefined },
      { ...codexPayload(), max_output_tokens: 16001 },
      { ...codexPayload(), store: true },
      { ...codexPayload(), prompt_cache_key: 'session-fixture' },
      { ...codexPayload(), service_tier: 'priority' },
      { ...codexPayload(), reasoning: { effort: 'high', summary: 'auto', max_tokens: 1 } },
      withInput({ type: 'tool_search_output', tools: [{ type: 'file_search' }] }),
      withInput({ type: 'configuration_update', reasoning: { effort: 'high' }, service_tier: 'priority' }),
      withInput({ type: 'web_search_call', status: 'completed' }),
      withInput({ role: 'assistant', content: 'Unaudited typeless assistant item' }),
    ];
    for (const payload of refused) expect(() => validatePayload(codex, 16000, payload)).toThrow();
  });

  test('refuses Opus fields outside the audited envelope', () => {
    const refused: Record<string, unknown>[] = [
      { ...opusPayload(), max_tokens: 16001 },
      { ...opusPayload(), thinking: { type: 'enabled', budget_tokens: 1024 } },
      { ...opusPayload(), output_config: { effort: 'low' } },
      { ...opusPayload(), metadata: { user_id: 'fixture' } },
      { ...opusPayload(), messages: [{ role: 'user', content: [{ type: 'text', text: 'x', cache_control: { type: 'ephemeral' } }] }] },
      { ...opusPayload(), tools: [{ name: 'read', input_schema: { type: 'object' }, defer_loading: true }] },
      { ...opusPayload(), tools: [{ type: 'web_search_20250305', name: 'web_search' }] },
    ];
    for (const payload of refused) expect(() => validatePayload(opus, 16000, payload)).toThrow();
  });
});
