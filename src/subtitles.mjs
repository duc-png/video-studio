function srtTime(frame, fps) {
  const ms = Math.round(frame * 1000 / fps);
  const fields = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60];
  return `${fields.map(number => String(number).padStart(2, '0')).join(':')},${String(ms % 1000).padStart(3, '0')}`;
}

export function formatSrt(cues, fps) {
  return cues.map((cue, index) => `${index + 1}\n${srtTime(cue.startFrame, fps)} --> ${srtTime(cue.startFrame + cue.durationFrames, fps)}\n${cue.text}\n`).join('\n');
}
