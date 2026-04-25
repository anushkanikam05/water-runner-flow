"use strict";

// ============== SETUP ==============
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d", { alpha: false });
const LANE_PAD = 60;

const ui = {
  hud: document.getElementById("hud"),
  hint: document.getElementById("hint"),
  menu: document.getElementById("menu"),
  over: document.getElementById("over"),
  startBtn: document.getElementById("startBtn"),
  retryBtn: document.getElementById("retryBtn"),
  menuBtn: document.getElementById("menuBtn"),
  distVal: document.getElementById("distVal"),
  stateVal: document.getElementById("stateVal"),
  overDist: document.getElementById("overDist"),
  bestMenu: document.getElementById("bestMenu"),
  bestOver: document.getElementById("bestOver"),
  bgm: document.getElementById("bgm"),
};

let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = W * DPR;
  canvas.height = H * DPR;
  canvas.style.width = W + "px";
  canvas.style.height = H + "px";
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener("resize", resize);
resize();

// ============== STATE ==============
let gameState = "menu"; // menu | playing | over
let fluidState = "liquid"; // liquid | ice | vapor
let best = parseInt(localStorage.getItem("wfr_best") || "0", 10);

const keys = {};
let blob = { x: 200, y: 300, tw: 26, th: 26, w: 26, h: 26, vy: 0 };
let obstacles = [];
let particles = [];
let speed = 4;
let dist = 0;
let spawnTimer = 0;
let timeAcc = 0;
let distortion = 0;
let pulse = 0;

// ============== AUDIO ==============
let audioCtx = null;
let ambient = null;

function ensureAudio() {
  if (audioCtx) return audioCtx;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  audioCtx = new Ctor();
  return audioCtx;
}

function startAmbient() {
  // Try real music first; fall back to synthesized pad if no file
  const bgm = ui.bgm;
  bgm.volume = 0.5;
  const playPromise = bgm.play();
  if (playPromise) {
    playPromise.catch(() => startSynthAmbient());
  } else {
    startSynthAmbient();
  }
}

function stopAmbient() {
  ui.bgm.pause();
  ui.bgm.currentTime = 0;
  if (ambient) {
    ambient.stop();
    ambient = null;
  }
}

