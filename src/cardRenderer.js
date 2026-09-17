const { createCanvas, loadImage } = require('@napi-rs/canvas');
const path = require('path');
const { formatMoney } = require('./utils');

const WIDTH = 1000;
const SHOP_WIDTH = 1300;
const PROFILE_HEIGHT = 724;
const INFO_HEIGHT = 660;
const SHOP_HEIGHT = 990;
const PAD = 40;
const DUCK_EVOLUTION_STAGES = 15;
const duckImageCache = new Map();

function duckImagePath(stage) {
  const clamped = Math.min(DUCK_EVOLUTION_STAGES, Math.max(1, stage));
  return path.join(__dirname, '..', 'assets', 'duck', `${clamped}.png`);
}

async function loadDuckImage(stage) {
  const clamped = Math.min(DUCK_EVOLUTION_STAGES, Math.max(1, stage));
  if (!duckImageCache.has(clamped)) {
    duckImageCache.set(clamped, loadImage(duckImagePath(clamped)));
  }
  return duckImageCache.get(clamped);
}

const fruitImageCache = new Map();

function fruitImagePath(key) {
  return path.join(__dirname, '..', 'assets', 'fruit', `${key}.png`);
}

async function loadFruitImage(key) {
  if (!fruitImageCache.has(key)) {
    fruitImageCache.set(key, loadImage(fruitImagePath(key)));
  }
  return fruitImageCache.get(key);
}
const ACCENT = '#6C8CFF';
const ACCENT_SOFT = 'rgba(108, 140, 255, 0.16)';
const BG_TOP = '#171923';
const BG_BOTTOM = '#0E0F16';
const TEXT_MAIN = '#F5F6FA';
const TEXT_MUTED = '#8A8FA3';

const FONT = "'Segoe UI', 'Helvetica Neue', Arial, sans-serif";

function roundedRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawGlow(ctx, cx, cy, radius, color) {
  const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
}

function fitText(ctx, text, maxWidth, maxSize, minSize, weight) {
  let size = maxSize;
  while (size > minSize) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }

  ctx.font = `${weight} ${size}px ${FONT}`;
  let display = text;
  if (ctx.measureText(display).width > maxWidth) {
    while (display.length > 1 && ctx.measureText(display + '…').width > maxWidth) {
      display = display.slice(0, -1);
    }
    display += '…';
  }

  return { size, text: display };
}

function initCard(width, height) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  roundedRectPath(ctx, 0, 0, width, height, 32);
  ctx.clip();

  const bgGradient = ctx.createLinearGradient(0, 0, width, height);
  bgGradient.addColorStop(0, BG_TOP);
  bgGradient.addColorStop(1, BG_BOTTOM);
  ctx.fillStyle = bgGradient;
  ctx.fillRect(0, 0, width, height);

  drawGlow(ctx, 150, 60, 320, 'rgba(108, 140, 255, 0.10)');
  drawGlow(ctx, width - 100, height - 60, 260, 'rgba(108, 140, 255, 0.06)');

  roundedRectPath(ctx, 0, 0, width, height, 32);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.stroke();

  return canvas;
}

async function drawHeader(ctx, { avatarURL, username, label }) {
  const avatarSize = 200;
  const avatarX = PAD;
  const avatarY = 48;
  const avatarCx = avatarX + avatarSize / 2;
  const avatarCy = avatarY + avatarSize / 2;

  drawGlow(ctx, avatarCx, avatarCy, avatarSize * 0.85, 'rgba(108, 140, 255, 0.22)');

  try {
    const avatar = await loadImage(avatarURL);
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarSize / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(avatar, avatarX, avatarY, avatarSize, avatarSize);
    ctx.restore();
  } catch {
    ctx.fillStyle = ACCENT_SOFT;
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarSize / 2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarSize / 2 + 3, 0, Math.PI * 2);
  ctx.lineWidth = 4;
  ctx.strokeStyle = ACCENT;
  ctx.stroke();

  const textX = avatarX + avatarSize + 40;
  const rightEdge = WIDTH - PAD;

  ctx.textAlign = 'left';
  ctx.fillStyle = TEXT_MUTED;
  ctx.font = `600 20px ${FONT}`;
  ctx.fillText(label.toUpperCase(), textX, avatarY + 34);

  const maxUsernameWidth = rightEdge - textX;
  const fittedName = fitText(ctx, username, maxUsernameWidth, 60, 32, 'bold');
  ctx.fillStyle = TEXT_MAIN;
  ctx.font = `bold ${fittedName.size}px ${FONT}`;
  ctx.fillText(fittedName.text, textX, avatarY + 96);

  return { textX, rightEdge, avatarBottom: avatarY + avatarSize };
}

