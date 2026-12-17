export const motionPresets = {
  'idle-breathe': {
    id: 'idle-breathe',
    label: 'Đứng thở tự nhiên',
    evaluate(t) {
      const cycle = Math.sin(t * Math.PI * 1.1);
      const blinkPhase = t % 3.2;
      return {
        bobY: cycle * 2.2,
        headTilt: Math.sin(t * 0.9) * 0.03,
        torsoLean: 0,
        leftArmAngle: 0.14 + cycle * 0.03,
        rightArmAngle: -0.14 - cycle * 0.03,
        leftLegAngle: 0,
        rightLegAngle: 0,
        blink: blinkPhase > 2.95 && blinkPhase < 3.1,
      };
    },
  },
  'walk-stride': {
    id: 'walk-stride',
    label: 'Bước đi nhịp đều',
    evaluate(t) {
      const phase = t * Math.PI * 3.2;
      const swing = Math.sin(phase);
      return {
        bobY: -Math.abs(Math.cos(phase)) * 5.5,
        headTilt: swing * 0.035,
        torsoLean: 0.05,
        leftArmAngle: -swing * 0.48,
        rightArmAngle: swing * 0.48,
        leftLegAngle: swing * 0.44,
        rightLegAngle: -swing * 0.44,
        blink: false,
      };
    },
  },
  'wave-greet': {
    id: 'wave-greet',
    label: 'Vẫy tay chào',
    evaluate(t) {
      const wave = Math.sin(t * Math.PI * 4.2);
      const blinkPhase = t % 2.8;
      return {
        bobY: Math.sin(t * Math.PI * 1.3) * 2,
        headTilt: 0.08 + wave * 0.03,
        torsoLean: -0.02,
        leftArmAngle: 0.16,
        rightArmAngle: -2.35 + wave * 0.28,
        leftLegAngle: -0.03,
        rightLegAngle: 0.03,
        blink: blinkPhase > 2.55 && blinkPhase < 2.7,
      };
    },
  },
  'nod-listen': {
    id: 'nod-listen',
    label: 'Gật đầu lắng nghe',
    evaluate(t) {
      const nodWindow = t % 2.2;
      const nod = nodWindow < 0.9 ? Math.sin((nodWindow / 0.9) * Math.PI * 2) * 0.14 : 0;
      return {
        bobY: Math.sin(t * Math.PI) * 1.8,
        headTilt: nod,
        torsoLean: 0.02,
        leftArmAngle: 0.18,
        rightArmAngle: -0.22,
        leftLegAngle: 0,
        rightLegAngle: 0,
        blink: nodWindow > 1.85 && nodWindow < 2.0,
      };
    },
  },
};

export function evaluateMotion(presetId, timeSeconds) {
  const preset = motionPresets[presetId];
  if (!preset) throw new Error(`Chuyển động không tồn tại trong thư viện: ${presetId}`);
  return preset.evaluate(timeSeconds);
}

export function blendMotions(firstId, secondId, timeSeconds, factor) {
  const w = Math.max(0, Math.min(1, factor));
  const a = evaluateMotion(firstId, timeSeconds);
  const b = evaluateMotion(secondId, timeSeconds);
  return {
    bobY: a.bobY * (1 - w) + b.bobY * w,
    headTilt: a.headTilt * (1 - w) + b.headTilt * w,
    torsoLean: a.torsoLean * (1 - w) + b.torsoLean * w,
    leftArmAngle: a.leftArmAngle * (1 - w) + b.leftArmAngle * w,
    rightArmAngle: a.rightArmAngle * (1 - w) + b.rightArmAngle * w,
    leftLegAngle: a.leftLegAngle * (1 - w) + b.leftLegAngle * w,
    rightLegAngle: a.rightLegAngle * (1 - w) + b.rightLegAngle * w,
    blink: w < 0.5 ? a.blink : b.blink,
  };
}
