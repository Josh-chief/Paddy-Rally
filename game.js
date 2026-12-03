/* Paddle Rally — a table-tennis game for the browser.
 *
 * Works with touch, mouse, keyboard and game controllers (PS5 DualSense,
 * PS4, Xbox and most others) through the browser's Gamepad API.
 * No libraries and no build step: just open index.html.
 */
(() => {
  'use strict';

  // ================= Settings you can tweak =================
  const W = 800, H = 600;              // logical court size; it is scaled to fit any screen
  const PADDLE_W = 12, PADDLE_H = 64;  // paddle size
  const BALL = 12;                     // ball size
  const TOP = 28, BOTTOM = 572;        // inner edges of the top and bottom of the table
  const MAX_SPEED = 1150;              // fastest the ball can go (px per second)
  const PAD_SPEED = 720;               // paddle speed with a stick, D-pad or keys
  const LEVELS = [                     // computer opponent
    { name: 'Easy',   serve: 340, cpu: 290, miss: 46, reacts: 0.56 },
    { name: 'Normal', serve: 410, cpu: 420, miss: 26, reacts: 0.42 },
    { name: 'Hard',   serve: 480, cpu: 620, miss: 10, reacts: 0.28 },
  ];
  const TARGETS = [5, 11, 21];         // "Play to" choices
  const COLOR = { left: '#3ee6ff', right: '#ff5c8a' };   // keep in step with --p1 / --p2 in style.css
  const KMH = 0.1;                     // ball speed shown on screen = px per second × KMH
  const HUD_SPACE = 72;                // CSS px kept clear at the top of the court for the scoreboard

  // Standard gamepad button numbers (same layout on PlayStation and Xbox pads)
  const BTN = { CROSS: 0, CIRCLE: 1, SQUARE: 2, TRIANGLE: 3, CREATE: 8, OPTIONS: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

  // ================= Page elements =================
  const $ = (id) => document.getElementById(id);
  const screenEl = $('screen');
  const canvas = $('screen-canvas');
  const ctx = canvas.getContext('2d');
  const overlayEl = $('overlay');
  const toastEl = $('toast');
  const courtLayer = document.createElement('canvas');   // the table and net, drawn once per resize
  const courtCtx = courtLayer.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ================= Saved settings =================
  const settings = { twoPlayer: false, level: 1, target: 11, sound: true, best: 0 };
  try { Object.assign(settings, JSON.parse(localStorage.getItem('paddle-rally') || '{}')); } catch (e) { /* storage blocked */ }
  if (!LEVELS[settings.level]) settings.level = 1;
  if (!TARGETS.includes(settings.target)) settings.target = 11;
  settings.twoPlayer = !!settings.twoPlayer;
  settings.sound = settings.sound !== false;
  settings.best = Math.max(0, Math.floor(Number(settings.best)) || 0);
  const saveSettings = () => {
    try { localStorage.setItem('paddle-rally', JSON.stringify(settings)); } catch (e) { /* storage blocked */ }
  };

  // ================= Game state =================
  const left  = { x: 40, y: H / 2 - PADDLE_H / 2, target: H / 2 - PADDLE_H / 2 };
  const right = { x: W - 40 - PADDLE_W, y: H / 2 - PADDLE_H / 2, target: H / 2 - PADDLE_H / 2 };
  const ball  = { x: W / 2, y: H / 2, vx: 0, vy: 0, speed: 0 };
  let scoreL = 0, scoreR = 0;
  let phase = 'ready';           // ready | play | point | paused | over
  let phaseBeforePause = 'play';
  let pointTimer = 0;            // pause between a point and the next serve
  let serveDir = -1;             // -1 serves towards the left player, 1 towards the right
  let cpuError = 0;              // how far off the computer aims, so it can be beaten
  let view = { rotated: false, scale: 1, ox: 0, oy: 0, dpr: 1 };

  // Stats and effects
  let rally = 0, longestRally = 0, topSpeed = 0;
  let trail = [], particles = [], shake = 0;
  let trailColor = '#ffffff';
  const flash = { left: 0, right: 0 };

  const clampPaddle = (y) => Math.max(TOP, Math.min(BOTTOM - PADDLE_H, y));
  const names = () => settings.twoPlayer ? ['Player 1', 'Player 2'] : ['You', 'CPU'];

  // ================= Drawing =================
  // On an upright phone the court is turned 90°, so the player's paddle sits at the bottom.
  function useCourtTransform(c) {
    const { rotated, scale: s, ox, oy } = view;
    if (rotated) c.setTransform(0, -s, s, 0, ox, oy + W * s);
    else c.setTransform(s, 0, 0, s, ox, oy);
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h);
  }
  function circle(c, x, y, r) {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }

  function resize() {
    const cw = screenEl.clientWidth, ch = screenEl.clientHeight;
    if (!cw || !ch) return;
    // Sharp on retina screens, but capped so big full-screen monitors stay fast
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(4e6 / (cw * ch)));
    canvas.width = courtLayer.width = Math.round(cw * dpr);
    canvas.height = courtLayer.height = Math.round(ch * dpr);
    const rotated = ch > cw * 1.05;
    const lw = rotated ? H : W, lh = rotated ? W : H;
    // Leave room at the top for the scoreboard and a small margin elsewhere
    const top = HUD_SPACE * dpr, edge = 14 * dpr;
    const aw = canvas.width - edge * 2, ah = canvas.height - top - edge;
    const scale = Math.min(aw / lw, ah / lh);
    view = { rotated, scale, dpr, ox: (canvas.width - lw * scale) / 2, oy: top + (ah - lh * scale) / 2 };
    drawCourt();
  }

  // The table: blue top, white edge lines, centre line and net
  function drawCourt() {
    const c = courtCtx, d = view.dpr;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, courtLayer.width, courtLayer.height);
    useCourtTransform(c);

    const ty = TOP - 8, th = BOTTOM - TOP + 16;
    c.save();
    c.shadowColor = 'rgba(0,0,0,.6)';
    c.shadowBlur = 40 * d;
    c.shadowOffsetY = 16 * d;
    c.fillStyle = '#16397a';
    roundRect(c, 0, ty, W, th, 16);
    c.fill();
    c.restore();

    const g = c.createLinearGradient(0, ty, 0, ty + th);
    g.addColorStop(0, '#2154a6');
    g.addColorStop(1, '#173f84');
    c.fillStyle = g;
    roundRect(c, 0, ty, W, th, 16);
    c.fill();
    const glow = c.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, W * 0.6);
    glow.addColorStop(0, 'rgba(255,255,255,.10)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = glow;
    c.fill();

    c.strokeStyle = 'rgba(255,255,255,.92)';
    c.lineWidth = 4;
    roundRect(c, 4, TOP - 4, W - 8, BOTTOM - TOP + 8, 10);
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,.28)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(6, H / 2);
    c.lineTo(W - 6, H / 2);
    c.stroke();

    // Net: shadow, mesh, white tape and posts
    const ny = TOP - 16, nh = BOTTOM - TOP + 32;
    c.fillStyle = 'rgba(4,10,28,.35)';
    c.fillRect(W / 2 - 7, ny, 16, nh);
    c.fillStyle = 'rgba(255,255,255,.16)';
    for (let y = ny; y < ny + nh; y += 8) c.fillRect(W / 2 - 5, y, 10, 1);
    c.fillStyle = 'rgba(255,255,255,.95)';
    c.fillRect(W / 2 - 1.5, ny, 3, nh);
    c.fillStyle = '#d9e2f0';
    roundRect(c, W / 2 - 6, TOP - 24, 12, 10, 3);
    c.fill();
    roundRect(c, W / 2 - 6, BOTTOM + 14, 12, 10, 3);
    c.fill();
  }

  function drawPaddle(p, color, f) {
    const d = view.dpr;
    ctx.fillStyle = 'rgba(0,0,0,.3)';
    roundRect(ctx, p.x + 3, p.y + 6, PADDLE_W, PADDLE_H, 6);
    ctx.fill();
    ctx.shadowColor = color;
    ctx.shadowBlur = (12 + f * 30) * d;
    ctx.fillStyle = color;
    roundRect(ctx, p.x, p.y, PADDLE_W, PADDLE_H, 6);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (f > 0) {                      // white flash when it hits the ball
      ctx.globalAlpha = f * 0.8;
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(255,255,255,.4)';
    roundRect(ctx, p.x + 2.5, p.y + 5, 3, PADDLE_H - 10, 2);
    ctx.fill();
  }

  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(courtLayer, 0, 0);

    useCourtTransform(ctx);
    if (shake > 0) ctx.translate((Math.random() * 2 - 1) * shake * 22, (Math.random() * 2 - 1) * shake * 22);

    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      circle(ctx, p.x, p.y, p.size);
    }
    ctx.globalAlpha = 1;

    drawPaddle(left, COLOR.left, flash.left);
    drawPaddle(right, COLOR.right, flash.right);

    if (phase === 'play' || (phase === 'paused' && phaseBeforePause === 'play')) {
      const cx = ball.x + BALL / 2, cy = ball.y + BALL / 2;
      ctx.fillStyle = trailColor;
      trail.forEach((t, i) => {
        const k = (i + 1) / trail.length;
        ctx.globalAlpha = k * 0.35;
        circle(ctx, t.x, t.y, (BALL / 2) * (0.3 + 0.6 * k));
      });
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(0,0,0,.35)';
      ctx.beginPath();
      ctx.ellipse(cx + 4, cy + 7, 7, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowColor = 'rgba(255,255,255,.9)';
      ctx.shadowBlur = 14 * view.dpr;
      ctx.fillStyle = '#fff';
      circle(ctx, cx, cy, BALL / 2 + 0.5);
      ctx.shadowBlur = 0;
    }
  }

  // Little sparks when the ball hits something
  function burst(x, y, color, count, angle, spread) {
    if (reduceMotion) return;
    for (let i = 0; i < count; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const sp = 120 + Math.random() * 320;
      const life = 0.3 + Math.random() * 0.25;
      particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life, max: life, size: 1.2 + Math.random() * 2.4, color });
    }
  }

  // ================= Sound =================
  let audioCtx = null;
  const audioRunning = () => !!audioCtx && audioCtx.state === 'running';
  function unlockAudio() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().then(() => refreshPads(), () => {});
    refreshPads();
  }
  function tone(freq, seconds, type = 'triangle', volume = 0.08, delay = 0) {
    if (!settings.sound || !audioRunning()) return;
    try {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain(), t = audioCtx.currentTime + delay;
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(volume, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + seconds + 0.02);
    } catch (e) { /* ignore */ }
  }
  const sfx = {
    hit:  () => tone(380 + ball.speed * 0.35, 0.08),               // higher pitch as the ball speeds up
    wall: () => tone(240, 0.05, 'sine', 0.06),
    point: () => { tone(660, 0.12, 'sine'); tone(880, 0.18, 'sine', 0.08, 0.1); },
    lose:  () => { tone(440, 0.12, 'sine'); tone(330, 0.22, 'sine', 0.08, 0.1); },
    win:   () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.08, i * 0.11)),
    click: () => tone(520, 0.04, 'sine', 0.05),
  };

  // ================= Interface =================
  function showOverlay(eyebrow, title, text, button) {
    $('ov-eyebrow').textContent = eyebrow;
    $('ov-title').textContent = title;
    $('ov-text').textContent = text;
    $('ov-btn').textContent = button;
    overlayEl.hidden = false;
  }
  const hideOverlay = () => { overlayEl.hidden = true; };

  function readyOverlay() {
    const mode = settings.twoPlayer ? '2 players' : '1 player · ' + LEVELS[settings.level].name;
    showOverlay(mode + ' · first to ' + settings.target, 'Ready to serve',
      'Press Space or Cross, or tap the court. Steer with W/S, the arrow keys, the mouse or a stick.', 'Serve');
  }

  function bump(el) {
    el.classList.remove('bump');
    void el.offsetWidth;            // restart the animation
    el.classList.add('bump');
  }
  function toast(text, color) {
    toastEl.textContent = text;
    toastEl.style.setProperty('--tone', color);
    toastEl.classList.remove('show');
    void toastEl.offsetWidth;
    toastEl.classList.add('show');
  }

  function setSeg(id, value) {
    $(id).querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === String(value))));
  }
  function updateStats() {
    $('hud-rally').textContent = rally;
    $('stat-best').textContent = settings.best;
    $('stat-speed').textContent = topSpeed ? Math.round(topSpeed * KMH) : '–';
  }
  function updateUI() {
    const [nl, nr] = names();
    $('name-l').textContent = nl;
    $('name-r').textContent = nr;
    $('score-l').textContent = scoreL;
    $('score-r').textContent = scoreR;
    $('hud-target').textContent = settings.target;
    setSeg('seg-players', settings.twoPlayer ? 2 : 1);
    setSeg('seg-level', settings.level);
    setSeg('seg-points', settings.target);
    $('seg-level').closest('.group').style.opacity = settings.twoPlayer ? '.45' : '';
    $('btn-play').textContent = phase === 'play' || phase === 'point' ? 'Pause'
      : phase === 'paused' ? 'Resume' : phase === 'over' ? 'Play again' : 'Serve';
    $('btn-sound').setAttribute('aria-pressed', String(settings.sound));
    if (phase === 'ready') readyOverlay();
    updateStats();
    refreshPads();
  }

  // ================= Game flow =================
  function newGame() {
    scoreL = scoreR = 0;
    rally = longestRally = topSpeed = 0;
    serveDir = -1;
    phase = 'ready';
    trail = [];
    particles = [];
    left.y = left.target = right.y = right.target = H / 2 - PADDLE_H / 2;
    updateUI();
  }

  function serve() {
    ball.speed = LEVELS[settings.level].serve;
    ball.x = W / 2 - BALL / 2;
    ball.y = TOP + 80 + Math.random() * (BOTTOM - TOP - 160 - BALL);
    const angle = (Math.random() * 2 - 1) * Math.PI / 6;
    ball.vx = Math.cos(angle) * ball.speed * serveDir;
    ball.vy = Math.sin(angle) * ball.speed;
    rally = 0;
    trail = [];
    trailColor = '#ffffff';
    phase = 'play';
    hideOverlay();
    updateUI();
  }

  function setPaused(on) {
    if (on) {
      phaseBeforePause = phase;
      phase = 'paused';
      showOverlay('Paused', 'Take a breather', 'Press Space or Options, or tap the court to carry on.', 'Resume');
    } else {
      phase = phaseBeforePause;
      hideOverlay();
    }
    updateUI();
  }

  // Serve, resume or restart, whichever fits the moment
  function start() {
    unlockAudio();
    if (phase === 'ready') serve();
    else if (phase === 'over') { newGame(); serve(); }
    else if (phase === 'paused') setPaused(false);
  }
  // The Play button, Space and Options: also pauses a running game
  function playPause() {
    if (phase === 'play' || phase === 'point') setPaused(true);
    else start();
  }

  function hitPaddle(p, dir) {
    // Where the ball meets the paddle sets the angle, in 8 steps
    let r = ((ball.y + BALL / 2) - (p.y + PADDLE_H / 2)) / (PADDLE_H / 2 + BALL / 2);
    r = Math.round(Math.max(-1, Math.min(1, r)) * 4) / 4;
    const angle = r * Math.PI / 3.2;
    ball.speed = Math.min(ball.speed * 1.05 + 8, MAX_SPEED);
    ball.vx = Math.cos(angle) * ball.speed * dir;
    ball.vy = Math.sin(angle) * ball.speed;
    ball.x = dir > 0 ? p.x + PADDLE_W : p.x - BALL;
    cpuError = (Math.random() * 2 - 1) * LEVELS[settings.level].miss;

    const side = p === left ? 'left' : 'right';
    flash[side] = 1;
    trailColor = COLOR[side];
    burst(dir > 0 ? p.x + PADDLE_W : p.x, ball.y + BALL / 2, COLOR[side], 14, dir > 0 ? 0 : Math.PI, 1.8);
    sfx.hit();
    if (p === left) rumble(0);
    else if (settings.twoPlayer) rumble(1);

    rally++;
    longestRally = Math.max(longestRally, rally);
    topSpeed = Math.max(topSpeed, ball.speed);
    if (rally > settings.best) { settings.best = rally; saveSettings(); }
    updateStats();
  }

  function scorePoint(winner) {
    if (winner === 'left') scoreL++; else scoreR++;
    serveDir = winner === 'left' ? 1 : -1;   // serve to the player who just lost the point
    if (!reduceMotion) shake = 0.3;
    updateUI();
    bump($(winner === 'left' ? 'score-l' : 'score-r'));

    const [nl, nr] = names();
    const color = COLOR[winner];
    const humanLost = !settings.twoPlayer && winner === 'right';
    if (scoreL >= settings.target || scoreR >= settings.target) {
      phase = 'over';
      const leftWon = scoreL > scoreR;
      const score = Math.max(scoreL, scoreR) + '–' + Math.min(scoreL, scoreR);
      const title = settings.twoPlayer ? (leftWon ? nl : nr) + ' wins!' : leftWon ? 'You win!' : 'CPU wins';
      showOverlay('Game over · ' + score, title,
        'Longest rally ' + longestRally + ' · Top speed ' + Math.round(topSpeed * KMH) + ' km/h', 'Play again');
      if (humanLost) sfx.lose(); else sfx.win();
    } else {
      phase = 'point';
      pointTimer = 0.9;
      toast('Point · ' + (winner === 'left' ? nl : nr), color);
      if (humanLost) sfx.lose(); else sfx.point();
    }
    updateUI();
  }

  // Where will the ball cross the computer's paddle line? (bounces included)
  function predictBallY() {
    const t = (right.x - BALL - ball.x) / ball.vx;
    const span = BOTTOM - BALL - TOP;
    let r = (ball.y + ball.vy * t - TOP) % (2 * span);
    if (r < 0) r += 2 * span;
    return (r > span ? 2 * span - r : r) + TOP + BALL / 2;
  }

  // ================= Keyboard =================
  const keys = {};
  addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    const onButton = e.target.closest && e.target.closest('button');
    if (onButton && k === 'enter') return;                 // let buttons work with Enter
    if (k === ' ') { e.preventDefault(); if (!e.repeat) playPause(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'f') { toggleFullscreen(); return; }
    if (k === 'n') { newGame(); return; }
    if (k === 'p') { playPause(); return; }
    if (k === 'm') { toggleSound(); return; }
    if (k === 'arrowup' || k === 'arrowdown') e.preventDefault();
    keys[k] = true;
    unlockAudio();
  });
  addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    if (k === ' ' && e.target.closest && e.target.closest('button')) e.preventDefault();  // Space serves, not "click"
    keys[k] = false;
  });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

  // ================= Mouse and touch =================
  function toCourt(e) {
    const r = canvas.getBoundingClientRect();
    const px = (e.clientX - r.left) * view.dpr, py = (e.clientY - r.top) * view.dpr;
    const { rotated, scale: s, ox, oy } = view;
    return rotated ? { x: W - (py - oy) / s, y: (px - ox) / s } : { x: (px - ox) / s, y: (py - oy) / s };
  }
  const pointerSide = {};   // which paddle each finger or mouse is steering
  function steer(e) {
    const p = toCourt(e);
    let side = pointerSide[e.pointerId];
    if (!side && e.pointerType === 'mouse') side = settings.twoPlayer && p.x > W / 2 ? 'right' : 'left';
    if (!side) return;
    (side === 'right' ? right : left).target = clampPaddle(p.y - PADDLE_H / 2);
  }
  canvas.addEventListener('pointerdown', (e) => {
    const p = toCourt(e);
    pointerSide[e.pointerId] = settings.twoPlayer && p.x > W / 2 ? 'right' : 'left';
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    steer(e);
    start();
  });
  canvas.addEventListener('pointermove', steer);
  const release = (e) => { delete pointerSide[e.pointerId]; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // ================= Game controllers (PS5 DualSense etc.) =================
  // Browsers only reveal a controller after a button on it is pressed while the page is open.
  let padsAllowed = typeof navigator.getGamepads === 'function';
  const lastButtons = {};
  let padSignature = '';

  function connectedPads() {
    if (!padsAllowed) return [];
    try {
      return Array.from(navigator.getGamepads()).filter((p) => p && p.connected).sort((a, b) => a.index - b.index);
    } catch (e) {
      padsAllowed = false;   // blocked, e.g. inside a frame that disallows gamepads
      return [];
    }
  }
  function padName(id) {
    if (/dualsense|0ce6|0df2/i.test(id)) return 'DualSense';
    if (/dualshock|054c/i.test(id)) return 'PlayStation pad';
    if (/xbox|xinput|045e/i.test(id)) return 'Xbox pad';
    return 'Controller';
  }
  function refreshPads(force) {
    const pads = connectedPads();
    const sig = pads.map((p) => p.index + p.id).join('|') + settings.twoPlayer + audioRunning() + settings.sound + padsAllowed;
    if (sig === padSignature && !force) return;
    padSignature = sig;

    const p1 = $('pad-1'), p2 = $('pad-2');
    p1.dataset.on = pads[0] ? '1' : '';
    p1.querySelector('b').textContent = pads[0] ? padName(pads[0].id) : 'keyboard / mouse';
    p2.dataset.on = settings.twoPlayer && pads[1] ? '1' : '';
    p2.querySelector('b').textContent = !settings.twoPlayer ? 'computer'
      : pads[1] ? padName(pads[1].id) : '↑ / ↓ keys';

    let hint = '';
    if (!padsAllowed) hint = 'This browser isn’t sharing controllers with the page. Try Chrome or Edge.';
    else if (pads.length === 0) hint = 'Connect a PS5 controller by USB-C or Bluetooth, then press any button on it.';
    else if (pads.length > 1 && !settings.twoPlayer) hint = 'Two controllers found. Press Triangle for a 2-player game.';
    else if (settings.sound && !audioRunning()) hint = 'Sound starts after one click or key press (browsers require it).';
    $('pad-hint').textContent = hint;
  }

  function rumble(i) {
    try {
      const pad = connectedPads()[i], motor = pad && pad.vibrationActuator;
      if (motor && motor.playEffect) {
        const p = motor.playEffect('dual-rumble', { duration: 70, strongMagnitude: 0.6, weakMagnitude: 0.4 });
        if (p && p.catch) p.catch(() => {});
      }
    } catch (e) { /* no rumble on this pad */ }
  }

  function readPads(dt) {
    const pads = connectedPads();
    refreshPads();
    pads.slice(0, 2).forEach((pad, i) => {
      const now = pad.buttons.map((b) => !!(b && b.pressed));
      const before = lastButtons[pad.index] || [];
      lastButtons[pad.index] = now;
      const tapped = (b) => now[b] && !before[b];

      if (tapped(BTN.CROSS)) start();
      if (tapped(BTN.OPTIONS)) playPause();
      if (tapped(BTN.TRIANGLE)) { settings.twoPlayer = !settings.twoPlayer; saveSettings(); newGame(); }
      if (tapped(BTN.SQUARE)) { settings.level = (settings.level + 1) % LEVELS.length; saveSettings(); updateUI(); }
      if (tapped(BTN.CREATE)) newGame();

      // Controller 1 always plays left; controller 2 plays right in 2P
      const paddle = i === 0 ? left : (settings.twoPlayer ? right : null);
      if (!paddle || phase === 'paused') return;
      // Sideways court on an upright phone: steer with left/right instead of up/down
      let v = view.rotated ? (pad.axes[0] || 0) : (pad.axes[1] || 0);
      if (Math.abs(v) < 0.18) v = 0;                        // stick dead zone
      if (now[view.rotated ? BTN.LEFT : BTN.UP]) v = -1;
      if (now[view.rotated ? BTN.RIGHT : BTN.DOWN]) v = 1;
      if (v) paddle.target = clampPaddle(paddle.target + v * PAD_SPEED * dt);
    });
  }
  addEventListener('gamepadconnected', () => refreshPads(true));
  addEventListener('gamepaddisconnected', () => refreshPads(true));

  // ================= Full screen and sound =================
  const canFullscreen = !!(screenEl.requestFullscreen || screenEl.webkitRequestFullscreen);
  if (!canFullscreen) $('btn-full').hidden = true;
  function toggleFullscreen() {
    if (!canFullscreen) return;
    const d = document;
    try {
      if (d.fullscreenElement || d.webkitFullscreenElement) {
        (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      } else {
        const p = (screenEl.requestFullscreen || screenEl.webkitRequestFullscreen).call(screenEl);
        if (p && p.catch) p.catch(() => {});
      }
    } catch (e) { /* refused */ }
  }
  function toggleSound() {
    unlockAudio();
    settings.sound = !settings.sound;
    saveSettings();
    updateUI();
    sfx.click();
  }

  // ================= Buttons =================
  function onSeg(id, fn) {
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (b) { unlockAudio(); fn(b.dataset.value); sfx.click(); }
    });
  }
  onSeg('seg-players', (v) => {
    const two = v === '2';
    if (two !== settings.twoPlayer) { settings.twoPlayer = two; saveSettings(); newGame(); }
  });
  onSeg('seg-level', (v) => { settings.level = Number(v); saveSettings(); updateUI(); });
  onSeg('seg-points', (v) => {
    const t = Number(v);
    if (t !== settings.target) { settings.target = t; saveSettings(); newGame(); }
  });
  $('btn-play').addEventListener('click', playPause);
  $('ov-btn').addEventListener('click', start);
  $('btn-reset').addEventListener('click', newGame);
  $('btn-sound').addEventListener('click', toggleSound);
  $('btn-full').addEventListener('click', toggleFullscreen);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (phase === 'play' || phase === 'point')) setPaused(true);
  });

  // ================= Update: one step of the game =================
  function update(dt) {
    // Effects fade out
    shake = Math.max(0, shake - dt);
    flash.left = Math.max(0, flash.left - dt * 5);
    flash.right = Math.max(0, flash.right - dt * 5);
    const drag = Math.pow(0.03, dt);
    for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= drag; p.vy *= drag; p.life -= dt; }
    if (particles.length) particles = particles.filter((p) => p.life > 0);

    // Keyboard steering
    const arrows = (keys.arrowup ? -1 : 0) + (keys.arrowdown ? 1 : 0);
    const ws = (keys.w ? -1 : 0) + (keys.s ? 1 : 0);
    const leftKeys = settings.twoPlayer ? ws : Math.sign(ws + arrows);
    if (leftKeys) left.target = clampPaddle(left.target + leftKeys * PAD_SPEED * dt);
    if (settings.twoPlayer && arrows) right.target = clampPaddle(right.target + arrows * PAD_SPEED * dt);

    // Paddles glide to where they are steered
    const ease = Math.min(1, dt * 26);
    left.y += (left.target - left.y) * ease;
    if (settings.twoPlayer) {
      right.y += (right.target - right.y) * ease;
    } else {
      // Computer: watches the ball once it crosses part of the court, then aims (a little off)
      const lv = LEVELS[settings.level];
      let aim = H / 2 - PADDLE_H / 2;
      if (phase === 'play' && ball.vx > 0 && ball.x > W * lv.reacts) aim = predictBallY() - PADDLE_H / 2 + cpuError;
      const step = lv.cpu * dt;
      right.y = clampPaddle(right.y + Math.max(-step, Math.min(step, aim - right.y)));
      right.target = right.y;
    }

    if (phase === 'point') {
      pointTimer -= dt;
      if (pointTimer <= 0) serve();
      return;
    }
    if (phase !== 'play') return;

    // Move the ball in small steps so it never skips through a paddle
    const steps = Math.max(1, Math.ceil(ball.speed * dt / 5));
    const h = dt / steps;
    for (let i = 0; i < steps && phase === 'play'; i++) {
      ball.x += ball.vx * h;
      ball.y += ball.vy * h;
      if (ball.y < TOP) {
        ball.y = TOP; ball.vy = Math.abs(ball.vy); sfx.wall();
        burst(ball.x + BALL / 2, TOP, 'rgba(255,255,255,.8)', 5, Math.PI / 2, 1.6);
      }
      if (ball.y > BOTTOM - BALL) {
        ball.y = BOTTOM - BALL; ball.vy = -Math.abs(ball.vy); sfx.wall();
        burst(ball.x + BALL / 2, BOTTOM, 'rgba(255,255,255,.8)', 5, -Math.PI / 2, 1.6);
      }

      const overlapsY = (p) => ball.y + BALL >= p.y && ball.y <= p.y + PADDLE_H;
      if (ball.vx < 0 && ball.x <= left.x + PADDLE_W && ball.x + BALL >= left.x && overlapsY(left)) hitPaddle(left, 1);
      else if (ball.vx > 0 && ball.x + BALL >= right.x && ball.x <= right.x + PADDLE_W && overlapsY(right)) hitPaddle(right, -1);

      if (ball.x + BALL < 0) scorePoint('right');
      else if (ball.x > W) scorePoint('left');
    }

    if (phase === 'play') {
      trail.push({ x: ball.x + BALL / 2, y: ball.y + BALL / 2 });
      if (trail.length > 12) trail.shift();
    }
  }

  // ================= Main loop =================
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(screenEl);
  resize();
  newGame();

  let last = performance.now();
  function frame(t) {
    const dt = Math.min(0.033, Math.max(0, (t - last) / 1000));
    last = t;
    readPads(dt);
    if (phase !== 'paused') update(dt);
    render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
