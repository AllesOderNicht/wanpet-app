import type { ChatExpressionView, ChatBuiltinExpressionKey } from '@wanpet/contracts' with { 'resolution-mode': 'import' };

// Node 24 loads the shared ESM constants synchronously from this CommonJS server.
export const { CHAT_EXPRESSION_BUILTINS, CHAT_FACE_HEADER, CHAT_FACE_VERSION } = require('@wanpet/contracts') as typeof import('@wanpet/contracts', { with: { 'resolution-mode': 'import' } });
export const isBuiltin = (key: string): key is ChatBuiltinExpressionKey => Object.hasOwn(CHAT_EXPRESSION_BUILTINS, key);
type LegacyFace = 'calm' | 'happy' | 'curious' | 'thinking' | 'sad' | 'sleepy';
const fallback: Record<Exclude<ChatBuiltinExpressionKey, LegacyFace>, LegacyFace> = {
  shy: 'calm', surprised: 'curious', loving: 'happy', worried: 'sad', proud: 'happy', playful: 'happy',
};

/** Older clients reject the entire SSE state if a frame-less face has an unfamiliar key. */
export function presentChatFace<T extends { expression?: ChatExpressionView | null }>(value: T, version: unknown): T {
  const face = value.expression;
  if (!face || face.frames.length || version === CHAT_FACE_VERSION || !Object.hasOwn(fallback, face.key)) return value;
  const key = fallback[face.key as keyof typeof fallback];
  return { ...value, expression: { ...face, id: key, key, label: CHAT_EXPRESSION_BUILTINS[key] } };
}
