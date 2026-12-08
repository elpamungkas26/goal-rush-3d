// Goal Rush 3D — boot, input, HUD, synthesized sounds and the fixed-step loop.
// ?seed=N fixes the match. ?shot=start|play|goal|end (with &seed=N) stages that scene
// deterministically instead of running the loop, paints it and sets window.__shotReady.
import {
  createGame, startMatch, step, autopilot, STEP, MATCH_SECONDS,
  EVENT_KICK, EVENT_GOAL, EVENT_FULLTIME, EVENT_POST, EVENT_WHISTLE, EVENT_PASS,
} from './game.js';
import { createWorld } from './world.js';

const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const state = createGame(seed);
const world = createWorld(canvas);
world.buildPlayers(state.players);

// ---- HUD ----
const el = (id) => document.getElementById(id);
const hud = {
  scoreBlue: el('score-blue'), scoreRed: el('score-red'), clock: el('clock'),
  banner: el('banner'), bannerText: el('banner-text'),
  start: el('overlay-start'), end: el('overlay-end'), pause: el('overlay-pause'),
  finalResult: el('final-result'), finalScore: el('final-score'),
  chargeWrap: el('charge-wrap'), chargeFill: el('charge-fill'),
  hint: el('hint'),
};

function fmtClock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function updateHUD(screen) {
  hud.scoreBlue.textContent = state.score.blue;
  hud.scoreRed.textContent = state.score.red;
  hud.clock.textContent = fmtClock(state.clock);
  const celebrating = state.phase === 'goal' && state.scorer;
  hud.banner.classList.toggle('show', !!celebrating);
  if (celebrating) {
    hud.bannerText.textContent = state.scorer === 'blue' ? 'GOAL! BIRU FC!' : 'GOAL! MERAH UTD!';
    hud.banner.classList.toggle('red', state.scorer === 'red');
  }
  hud.start.classList.toggle('show', screen === 'title');
  hud.pause.classList.toggle('show', screen === 'paused');
  const over = screen === 'fulltime';
  hud.end.classList.toggle('show', over);
  if (over) {
    hud.finalResult.textContent = state.result;
    hud.finalScore.textContent = `BIRU FC ${state.score.blue} — ${state.score.red} MERAH UTD`;
  }
  const showCharge = screen === 'play' && state.charge > 0.02;
  hud.chargeWrap.classList.toggle('show', showCharge);
  if (showCharge) hud.chargeFill.style.width = `${Math.round(state.charge * 100)}%`;
}

// ---- Synthesized sounds (WebAudio, no audio files) ----
let audioCtx = null;
function audio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}
function tone(freq, dur, type, gain, when = 0) {
  const ctx = audio();
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}
function playSound(kind) {
  if (kind === 'kick') {
    tone(140, 0.12, 'sine', 0.5);
    tone(70, 0.1, 'triangle', 0.4);
  } else if (kind === 'pass') {
    tone(220, 0.08, 'sine', 0.3);
  } else if (kind === 'post') {
    tone(620, 0.18, 'square', 0.15);
  } else if (kind === 'goal') {
    tone(523, 0.16, 'square', 0.18, 0);
    tone(659, 0.16, 'square', 0.18, 0.14);
    tone(784, 0.3, 'square', 0.2, 0.28);
    tone(1047, 0.4, 'square', 0.16, 0.42);
  } else if (kind === 'whistle') {
    tone(2350, 0.22, 'square', 0.12, 0);
    tone(2350, 0.22, 'square', 0.12, 0.3);
    tone(2350, 0.5, 'square', 0.14, 0.6);
  }
}
function handleEvents(events) {
  if (events & EVENT_KICK) playSound('kick');
  if (events & EVENT_PASS) playSound('pass');
  if (events & EVENT_POST) playSound('post');
  if (events & EVENT_GOAL) playSound('goal');
  if (events & EVENT_WHISTLE) playSound('whistle');
  if (events & EVENT_FULLTIME) {
    status.textContent = `Full time. Biru FC ${state.score.blue}, Merah Utd ${state.score.red}. ${state.result}`;
  } else if (events & EVENT_GOAL) {
    status.textContent = `Goal! Biru FC ${state.score.blue}, Merah Utd ${state.score.red}.`;
  }
}

// ---- Input ----
const keys = new Set();
let spaceDownAt = 0;
let pendingShoot = 0;
let pendingPass = false;
let pendingClick = null;
let screen = 'title';

function moveInput() {
  let mx = 0;
  let mz = 0;
  if (keys.has('arrowleft') || keys.has('a')) mx -= 1;
  if (keys.has('arrowright') || keys.has('d')) mx += 1;
  if (keys.has('arrowup') || keys.has('w')) mz -= 1;
  if (keys.has('arrowdown') || keys.has('s')) mz += 1;
  // Camera looks from +z toward -z, so "up" on screen is -z and "right" is +x.
  return { mx, mz };
}