function startSynthAmbient() {
  const ctx = ensureAudio();
  if (ambient) return;
  const master = ctx.createGain(); master.gain.value = 0.08; master.connect(ctx.destination);

  const o1 = ctx.createOscillator(); o1.type = "sine";     o1.frequency.value = 110;
  const o2 = ctx.createOscillator(); o2.type = "triangle"; o2.frequency.value = 164.81;
  const o3 = ctx.createOscillator(); o3.type = "sine";     o3.frequency.value = 220;

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass"; filter.frequency.value = 800;

  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.15;
  const lfoGain = ctx.createGain(); lfoGain.gain.value = 300;
  lfo.connect(lfoGain).connect(filter.frequency);

  const delay = ctx.createDelay(); delay.delayTime.value = 0.45;
  const fb = ctx.createGain(); fb.gain.value = 0.35;
  delay.connect(fb).connect(delay);

  o1.connect(filter); o2.connect(filter); o3.connect(filter);
  filter.connect(master); filter.connect(delay); delay.connect(master);

  o1.start(); o2.start(); o3.start(); lfo.start();

  const beat = setInterval(() => {
    pulse = 1;
    const k = ctx.createOscillator();
    const g = ctx.createGain();
    k.frequency.value = 60;
    g.gain.setValueAtTime(0.18, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    k.connect(g).connect(master);
    k.start();
    k.stop(ctx.currentTime + 0.26);
  }, 500);

  ambient = {
    stop() { clearInterval(beat); o1.stop(); o2.stop(); o3.stop(); lfo.stop(); }
  };
}

function playSplash() {
  const ctx = ensureAudio();
  const dur = 0.3;
  const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 1200;
  const g = ctx.createGain(); g.gain.value = 0.25;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start();
}

function playMorph() {
  const ctx = ensureAudio();
  const o = ctx.createOscillator(); const g = ctx.createGain();
  o.frequency.value = 600;
  o.frequency.exponentialRampToValueAtTime(150, ctx.currentTime + 0.25);
  g.gain.value = 0.15;
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
  o.connect(g).connect(ctx.destination);
  o.start(); o.stop(ctx.currentTime + 0.3);
}

// ============== INPUT ==============
window.addEventListener("keydown", (e) => {
  keys[e.key.toLowerCase()] = true;
  if (e.key === " ") { keys[" "] = true; e.preventDefault(); }
  if (e.key === "1") setFluid("liquid");
  if (e.key === "2") setFluid("ice");
  if (e.key === "3") setFluid("vapor");
});
window.addEventListener("keyup", (e) => {
  keys[e.key.toLowerCase()] = false;
  if (e.key === " ") keys[" "] = false;
});

function setFluid(s) {
  fluidState = s;
  distortion = 1;
  ui.stateVal.textContent =
    s === "liquid" ? "💧 Liquid" :
    s === "ice"    ? "❄ Ice"    :
                     "☁ Vapor";
  playMorph();
}

// ============== UI BUTTONS ==============
ui.startBtn.addEventListener("click", startGame);
ui.retryBtn.addEventListener("click", startGame);
ui.menuBtn.addEventListener("click", () => {
  gameState = "menu";
  ui.over.classList.add("hidden");
  ui.menu.classList.remove("hidden");
  ui.hud.classList.add("hidden");
  ui.hint.classList.add("hidden");
});

function refreshBest() {
  ui.bestMenu.innerHTML = best > 0 ? `Best Distance: <span>${best}</span>` : "";
  ui.bestOver.textContent = best;
}
refreshBest();

// ============== GAMEPLAY ==============
function reset() {
  blob = { x: W * 0.25, y: H * 0.5, tw: 26, th: 26, w: 26, h: 26, vy: 0 };
  obstacles = [];
  particles = [];
  speed = 4;
  dist = 0;
  spawnTimer = 0;
  setFluid("liquid");
}

function startGame() {
  reset();
  gameState = "playing";
  ui.menu.classList.add("hidden");
  ui.over.classList.add("hidden");
  ui.hud.classList.remove("hidden");
  ui.hint.classList.remove("hidden");
  ensureAudio();
  startAmbient();
}

function gameOver() {
  gameState = "over";
  const d = Math.floor(dist);
  if (d > best) {
    best = d;
    localStorage.setItem("wfr_best", String(best));
  }
  ui.overDist.textContent = d;
  refreshBest();
  ui.over.classList.remove("hidden");
  ui.hud.classList.add("hidden");
  ui.hint.classList.add("hidden");
  stopAmbient();
}

function spawnObstacle() {
  const playH = H - LANE_PAD * 2;
  const r = Math.random();
  let o;
  if (r < 0.45) {
    const gapH = 90 + Math.random() * 70;
    const gapY = LANE_PAD + Math.random() * (playH - gapH);
    o = { x: W + 40, gapY, gapH, w: 28, type: "wall" };
  } else if (r < 0.75) {
    o = { x: W + 40, gapY: LANE_PAD, gapH: playH - 40, w: 60 + Math.random() * 40, type: "low" };
  } else {
    o = { x: W + 40, gapY: LANE_PAD + 40, gapH: playH - 40, w: 60 + Math.random() * 40, type: "high" };
  }
  obstacles.push(o);
}

function emitTrail(b, sp) {
  const hue = fluidState === "ice" ? 190 : fluidState === "vapor" ? 260 : 200;
  for (let i = 0; i < 2; i++) {
    particles.push({
      x: b.x - b.w * 0.5 + (Math.random() - 0.5) * b.w,
      y: b.y + (Math.random() - 0.5) * b.h,
      vx: -sp * (0.5 + Math.random()),
      vy: (Math.random() - 0.5) * 1.5,
      life: 0, max: 30 + Math.random() * 30,
      r: 2 + Math.random() * 4, hue,
    });
  }
}

function emitSplash(x, y) {
  const hue = fluidState === "ice" ? 190 : fluidState === "vapor" ? 260 : 200;
  for (let i = 0; i < 18; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 2 + Math.random() * 4;
    particles.push({
      x, y,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: 0, max: 40, r: 2 + Math.random() * 3, hue,
    });
  }
  playSplash();
}

function update(dt) {
  timeAcc += dt;
  pulse = Math.max(0, pulse - dt * 2);
  distortion = Math.max(0, distortion - dt * 2);

  if (gameState !== "playing") return;

  speed += dt * 0.08;
  let speedMul = fluidState === "ice" ? 1.25 : fluidState === "vapor" ? 1.05 : 1;
  const sp = speed * speedMul;
  dist += sp * dt * 6;
  ui.distVal.textContent = Math.floor(dist);

  const left = keys["arrowleft"] || keys["a"];
  const right = keys["arrowright"] || keys["d"];
  const upK = keys["arrowup"] || keys["w"];
  const downK = keys["arrowdown"] || keys["s"];
  const compress = keys[" "];
  const expand = keys["shift"];

  const pressure = Math.min(1, (sp - 4) / 8);
  const respond = fluidState === "ice" ? 1.2 : fluidState === "vapor" ? 0.7 : 1;
  const moveSpeed = (320 - pressure * 90) * respond;

  if (left) blob.x -= moveSpeed * dt;
  if (right) blob.x += moveSpeed * dt;
  if (upK) blob.vy -= moveSpeed * dt * 0.6;
  if (downK) blob.vy += moveSpeed * dt * 0.6;
  blob.vy *= 0.9;
  blob.y += blob.vy * dt * 60;

  let baseW = 26, baseH = 26;
  if (fluidState === "vapor") { baseW = 32; baseH = 22; }
  if (fluidState === "ice")   { baseW = 24; baseH = 30; }
  blob.tw = baseW; blob.th = baseH;
  if (compress) blob.th = 8;
  if (expand) { blob.tw = baseW + 18; blob.th = baseH + 6; }
  blob.tw += sp * 0.6;
  const morphRate = fluidState === "ice" ? 18 : 10;
  blob.w += (blob.tw - blob.w) * Math.min(1, dt * morphRate);
  blob.h += (blob.th - blob.h) * Math.min(1, dt * morphRate);

  blob.x = Math.max(40, Math.min(W - 40, blob.x));
  blob.y = Math.max(LANE_PAD + blob.h, Math.min(H - LANE_PAD - blob.h, blob.y));

  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnObstacle();
    spawnTimer = Math.max(0.5, 1.4 - sp * 0.05);
  }

  for (const o of obstacles) o.x -= sp * 60 * dt;
  obstacles = obstacles.filter((o) => o.x > -100 && !o.broken);

  for (const o of obstacles) {
    if (blob.x + blob.w < o.x || blob.x - blob.w > o.x + o.w) continue;
    const top = o.gapY, bot = o.gapY + o.gapH;
    const inGap = blob.y - blob.h >= top && blob.y + blob.h <= bot;
    if (!inGap) {
      if (fluidState === "ice") { o.broken = true; emitSplash(o.x, blob.y); continue; }
      if (fluidState === "vapor" && Math.random() < 0.4) continue;
      emitSplash(blob.x, blob.y);
      gameOver();
      return;
    }
  }

  emitTrail(blob, sp);

  for (const p of particles) { p.x += p.vx; p.y += p.vy; p.vy += 0.03; p.life += dt * 60; }
  particles = particles.filter((p) => p.life < p.max);
}

