/* Paddle Rally — a 1970s-style table-tennis game.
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
  const TOP = 28, BOTTOM = 572;        // inner edges of the top and bottom walls
  const MAX_SPEED = 1150;              // fastest the ball can go (px per second)
  const PAD_SPEED = 720;               // paddle speed with a stick, D-pad or keys
  const LEVELS = [                     // computer opponent
    { name: 'Easy',   serve: 340, cpu: 290, miss: 46, reacts: 0.56 },
    { name: 'Normal', serve: 410, cpu: 420, miss: 26, reacts: 0.42 },
    { name: 'Hard',   serve: 480, cpu: 620, miss: 10, reacts: 0.28 },
  ];
  const TARGETS = [5, 11, 21];         // "Play to" choices
  const PHOSPHOR = '#f3f7ee';

  // Standard gamepad button numbers (same layout on PlayStation and Xbox pads)
  const BTN = { CROSS: 0, CIRCLE: 1, SQUARE: 2, TRIANGLE: 3, CREATE: 8, OPTIONS: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

  // ================= Page elements =================
  const $ = (id) => document.getElementById(id);
  const screenEl = $('screen');
  const canvas = $('screen-canvas');
  const ctx = canvas.getContext('2d');
  const messageEl = $('message');
  const courtLayer = document.createElement('canvas');   // walls and net, drawn once per resize
  const courtCtx = courtLayer.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ================= Saved settings =================
  const settings = { twoPlayer: false, level: 1, target: 11, sound: true };
  try { Object.assign(settings, JSON.parse(localStorage.getItem('paddle-rally') || '{}')); } catch (e) { /* storage blocked */ }
  if (!LEVELS[settings.level]) settings.level = 1;
  if (!TARGETS.includes(settings.target)) settings.target = 11;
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

  const clampPaddle = (y) => Math.max(TOP, Math.min(BOTTOM - PADDLE_H, y));

  // ================= Drawing =================
  // On an upright phone the court is turned 90°, so the player's paddle sits at the bottom.
  function useCourtTransform(c) {
    const { rotated, scale: s, ox, oy } = view;
    if (rotated) c.setTransform(0, -s, s, 0, ox, oy + W * s);
    else c.setTransform(s, 0, 0, s, ox, oy);
  }
  function useScreenTransform(c) {
    const { scale: s, ox, oy } = view;
    c.setTransform(s, 0, 0, s, ox, oy);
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
    const scale = Math.min(canvas.width / lw, canvas.height / lh) * 0.93;
    view = { rotated, scale, dpr, ox: (canvas.width - lw * scale) / 2, oy: (canvas.height - lh * scale) / 2 };

    // Walls and net
    courtCtx.setTransform(1, 0, 0, 1, 0, 0);
    courtCtx.clearRect(0, 0, courtLayer.width, courtLayer.height);
    useCourtTransform(courtCtx);
    courtCtx.fillStyle = PHOSPHOR;
    courtCtx.shadowColor = 'rgba(240,255,230,.8)';
    courtCtx.shadowBlur = 6 * dpr;
    for (let x = 6; x < W - 8; x += 22) {
      courtCtx.fillRect(x, TOP - 10, 14, 6);
      courtCtx.fillRect(x, BOTTOM + 4, 14, 6);
    }
    for (let y = TOP; y < BOTTOM; y += 14) courtCtx.fillRect(W / 2 - 4, y, 8, 9);
  }

  // Blocky score digits on a 3×5 grid
  const DIGITS = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001',
                  '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111'];
  const numberWidth = (n) => String(n).length * 42 - 12;
  function drawNumber(n, x, y) {
    String(n).split('').forEach((d, i) => {
      const bits = DIGITS[+d];
      for (let k = 0; k < 15; k++) {
        if (bits[k] === '1') ctx.fillRect(x + i * 42 + (k % 3) * 10, y + Math.floor(k / 3) * 10, 10, 10);
      }
    });
  }

  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (reduceMotion) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    } else {
      // Fade the last frame instead of wiping it: a phosphor afterglow behind the ball
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,.5)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.drawImage(courtLayer, 0, 0);

    ctx.fillStyle = PHOSPHOR;
    ctx.shadowColor = 'rgba(240,255,230,.85)';
    ctx.shadowBlur = 8 * view.dpr;

    useScreenTransform(ctx);
    if (!view.rotated) {
      drawNumber(scoreL, W / 2 - 40 - numberWidth(scoreL), 40);
      drawNumber(scoreR, W / 2 + 40, 40);
    } else {
      drawNumber(scoreR, 36, W / 2 - 90);
      drawNumber(scoreL, 36, W / 2 + 40);
    }

    useCourtTransform(ctx);
    ctx.fillRect(left.x, left.y, PADDLE_W, PADDLE_H);
    ctx.fillRect(right.x, right.y, PADDLE_W, PADDLE_H);
    if (phase === 'play' || (phase === 'paused' && phaseBeforePause === 'play')) {
      ctx.fillRect(ball.x, ball.y, BALL, BALL);
    }
    ctx.shadowBlur = 0;
  }

  // ================= Sound =================
  // Square-wave beeps at the pitches of the 1972 arcade machine
  let audioCtx = null;
  const audioRunning = () => !!audioCtx && audioCtx.state === 'running';
  function unlockAudio() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().then(refreshPads, () => {});
    refreshPads();
  }
  function beep(freq, seconds) {
    if (!settings.sound || !audioRunning()) return;
    try {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain(), t = audioCtx.currentTime;
      osc.type = 'square';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.05, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + seconds + 0.02);
    } catch (e) { /* ignore */ }
  }

  // ================= Messages and knob labels =================
  function showMessage(text) {
    messageEl.textContent = '';
    if (text) {
      const span = document.createElement('span');
      span.textContent = text;
      messageEl.append(span);
    }
  }
  function updateLabels() {
    $('val-play').textContent = phase === 'play' || phase === 'point' ? 'Pause' : phase === 'paused' ? 'Resume' : 'Serve';
    $('val-players').textContent = settings.twoPlayer ? '2P' : '1P';
    $('val-level').textContent = LEVELS[settings.level].name;
    $('val-points').textContent = settings.target;
    $('val-sound').textContent = settings.sound ? 'On' : 'Off';
    refreshPads();
  }

  // ================= Game flow =================
  function newGame() {
    scoreL = scoreR = 0;
    serveDir = -1;
    phase = 'ready';
    left.y = left.target = right.y = right.target = H / 2 - PADDLE_H / 2;
    showMessage('Press Cross, click or tap to serve');
    updateLabels();
  }

  function serve() {
    ball.speed = LEVELS[settings.level].serve;
    ball.x = W / 2 - BALL / 2;
    ball.y = TOP + 80 + Math.random() * (BOTTOM - TOP - 160 - BALL);
    const angle = (Math.random() * 2 - 1) * Math.PI / 6;
    ball.vx = Math.cos(angle) * ball.speed * serveDir;
    ball.vy = Math.sin(angle) * ball.speed;
    phase = 'play';
    showMessage('');
    updateLabels();
  }

  function setPaused(on) {
    if (on) {
      phaseBeforePause = phase;
      phase = 'paused';
      showMessage('Paused\nPress Options, click or tap to resume');
    } else {
      phase = phaseBeforePause;
      showMessage('');
    }
    updateLabels();
  }

  // Serve, resume or restart, whichever fits the moment
  function start() {
    unlockAudio();
    if (phase === 'ready') serve();
    else if (phase === 'over') { newGame(); serve(); }
    else if (phase === 'paused') setPaused(false);
  }
  // The Play knob, Space and Options: also pauses a running game
  function playPause() {
    if (phase === 'play' || phase === 'point') setPaused(true);
    else start();
  }

  function hitPaddle(p, dir) {
    // Where the ball meets the paddle sets the angle, in 8 steps like the original
    let r = ((ball.y + BALL / 2) - (p.y + PADDLE_H / 2)) / (PADDLE_H / 2 + BALL / 2);
    r = Math.round(Math.max(-1, Math.min(1, r)) * 4) / 4;
    const angle = r * Math.PI / 3.2;
    ball.speed = Math.min(ball.speed * 1.05 + 8, MAX_SPEED);
    ball.vx = Math.cos(angle) * ball.speed * dir;
    ball.vy = Math.sin(angle) * ball.speed;
    ball.x = dir > 0 ? p.x + PADDLE_W : p.x - BALL;
    cpuError = (Math.random() * 2 - 1) * LEVELS[settings.level].miss;
    beep(459, 0.04);
    if (p === left) rumble(0);
    else if (settings.twoPlayer) rumble(1);
  }

  function scorePoint(winner) {
    if (winner === 'left') scoreL++; else scoreR++;
    beep(490, 0.25);
    serveDir = winner === 'left' ? 1 : -1;   // serve to the player who just lost the point
    if (scoreL >= settings.target || scoreR >= settings.target) {
      phase = 'over';
      const leftWon = scoreL > scoreR;
      const score = Math.max(scoreL, scoreR) + '–' + Math.min(scoreL, scoreR);
      if (!settings.twoPlayer) {
        showMessage((leftWon ? 'You win ' : 'Computer wins ') + score + '\nPress Cross to play again');
      } else {
        const side = view.rotated ? (leftWon ? 'Bottom' : 'Top') : (leftWon ? 'Left' : 'Right');
        showMessage(side + ' player wins ' + score + '\nPress Cross to play again');
      }
    } else {
      phase = 'point';
      pointTimer = 0.9;
    }
    updateLabels();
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
    if (e.target.closest && e.target.closest('button') && (k === ' ' || k === 'enter')) return;  // let knobs work
    if (k === ' ') { e.preventDefault(); playPause(); return; }
    if (k === 'f') { toggleFullscreen(); return; }
    if (k === 'n') { newGame(); return; }
    if (k === 'p') { playPause(); return; }
    if (k === 'arrowup' || k === 'arrowdown') e.preventDefault();
    keys[k] = true;
    unlockAudio();
  });
  addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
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
    if (/dualsense|0ce6|0df2/i.test(id)) return 'DualSense connected';
    if (/dualshock|054c/i.test(id)) return 'PlayStation controller connected';
    if (/xbox|xinput|045e/i.test(id)) return 'Xbox controller connected';
    return 'Controller connected';
  }
  function refreshPads(force) {
    const pads = connectedPads();
    const sig = pads.map((p) => p.index + p.id).join('|') + settings.twoPlayer + audioRunning() + settings.sound + padsAllowed;
    if (sig === padSignature && !force) return;
    padSignature = sig;

    const p1 = $('pad-1'), p2 = $('pad-2');
    p1.dataset.on = pads[0] ? '1' : '';
    p1.querySelector('b').textContent = pads[0] ? padName(pads[0].id) : 'press any button on a controller';
    p2.dataset.on = settings.twoPlayer && pads[1] ? '1' : '';
    p2.querySelector('b').textContent = !settings.twoPlayer ? 'computer'
      : pads[1] ? padName(pads[1].id) : 'second controller, or ↑/↓ keys';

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
      if (tapped(BTN.SQUARE)) { settings.level = (settings.level + 1) % LEVELS.length; saveSettings(); updateLabels(); }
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

  // ================= Full screen =================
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

  // ================= Knobs =================
  $('btn-play').addEventListener('click', playPause);
  $('btn-players').addEventListener('click', () => { settings.twoPlayer = !settings.twoPlayer; saveSettings(); newGame(); });
  $('btn-level').addEventListener('click', () => { settings.level = (settings.level + 1) % LEVELS.length; saveSettings(); updateLabels(); });
  $('btn-points').addEventListener('click', () => {
    settings.target = TARGETS[(TARGETS.indexOf(settings.target) + 1) % TARGETS.length];
    saveSettings(); newGame();
  });
  $('btn-sound').addEventListener('click', () => { unlockAudio(); settings.sound = !settings.sound; saveSettings(); updateLabels(); beep(459, 0.05); });
  $('btn-full').addEventListener('click', toggleFullscreen);
  $('btn-reset').addEventListener('click', newGame);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (phase === 'play' || phase === 'point')) setPaused(true);
  });

  // ================= Update: one step of the game =================
  function update(dt) {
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
      if (ball.y < TOP) { ball.y = TOP; ball.vy = Math.abs(ball.vy); beep(226, 0.04); }
      if (ball.y > BOTTOM - BALL) { ball.y = BOTTOM - BALL; ball.vy = -Math.abs(ball.vy); beep(226, 0.04); }

      const overlapsY = (p) => ball.y + BALL >= p.y && ball.y <= p.y + PADDLE_H;
      if (ball.vx < 0 && ball.x <= left.x + PADDLE_W && ball.x + BALL >= left.x && overlapsY(left)) hitPaddle(left, 1);
      else if (ball.vx > 0 && ball.x + BALL >= right.x && ball.x <= right.x + PADDLE_W && overlapsY(right)) hitPaddle(right, -1);

      if (ball.x + BALL < 0) scorePoint('right');
      else if (ball.x > W) scorePoint('left');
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
