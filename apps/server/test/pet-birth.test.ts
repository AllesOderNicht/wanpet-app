import {teamoPetArt} from '../src/teamo-pet-art';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { petPoster, petMotion } from '../src/pet-art-frames';
import { PetArtAgent, petArtSkillHash } from '../src/pet-art-agent';

import { fixtureArt } from './pet-art-fixture';

test('isolated identity skill binds private references and builds two aligned transparent loops', async () => {
  const poster = await petPoster(await fixtureArt(false)), sheet = await fixtureArt(true);
  const { idle, eat, gif } = await petMotion(sheet);
  assert.equal(idle.length, 4); assert.equal(eat.length, 4);
  const metadata = await sharp(gif, { animated: true }).metadata();
  assert.deepEqual(metadata.delay, [650, 150, 150, 350]);
  assert.ok(metadata.hasAlpha);
  assert.equal((await sharp(poster).metadata()).width, 256);
  await assert.rejects(petPoster(await sharp(poster).flatten({ background: 'white' }).png().toBuffer()));
  await assert.rejects(petMotion(await sharp(sheet).flatten({ background: 'white' }).png().toBuffer()));
  const inputs: { references: Buffer[]; prompt: string; sheet: boolean }[] = [];
  const agent = new PetArtAgent({ create: async input => { inputs.push(input); return input.sheet ? sheet : poster; } });
  await agent.base('abc', 2, '', { visualMotifs: ['依恋软毯'] }, [poster, poster]);
  await agent.animation('def', poster);
  assert.equal(inputs[0]!.references.length, 2); assert.equal(inputs[1]!.references[0], poster);
  assert.match(inputs[0]!.prompt, /依恋软毯/); assert.match(inputs[1]!.prompt, /四列两行/); assert.equal(petArtSkillHash.length, 64);
});

test('Flare sends generations and multipart edits to separate authenticated routes', async t => {
  const art = teamoPetArt('https://api.teamorouter.com/v1','fixture-token');
  const calls: Array<{url:string;init:RequestInit}> = [];
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit) => {
    calls.push({url,init});
    return Response.json({data:[{b64_json:Buffer.from('fixture').toString('base64')}]});
  });
  const input={requestId:'fixture-id',prompt:'幼猫',references:[] as Buffer[],sheet:false};
  assert.equal((await art.create(input)).toString(),'fixture');
  await art.create({...input,references:[Buffer.from([255,216,255]),Buffer.from([137,80,78,71])]});
  assert.equal(calls[0]!.url,'https://api.teamorouter.com/v1/images/generations');
  assert.equal(JSON.parse(String(calls[0]!.init.body)).model,'gpt-image-2.6-flare');
  assert.equal(new Headers(calls[0]!.init.headers).get('authorization'),'Bearer fixture-token');
  assert.equal(calls[1]!.init.redirect,'error');
  assert.equal(calls[1]!.url,'https://api.teamorouter.com/v1/images/edits');
  assert.equal((calls[1]!.init.body as FormData).getAll('image[]').length,2);
});

test('a centered inset board preserves all poses and still rejects a missing column', async () => {
  const sheet = await fixtureArt(true);
  const inset = (source: Buffer) => sharp(source).extend({left:140,right:140,top:0,bottom:0,background:'#00000000'}).png().toBuffer();
  const expanded = await petMotion(await inset(sheet));
  const original = await petMotion(sheet);
  assert.deepEqual(expanded.idle, original.idle);
  assert.deepEqual(expanded.eat, original.eat);
  const threeColumns = await sharp(sheet).extract({left:0,top:0,width:420,height:280}).png().toBuffer();
  await assert.rejects(petMotion(await inset(threeColumns)), /ART_INVALID_FRAMES/);
});
