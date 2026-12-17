export function drawCharacterMinh(ctx, spec, pose, { x, y, scale = 1, facing = 1 } = {}) {
  const { palette, proportions: p } = spec;
  ctx.save();
  ctx.translate(x, y + pose.bobY * scale);
  ctx.scale(scale * facing, scale);

  const hipY = -p.legLength;
  const shoulderY = hipY - p.torsoHeight;
  const neckY = shoulderY - 4;
  const headY = neckY - p.headRadius + 2;

  function drawLimb(ox, oy, length, width, angle, color, shoeColor) {
    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(-width / 2, 0, width, length, width / 2);
    ctx.fill();
    if (shoeColor) {
      ctx.fillStyle = shoeColor;
      ctx.beginPath();
      ctx.roundRect(-width / 2 - 2, length - 12, width + 10, 14, 6);
      ctx.fill();
    }
    ctx.restore();
  }

  // Chân sau và tay sau
  drawLimb(-11, hipY, p.legLength, 16, pose.leftLegAngle, palette.pants, palette.shoes);
  ctx.save();
  ctx.translate(0, hipY);
  ctx.rotate(pose.torsoLean);
  drawLimb(-p.torsoWidth / 2 + 4, -p.torsoHeight + 10, p.armLength, 14, pose.leftArmAngle, palette.shirt, null);

  // Thân áo cam đất
  ctx.fillStyle = palette.shirt;
  ctx.beginPath();
  ctx.roundRect(-p.torsoWidth / 2, -p.torsoHeight, p.torsoWidth, p.torsoHeight, 16);
  ctx.fill();

  // Khăn quàng vàng nghệ (điểm nhận diện khóa)
  ctx.fillStyle = palette.scarf;
  ctx.beginPath();
  ctx.roundRect(-p.torsoWidth / 2 - 3, -p.torsoHeight - 4, p.torsoWidth + 6, p.scarfHeight, 8);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(8, -p.torsoHeight + 8, 13, 28, 5);
  ctx.fill();

  ctx.restore();

  // Chân trước
  drawLimb(11, hipY, p.legLength, 16, pose.rightLegAngle, palette.pants, palette.shoes);

  // Tay trước và bàn tay
  ctx.save();
  ctx.translate(0, hipY);
  ctx.rotate(pose.torsoLean);
  ctx.save();
  ctx.translate(p.torsoWidth / 2 - 4, -p.torsoHeight + 10);
  ctx.rotate(pose.rightArmAngle);
  ctx.fillStyle = palette.shirt;
  ctx.beginPath();
  ctx.roundRect(-7, 0, 14, p.armLength, 7);
  ctx.fill();
  ctx.fillStyle = palette.skin;
  ctx.beginPath();
  ctx.arc(0, p.armLength + 3, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Đầu, khuôn mặt và chỏm tóc mái xanh đen
  ctx.save();
  ctx.translate(0, headY - hipY);
  ctx.rotate(pose.headTilt);
  ctx.fillStyle = palette.skin;
  ctx.beginPath();
  ctx.arc(0, 0, p.headRadius, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = palette.hair;
  ctx.beginPath();
  ctx.arc(0, -6, p.headRadius + 2, Math.PI * 0.98, Math.PI * 2.08);
  ctx.closePath();
  ctx.fill();
  // Chỏm tóc mái đặc trưng
  ctx.beginPath();
  ctx.moveTo(10, -p.headRadius - 2);
  ctx.quadraticCurveTo(22, -p.headRadius - 15, 26, -p.headRadius - 3);
  ctx.closePath();
  ctx.fill();

  // Mắt
  ctx.fillStyle = palette.hair;
  if (pose.blink) {
    ctx.fillRect(8, -2, 8, 2.5);
  } else {
    ctx.beginPath();
    ctx.arc(12, -2, 3.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Khẩu hình 2D (tùy chọn theo chuẩn Rhubarb X, A..H; giữ tương thích ngược khi không truyền pose.viseme)
  if (pose.viseme) {
    const mx = 12;
    const my = 13;
    const cavity = '#591d2b';
    const tongue = '#c84b73';
    ctx.save();
    switch (pose.viseme) {
      case 'X':
      case 'A':
        ctx.strokeStyle = cavity;
        ctx.lineWidth = pose.viseme === 'A' ? 3.2 : 2.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(mx - 5, my);
        ctx.lineTo(mx + (pose.viseme === 'A' ? 6 : 5), my);
        ctx.stroke();
        break;
      case 'B':
        ctx.fillStyle = cavity;
        ctx.beginPath();
        ctx.roundRect(mx - 6, my - 3, 12, 6, 2.5);
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(mx - 4.5, my - 2.2, 9, 2);
        break;
      case 'C':
        ctx.fillStyle = cavity;
        ctx.beginPath();
        ctx.ellipse(mx, my + 0.5, 6.5, 5.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = tongue;
        ctx.beginPath();
        ctx.ellipse(mx, my + 3.2, 4.2, 2.1, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'D':
        ctx.fillStyle = cavity;
        ctx.beginPath();
        ctx.ellipse(mx, my + 1.5, 7.4, 7.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(mx - 4.8, my - 4.6, 9.6, 2.3);
        ctx.fillStyle = tongue;
        ctx.beginPath();
        ctx.ellipse(mx, my + 5.2, 4.8, 2.6, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'E':
        ctx.fillStyle = cavity;
        ctx.beginPath();
        ctx.ellipse(mx + 0.5, my + 1, 5.2, 6.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = tongue;
        ctx.beginPath();
        ctx.ellipse(mx + 0.5, my + 4.2, 3.3, 2, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'F':
        ctx.fillStyle = cavity;
        ctx.beginPath();
        ctx.arc(mx + 1.5, my + 0.8, 4.1, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'G':
        ctx.fillStyle = cavity;
        ctx.beginPath();
        ctx.roundRect(mx - 5.5, my - 2.5, 11, 5.2, 2);
        ctx.fill();
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(mx - 4.5, my - 2.2, 9, 2.4);
        break;
      case 'H':
        ctx.fillStyle = cavity;
        ctx.beginPath();
        ctx.ellipse(mx, my + 1, 6.4, 5.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = tongue;
        ctx.beginPath();
        ctx.ellipse(mx + 0.5, my + 0.5, 3.6, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
    }
    ctx.restore();
  }
  ctx.restore();
  ctx.restore();

  ctx.restore();
}
