export const VALID_VISEMES = new Set(['X', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
export const OPEN_VISEMES = new Set(['B', 'C', 'D', 'E', 'F', 'G', 'H']);

export function validateRhubarbTrack(track) {
  if (!track || !Array.isArray(track.mouthCues) || track.mouthCues.length === 0) {
    throw new Error('Dữ liệu khẩu hình Rhubarb thiếu mảng mouthCues.');
  }
  let cursor = 0;
  for (const [idx, cue] of track.mouthCues.entries()) {
    if (typeof cue.start !== 'number' || typeof cue.end !== 'number' || cue.end < cue.start) {
      throw new Error(`Cue khẩu hình #${idx} có start/end không hợp lệ.`);
    }
    if (cue.start < cursor - 0.002) {
      throw new Error(`Cue khẩu hình #${idx} bị chồng lấn thời gian (${cue.start} < ${cursor}).`);
    }
    if (!VALID_VISEMES.has(cue.value)) {
      throw new Error(`Mã khẩu hình không thuộc chuẩn Preston Blair/Rhubarb: ${cue.value}`);
    }
    cursor = cue.end;
  }
  return track.mouthCues;
}

export function visemeAt(mouthCues, localSpeechSeconds) {
  if (localSpeechSeconds < 0) return 'X';
  for (const cue of mouthCues) {
    if (localSpeechSeconds >= cue.start && localSpeechSeconds < cue.end) {
      return cue.value;
    }
  }
  return 'X';
}

export function sceneVisemeAt(mouthCues, sceneTimeSeconds, leadSeconds = 0.2, maxSpeechSeconds = Infinity) {
  const speechTime = sceneTimeSeconds - leadSeconds;
  if (speechTime < 0 || speechTime > maxSpeechSeconds) return 'X';
  return visemeAt(mouthCues, speechTime);
}
