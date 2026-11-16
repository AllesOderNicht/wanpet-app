import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/bootstrap';
import { loadConfig } from '../src/config';
import { Database } from '../src/database';
import { GameService } from '../src/service';
import { ChatService } from '../src/chat-service';
import { ChatExpressions } from '../src/chat-expressions';
import { ChatTravel } from '../src/chat-travel';
import type { AgentRequest } from '../src/pet-agent';
import type { ChatTravelProposal } from '@wanpet/contracts' with { 'resolution-mode': 'import' };

const url = process.env.TEST_DATABASE_URL;
if (!url || !/^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1))) throw new Error('Isolated TEST_DATABASE_URL required');

test('chat travel requires next-message confirmation and atomically reuses departure', async t => {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, PORT: '0', CLIENT_ORIGIN: 'http://localhost:5173', TOKEN_HUB_API_KEY: 'synthetic', PET_CHAT_ENABLED: 'true' });
  const app = await createApp(config); await app.listen(0, '127.0.0.1');
  const game = app.get(GameService), db = app.get(Database), chat = app.get(ChatService);
  app.get(ChatExpressions).selector = async () => 'calm';
  let behavior: (request: AgentRequest) => Promise<void> = async request => { await request.text('你好'); };
  chat.agent = { run: request => behavior(request) };
  const setup = async () => {
    const auth = await game.register(`travel_chat_${randomUUID()}@example.test`, '旅行测试', 'travel chat password 123');
    const identity = await game.authenticate(`Bearer ${auth.accessToken}`);
    const snapshot = (await game.initialize(identity, 'init')).snapshot;
    return { identity, snapshot };
  };
  const send = async (identity: Awaited<ReturnType<typeof setup>>['identity'], text: string) => {
    const result = await chat.submit(identity, randomUUID(), { text, surface: 'interior' });
    for (let n = 0; n < 300; n++) {
      await chat.tick();
      const turn = await db.chatTurn.findUniqueOrThrow({ where: { id: result.body.id } });
      if (!['queued', 'running'].includes(turn.status)) { assert.equal(turn.status, 'completed', turn.error ?? ''); return turn; }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error('Chat did not complete');
  };
  const propose = async (identity: Awaited<ReturnType<typeof setup>>['identity']) => {
    let proposal!: ChatTravelProposal;
    behavior = async request => {
      proposal = await request.tool('propose_trip', { loadoutItemIds: ['test_food', 'test_supply'] }, 'propose-1') as ChatTravelProposal;
      await request.text('准备去森林玩一会儿。');
    };
    const turn = await send(identity, '让宠物出去旅行');
    assert.ok(turn.reply.includes(proposal.confirmationText));
    return { proposal, turn };
  };
  try {
    await t.test('an initial direct command cannot execute; proposed cost is visible and consumes nothing', async () => {
      const { identity, snapshot } = await setup();
      behavior = async request => {
        await assert.rejects(request.tool('confirm_trip', { proposalId: randomUUID() }, 'unauthorized'), (error: any) => error.code === 'TRIP_NOT_CONFIRMED');
        await request.text('先确认方案。');
      };
      await send(identity, '现在就出发吧');
      const { proposal } = await propose(identity);
      assert.equal(proposal.destinationId, 'test_forest');
      assert.deepEqual((await game.snapshot(identity)).inventory, snapshot.inventory);
      assert.equal(await db.trip.count({ where: { playerId: snapshot.player.id } }), 0);
    });
    await t.test('concurrent tool calls and restarted handler spend once and return the same receipt', async () => {
      const { identity, snapshot } = await setup();
      const { proposal } = await propose(identity);
      behavior = async request => {
        const turn = await db.chatTurn.findFirstOrThrow({ where: { petId: snapshot.pet.id, status: 'running' } });
        const restarted = new ChatTravel(game);
        const results = await Promise.all(Array.from({ length: 16 }, (_, n) => restarted.tool(identity, turn, 'confirm_trip', { proposalId: proposal.proposalId }, n < 8 ? 'same-call' : `call-${n}`)));
        assert.equal(new Set(results.map((r: any) => r.trip.id)).size, 1);
        await request.text('已经出发。');
      };
      await send(identity, '好，那就出发吧');
      const current = await game.snapshot(identity);
      assert.deepEqual(current.inventory.map(item => item.quantity), [2, 0]);
      assert.equal(current.pet.status, 'TRAVELING');
      assert.equal(await db.trip.count({ where: { playerId: snapshot.player.id } }), 1);
      assert.equal(await db.tripLedger.count({ where: { trip: { playerId: snapshot.player.id }, kind: 'DEPARTURE' } }), 1);
    });
    await t.test('a question or hidden intervening reply permanently invalidates the proposal', async () => {
      const { identity, snapshot } = await setup();
      const { proposal } = await propose(identity);
      behavior = async request => {
        await assert.rejects(request.tool('confirm_trip', { proposalId: proposal.proposalId }, 'question'), (error: any) => error.code === 'TRIP_NOT_CONFIRMED');
        await request.text('请重新提出方案。');
      };
      const intervening = await send(identity, '可以带别的食物吗？');
      await chat.control(identity, randomUUID(), intervening.id, 'delete');
      await send(identity, '好');
      assert.deepEqual((await game.snapshot(identity)).inventory, snapshot.inventory);
    });
    await t.test('changed inventory revision rejects consent and foreign proposal IDs do not authorize travel', async () => {
      const { identity, snapshot } = await setup();
      const { proposal } = await propose(identity);
      await db.player.update({ where: { id: snapshot.player.id }, data: { revision: { increment: 1 } } });
      behavior = async request => {
        await assert.rejects(request.tool('confirm_trip', { proposalId: proposal.proposalId }, 'changed'), (error: any) => error.code === 'REVISION_CONFLICT');
        await request.text('行囊状态有变化，请重新确认方案。');
      };
      await send(identity, '好');
      assert.deepEqual((await game.snapshot(identity)).inventory, snapshot.inventory);
      const foreign = await setup();
      behavior = async request => {
        await assert.rejects(request.tool('confirm_trip', { proposalId: proposal.proposalId }, 'foreign'), (error: any) => error.code === 'TRIP_NOT_CONFIRMED');
        await request.text('没有待确认方案。');
      };
      await send(foreign.identity, '好');
      assert.deepEqual((await game.snapshot(foreign.identity)).inventory, foreign.snapshot.inventory);
    });
    await t.test('failed departure rolls debits and tool receipts back together', async () => {
      const { identity, snapshot } = await setup();
      const { proposal } = await propose(identity);
      await db.inventory.update({ where: { playerId_itemId: { playerId: snapshot.player.id, itemId: 'test_supply' } }, data: { quantity: 0 } });
      behavior = async request => {
        await assert.rejects(request.tool('confirm_trip', { proposalId: proposal.proposalId }, 'empty'), (error: any) => error.code === 'INSUFFICIENT_INVENTORY');
        await request.text('物品不足，需要新方案。');
      };
      const turn = await send(identity, '出发吧');
      const current = await game.snapshot(identity);
      assert.equal(current.inventory.find(item => item.itemId === 'test_food')?.quantity, 3);
      assert.equal(await db.companionToolCall.count({ where: { turnId: turn.id, name: 'confirm_trip' } }), 0);
      assert.equal(await db.trip.count({ where: { playerId: snapshot.player.id } }), 0);
    });
  } finally { await app.close(); }
});