// ============== RENDER ==============
function drawBackground() {
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#04060f");
  bg.addColorStop(1, "#0a0420");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.strokeStyle = "rgba(80, 200, 255, 0.06)";
  ctx.lineWidth = 1;
  const off = (timeAcc * 60) % 40;
  for (let x = -off; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 40)    { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.restore();

  ctx.save();
  ctx.fillStyle = "rgba(0, 200, 255, 0.05)";
  ctx.fillRect(0, LANE_PAD, W, H - LANE_PAD * 2);
  ctx.strokeStyle = `rgba(0, 220, 255, ${0.3 + pulse * 0.4})`;
  ctx.shadowColor = "rgba(0, 220, 255, 0.8)"; ctx.shadowBlur = 12; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, LANE_PAD); ctx.lineTo(W, LANE_PAD);
  ctx.moveTo(0, H - LANE_PAD); ctx.lineTo(W, H - LANE_PAD);
  ctx.stroke();
  ctx.restore();
}

function drawObstacle(o) {
  const playTop = LANE_PAD, playBot = H - LANE_PAD;
  ctx.save();
  ctx.fillStyle = "rgba(255, 60, 120, 0.15)";
  ctx.strokeStyle = "rgba(255, 80, 140, 0.9)";
  ctx.lineWidth = 2;
  ctx.shadowColor = "rgba(255, 60, 120, 0.8)"; ctx.shadowBlur = 18;
  if (o.gapY > playTop) {
    ctx.fillRect(o.x, playTop, o.w, o.gapY - playTop);
    ctx.strokeRect(o.x, playTop, o.w, o.gapY - playTop);
  }
  const botStart = o.gapY + o.gapH;
  if (botStart < playBot) {
    ctx.fillRect(o.x, botStart, o.w, playBot - botStart);
    ctx.strokeRect(o.x, botStart, o.w, playBot - botStart);
  }
  ctx.restore();
}

