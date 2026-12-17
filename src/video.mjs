import { run } from './runtime.mjs';

export async function probeVideo(runtime, filename) {
  return JSON.parse(await run(runtime.ffprobe, [
    '-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', filename,
  ], { capture: true }));
}

export async function inspectVideo(runtime, filename, manifest, { decode = true, source = false } = {}) {
  const probe = await probeVideo(runtime, filename);
  const { width, height, fps } = manifest.canvas;
  const durationFrames = source ? manifest.scene.durationFrames : manifest.canvas.durationFrames ?? manifest.scene.durationFrames;
  const stream = probe.streams.find(stream => stream.codec_type === 'video');
  const expectedSeconds = durationFrames / fps;
  const videoSeconds = Number(stream?.duration ?? probe.format.duration);
  const formatSeconds = Number(probe.format.duration);
  const pixelFormats = source ? ['yuv420p', 'yuvj420p'] : ['yuv420p'];
  const expectAudio = !source && manifest.audio === 'required';
  const audio = probe.streams.find(stream => stream.codec_type === 'audio');
  const containerTolerance = expectAudio ? 1 / fps : 0.001;
  if (probe.streams.length !== (expectAudio ? 2 : 1) || !stream || stream.width !== width || stream.height !== height ||
    stream.codec_name !== 'h264' || !pixelFormats.includes(stream.pix_fmt) || stream.avg_frame_rate !== `${fps}/1` ||
    stream.r_frame_rate !== `${fps}/1` || Number(stream.nb_read_frames) !== durationFrames ||
    !Number.isFinite(videoSeconds) || Math.abs(videoSeconds - expectedSeconds) > 0.001 ||
    !Number.isFinite(formatSeconds) || Math.abs(formatSeconds - expectedSeconds) > containerTolerance ||
    !probe.format.format_name.split(',').includes('mp4')) {
    throw new Error('MP4 không khớp thông số hình hoặc số luồng trong manifest.');
  }
  if (expectAudio && (audio?.codec_name !== 'aac' || !Number.isFinite(Number(audio.duration)) ||
    Math.abs(Number(audio.duration) - expectedSeconds) > 1 / fps)) throw new Error('Luồng AAC thiếu hoặc sai thời lượng.');
  if (decode) await run(runtime.ffmpeg, ['-v', 'error', '-xerror', '-i', filename, '-f', 'null', '-']);
  return probe;
}
