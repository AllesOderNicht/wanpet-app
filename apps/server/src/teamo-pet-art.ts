import sharp from 'sharp';
import { ArtFailure, type PetArtProvider } from './pet-art-agent';

export function teamoPetArt(baseUrl: string, apiKey: string): PetArtProvider {
  return { async create({prompt, references, sheet, requestId}) {
    let editMask: Buffer | undefined;
    if (sheet && references.length === 1) {
      const cell = await sharp(references[0]).resize(256,256,{fit:'contain',background:'#00000000'}).png().toBuffer();
      const layers = Array.from({length:8}, (_,index) => ({
        input:cell, left:(index % 4)*384 + 64, top:Math.floor(index / 4)*384 + 64,
      }));
      references = [await sharp({create:{width:1536,height:768,channels:4,background:'#00000000'}}).composite(layers).png().toBuffer()];
      // Protect the transparent gutters between cells while leaving room to move inside each cell.
      const editable = await sharp({create:{width:336,height:336,channels:4,background:'#ffffffff'}}).png().toBuffer();
      editMask = await sharp({create:{width:1536,height:768,channels:4,background:'#ffffffff'}})
        .composite(layers.map(({left,top}) => ({input:editable,left:left-40,top:top-40,blend:'dest-out' as const}))).png().toBuffer();
      prompt += '\n参考图已经按四列两行排好八只同一角色。逐格修改姿势，全身只占单格中间一半，各格四周保留至少 20% 透明留白，耳尖、尾尖、脚底全部留在格内。严格保留每格中心和间距。不要移动、放大或重新排列角色。';
    }
    const fields = {model:'gpt-image-2.6-flare', prompt, size:sheet ? '1536x768' : '1024x1024', output_format:'png', background:'transparent'};
    const headers: Record<string,string> = {Authorization:'Bearer ' + apiKey, 'X-Client-Request-Id':requestId};
    let body: FormData | string;
    if (references.length) {
      const form = new FormData();
      for (const [key,value] of Object.entries(fields)) form.append(key,value);
      for (const [index,reference] of references.entries()) {
        const jpeg = reference[0] === 0xff && reference[1] === 0xd8;
        const blob = new Blob([Uint8Array.from(reference)], {type:jpeg ? 'image/jpeg' : 'image/png'});
        form.append(references.length === 1 ? 'image' : 'image[]', blob, 'reference-' + index + (jpeg ? '.jpg' : '.png'));
      }
      if (editMask) form.append('mask', new Blob([Uint8Array.from(editMask)], {type:'image/png'}), 'editable-cells.png');
      body = form;
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(fields);
    }
    const response = await fetch(baseUrl + '/images/' + (references.length ? 'edits' : 'generations'), {
      method:'POST', headers, body, redirect:'error', signal:AbortSignal.timeout(360000),
    });
    const receipt = response.headers.get('x-request-id');
    if (receipt && /^[a-zA-Z0-9_-]{1,128}$/.test(receipt)) {
      console.info(JSON.stringify({event:'pet_art_provider_receipt', requestId, providerRequestId:receipt}));
    }
    if (!response.ok) {
      console.warn(JSON.stringify({event:'pet_art_http_error', status:response.status, requestId}));
      await response.body?.cancel();
      throw new ArtFailure([400,401,402,403,404,413,422,429].includes(response.status) ? 'ART_PROVIDER_FAILED' : 'ART_UPSTREAM_UNKNOWN');
    }
    const payload = await response.json() as {data?: {b64_json?: string}[]};
    const encoded = payload.data?.[0]?.b64_json;
    if (!encoded) throw new ArtFailure('ART_UPSTREAM_UNKNOWN');
    return Buffer.from(encoded, 'base64');
  }};
}
