// Local operator CLI; reads database credentials from the existing private environment.
import {loadConfig} from '../apps/server/dist/config.js';
import {Database,databaseNow} from '../apps/server/dist/database.js';
import {GameService} from '../apps/server/dist/service.js';
import {CompanionService} from '../apps/server/dist/companion-service.js';
import {EnvironmentService} from '../apps/server/dist/environment.js';
import {JevDecisions} from '../apps/server/dist/jev.js';
import {PetBirthService} from '../apps/server/dist/pet-birth.js';
import {GenerationWorkflow} from '../apps/server/dist/generation-workflow.js';
import {join} from 'node:path';
const [command,id,...args]=process.argv.slice(2);
if(!['trace','review','reconcile','reconcile-art'].includes(command)||!/^[a-f0-9-]{36}$/.test(id??''))throw new Error('Usage: companion-operator trace RUN_ID | review JOB_ID [--approve|--reject --hash SHA256] | reconcile JOB_ID --confirmed-cost-fen INTEGER | reconcile-art CALL_ID --confirmed-cost-fen INTEGER');
const config=loadConfig(),db=new Database({datasources:{db:{url:config.databaseUrl}}});
try{
 if(command==='trace'){
  const now=await databaseNow(db),run=await db.behaviorRun.findFirst({where:{id,traceExpiresAt:{gt:now}}});
  if(!run)throw new Error('TRACE_EXPIRED_OR_NOT_FOUND');
  console.log(JSON.stringify(run,null,2));
 }else if(command==='reconcile'||command==='reconcile-art'){
  const amount=args[1];
  const maxFen=command==='reconcile-art'?2147483647:100000;
  if(args.length!==2||args[0]!=='--confirmed-cost-fen'||!/^\d{1,10}$/.test(amount)||Number(amount)>maxFen)throw new Error('Reconciliation requires the provider-confirmed cost in fen');
  const game=new GameService(db,config),companion=new CompanionService(game,new EnvironmentService(game),new JevDecisions());
  const result=command==='reconcile-art'
    ? await new PetBirthService(game,companion,config).reconcileCall(id,Number(args[1]))
    : await new GenerationWorkflow(companion,config).reconcile(id,Number(args[1]));
  console.log(JSON.stringify(result));
 }else{
  const job=await db.generationJob.findUniqueOrThrow({where:{id}});
  if(!job.outputContentVersionId)throw new Error('NO_REVIEWABLE_OUTPUT');
  const content=await db.contentVersion.findUniqueOrThrow({where:{id:job.outputContentVersionId}}),manifest=content.manifest;
  if(!args.length){console.log(JSON.stringify({jobId:id,status:job.status,manifest,files:manifest.artifacts.map(a=>join(config.mediaRoot,'companion-assets',job.accountId,a.id+'.png'))},null,2));}
  else{
   if(args.length!==3||!['--approve','--reject'].includes(args[0])||args[1]!=='--hash'||!/^[a-f0-9]{64}$/.test(args[2]))throw new Error('Review requires --approve or --reject and the exact --hash');
   const game=new GameService(db,config),companion=new CompanionService(game,new EnvironmentService(game),new JevDecisions());
   console.log(JSON.stringify(await new GenerationWorkflow(companion,config).review(id,args[2],args[0]==='--approve')));
  }
 }
}finally{await db.$disconnect();}
