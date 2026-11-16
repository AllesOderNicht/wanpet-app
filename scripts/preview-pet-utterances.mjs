// Local synthetic native QA only; never load provider credentials or a normal save database.
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
const require=createRequire(import.meta.url);
const {createApp}=require('../apps/server/dist/bootstrap.js');
const {loadConfig}=require('../apps/server/dist/config.js');
const {GameService}=require('../apps/server/dist/service.js');
const {CompanionService}=require('../apps/server/dist/companion-service.js');
const {UtteranceService}=require('../apps/server/dist/utterances.js');
const {ChatService}=require('../apps/server/dist/chat-service.js');
const {ChatExpressions}=require('../apps/server/dist/chat-expressions.js');
const database=process.env.TEST_DATABASE_URL;
if(!database||!['localhost','127.0.0.1'].includes(new URL(database).hostname)||!/^wanpet_test_utterancepreview_[a-z0-9]+$/.test(new URL(database).pathname.slice(1)))throw new Error('Dedicated local wanpet_test_utterancepreview_* database required');
const config=loadConfig({NODE_ENV:'test',DATABASE_URL:database,PORT:'3118',CLIENT_ORIGIN:'http://localhost:5173',TOKEN_HUB_API_KEY:'synthetic',PET_CHAT_ENABLED:'true'});
const app=await createApp(config),game=app.get(GameService),companion=app.get(CompanionService),utterances=app.get(UtteranceService),chats=app.get(ChatService);
app.get(ChatExpressions).selector=async()=> 'calm';
const email='utterance-preview@example.test',password='SyntheticPreview2026!';
const auth=await game.db.account.findUnique({where:{email}})?await game.login(email,password):await game.register(email,'气泡预览',password);
const identity=await game.authenticate('Bearer '+auth.accessToken),petId=(await game.initialize(identity,'preview-init')).snapshot.pet.id;
await companion.snapshot(identity,petId);
let pick='question',busy=false;
const copy={question:'上次说想出去走走，后来有找到喜欢的地方吗？',monologue:'窗边的光慢慢移过来了，今天也想和你待一会儿。',thought:'阳光暖暖的，要是主人也在这里就好了。'};
companion.jev.select=async(context,candidates)=>{const choice=Object.entries(candidates).find(([,c])=>c.kind==='utterance'?c.mode===pick:c.kind==='action'&&c.semanticKey===pick)?.[0]??'c_hold';return{choice,request:{synthetic:true},response:{choice},error:null,httpStatus:200,latencyMs:1};};
utterances.agent={run:async request=>{await request.text(copy[JSON.parse(request.prompt).mode]);}};
chats.agent={run:async request=>{await new Promise(resolve=>setTimeout(resolve,400));await request.text('好呀，我在听，慢慢告诉我吧。');}};
async function moment(mode){
 pick=mode;const now=new Date();
 const state=await game.db.petState.update({where:{petId},data:{scheduleToken:{increment:1},scheduleLeaseUntil:new Date(+now+45000)}});
 const result=await companion.decide(identity.accountId,petId,{key:`scheduled:${petId}:${state.scheduleToken}`,intent:'Synthetic native preview moment.',scheduleToken:state.scheduleToken});
 if(result.kind==='utterance'){await utterances.tick();for(let i=0;i<200;i++){const job=await game.db.petUtteranceJob.findUniqueOrThrow({where:{runId:result.runId}});if(!['queued','generating'].includes(job.status))break;await new Promise(resolve=>setTimeout(resolve,20));}}
 return {decision:result,...await utterances.latest(identity,petId)};
}
app.getHttpAdapter().post('/qa/:mode',async(req,res)=>{
 if(!['question','monologue','thought','read','rest','sleep','toilet'].includes(req.params.mode)){res.status(400).json({code:'INVALID_MODE'});return;}
 if(busy){res.status(409).json({code:'BUSY'});return;}busy=true;
 try{res.json(await moment(req.params.mode));}catch{res.status(500).json({code:'PREVIEW_FAILED'});}finally{busy=false;}
});
await app.listen(3118,'127.0.0.1');await moment('question');
console.log('Synthetic utterance QA ready on localhost:3118; use utterance-preview@example.test with the synthetic password in this fixture.');
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,async()=>{await app.close();process.exit(0);});
