# Paddle Rally

A fast, modern table-tennis game that runs in any modern browser. You can play the computer or a friend, using PS5 controllers, the keyboard, a mouse or a touch screen.

It's plain HTML, CSS and JavaScript with no libraries and no build step.

```
paddle-rally/
├── index.html    page layout: court, scoreboard, settings panel, help
├── style.css     the look: dark arena, glass panels, cyan vs pink
├── game.js       the game: physics, computer opponent, controllers, sound, effects
├── preview.png   picture shown when you share the link
├── classic/      the original 1970s TV version (open classic/index.html)
└── README.md     this file
```

## Play it on your computer

1. Unzip the folder anywhere, for example on your Desktop.
2. Double-click `index.html`. It opens in your browser.
3. Use **Chrome or Edge** for the best controller support on Windows.

Press **F** or the full-screen button (top right) for full screen, and **Esc** to leave it.

## PS5 controllers

| Button | What it does |
|---|---|
| Left stick / D-pad | Move your paddle |
| Cross | Serve, resume, play again |
| Options | Pause |
| Triangle | Switch 1 player / 2 players |
| Square | Change difficulty (Easy, Normal, Hard) |
| Create | New game |

**Connecting:**
- **USB-C cable:** plug it in and you're done.
- **Bluetooth (Windows):** hold **PS + Create** until the light bar flashes, then go to Settings → Bluetooth & devices → Add device → Bluetooth and pick *DualSense Wireless Controller*.
- **Wake it up in the game:** browsers only reveal a controller after you press a button on it while the game is open. The dot under the TV turns green when the game sees it.
- **Two players:** connect a second controller, then press **Triangle**. Controller 1 plays the left paddle and controller 2 plays the right.
- **Sound:** browsers block audio until you click or press a key once, so click the screen once if you're playing with controllers only.
- **Steam:** if Steam is running and grabs the controller, close it or turn off Steam Input for PlayStation controllers.

Xbox and most other controllers work too, because the game uses the browser's standard gamepad layout.

## Keyboard, mouse and touch

- **W / S:** left paddle.
- **↑ / ↓:** right paddle in 2P, or yours in 1P.
- **Space:** serve or pause. **F** toggles full screen, **M** mutes and **N** starts a new game.
- **Mouse:** click to serve, then move the mouse to steer.
- **Phone:** tap to serve, then slide a finger. Upright, your paddle is at the bottom. In 2P each player drags on their own half.

## Put it on the web and share it

### Option A: GitHub Pages (free, permanent link)

1. Sign in at github.com and create a **new public repository** called `paddle-rally`.
2. Click **uploading an existing file**, drag in everything from this folder (not the folder itself), and press **Commit changes**.
3. Go to **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**.
4. After a minute or two your game is live at:
   `https://YOUR-USERNAME.github.io/paddle-rally/`

Send that link to your friends. If you already have a `YOUR-USERNAME.github.io` portfolio site, the game lives alongside it, and you can link to it from your projects section.

### Option B: Netlify (drag and drop)

1. Sign up at netlify.com.
2. Open **Sites → Add new site → Deploy manually**, then drag this folder onto the page.
3. You get a link like `https://something.netlify.app`. You can rename it under **Site configuration**.

### Nicer link previews

Social apps need a full web address for the preview picture. After publishing, edit this line in `index.html`:

```html
<meta property="og:image" content="preview.png">
```

Change it to your real address, for example:

```html
<meta property="og:image" content="https://YOUR-USERNAME.github.io/paddle-rally/preview.png">
```

## Change the game

The top of `game.js` has the settings in one place:

- `LEVELS`: how fast and how accurate the computer is at each level.
- `TARGETS`: the "Play to" choices (5, 11, 21).
- `MAX_SPEED`: the fastest the ball can go.
- `PAD_SPEED`: how fast paddles move with a stick or keys.
- `PADDLE_H`: paddle height. Bigger is easier.
- `COLOR`: paddle colours. Keep them in step with `--p1` and `--p2` in `style.css`.

The other colours are at the top of `style.css` (`--bg`, `--accent` and so on). The table colours are in `drawCourt()` in `game.js`.

To change the text, put your name in the footer, or rename the game, edit `index.html`.

## How it works

- **Drawing:** the court is drawn on a `<canvas>` at a fixed 800 × 600 size and scaled to fit any screen. On an upright phone it is turned 90°. The table is drawn once per resize; paddles, ball, trail and sparks are drawn every frame.
- **Interface:** the scoreboard, start/pause/game-over cards and settings are ordinary HTML on top of the canvas, so they stay sharp at any size.
- **Effects:** the ball leaves a trail in the colour of whoever hit it last, hits throw sparks and flash the paddle, and points shake the court. All of this is switched off if your system asks for reduced motion.
- **Stats:** the rally count and top speed are shown live; your best rally ever is saved.
- **Physics:** the ball moves in small steps each frame so it can't pass through a paddle at high speed. Where it hits the paddle sets the bounce angle, in 8 steps like the original arcade game.
- **Computer opponent:** it predicts where the ball will arrive, bounces included, then aims slightly off. How far off depends on the level.
- **Controllers:** they use the browser **Gamepad API**, read 60 times a second. Each hit triggers a short rumble through `vibrationActuator`.
- **Sound:** short tones from the **Web Audio API**. The hit sound rises in pitch as the ball speeds up.
- **Settings:** players, difficulty, points, sound and best rally are saved in `localStorage`.
