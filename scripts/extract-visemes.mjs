import { spawnSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [voicesDir, outputDir] = process.argv.slice(2);
if (!voicesDir || !outputDir) {
  throw new Error('Dùng: extract-visemes.mjs /work/voices /work/visemes');
}

const rhubarbBin = '/opt/rhubarb/Rhubarb-Lip-Sync-1.13.0-Linux/rhubarb';
const wavFiles = (await readdir(voicesDir)).filter(name => /^shot-\d+\.wav$/.test(name)).sort();
if (wavFiles.length === 0) {
  throw new Error('Không tìm thấy tệp shot-N.wav nào trong thư mục voices.');
}

const summary = [];
for (const wavName of wavFiles) {
  const shotId = wavName.replace(/\.wav$/, '');
  const wavPath = join(voicesDir, wavName);
  const outJsonPath = join(outputDir, `${shotId}.visemes.json`);

  const res = spawnSync(rhubarbBin, [
    '-r', 'phonetic',
    '-f', 'json',
    '--extendedShapes', 'GHX',
    '-o', outJsonPath,
    wavPath,
  ], { encoding: 'utf8' });

  if (res.status !== 0) {
    throw new Error(res.error?.message || res.stderr || `Rhubarb thất bại ở ${wavName}.`);
  }

  const parsed = JSON.parse(await readFile(outJsonPath, 'utf8'));
  summary.push({
    shotId,
    duration: parsed.metadata?.duration ?? 0,
    cueCount: parsed.mouthCues?.length ?? 0,
    distinctShapes: [...new Set((parsed.mouthCues ?? []).map(c => c.value))].sort(),
  });
}

await writeFile(join(outputDir, 'visemes-manifest.json'), `${JSON.stringify({
  recognizer: 'rhubarb-1.13.0-phonetic',
  license: 'MIT (Daniel S. Wolf - Rhubarb Lip Sync v1.13.0)',
  shots: summary,
}, null, 2)}\n`);
