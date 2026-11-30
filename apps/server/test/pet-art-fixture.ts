import sharp from 'sharp';

export async function fixtureArt(sheet: boolean, color = '#fe8440') {
  const columns = sheet ? 4 : 1, rows = sheet ? 2 : 1, cell = 140;
  let art = '';
  for (let i = 0; i < rows * columns; i++) {
    const x = (i % columns) * cell + 70, y = Math.floor(i / columns) * cell + 72;
    art += `<ellipse cx="${x}" cy="${y}" rx="${31 + (i % 4)}" ry="43" fill="${color}"/><circle cx="${x + 12}" cy="${y - 6}" r="${i % 4 + 2}" fill="#332414"/>`;
  }
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cell * columns}" height="${cell * rows}">${art}</svg>`)).png().toBuffer();
}