function takeStepInput() {
  const { mx, mz } = moveInput();
  const input = {
    mx, mz,
    charging: keys.has(' '),
    shootPower: pendingShoot, pass: pendingPass, click: pendingClick,
  };
  pendingShoot = 0;
  pendingPass = false;
  pendingClick = null;
  return input;
}

window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) e.preventDefault();
  if (key === ' ' && !keys.has(' ')) spaceDownAt = performance.now();
  keys.add(key);
  if (key === 'enter' || (key === ' ' && screen === 'title')) {
    if (screen === 'title') startGame();
    else if (screen === 'fulltime') startGame();
  }
  if (key === 'p' && (screen === 'play' || screen === 'paused')) {
    screen = screen === 'play' ? 'paused' : 'play';
    status.textContent = screen === 'paused' ? 'Paused.' : 'Playing.';
  }
  if (key === 'r' && (screen === 'play' || screen === 'paused' || screen === 'fulltime')) startGame();
});
window.addEventListener('keyup', (e) => {
  const key = e.key.toLowerCase();
  keys.delete(key);
  if (key === ' ') {
    const held = (performance.now() - spaceDownAt) / 1000;
    if (screen === 'play') {
      if (held < 0.25) pendingPass = true;
      else pendingShoot = Math.min(1, held / 0.8);
    }
  }
});
canvas.addEventListener('pointerdown', (e) => {
  audio();
  if (screen === 'title' || screen === 'fulltime') { startGame(); return; }
  if (screen !== 'play') return;
  const point = world.screenToGround(e.clientX, e.clientY);
  if (point) pendingClick = point;
});
el('btn-start').addEventListener('click', () => { audio(); startGame(); });
el('btn-restart').addEventListener('click', () => { audio(); startGame(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && screen === 'play') screen = 'paused';
});

function startGame() {
  startMatch(state);
  screen = 'play';
  status.textContent = 'Playing. Biru FC versus Merah Utd. Two minutes, first to three.';
}

// ---- Screenshot staging ----
// Plays the real rules forward with the autopilot, so each shot is what a real
// match looks like and the same seed always gives the same frame.
function stageShot(name) {
  const mem = { charge: 0 };
  if (name === 'play') {
    startMatch(state);
    for (let i = 0; i < 48 * 60; i += 1) step(state, autopilot(state, STEP, mem), STEP);
    state.score.blue = 1;
    state.score.red = 0;
    state.clock = 72; // 01:12 on the clock
    state.phase = 'play';
    state.celebrate = 0;
    screen = 'play';
  } else if (name === 'goal') {
    startMatch(state);
    state.clock = 94;
    // A shot already on its way into the red net, placed wide of the keeper.
    state.ball.x = 29.3;
    state.ball.y = 0.5;
    state.ball.z = 4.0;
    state.ball.vx = 18;
    state.ball.vy = 0.5;
    state.ball.vz = -0.3;
    let guard = 0;
    while (state.phase !== 'goal' && guard < 120) {
      step(state, { mx: 0, mz: 0, charging: false, shootPower: 0, pass: false, click: null }, STEP);
      guard += 1;
    }
    for (let i = 0; i < 36; i += 1) {
      step(state, { mx: 0, mz: 0, charging: false, shootPower: 0, pass: false, click: null }, STEP);
    }
    screen = 'play';
  } else if (name === 'end') {
    startMatch(state);
    for (let i = 0; i < 15 * 60; i += 1) step(state, autopilot(state, STEP, mem), STEP);
    state.score.blue = 3;
    state.score.red = 1;
    state.clock = 0;
    state.phase = 'fulltime';
    state.result = 'BIRU FC WIN!';
    screen = 'fulltime';
  } else {
    // start (default): title screen over a live kickoff scene.
    startMatch(state);
    state.phase = 'title';
    screen = 'title';
  }
  updateHUD(screen);
  world.update(state, STEP, 1.2);
  window.__shotReady = true;
}

// ---- Main loop ----
function runGame() {
  let accumulator = 0;
  let last = performance.now();
  status.textContent = 'Goal Rush 3D. Press Enter or click to kick off.';

  function frame(now) {
    requestAnimationFrame(frame);
    accumulator += Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    while (accumulator >= STEP && screen === 'play') {
      const events = step(state, takeStepInput(), STEP);
      handleEvents(events);
      if (state.phase === 'fulltime') screen = 'fulltime';
      accumulator -= STEP;
    }
    if (screen !== 'play') accumulator = 0;
    // Title screen idles the players a little so the scene is alive.
    if (screen === 'title') {
      for (const p of state.players) p.runPhase += 0.02;
    }
    world.update(state, STEP, now / 1000);
    updateHUD(screen);
  }
  requestAnimationFrame(frame);
}

if (shot) {
  stageShot(shot);
  // Paint twice more on animation frames so the shot is settled.
  let painted = 0;
  (function paint() {
    world.update(state, STEP, 1.2 + painted * 0.1);
    updateHUD(screen);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  })();
} else {
  runGame();
}
