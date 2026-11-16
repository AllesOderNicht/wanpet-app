import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmsTrip } from '../src/chat-travel';

test('travel confirmation accepts affirmative replies and rejects edits, questions and unrelated agreement', () => {
  for (const text of ['好', '好的！', '可以', '行呀', '嗯嗯', '出发吧', '好，那就出发吧', '按这个方案出发', '确认', 'yes', 'Okay.']) assert.equal(confirmsTrip(text), true, text);
  for (const text of ['', '不', '不要出发', '可以吗？', '好，但是先别出发', '好，把口粮换成补给', '你觉得可以吗', '我同意你刚才的观点', '明天再出发', '出去旅行', '不要买东西，出发吧', '好？']) assert.equal(confirmsTrip(text), false, text);
});