function drawParticles() {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const p of particles) {
    const a = 1 - p.life / p.max;
    ctx.fillStyle = `hsla(${p.hue}, 100%, 70%, ${a * 0.7})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawBlob(b) {
  const t = timeAcc;
  const hue = fluidState === "ice" ? 190 : fluidState === "vapor" ? 270 : 200;

  const grad = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, Math.max(b.w, b.h) * 2.4);
  grad.addColorStop(0, `hsla(${hue}, 100%, 70%, 0.9)`);
  grad.addColorStop(0.4, `hsla(${hue}, 100%, 55%, 0.35)`);
  grad.addColorStop(1, `hsla(${hue}, 100%, 50%, 0)`);
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(b.x, b.y, Math.max(b.w, b.h) * 2.4, 0, Math.PI * 2); ctx.fill();

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.beginPath();
  const pts = 28;
  for (let i = 0; i <= pts; i++) {
    const a = (i / pts) * Math.PI * 2;
    const wob = fluidState === "ice" ? 0 : Math.sin(a * 3 + t * 4) * 2 + Math.cos(a * 5 - t * 3) * 1.5;
    const rx = b.w + wob, ry = b.h + wob * 0.6;
    const x = b.x + Math.cos(a) * rx, y = b.y + Math.sin(a) * ry;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  const fillGrad = ctx.createLinearGradient(b.x - b.w, b.y, b.x + b.w, b.y);
  const a = fluidState === "vapor" ? 0.4 : 0.95;
  fillGrad.addColorStop(0, `hsla(${hue}, 100%, 75%, ${a})`);
  fillGrad.addColorStop(1, `hsla(${hue + 20}, 100%, 60%, ${fluidState === "vapor" ? 0.25 : 0.85})`);
  ctx.fillStyle = fillGrad;
  ctx.shadowColor = `hsla(${hue}, 100%, 70%, 0.9)`; ctx.shadowBlur = 30;
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.ellipse(b.x - b.w * 0.3, b.y - b.h * 0.4, b.w * 0.3, b.h * 0.18, 0, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.fill();
  ctx.restore();
}

function render() {
  drawBackground();
  if (distortion > 0) {
    ctx.save();
    const s = 1 + distortion * 0.02;
    ctx.translate(W / 2, H / 2); ctx.scale(s, s); ctx.translate(-W / 2, -H / 2);
  }
  for (const o of obstacles) drawObstacle(o);
  drawParticles();
  drawBlob(blob);
  if (distortion > 0) ctx.restore();
}

// ============== LOOP ==============
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);


