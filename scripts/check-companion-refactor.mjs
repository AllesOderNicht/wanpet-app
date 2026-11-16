// Opt-in real provider acceptance. Only synthetic users and an isolated test database.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../apps/server/dist/bootstrap.js';
import {loadConfig} from '../apps/server/dist/config.js';
import {GameService} from '../apps/server/dist/service.js';
import {ChatService} from '../apps/server/dist/chat-service.js';
import {JevDecisions} from '../apps/server/dist/jev.js';

const url = process.env.TEST_DATABASE_URL;
assert.ok(url && /^wanpet_test(?:_[a-z0-9]+)?$/.test(new URL(url).pathname.slice(1)), 'Isolated TEST_DATABASE_URL required');
const media = await mkdtemp(join(tmpdir(), 'wanpet-refactor-real-'));
const config = loadConfig({...process.env, DATABASE_URL:url, NODE_ENV:'test', PORT:'0', CLIENT_ORIGIN:'http://localhost:5173',
  MEM0_DATABASE_URL:'', SEEDREAM_API_KEY:'', ASR_API_KEY:'', PET_WEATHER_ENABLED:'false', PET_CHAT_ENABLED:'true', PET_MEDIA_DIR:media});
assert.ok(config.chat && config.jev, 'Real model configuration required');
const app = await createApp(config); await app.listen(0,'127.0.0.1');
const game = app.get(GameService), chat = app.get(ChatService);
const runner = chat.agent;
let stages = {};
chat.agent = {run: input => runner.run({...input, timing:(stage, values)=>{
  stages[stage] ??= performance.now(); input.timing?.(stage, values);
}})};
const auth = await game.register(`refactor_${randomUUID()}@example.test`, '链路测试', 'Synthetic-Refactor-2026');
const identity = await game.authenticate('Bearer '+auth.accessToken);
const initial = (await game.initialize(identity,'init')).snapshot;
async function send(text) {
  stages = {};
  const started=performance.now(); const {body}=await chat.submit(identity,randomUUID(),{text,surface:'interior'});
  let firstMs=null, lastLength=0, updates=0;
  for(let n=0;n<1200;n++) {
    const state=await chat.streamState(identity,body.id);
    if(state.turn.reply.length!==lastLength){lastLength=state.turn.reply.length;updates++;if(firstMs===null)firstMs=Math.round(performance.now()-started);}
    if(!state.pending.text && !state.pending.expression){
      console.log(JSON.stringify({event:'real_chat',status:state.turn.status,firstPersistedTextMs:firstMs,totalMs:Math.round(performance.now()-started),chars:lastLength,updates,expression:state.expression?.key,
        dispatchToModelMs:Math.round(stages.model_request-started),modelToFirstDeltaMs:Math.round(stages.model_first_visible_delta-stages.model_request)}));
      assert.equal(state.turn.status,'completed',state.turn.error??'chat failed');return state.turn;
    }
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw new Error('REAL_CHAT_TIMEOUT');
}
try {
  await send('你好，今天有点开心。请直接用两句话回应，不调用工具。');
  const proposal = await send('请根据我现有的库存，提出一份出去旅行的方案，等我确认后再出发。');
  assert.match(proposal.reply,/旅行方案：/);
  assert.equal((await game.snapshot(identity)).activeTrip,null);
  await send('好');
  assert.ok((await game.snapshot(identity)).activeTrip, 'Real chat confirmation must depart');
  const jev = new JevDecisions(config.jev);
  const decision = await jev.select({surface:'home',recentLife:[],history:[{user:'今天有点开心',assistant:'陪你一起开心。'}]},
    {stay:{description:'Stay quietly at the current safe activity.'}});
  console.log(JSON.stringify({event:'real_jev',httpStatus:decision.httpStatus,error:decision.error,choice:decision.choice,nextCheckMinutes:decision.nextCheckMinutes,latencyMs:decision.latencyMs}));
  assert.equal(decision.error,null); assert.ok(decision.nextCheckMinutes>=10 && decision.nextCheckMinutes<=30);
  console.log(JSON.stringify({event:'real_acceptance',status:'passed'}));
} finally { await app.close(); await rm(media, {recursive:true,force:true}); }