function drawCoinIcon(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ACCENT_SOFT;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = ACCENT;
  ctx.font = `bold ${size * 0.5}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('$', size / 2, size / 2 + 1);
  ctx.restore();
}

function drawVoiceIcon(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ACCENT_SOFT;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = size * 0.09;
  ctx.lineCap = 'round';

  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.22;

  ctx.beginPath();
  ctx.arc(cx, cy - size * 0.02, r, Math.PI * 1.1, Math.PI * 1.9);
  ctx.stroke();

  ctx.fillStyle = ACCENT;
  ctx.beginPath();
  ctx.roundRect(cx - r - size * 0.07, cy + size * 0.02, size * 0.12, size * 0.22, size * 0.05);
  ctx.fill();

  ctx.beginPath();
  ctx.roundRect(cx + r - size * 0.05, cy + size * 0.02, size * 0.12, size * 0.22, size * 0.05);
  ctx.fill();

  ctx.restore();
}

function drawPawIcon(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ACCENT_SOFT;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = ACCENT;
  const cx = size / 2;
  const cy = size / 2;

  ctx.beginPath();
  ctx.ellipse(cx, cy + size * 0.1, size * 0.2, size * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();

  const toe = size * 0.09;
  const toeOffsets = [
    [-size * 0.18, -size * 0.1],
    [-size * 0.06, -size * 0.18],
    [size * 0.06, -size * 0.18],
    [size * 0.18, -size * 0.1],
  ];
  for (const [dx, dy] of toeOffsets) {
    ctx.beginPath();
    ctx.ellipse(cx + dx, cy + dy, toe, toe * 0.85, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawDuckFace(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);

  const cx = size / 2;
  const cy = size / 2;
  const headR = size * 0.33;

  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#1B1F2A';
  ctx.lineWidth = size * 0.045;

  // Kręcony czub piórek.
  ctx.fillStyle = '#FFC93C';
  ctx.beginPath();
  ctx.moveTo(cx - headR * 0.3, cy - headR * 0.82);
  ctx.quadraticCurveTo(cx - headR * 0.38, cy - headR * 1.25, cx - headR * 0.08, cy - headR * 1.1);
  ctx.quadraticCurveTo(cx, cy - headR * 1.5, cx + headR * 0.22, cy - headR * 1.05);
  ctx.quadraticCurveTo(cx + headR * 0.12, cy - headR * 0.75, cx - headR * 0.02, cy - headR * 0.82);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Głowa.
  ctx.beginPath();
  ctx.arc(cx, cy + size * 0.02, headR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Oczy.
  ctx.fillStyle = '#1B1F2A';
  const eyeDX = headR * 0.42;
  const eyeY = cy - headR * 0.06;
  const eyeR = size * 0.045;
  ctx.beginPath();
  ctx.arc(cx - eyeDX, eyeY, eyeR, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx + eyeDX, eyeY, eyeR, 0, Math.PI * 2);
  ctx.fill();

  // Dziób z uśmiechem.
  const billW = headR * 1.05;
  const billH = headR * 0.6;
  const billY = cy + headR * 0.42;
  ctx.fillStyle = '#F5893C';
  ctx.beginPath();
  ctx.ellipse(cx, billY, billW / 2, billH / 2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.lineWidth = size * 0.03;
  ctx.beginPath();
  ctx.moveTo(cx - billW * 0.28, billY - billH * 0.02);
  ctx.quadraticCurveTo(cx, billY + billH * 0.3, cx + billW * 0.28, billY - billH * 0.02);
  ctx.stroke();

  ctx.restore();
}

function drawMessageIcon(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ACCENT_SOFT;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = ACCENT;
  const bw = size * 0.56;
  const bh = size * 0.38;
  const bx = size / 2 - bw / 2;
  const by = size / 2 - bh / 2 - size * 0.04;

  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, size * 0.09);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(bx + bw * 0.24, by + bh);
  ctx.lineTo(bx + bw * 0.12, by + bh + size * 0.12);
  ctx.lineTo(bx + bw * 0.42, by + bh);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawStreamIcon(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ACCENT_SOFT;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();

  const mw = size * 0.56;
  const mh = size * 0.38;
  const mx = size / 2 - mw / 2;
  const my = size / 2 - mh / 2 - size * 0.06;

  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = size * 0.07;
  ctx.beginPath();
  ctx.roundRect(mx, my, mw, mh, size * 0.06);
  ctx.stroke();

  ctx.fillStyle = ACCENT;
  ctx.beginPath();
  ctx.roundRect(size / 2 - size * 0.16, my + mh + size * 0.08, size * 0.32, size * 0.05, size * 0.02);
  ctx.fill();

  const cx = size / 2;
  const cy = my + mh / 2;
  const s = size * 0.09;
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.6, cy - s);
  ctx.lineTo(cx - s * 0.6, cy + s);
  ctx.lineTo(cx + s * 0.8, cy);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawGameIcon(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ACCENT_SOFT;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = ACCENT;
  const bw = size * 0.64;
  const bh = size * 0.36;
  const bx = size / 2 - bw / 2;
  const by = size / 2 - bh / 2;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, bh / 2);
  ctx.fill();

  ctx.fillStyle = BG_TOP;
  ctx.beginPath();
  ctx.arc(bx + bw * 0.74, by + bh * 0.32, size * 0.045, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(bx + bw * 0.87, by + bh * 0.5, size * 0.045, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.roundRect(bx + bw * 0.15, by + bh * 0.4, bw * 0.14, bh * 0.2, size * 0.015);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(bx + bw * 0.1, by + bh * 0.44, bw * 0.24, bh * 0.12, size * 0.015);
  ctx.fill();

  ctx.restore();
}

function drawMusicIcon(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ACCENT_SOFT;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = ACCENT;
  const cx = size / 2;
  const cy = size / 2;

  ctx.beginPath();
  ctx.ellipse(cx - size * 0.12, cy + size * 0.16, size * 0.11, size * 0.085, -0.3, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.roundRect(cx - size * 0.02, cy - size * 0.28, size * 0.05, size * 0.42, size * 0.02);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx + size * 0.03, cy - size * 0.28);
  ctx.quadraticCurveTo(cx + size * 0.24, cy - size * 0.22, cx + size * 0.19, cy - size * 0.04);
  ctx.quadraticCurveTo(cx + size * 0.07, cy - size * 0.1, cx + size * 0.03, cy - size * 0.13);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawFruitIcon(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ACCENT_SOFT;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = ACCENT;
  const cx = size / 2;
  const cy = size / 2 + size * 0.03;

  ctx.beginPath();
  ctx.ellipse(cx - size * 0.09, cy + size * 0.02, size * 0.16, size * 0.18, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx + size * 0.09, cy + size * 0.02, size * 0.16, size * 0.18, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, cy + size * 0.06, size * 0.2, size * 0.17, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = size * 0.035;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, cy - size * 0.16);
  ctx.quadraticCurveTo(cx + size * 0.04, cy - size * 0.26, cx + size * 0.02, cy - size * 0.3);
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(cx + size * 0.09, cy - size * 0.22, size * 0.07, size * 0.04, -0.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawShopBagIcon(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = ACCENT_SOFT;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();

  const cx = size / 2;
  const cy = size / 2;
  const bodyW = size * 0.46;
  const topW = bodyW * 0.72;
  const bodyH = size * 0.32;
  const bodyTopY = cy - bodyH / 2 + size * 0.09;
  const bodyBottomY = bodyTopY + bodyH;

  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = size * 0.045;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, bodyTopY + size * 0.01, topW * 0.42, Math.PI * 1.12, Math.PI * 1.88);
  ctx.stroke();

  ctx.fillStyle = ACCENT;
  ctx.beginPath();
  ctx.moveTo(cx - bodyW / 2, bodyBottomY);
  ctx.lineTo(cx - topW / 2, bodyTopY);
  ctx.lineTo(cx + topW / 2, bodyTopY);
  ctx.lineTo(cx + bodyW / 2, bodyBottomY);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawEmptyPanel(ctx, { x, y, w, h, label, value, icon }) {
  roundedRectPath(ctx, x, y, w, h, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.stroke();

  const pad = 22;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = TEXT_MUTED;
  ctx.font = `600 19px ${FONT}`;
  ctx.fillText(label.toUpperCase(), x + pad, y + pad + 14);

  const iconSize = 64;
  icon(ctx, x + (w - iconSize) / 2, y + (h - iconSize) / 2 - 20, iconSize);

  ctx.textAlign = 'center';
  ctx.fillStyle = TEXT_MAIN;
  ctx.font = `bold 24px ${FONT}`;
  ctx.fillText(value, x + w / 2, y + (h - iconSize) / 2 - 20 + iconSize + 34);
  ctx.textAlign = 'left';
}

async function drawFruitSlotPanel(ctx, { x, y, w, h, label, fruitKey, fruitName, price, details }) {
  roundedRectPath(ctx, x, y, w, h, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.stroke();

  const pad = 22;
  const textLines = (price ? 1 : 0) + (details ? 1 : 0) + 1;
  const bottomReserve = 24 + textLines * 27;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = TEXT_MUTED;
  ctx.font = `600 19px ${FONT}`;
  ctx.fillText(label.toUpperCase(), x + pad, y + pad + 14);

  const imageSize = Math.min(w - pad * 2, h - pad * 2 - bottomReserve);
  const imageX = x + (w - imageSize) / 2;
  const imageY = y + pad + 14;

  try {
    const fruitImage = await loadFruitImage(fruitKey);
    const scale = Math.min(imageSize / fruitImage.width, imageSize / fruitImage.height);
    const drawW = fruitImage.width * scale;
    const drawH = fruitImage.height * scale;
    ctx.drawImage(
      fruitImage,
      imageX + (imageSize - drawW) / 2,
      imageY + (imageSize - drawH) / 2,
      drawW,
      drawH,
    );
  } catch {
    drawFruitIcon(ctx, imageX + imageSize / 2 - 32, imageY + imageSize / 2 - 32, 64);
  }

  const maxTextWidth = w - pad * 2;
  let lineY = y + h - (textLines - 1) * 27 - 18;

  ctx.textAlign = 'center';
  ctx.fillStyle = TEXT_MAIN;
  const fittedName = fitText(ctx, fruitName, maxTextWidth, 22, 15, 'bold');
  ctx.font = `bold ${fittedName.size}px ${FONT}`;
  ctx.fillText(fittedName.text, x + w / 2, lineY);
  lineY += 27;

  if (price) {
    ctx.fillStyle = ACCENT;
    const fittedPrice = fitText(ctx, price, maxTextWidth, 17, 13, '600');
    ctx.font = `600 ${fittedPrice.size}px ${FONT}`;
    ctx.fillText(fittedPrice.text, x + w / 2, lineY);
    lineY += 27;
  }

  if (details) {
    ctx.fillStyle = TEXT_MUTED;
    const fittedDetails = fitText(ctx, details, maxTextWidth, 15, 12, '600');
    ctx.font = `600 ${fittedDetails.size}px ${FONT}`;
    ctx.fillText(fittedDetails.text, x + w / 2, lineY);
  }

  ctx.textAlign = 'left';
}

function drawMysteryPanel(ctx, { x, y, w, h, label }) {
  roundedRectPath(ctx, x, y, w, h, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.stroke();

  const pad = 22;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = TEXT_MUTED;
  ctx.font = `600 19px ${FONT}`;
  ctx.fillText(label.toUpperCase(), x + pad, y + pad + 14);

  const cx = x + w / 2;
  const cy = y + h / 2 + 10;
  const circleR = Math.min(w, h) * 0.26;

  ctx.fillStyle = ACCENT_SOFT;
  ctx.beginPath();
  ctx.arc(cx, cy, circleR, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = ACCENT;
  ctx.font = `bold ${circleR * 1.15}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', cx, cy + circleR * 0.06);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
}

