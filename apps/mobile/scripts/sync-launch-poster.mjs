import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const fromRoot = path => new URL('../../../' + path, import.meta.url);
const gif = await readFile(fromRoot('assets/ui/loading/pet-parade.gif'));
const metadata = await sharp(gif, {animated: true}).metadata();
if (metadata.width !== 384 || metadata.pageHeight !== 112 || !(metadata.pages > 1) || metadata.loop !== 0) {
  throw new Error('Expected a 384 × 112 looping GIF for the pet loading indicator');
}
const poster = await sharp(gif, {page: 0, pages: 1}).png().toBuffer();
const files = [
  'assets/ui/loading/pet-parade-poster.png',
  'apps/mobile/ios/WanpetMobile/Images.xcassets/PetLoading.imageset/pet-parade-poster.png',
  'apps/mobile/android/app/src/main/res/drawable-nodpi/pet_parade_poster.png',
].map(target => ({target, data: poster}));
// Android 12+ fits this square to its system icon viewport. Padding a single bitmap
// preserves the 160dp poster under the OS circular mask at every screen density.
const icon = await sharp(poster).resize(480, 140).extend({
  top: 362, bottom: 362, left: 192, right: 192, background: '#00000000',
}).png().toBuffer();
files.push({target: 'apps/mobile/android/app/src/main/res/drawable-nodpi/pet_loading_system_icon.png', data: icon});
for (const {target, data} of files) {
  if (process.argv.includes('--check')) {
    const installed = await readFile(fromRoot(target));
    if (!installed.equals(data)) throw new Error('Loading poster differs from GIF first frame: ' + target);
  } else {
    await writeFile(fromRoot(target), data);
  }
}
