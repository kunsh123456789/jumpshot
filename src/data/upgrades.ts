import { DRAW } from '../render/drawStyle';
import { settings } from '../core/settings';
import type { World } from '../sim/world';

/**
 * Weapon upgrades, per round (the player's redesign): after every wave you pick one track, and it levels up
 * ALL your weapons for the rest of the run, so switching weapons never throws your upgrades away. A run starts
 * at level 0. Mid-wave weapon crates and the SWITCH UP boost (sim/crates.ts) reward switching.
 * Pixel look only (the player's rule); every multiplier is exactly 1 outside it or at level 0, so the Classic
 * fingerprint plays frame for frame as before.
 */
export type TrackId = 'power' | 'focus' | 'guard';
export interface TrackDef { id: TrackId; name: string; per: number; what: (lv: number) => string }
/** 20 levels per track (the player's ask), so a long run keeps getting stronger: all three max out after 60 waves.
 *  Per-level steps are smaller than the old 5-level ones so the tops stay sane (GUARD at 20 is -40%, never immune). */
export const UPGRADE_MAX = 20;
/** FOCUS also hardens the Special itself (the player's ask): +3% Special damage per level (+60% at 20). */
export const FOCUS_SPECIAL_DMG = 0.03;
export const TRACKS: TrackDef[] = [
  { id: 'power', name: 'POWER', per: 0.03, what: (lv) => `+${lv * 3}% damage` },
  { id: 'focus', name: 'FOCUS', per: 0.05, what: (lv) => `Special +${lv * 5}% faster · +${Math.round(lv * FOCUS_SPECIAL_DMG * 100)}% damage` },
  { id: 'guard', name: 'GUARD', per: 0.02, what: (lv) => `-${lv * 2}% damage taken` },
];
/** SWITCH UP: the boost for changing weapons mid-run (frames are counted only while enemies are alive). */
export const SWITCH_UP = { frames: 480, power: 0.2, focus: 0.3 };

export type Levels = Record<TrackId, number>;
export const zeroLevels = (): Levels => ({ power: 0, focus: 0, guard: 0 });

/** Is the system on? Pixel look, and the Settings switch (Weapons: "Round upgrades & weapon crates"). */
export const upgradesOn = (): boolean => DRAW.ink && settings.weaponUpgrades;

/** Picks a Roadmap jump to wave N grants (as if waves 1..N-1 were cleared), capped at every track maxed. */
export const warpPicks = (wave: number): number => Math.max(0, Math.min(wave - 1, UPGRADE_MAX * 3));
/** Spend `n` picks one at a time on the lowest track (POWER first on ties); returns the picks it could not place. */
export function spreadPicks(l: Levels, n: number): number {
  for (; n > 0; n--) { if (allMaxed(l)) return n; l[autoPick(l)]++; }
  return 0;
}

/** Every track maxed: no pick is offered. */
export const allMaxed = (l: Levels): boolean => TRACKS.every((t) => l[t.id] >= UPGRADE_MAX);
/** The auto-pick when the player leaves the choice: the lowest track (POWER first on ties). */
export const autoPick = (l: Levels): TrackId => TRACKS.filter((t) => l[t.id] < UPGRADE_MAX).sort((a, b) => l[a.id] - l[b.id])[0]?.id ?? 'power';

export interface UpgMods { power: number; focus: number; guard: number; special: number }
const ONE: UpgMods = { power: 1, focus: 1, guard: 1, special: 1 };
/** The run's multipliers for the sim (every weapon alike), plus SWITCH UP while it burns. */
export function upgMods(w: World): UpgMods {
  if (!upgradesOn()) return ONE;
  const l = w.runUpg, sw = w.switchUp > 0;
  if (!sw && l.power === 0 && l.focus === 0 && l.guard === 0) return ONE;
  return {
    power: (1 + l.power * TRACKS[0].per) * (sw ? 1 + SWITCH_UP.power : 1),
    focus: (1 + l.focus * TRACKS[1].per) * (sw ? 1 + SWITCH_UP.focus : 1),
    guard: 1 - l.guard * TRACKS[2].per,
    special: 1 + l.focus * FOCUS_SPECIAL_DMG,
  };
}

/** Older saves carried coins and per-weapon levels from the shop version: drop them. */
export function sanitizeUpgrades(save: Record<string, unknown>): void {
  delete save.coins;
  delete save.upgrades;
}
