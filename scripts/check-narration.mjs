import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { digest, loadManifest } from '../src/manifest.mjs';
import { renderRuntime, run, studioRoot } from '../src/runtime.mjs';
import { inspectVideo } from '../src/video.mjs';

const { values } = parseArgs({ options: { manifest: { type: 'string' }, video: { type: 'string' }, out: { type: 'string' }, whisper: { type: 'boolean' } } });
if (![values.manifest, values.video, values.out].every(Boolean)) throw new Error('Dùng --manifest FILE --video FILE --out THU_MUC [--whisper].');
const { manifest } = await loadManifest(values.manifest);
if (!['narrated-clip', 'episode'].includes(manifest.template) || manifest.audio !== 'required') {
  throw new Error('Cần dự án có lời đọc (narrated-clip hoặc episode có audio="required").');
}
const runtime = renderRuntime();
const mp4 = resolve(values.video);
const { streams } = await inspectVideo(runtime, mp4, manifest);
const output = resolve(values.out);
await mkdir(dirname(output), { recursive: true });
await mkdir(output);

const loudness = spawnSync(runtime.ffmpeg, [
  '-hide_banner', '-nostats', '-i', mp4, '-map', '0:a:0', '-af', 'loudnorm=I=-16:LRA=7:TP=-2:print_format=json', '-f', 'null', '-',
], { encoding: 'utf8', windowsHide: true });
assert.equal(loudness.status, 0, loudness.stderr);
const measured = JSON.parse(loudness.stderr.match(/\{\s*"input_i"[\s\S]*?\}/)[0]);
const integratedLufs = Number(measured.input_i);
const truePeakDbtp = Number(measured.input_tp);

const raw = join(output, 'speech-check.pcm');
await run(runtime.ffmpeg, ['-v', 'error', '-i', mp4, '-map', '0:a:0', '-ar', '48000', '-ac', '1', '-f', 's16le', raw]);
const pcm = await readFile(raw);
await rm(raw);
const { fps, durationFrames } = manifest.canvas;
const { cues } = manifest.narration;
const frames = Array.from({ length: durationFrames }, (_, frame) => {
  const start = Math.round(frame * 48000 / fps);
  const end = Math.min(pcm.length / 2, Math.round((frame + 1) * 48000 / fps));
  let energy = 0;
  for (let i = start; i < end; i++) energy += (pcm.readInt16LE(i * 2) / 32768) ** 2;
  return end > start && Math.sqrt(energy / (end - start)) >= 0.01;
});
const cueChecks = cues.map(cue => ({ ...cue, voicedFrames: frames.slice(cue.startFrame, cue.startFrame + cue.durationFrames).filter(Boolean).length }));
const outsideCueFrames = frames.filter((audible, frame) => audible &&
  !cues.some(cue => frame >= cue.startFrame - 1 && frame < cue.startFrame + cue.durationFrames + 1)).length;

let asr;
if (values.whisper) {
  const speech = join(studioRoot, '.runtime/speech');
  const sample = join(output, 'speech-16k.wav');
  const transcript = join(output, 'whisper');
  await run(runtime.ffmpeg, ['-v', 'error', '-i', mp4, '-map', '0:a:0', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', sample]);
  await run(join(speech, 'whisper/Release/whisper-cli.exe'), [
    '-m', join(speech, 'ggml-base-q5_1.bin'), '-f', sample, '-l', 'vi', '-t', '4', '-ng', '-oj', '-of', transcript,
  ]);
  await rm(sample);
  const recognized = JSON.parse(await readFile(`${transcript}.json`, 'utf8')).transcription.map(segment => segment.text.trim()).join(' ');
  const tokenize = content => content.normalize('NFC').toLocaleLowerCase('vi').match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const expected = tokenize(cues.map(cue => cue.text).join(' '));
  const actual = tokenize(recognized);
  let row = Array.from({ length: actual.length + 1 }, (_, index) => index);
  for (const [index, word] of expected.entries()) {
    const next = [index + 1];
    for (const [j, actualWord] of actual.entries()) next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + Number(word !== actualWord)));
    row = next;
  }
  asr = { implementation: 'whisper.cpp 1.8.4', model: 'ggml-base-q5_1', locale: 'vi', recognized, wordErrorRate: row[actual.length] / expected.length };
}

const technicalPass = Math.abs(integratedLufs + 16) <= 2 && truePeakDbtp <= -1 && outsideCueFrames === 0 && cueChecks.every(cue => cue.voicedFrames > 0);
await writeFile(join(output, 'report.json'), `${JSON.stringify({
  technicalPass, mp4Sha256: digest(await readFile(mp4)), integratedLufs, truePeakDbtp, streams, outsideCueFrames, cueChecks, asr,
}, null, 2)}\n`);
assert.ok(technicalPass, 'Lời đọc hoặc thời điểm phụ đề chưa đạt. Xem report.json.');
console.log(`Âm thanh đạt ${integratedLufs} LUFS, đỉnh ${truePeakDbtp} dBTP.`);
