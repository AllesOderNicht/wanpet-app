// Shared by the quality report and isolated database integration test.
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const sharp = require('sharp');

async function watercolorBoards() {
  const project = resolve(__dirname, '..');
  const pack = JSON.parse(await readFile(resolve(project, 'apps/godot/data/morning-pet.json'), 'utf8'));
  const cell = 256, tiles = [];
  for (const action of ['rest', 'sleep']) {
    for (const n of [0, 30, 60, 90]) {
      const { texture, rect } = pack.clips[action].frames[n];
      const path = resolve(project, 'assets/godot', texture.slice('res://assets/'.length));
      const [left, top, width, height] = rect;
      const frame = await sharp(path).extract({ left, top, width, height }).png().toBuffer();
      tiles.push(await sharp(frame).resize(240, 240, { fit: 'contain', background: '#00000000' })
        .extend({ top: 8, bottom: 8, left: 8, right: 8, background: '#00000000' }).png().toBuffer());
    }
  }
  const board = items => sharp({ create: { width: 4 * cell, height: 2 * cell, channels: 4, background: '#00000000' } })
    .composite(items.filter(x => x.input)).png().toBuffer();
  const grid = (frames, columns = 4) => frames.map((input, i) => ({ input, left: Math.floor((i % columns + .5) * (4 * cell / columns) - cell / 2), top: Math.floor(i / columns) * cell }));
  const clipped = await sharp(tiles[0]).extract({ left: 120, top: 0, width: 136, height: 256 })
    .extend({ left: 0, right: 120, top: 0, bottom: 0, background: '#00000000' }).png().toBuffer();
  return {
    poster: tiles[0], sheet: await board(grid(tiles)),
    bad: {
      repeat: await board(grid(tiles.map(() => tiles[0]))),
      empty: await board(grid(tiles.map((tile, index) => index === 3 ? null : tile))),
      clipped: await board(grid([clipped, ...tiles.slice(1)])),
      wrongColumns: await board(grid(tiles.slice(0, 6), 3)),
    },
  };
}
module.exports = { watercolorBoards };
