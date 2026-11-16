import sharp from 'sharp';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {crc32} from 'node:zlib';

const source=process.argv[2];
if(!source)throw new Error('Usage: node scripts/prepare-chat-pet.mjs SOURCE_SHEET.png');
const out=resolve('assets/ui/chat-pet');
await mkdir(out,{recursive:true});
const {prompt}=JSON.parse(await readFile(resolve(out,'provenance.json'),'utf8'));
assert.ok(typeof prompt==='string'&&prompt.length>0,'provenance.json must contain the exact generation prompt');
const promptData=Buffer.from(`impeccable:prompt\0${prompt}`,'utf8'),promptChunk=Buffer.alloc(promptData.length+12);
promptChunk.writeUInt32BE(promptData.length,0);promptChunk.write('tEXt',4,'ascii');promptData.copy(promptChunk,8);
promptChunk.writeUInt32BE(crc32(promptChunk.subarray(4,-4)),promptChunk.length-4);
async function writePng(name,data){
 const png=await sharp(data,{raw:{width:256,height:256,channels:4}}).png().toBuffer();
 assert.equal(png.toString('ascii',png.length-8,png.length-4),'IEND');
 await writeFile(resolve(out,name),Buffer.concat([png.subarray(0,-12),promptChunk,png.subarray(-12)]));
}
const sheet=sharp(source),meta=await sheet.metadata();
assert.equal(meta.width,1024);assert.equal(meta.height,1536);assert.ok(meta.hasAlpha);
const keys=['calm','happy','curious','thinking','sad','sleepy'];
const faceRect={x:76,y:132,width:136,height:80};
function bounds(data){
 let left=256,top=256,right=0,bottom=0;
 for(let y=0;y<256;y++)for(let x=0;x<256;x++)if(data[(y*256+x)*4+3]>64){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
 assert.ok(right>left&&bottom>top);return{left,top,width:right-left+1,height:bottom-top+1};
}
const base=await sheet.clone().extract({left:0,top:0,width:256,height:256}).ensureAlpha().raw().toBuffer();
const box=bounds(base);
await writePng('template.png',base);
for(let row=0;row<6;row++)for(let col=0;col<4;col++){
 const tile=await sheet.clone().extract({left:col*256,top:row*256,width:256,height:256}).ensureAlpha().raw().toBuffer();
 const crop=bounds(tile);
 const aligned=await sharp(tile,{raw:{width:256,height:256,channels:4}}).extract(crop).resize(box.width,box.height,{fit:'fill'}).ensureAlpha().raw().toBuffer();
 const result=Buffer.from(base);
 // Immutable template outside a feathered facial region prevents head and paw jitter.
 for(let y=faceRect.y;y<faceRect.y+faceRect.height;y++)for(let x=faceRect.x;x<faceRect.x+faceRect.width;x++){
  const radius=Math.hypot((x-(faceRect.x+faceRect.width/2))/(faceRect.width/2),(y-(faceRect.y+faceRect.height/2))/(faceRect.height/2));
  if(radius>=1)continue;
  const src=((y-box.top)*box.width+x-box.left)*4,dst=(y*256+x)*4;
  // Transparent source pixels must not paint their hidden RGB into the fixed template.
  const weight=Math.min(1,(1-radius)*8)*aligned[src+3]/255;
  for(let channel=0;channel<3;channel++)result[dst+channel]=Math.round(base[dst+channel]*(1-weight)+aligned[src+channel]*weight);
 }
 await writePng(`${keys[row]}-${col}.png`,result);
}
await writeFile(resolve(out,'manifest.json'),JSON.stringify({width:256,height:256,faceRect,pawBaseline:252,frameDurationsMs:[2200,90,120,90],keys,source:'image_gen; original calico identity; fixed template with facial-frame patches'},null,2)+'\n');
console.log('Prepared 24 registered facial frames and immutable head/paws template.');
