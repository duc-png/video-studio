import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [plan, output] = process.argv.slice(2);
if (!plan || !output) throw new Error('Cần đường dẫn storyboard và thư mục WAV.');
const { shots } = JSON.parse(await readFile(plan, 'utf8'));
if (!Array.isArray(shots) || !shots.length || shots.length > 8) throw new Error('Storyboard không hợp lệ.');

function espeak(args, input) {
  const result = spawnSync('espeak-ng', args, { input, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.error?.message || result.stderr || 'eSpeak NG dừng bất thường.');
  return result.stdout.trim();
}

const version = espeak(['--version']).split(/\s+Data at:/)[0];
for (const [index, shot] of shots.entries()) {
  if (shot.shotId !== `shot-${index + 1}` || typeof shot.narration !== 'string' || !shot.narration.trim() || shot.narration.length > 96) {
    throw new Error('Câu đọc hoặc ID cảnh không hợp lệ.');
  }
  const filename = join(output, `${shot.shotId}.wav`);
  await writeFile(filename, Buffer.alloc(0), { flag: 'wx' });
  espeak(['-v', 'vi', '-s', '142', '-b', '1', '-w', filename, '--stdin'], shot.narration.normalize('NFC'));
}
await writeFile(join(output, 'voices.json'), `${JSON.stringify({
  source: `${version}. Giọng tổng hợp vi, tốc độ 142, từ storyboard của dự án.`,
  license: 'Lời đọc tổng hợp dùng trong thử nghiệm nội bộ. Phần mềm eSpeak NG theo GPL-3.0-or-later.',
}, null, 2)}\n`, { flag: 'wx' });
