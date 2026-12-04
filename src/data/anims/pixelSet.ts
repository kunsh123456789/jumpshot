import { drawn, type AnimDef } from './types';
import { registerAnims } from './index';
import type { PoseSpec } from '../../render/rig';
import { DRAW } from '../../render/drawStyle';

/**
 * Animation pass for the newer features (the player's ask: "give all new things that don't have an animation a
 * new animation"). Pixel look only (the player's rule: updates go to the Pixel main style, not the neon look or
 * the interpolated animation), so the poser picks these only when `inkAnimOn()`; everything else keeps the
 * drawings it used before. Ids are prefixed `ink_` (the Lab lists them under "pixelSet").
 */
export const inkAnimOn = (): boolean => DRAW.ink && DRAW.stepped;

const LOW: PoseSpec = { rootY: -30, lean: 0.46, head: -0.22, aU: 1.3, aL: 1.6, bU: 0.55, bL: 2.15, footA: 34, footB: -38, flex: -4 };

/** Hook Rappel Pound: diving feet-first down the rope, rope arm straight up, legs locked together under the body. */
export const inkPound: AnimDef = drawn({ id: 'ink_pound', base: 'air', loop: true, drawings: [
  { hold: 4, p: { lean: -0.04, head: 0.32, aU: 3.1, aL: 0.03, bU: 1.95, bL: 0.7, laU: -0.04, laL: -0.06, lbU: 0.08, lbL: -0.12, stretch: 1.16, flex: 2 } },
  { hold: 4, p: { lean: -0.06, head: 0.36, aU: 3.08, aL: 0.05, bU: 2.1, bL: 0.6, laU: -0.02, laL: -0.04, lbU: 0.1, lbL: -0.1, stretch: 1.18, flex: 2 } },
] });

/** Crate pickup: snatch the new weapon off the floor and hold it up, then settle into the stance. */
export const inkCatch: AnimDef = drawn({ id: 'ink_catch', drawings: [
  { hold: 5, p: { ...LOW, rootY: -46, lean: 0.75, head: -0.42, aU: 0.25, aL: 0.15, bU: 0.45, bL: 0.35 } },
  { hold: 3, p: { ...LOW, rootY: -24, lean: 0.25, head: 0.0, aU: 1.7, aL: 0.5, bU: 1.2, bL: 0.9 } },
  { hold: 12, p: { rootY: -8, lean: -0.1, head: 0.28, aU: 3.0, aL: 0.12, bU: 2.65, bL: 0.6, footA: 26, footB: -26, stretch: 1.06 } },
  { hold: 8, p: { ...LOW, rootY: -20, lean: 0.25, aU: 2.2, aL: 0.9 } },
  { hold: 6, p: LOW },
] });

/** Upgrade picked: crouch and gather, then spring up with both fists thrown up overhead, then back to the stance. */
export const inkPowerUp: AnimDef = drawn({ id: 'ink_powerUp', drawings: [
  { hold: 5, p: { ...LOW, rootY: -48, lean: 0.4, head: -0.35, aU: 0.35, aL: 2.5, bU: 0.2, bL: 2.5 } },
  { hold: 3, p: { rootY: 2, lean: -0.1, head: 0.3, aU: 2.6, aL: 0.5, bU: 2.4, bL: 0.6, footA: 26, footB: -26, stretch: 1.1 } },
  { hold: 16, p: { rootY: 6, lean: -0.14, head: 0.38, aU: 2.85, aL: 0.35, bU: 2.55, bL: 0.45, footA: 24, footB: -24, stretch: 1.12 } },
  { hold: 8, p: { ...LOW, rootY: -18, lean: 0.25, aU: 2.0, aL: 1.0 } },
] });

/** Avalanche, part 1: the spear held straight up at the sky with both hands, feet braced wide (loops while the ball forms). */
export const inkSkyRaise: AnimDef = drawn({ id: 'ink_skyRaise', loop: true, drawings: [
  { hold: 4, p: { rootY: -16, lean: -0.08, head: 0.38, aU: 3.1, aL: 0.02, bU: 3.0, bL: 0.14, footA: 42, footB: -42, stretch: 1.05 } },
  { hold: 4, p: { rootY: -18, lean: -0.1, head: 0.42, aU: 3.12, aL: 0.0, bU: 3.02, bL: 0.1, footA: 43, footB: -43, stretch: 1.06 } },
] });
/** Avalanche, part 2: the spear swings down to the floor as the ball lands, deep crouch held through the burst. */
export const inkSpearSlam: AnimDef = drawn({ id: 'ink_spearSlam', strike: 'arm', drawings: [
  { hold: 3, p: { rootY: -4, lean: -0.3, head: 0.3, aU: 3.4, aL: 0.15, bU: 3.3, bL: 0.25, footA: 40, footB: -40, stretch: 1.08 } },
  { hold: 6, p: { ...LOW, rootY: -58, lean: 1.0, head: -0.1, aU: 0.55, aL: 0.0, bU: 0.45, bL: 0.1, footA: 58, footB: -50, stretch: 1.1 }, smear: ['handA', 'handB'], impact: true },
  { hold: 22, p: { ...LOW, rootY: -54, lean: 0.9, head: -0.05, aU: 0.5, aL: 0.1, bU: 0.4, bL: 0.2, footA: 56, footB: -48 } },
  { hold: 10, p: LOW },
] });

registerAnims([inkPound, inkCatch, inkPowerUp, inkSkyRaise, inkSpearSlam], 'pixelSet');

/** Moves whose drawing is replaced in the Pixel look (move id -> anim id). The bouncer's are in movesets2.ts. */
export const INK_MOVE_ANIM: Record<string, string> = { lz2_bounce: 'ink_lzBounce', lz2_bounceH: 'ink_lzBounceH', lz2_bounceD: 'ink_lzBounceD', lz2_bounceDH: 'ink_lzBounceDH' };
