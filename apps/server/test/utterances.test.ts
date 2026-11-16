import { test } from 'node:test';
import assert from 'node:assert/strict';
import { utteranceText } from '../src/utterances';
import { assertPetToolCalls } from '../src/pet-model-proxy';
test('proactive text is bounded by Unicode characters and never publishes empty or control output', () => {
  assert.equal(utteranceText('  今天过得怎么样？  '), '今天过得怎么样？');
  assert.equal(utteranceText('猫'.repeat(60)), '猫'.repeat(60));
  assert.equal(utteranceText('🐱'.repeat(60)), '🐱'.repeat(60));
  for (const text of ['', '  ', '猫'.repeat(61), 'a\u0000b', '```code```']) assert.equal(utteranceText(text), null);
});
test('the proactive proxy rejects even otherwise allowed pet tools', () => {
  const call = { type: 'function_call', namespace: 'mcp__pet', name: 'create_memory' };
  assert.doesNotThrow(() => assertPetToolCalls(call));
  assert.throws(() => assertPetToolCalls({ output: [call] }, true), /UNEXPECTED_AGENT_TOOL/);
  assert.doesNotThrow(() => assertPetToolCalls({ output: [{ type: 'message', content: [{ type: 'output_text', text: '晒太阳真舒服。' }] }] }, true));
});