function drawStatBlock(ctx, { x, y, w, h, icon, label, value }) {
  roundedRectPath(ctx, x, y, w, h, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.stroke();

  const pad = 26;
  const iconSize = 52;
  icon(ctx, x + pad, y + pad, iconSize);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = TEXT_MUTED;
  ctx.font = `600 19px ${FONT}`;
  ctx.fillText(label.toUpperCase(), x + pad + iconSize + 18, y + pad + 30);

  const maxTextWidth = w - pad * 2;
  const fitted = fitText(ctx, value, maxTextWidth, 40, 17, 'bold');
  ctx.fillStyle = TEXT_MAIN;
  ctx.font = `bold ${fitted.size}px ${FONT}`;
  ctx.fillText(fitted.text, x + pad, y + h - 30);
}

async function drawPetBlock(ctx, { x, y, w, h, label, value, hasPet, evolutionStage, bonusText }) {
  if (!hasPet) {
    drawEmptyPanel(ctx, { x, y, w, h, label, value, icon: drawPawIcon });
    return;
  }

  roundedRectPath(ctx, x, y, w, h, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.stroke();

  const pad = 22;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = TEXT_MUTED;
  ctx.font = `600 19px ${FONT}`;
  ctx.fillText(label.toUpperCase(), x + pad, y + pad + 14);

  const imageSize = Math.min(w - pad * 2, h - pad * 2 - 74);
  const imageX = x + (w - imageSize) / 2;
  const imageY = y + pad + 26;

  try {
    const duckImage = await loadDuckImage(evolutionStage);
    const scale = Math.min(imageSize / duckImage.width, imageSize / duckImage.height);
    const drawW = duckImage.width * scale;
    const drawH = duckImage.height * scale;
    ctx.drawImage(
      duckImage,
      imageX + (imageSize - drawW) / 2,
      imageY + (imageSize - drawH) / 2,
      drawW,
      drawH,
    );
  } catch {
    drawDuckFace(ctx, imageX, imageY, imageSize);
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = TEXT_MAIN;
  ctx.font = `bold 22px ${FONT}`;
  ctx.fillText(value, x + w / 2, y + h - 44);

  if (bonusText) {
    ctx.fillStyle = ACCENT;
    ctx.font = `700 21px ${FONT}`;
    ctx.fillText(bonusText, x + w / 2, y + h - 14);
  }
  ctx.textAlign = 'left';
}

async function renderProfileCard({
  avatarURL,
  username,
  money,
  voiceDuration,
  level,
  xpIntoLevel,
  xpNeeded,
  progress,
  pet,
  hasPet,
  petEvolutionStage,
  petBonusText,
  hasFruit,
  fruitKey,
  fruitName,
  fruitBonusText,
}) {
  const canvas = initCard(WIDTH, PROFILE_HEIGHT);
  const ctx = canvas.getContext('2d');

  const { textX, rightEdge, avatarBottom } = await drawHeader(ctx, {
    avatarURL,
    username,
    label: 'Profil',
  });

  // Poziom + pasek XP.
  const levelRowY = 48 + 132;
  ctx.font = `bold 21px ${FONT}`;
  const levelLabel = `POZIOM ${level}`;
  const levelLabelWidth = ctx.measureText(levelLabel).width;
  roundedRectPath(ctx, textX, levelRowY, levelLabelWidth + 32, 40, 20);
  ctx.fillStyle = ACCENT_SOFT;
  ctx.fill();
  ctx.fillStyle = ACCENT;
  ctx.textBaseline = 'middle';
  ctx.fillText(levelLabel, textX + 16, levelRowY + 21);
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = TEXT_MUTED;
  ctx.font = `500 19px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(`${xpIntoLevel} / ${xpNeeded} XP`, rightEdge, levelRowY + 26);
  ctx.textAlign = 'left';

  const barY = levelRowY + 56;
  const barX = textX;
  const barW = rightEdge - textX;
  const barH = 14;
  roundedRectPath(ctx, barX, barY, barW, barH, barH / 2);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fill();
  const fillW = Math.max(barH, barW * Math.min(1, Math.max(0, progress)));
  roundedRectPath(ctx, barX, barY, fillW, barH, barH / 2);
  ctx.fillStyle = ACCENT;
  ctx.fill();

  // Rząd 1: kompaktowe statystyki (zarobione, czas na kanale).
  const headerBottom = Math.max(avatarBottom, barY + barH);
  const statY = headerBottom + 40;
  const rowGap = 24;
  const colGap = 24;
  const row1H = 140;
  const colW = (rightEdge - PAD - colGap) / 2;

  drawStatBlock(ctx, {
    x: PAD,
    y: statY,
    w: colW,
    h: row1H,
    icon: drawCoinIcon,
    label: 'Zarobione',
    value: money,
  });

  drawStatBlock(ctx, {
    x: PAD + colW + colGap,
    y: statY,
    w: colW,
    h: row1H,
    icon: drawVoiceIcon,
    label: 'Czas na kanale',
    value: voiceDuration,
  });

  // Rząd 2: duże panele towarzyszy (zwierzak, owoc).
  const row2Y = statY + row1H + rowGap;
  const row2H = PROFILE_HEIGHT - PAD - row2Y;

  await drawPetBlock(ctx, {
    x: PAD,
    y: row2Y,
    w: colW,
    h: row2H,
    label: 'Zwierzak',
    value: pet,
    hasPet,
    evolutionStage: petEvolutionStage,
    bonusText: petBonusText,
  });

  if (hasFruit) {
    await drawFruitSlotPanel(ctx, {
      x: PAD + colW + colGap,
      y: row2Y,
      w: colW,
      h: row2H,
      label: 'Owoc',
      fruitKey,
      fruitName,
      price: fruitBonusText,
    });
  } else {
    drawEmptyPanel(ctx, {
      x: PAD + colW + colGap,
      y: row2Y,
      w: colW,
      h: row2H,
      label: 'Owoc',
      value: 'Brak aktywnego owocka',
      icon: drawFruitIcon,
    });
  }

  return canvas.toBuffer('image/png');
}

async function renderInfoCard({
  avatarURL,
  username,
  messages,
  voiceDuration,
  streamDuration,
  game,
  spotify,
}) {
  const canvas = initCard(WIDTH, INFO_HEIGHT);
  const ctx = canvas.getContext('2d');

  const { rightEdge, avatarBottom } = await drawHeader(ctx, {
    avatarURL,
    username,
    label: 'Statystyki',
  });

  const statY = avatarBottom + 40;
  const colGap = 24;
  const rowGap = 24;
  const row1H = 150;
  const row2H = 150;
  const row1W = (rightEdge - PAD - colGap * 2) / 3;
  const row2W = (rightEdge - PAD - colGap) / 2;

  drawStatBlock(ctx, {
    x: PAD,
    y: statY,
    w: row1W,
    h: row1H,
    icon: drawMessageIcon,
    label: 'Wiadomości',
    value: messages,
  });

  drawStatBlock(ctx, {
    x: PAD + row1W + colGap,
    y: statY,
    w: row1W,
    h: row1H,
    icon: drawVoiceIcon,
    label: 'Czas na kanale',
    value: voiceDuration,
  });

  drawStatBlock(ctx, {
    x: PAD + (row1W + colGap) * 2,
    y: statY,
    w: row1W,
    h: row1H,
    icon: drawStreamIcon,
    label: 'Czas streamu',
    value: streamDuration,
  });

  const row2Y = statY + row1H + rowGap;

  drawStatBlock(ctx, {
    x: PAD,
    y: row2Y,
    w: row2W,
    h: row2H,
    icon: drawGameIcon,
    label: 'Gra w',
    value: game,
  });

  drawStatBlock(ctx, {
    x: PAD + row2W + colGap,
    y: row2Y,
    w: row2W,
    h: row2H,
    icon: drawMusicIcon,
    label: 'Spotify',
    value: spotify,
  });

  return canvas.toBuffer('image/png');
}

async function renderDuckMascot(stage = 1) {
  const size = 400;
  const canvas = initCard(size, size);
  const ctx = canvas.getContext('2d');

  drawGlow(ctx, size / 2, size / 2 - 20, size * 0.55, 'rgba(255, 196, 61, 0.18)');

  const imageSize = size * 0.7;
  const imageX = (size - imageSize) / 2;
  const imageY = (size - imageSize) / 2 - 6;

  try {
    const duckImage = await loadDuckImage(stage);
    const scale = Math.min(imageSize / duckImage.width, imageSize / duckImage.height);
    const drawW = duckImage.width * scale;
    const drawH = duckImage.height * scale;
    ctx.drawImage(
      duckImage,
      imageX + (imageSize - drawW) / 2,
      imageY + (imageSize - drawH) / 2,
      drawW,
      drawH,
    );
  } catch {
    drawDuckFace(ctx, imageX, imageY, imageSize);
  }

  return canvas.toBuffer('image/png');
}

async function renderShopCard({ fruits }) {
  const canvas = initCard(SHOP_WIDTH, SHOP_HEIGHT);
  const ctx = canvas.getContext('2d');

  const iconSize = 140;
  const iconX = PAD;
  const iconY = 48;
  drawShopBagIcon(ctx, iconX, iconY, iconSize);

  const textX = iconX + iconSize + 40;
  const rightEdge = SHOP_WIDTH - PAD;

  ctx.textAlign = 'left';
  ctx.fillStyle = TEXT_MUTED;
  ctx.font = `600 20px ${FONT}`;
  ctx.fillText('SKLEP', textX, iconY + 34);

  ctx.fillStyle = TEXT_MAIN;
  ctx.font = `bold 44px ${FONT}`;
  ctx.fillText('Przedmioty', textX, iconY + 90);

  const headerBottom = iconY + iconSize;
  const slotY = headerBottom + 40;
  const rowGap = 24;
  const fullW = rightEdge - PAD;

  // Górny rząd: 1 szeroki prostokąt (na razie tajemnica) + 1 mniejszy kwadracik z owocem.
  const row1H = 300;
  const row1SquareW = row1H;
  const row1RectW = fullW - row1SquareW - rowGap;

  drawMysteryPanel(ctx, {
    x: PAD,
    y: slotY,
    w: row1RectW,
    h: row1H,
    label: 'Oferta specjalna',
  });

  await drawFruitSlotPanel(ctx, {
    x: PAD + row1RectW + rowGap,
    y: slotY,
    w: row1SquareW,
    h: row1H,
    label: 'Wyróżniony',
    fruitKey: fruits[0].key,
    fruitName: fruits[0].name,
    price: formatMoney(fruits[0].price),
    details: `${fruits[0].durationMin} min • +${fruits[0].bonus}x`,
  });

  // Dolny rząd: 3 kwadratowe sloty z owocami.
  const row2Y = slotY + row1H + rowGap;
  const row2Gap = 24;
  const row2Side = (fullW - row2Gap * 2) / 3;

  for (let i = 0; i < 3; i += 1) {
    const fruit = fruits[i + 1];
    await drawFruitSlotPanel(ctx, {
      x: PAD + i * (row2Side + row2Gap),
      y: row2Y,
      w: row2Side,
      h: row2Side,
      label: `Przedmiot ${i + 1}`,
      fruitKey: fruit.key,
      fruitName: fruit.name,
      price: formatMoney(fruit.price),
      details: `${fruit.durationMin} min • +${fruit.bonus}x`,
    });
  }

  return canvas.toBuffer('image/png');
}

module.exports = { renderProfileCard, renderInfoCard, renderDuckMascot, renderShopCard };
