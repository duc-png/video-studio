import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { run, studioRoot } from '../src/runtime.mjs';

const visemesDir = join(studioRoot, 'outputs/lipsync-2d/visemes');
const sharedDir = join(studioRoot, '.runtime/lemo/studio-2d');
await mkdir(sharedDir, { recursive: true });

for (const file of ['motion-library.mjs', 'character-2d.mjs', 'lipsync-2d.mjs']) {
  await copyFile(join(studioRoot, 'src', file), join(sharedDir, file));
}
await copyFile(join(studioRoot, 'fixtures/animation-2d/character-minh.json'), join(sharedDir, 'character-minh.json'));
await copyFile(join(visemesDir, 'shot-1.visemes.json'), join(sharedDir, 'shot-1.visemes.json'));
await copyFile(join(visemesDir, 'shot-2.visemes.json'), join(sharedDir, 'shot-2.visemes.json'));

const v1 = JSON.parse(await readFile(join(visemesDir, 'shot-1.visemes.json'), 'utf8'));
const v2 = JSON.parse(await readFile(join(visemesDir, 'shot-2.visemes.json'), 'utf8'));

// Đảm bảo độ dài video nguồn từng cảnh >= lead(6) + speech + tail(12) khung ở 30fps
const sec1 = Math.ceil((v1.metadata.duration + 0.8));
const sec2 = Math.ceil((v2.metadata.duration + 0.8));
await writeFile(join(sharedDir, 'lipsync-timing.json'), JSON.stringify({ scene1Seconds: sec1, scene2Seconds: sec2 }, null, 2));

await run(process.execPath, [
  join(studioRoot, 'scripts/render-lemo-scene.mjs'),
  join(studioRoot, 'outputs/lipsync-2d/scenes/scene-1'),
  'fixtures/lipsync-2d/scene-1',
  'minh-lipsync-1',
  String(sec1),
], { cwd: studioRoot });

await run(process.execPath, [
  join(studioRoot, 'scripts/render-lemo-scene.mjs'),
  join(studioRoot, 'outputs/lipsync-2d/scenes/scene-2'),
  'fixtures/lipsync-2d/scene-2',
  'minh-lipsync-2',
  String(sec2),
], { cwd: studioRoot });

console.log(`Đã render xong 2 cảnh Minh khớp khẩu hình 2D (${sec1}s và ${sec2}s).`);
