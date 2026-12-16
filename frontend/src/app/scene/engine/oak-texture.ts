import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from 'three';

let boards: CanvasTexture | undefined;
export function oakTexture() {
  if (boards) return boards;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  let seed = 8;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  ctx.fillStyle = '#956946';
  ctx.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 16; i++) {
    const offset = Math.floor(rand() * 512);
    for (let j = -1; j < 2; j++) {
      const x = offset + 512 * j,
        y = i * 64;
      ctx.fillStyle = 'hsl(32 45% ' + (66 + rand() * 12) + '%)';
      ctx.fillRect(x, y, 511, 63);
      for (let k = 0; k < 110; k++) {
        const v = y + rand() * 63;
        ctx.strokeStyle = rand() < 0.5 ? '#67381116' : '#fff7dd25';
        ctx.beginPath();
        ctx.moveTo(x, v);
        ctx.bezierCurveTo(x + 200, v + rand() * 8 - 4, x + 340, v + rand() * 8 - 4, x + 510, v);
        ctx.stroke();
      }
    }
  }
  boards = new CanvasTexture(canvas);
  boards.colorSpace = SRGBColorSpace;
  boards.wrapS = boards.wrapT = RepeatWrapping;
  boards.repeat.set(0.32, 0.32);
  boards.anisotropy = 4;
  return boards;
}
