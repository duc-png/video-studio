import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { run, studioRoot } from '../src/runtime.mjs';

const sharedDir = join(studioRoot, '.runtime/lemo/studio-2d');
await mkdir(sharedDir, { recursive: true });
await copyFile(join(studioRoot, 'src/motion-library.mjs'), join(sharedDir, 'motion-library.mjs'));
await copyFile(join(studioRoot, 'src/character-2d.mjs'), join(sharedDir, 'character-2d.mjs'));
await copyFile(join(studioRoot, 'fixtures/animation-2d/character-minh.json'), join(sharedDir, 'character-minh.json'));

const scenes = [
  ['outputs/animation-2d/scenes/scene-1', 'fixtures/animation-2d/scene-1', 'minh-scene-1', '5'],
  ['outputs/animation-2d/scenes/scene-2', 'fixtures/animation-2d/scene-2', 'minh-scene-2', '5'],
];

for (const args of scenes) {
  await run(process.execPath, [join(studioRoot, 'scripts/render-lemo-scene.mjs'), ...args], { cwd: studioRoot });
}
console.log('Đã render xong 2 cảnh nhân vật Minh 2D.');
