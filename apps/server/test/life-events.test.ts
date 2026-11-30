import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventMemoryTerms, eventResponse, readEventDraft, readReaction } from '../src/life-event-rules';

const draft = { targetId: null, subject: '窗边的雨', currentState: '张望', expectedDuration: '半个下午', possibleImpact: '心情会变化', content: '它坐在窗边望着雨。', options: [
  { label: '留一块毯子', reaction: '它把毯子拢过来。', effect: 'relaxed' },
  { label: '陪它去门边看看', reaction: '它好奇地探出头。', effect: 'curious' }
], autonomous: { reaction: '它自己躲到椅下。', effect: 'none' } };

test('an original card offers distinct limited responses, with trusted effects only', () => {
  assert.deepEqual(readEventDraft(draft), draft);
  assert.throws(() => readEventDraft({ ...draft, options: [draft.options[0]] }));
  assert.throws(() => readEventDraft({ ...draft, options: [draft.options[0], draft.options[0]] }));
  assert.throws(() => readEventDraft({ ...draft, options: [...draft.options, { label: '摸摸它', reaction: '吃完了', effect: 'feed' }] }));
  assert.throws(() => readEventDraft({ ...draft, autonomous: { reaction: '它随意拿了食物', effect: 'feed' } }));
  assert.throws(() => readReaction({ reaction: '飞起来了', effect: 'award' }));
});

test('owner actions bind a single input to a card revision', () => {
  assert.deepEqual(eventResponse({ expectedRevision: 1, text: '  留着毯子  ' }), { expectedRevision: 1, text: '留着毯子' });
  for (const body of [{}, {text:'x', optionId:'option-2'}, {text:' '}, {optionId:'option-4'}, {text:'x',effect:'feed'}]) {
    assert.throws(() => eventResponse({ expectedRevision: 1, ...body }));
  }
  assert.ok(eventMemoryTerms('thunderstorm', ['留一块毯子']).includes('雷'));
});

import { eventAction, eventSurface } from '../src/event-surfaces';
import type { LifeEventCard } from '@wanpet/contracts' with { 'resolution-mode': 'import' };

test('a fixed A2UI surface binds only its own revisioned native action and accepts an untrusted client clock', () => {
  const id = '8a0d5391-beb8-4305-b444-ee2b63685279';
  const card: LifeEventCard = { id, revision: 2, status: 'open', ...draft, options: [{ id: 'option-1', label: '坐一会' }], createdAt: new Date(0).toISOString(), expiresAt: new Date(86400000).toISOString(), outcome: null };
  const full = eventSurface(card,true), patch = eventSurface(card,false);
  assert.equal(full.length,3); assert.deepEqual(full.slice(-1),patch);
  assert.deepEqual(full[0],{ version:'v0.9.1', createSurface:{ surfaceId:id, catalogId:'urn:wanpet:life-events:1' } });
  const body = { version:'v0.9.1',action:{ name:'respond',surfaceId:id,sourceComponentId:'root',timestamp:'2099-01-01T00:00:00.000Z',context:{ expectedRevision:2, text:'一起去看看' } } };
  assert.deepEqual(eventAction(body,id),body.action.context);
  assert.throws(() => eventAction(body,'another-event'));
  assert.throws(() => eventAction({ ...body,action:{...body.action,name:'charge'} },id));
});

import { loadConfig } from '../src/config';
import { readFreeReaction } from '../src/life-event-rules';

test('event generation has an independent TokenHub switch and free responses can authorize only clearly agreed costs', () => {
  const env = {NODE_ENV:'test', CLIENT_ORIGIN:'http://localhost', DATABASE_URL:'postgresql://localhost/wanpet_test', TOKEN_HUB_API_KEY:'synthetic', PET_CHAT_ENABLED:'false'};
  assert.ok(loadConfig(env).eventAuthor);
  assert.equal(loadConfig({...env,PET_EVENTS_ENABLED:'false'}).eventAuthor,undefined);
  const event = readEventDraft({ ...draft,options:[draft.options[0], {label:'把背包里的一份口粮添进碗里',reaction:'它闻闻食盆。',effect:'feed'}] });
  const feed = { reaction:'它闻闻食盆。',effect:'feed' };
  assert.equal(readFreeReaction(feed,'从背包里取一份口粮给它',event).effect,'feed');
  assert.throws(() => readFreeReaction(feed,'不要用背包里的一份口粮',event));
});
