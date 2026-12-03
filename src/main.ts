import { clip3Fx } from './render/clip3Fx';
import { hurtPlayer } from './sim/combat';
import '@fontsource/patrick-hand/latin-400.css';
import '@fontsource/permanent-marker/latin-400.css';
// Arcade Fighter UI type (pass 8 UI): Russo One display, Oswald labels and body.
import '@fontsource/russo-one/latin-400.css';
import '@fontsource/oswald/latin-500.css';
import '@fontsource/oswald/latin-700.css';
import { inkFx } from './render/inkFx';
import { Game } from './game';
import { applyPerfClass } from './ui/menus';
import { layout } from './core/layout';
import { save } from './core/settings';
import { audio } from './core/audio';
import { ANIMS } from './data/anims';
import { WEAPONS } from './data/weapons';
import { MOVES } from './data/moves';
import { SIM_DT } from './data/tuning';
import { loadSave, loadSettings } from './core/settings';
import { sanitizeUpgrades } from './data/upgrades';

loadSettings();
loadSave();
sanitizeUpgrades(save as unknown as Record<string, unknown>);

applyPerfClass();
const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(canvas);
const W = window as unknown as Record<string, unknown>;
W.__jumpshot = game;
W.__layout = layout;
W.__inkFx = inkFx;
// Dev / tests: the animation registry, weapons and moves (animation audit, Lab sheets).
W.__anims = ANIMS; W.__weapons = WEAPONS; W.__moves = MOVES; W.__hurt = hurtPlayer; W.__clip3 = clip3Fx;

const qs = new URLSearchParams(location.search);
// Dev/testing: ?wave=N starts a run at wave N (skips the tutorial).
// ?song=dojo|neon|volcano: Rhythm Mode with that song, no picker. ?classic: Classic Mode (dev/tests).
if (qs.has('classic')) game.forceMode(null);
else if (qs.get('song')) game.forceMode(qs.get('song'));
// ?weapon=fists|hook|throw|staff|laser: equip that weapon (dev/tests).
if (qs.get('weapon')) { save.weapon = qs.get('weapon')!; save.weaponTips.push(save.weapon); }
const startWave = parseInt(qs.get('wave') ?? '', 10);
if (startWave > 0) game.devStart(startWave);
if (location.hash === '#lab') game.openLab();

// Audio must be unlocked inside a real user-gesture handler (iOS/Android policy).
const unlock = () => audio.unlock();
for (const t of ['pointerdown', 'touchend', 'keydown', 'click']) document.addEventListener(t, unlock, { capture: true, passive: true });

// Prevent page scrolling / pinch-zoom / context menus on mobile, except inside
// menus that can scroll (settings, loadout, ...), which scroll with a finger swipe.
const stop = (e: Event) => e.preventDefault();
const scrollsAt = (t: EventTarget | null): boolean => {
  for (let el = t instanceof Element ? t : null; el && el !== document.body; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1) continue;
    const cs = getComputedStyle(el);
    if (/(auto|scroll)/.test(cs.overflowY + cs.overflowX)) return true;
  }
  return false;
};
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || !scrollsAt(e.target)) e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', stop);
document.addEventListener('contextmenu', stop);
document.addEventListener('dblclick', stop);

/**
 * Fixed 60 Hz simulation with an accumulator; rendering interpolates with
 * alpha = acc / SIM_DT. Delta time comes only from the rAF timestamp and is
 * clamped (tab switches). Slow-mo scales how fast the accumulator fills.
 */
const MAX_STEPS = 6;
let acc = 0;
let last = -1;

function frame(now: number): void {
  if (last < 0) last = now;
  let real = (now - last) / 1000;
  last = now;
  if (real > 0.1) real = 0.1;
  if (real < 0) real = 0;
  const dbg = game.debugScale;
  game.time.update(real * dbg);
  let steps = 0;
  if (!game.paused && !game.lab.active) {
    if (game.debugFrozen) {
      while (game.stepRequests > 0) { game.step(); game.stepRequests--; steps++; }
      acc = 0;
    } else {
      acc += real * dbg * game.time.scale;
      const pnow = qs.has('manual') ? performance.now() : now;
      while (acc >= SIM_DT && steps < MAX_STEPS) {
        // performance.now()-domain time this step advances the sim to (Rhythm Mode maps it onto the audio clock).
        game.simNow = pnow - ((acc - SIM_DT) * 1000) / Math.max(1e-6, dbg * game.time.scale);
        game.step();
        acc -= SIM_DT;
        steps++;
      }
      if (steps >= MAX_STEPS) acc = 0;
    }
  }
  if (game.lab.active) { game.lab.frame(game.renderer.ctx, real); return; }
  const frozen = game.paused || game.debugFrozen;
  game.render(frozen && game.debugFrozen ? 1 : acc / SIM_DT, frozen ? 0 : real * dbg, steps, real);
}

if (qs.has('manual')) {
  // Test harness: drive frames with synthetic timestamps (e.g. emulate 144 Hz).
  let t = 0;
  W.__advance = (ms: number) => { t += ms; frame(t); };
} else {
  // Schedule the next frame first and contain errors: one exception in a frame must never stop
  // the loop (that is a permanently frozen game). Each distinct error is logged once.
  const seen = new Set<string>();
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    try { frame(now); } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!seen.has(msg)) { seen.add(msg); console.error('[jumpshot] frame error (recovered):', e); }
    }
  };
  requestAnimationFrame(loop);
}
