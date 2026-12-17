import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFile, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [planPath, outputDir] = process.argv.slice(2);
if (!planPath || !outputDir) {
  throw new Error('Dùng: synthesize-piper.mjs /work/plan.json /work/voices');
}

const { shots } = JSON.parse(await readFile(planPath, 'utf8'));
if (!Array.isArray(shots) || shots.length === 0 || shots.length > 8) {
  throw new Error('Storyboard không hợp lệ (cần 1..8 cảnh).');
}

const modelPath = '/opt/models/vi_VN-vais1000-medium.onnx';
const modelCardPath = '/opt/models/MODEL_CARD.txt';
const modelSha256 = createHash('sha256').update(await readFile(modelPath)).digest('hex');

for (const [index, shot] of shots.entries()) {
  if (shot.shotId !== `shot-${index + 1}` || typeof shot.narration !== 'string' || !shot.narration.trim() || shot.narration.length > 160) {
    throw new Error(`Câu đọc hoặc ID cảnh không hợp lệ tại vị trí ${index + 1}.`);
  }
  const wavPath = join(outputDir, `${shot.shotId}.wav`);
  await writeFile(wavPath, Buffer.alloc(0), { flag: 'wx' });

  const res = spawnSync('/opt/piper/piper', [
    '--model', modelPath,
    '--output_file', wavPath,
    '--sentence_silence', '0.12',
  ], {
    input: `${shot.narration.normalize('NFC').trim()}\n`,
    encoding: 'utf8',
    env: { ...process.env, LD_LIBRARY_PATH: '/opt/piper' },
  });

  if (res.status !== 0) {
    throw new Error(res.error?.message || res.stderr || `Piper dừng bất thường ở ${shot.shotId}.`);
  }
  const info = await stat(wavPath);
  if (info.size <= 44) {
    throw new Error(`Tệp WAV Piper sinh ra rỗng ở ${shot.shotId}.`);
  }
}

await copyFile(modelCardPath, join(outputDir, 'MODEL_CARD.txt'));
const modelCardText = (await readFile(modelCardPath, 'utf8')).trim();

await writeFile(join(outputDir, 'voices.json'), `${JSON.stringify({
  engine: 'piper-2023.11.14-2',
  model: 'vi_VN-vais1000-medium.onnx',
  modelSha256,
  source: 'Piper Neural TTS 2023.11.14-2 với mô hình vi_VN-vais1000-medium (VAIS-1000 Vietnamese Speech Synthesis Corpus).',
  license: 'Mã nguồn Piper & piper-voices theo MIT; tập dữ liệu VAIS-1000 theo CC BY 4.0 (ghi công kèm MODEL_CARD.txt; tầng phonemizer espeak-ng chạy tách biệt qua container CLI).',
  modelCard: modelCardText,
}, null, 2)}\n`, { flag: 'wx' });
