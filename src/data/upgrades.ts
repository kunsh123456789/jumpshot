import { save, writeSave } from '../core/settings';
import { DRAW } from '../render/drawStyle';
import { WEAPON_ORDER } from './weapons';
import type { WeaponId } from './weapons/types';

/**
 * Weapon upgrades: COINS earned by clearing waves buy levels in three tracks per weapon. Each weapon
 * keeps its own levels. Effects apply in the Pixel look only (the player's rule: new features go to the
 * Pixel main style), and every multiplier is exactly 1 at level 0, so the Classic fingerprint and a
 * fresh save play frame for frame as before.
 */
/**
 * Waiting for the player's OK (preview-first rule): while false, the whole system is off, with no
 * panel, badges, coin lines, payouts or effects. Tests can turn it on with ?upgrades.
 */
export const UPGRADES_LIVE: boolean = typeof location !== 'undefined' && new URLSearchParams(location.search).has('upgrades');

export type TrackId = 'power' | 'focus' | 'guard';
export interface TrackDef { id: TrackId; name: string; per: number; what: (lv: number) => string }
export const UPGRADE_MAX = 5;
export const TRACKS: TrackDef[] = [
  { id: 'power', name: 'POWER', per: 0.06, what: (lv) => `+${lv * 6}% damage (hits and Specials)` },
  { id: 'focus', name: 'FOCUS', per: 0.1, what: (lv) => `Special bar fills +${lv * 10}% faster` },
  { id: 'guard', name: 'GUARD', per: 0.05, what: (lv) => `-${lv * 5}% damage taken` },
];
/** Cost of buying level n+1 (index n). 550 coins maxes one track, 1650 a whole weapon. */
export const UPGRADE_COST = [30, 60, 100, 150, 210];
export const WEAPON_MAX_LEVEL = TRACKS.length * UPGRADE_MAX;

/** Coins for clearing a wave: 10, plus 2 for every wave cleared so far this run, plus 40 for a boss. */
export function waveCoins(wave: number, clearedThisRun: number): number {
  return 10 + 2 * clearedThisRun + (wave % 10 === 0 ? 40 : 0);
}

export type Levels = Record<TrackId, number>;
const ZERO: Levels = { power: 0, focus: 0, guard: 0 };

export function levels(id: string): Levels {
  const l = save.upgrades?.[id];
  return l ? { power: l.power | 0, focus: l.focus | 0, guard: l.guard | 0 } : { ...ZERO };
}
export const weaponLevel = (id: string): number => { const l = levels(id); return l.power + l.focus + l.guard; };
export const nextCost = (id: string, t: TrackId): number | null => { const lv = levels(id)[t]; return lv >= UPGRADE_MAX ? null : UPGRADE_COST[lv]; };

/** Buy the next level of a track. Returns false when it is maxed or the coins don't cover it. */
export function buyUpgrade(id: WeaponId, t: TrackId): boolean {
  const cost = nextCost(id, t);
  if (cost === null || save.coins < cost) return false;
  const l = levels(id); l[t]++;
  save.coins -= cost;
  save.upgrades = { ...save.upgrades, [id]: l };
  writeSave();
  return true;
}
/** Refund every coin spent on one weapon and set it back to level 0. Returns the coins returned. */
export function refundWeapon(id: WeaponId): number {
  const l = levels(id);
  let back = 0;
  for (const t of TRACKS) for (let i = 0; i < l[t.id]; i++) back += UPGRADE_COST[i];
  if (back <= 0) return 0;
  save.coins += back;
  const u = { ...save.upgrades }; delete u[id]; save.upgrades = u;
  writeSave();
  return back;
}
export function addCoins(n: number): void {
  if (n <= 0 || !UPGRADES_LIVE) return;
  save.coins += n;
  writeSave();
}

/** Validate saved coins and levels (older saves have neither). */
export function sanitizeUpgrades(): void {
  const c = Number(save.coins);
  save.coins = Number.isFinite(c) && c > 0 ? Math.floor(c) : 0;
  const out: Record<string, Levels> = {};
  const src = save.upgrades && typeof save.upgrades === 'object' ? save.upgrades : {};
  for (const id of WEAPON_ORDER) {
    const l = (src as Record<string, Partial<Levels>>)[id];
    if (!l || typeof l !== 'object') continue;
    const clean = { ...ZERO };
    for (const t of TRACKS) { const v = Math.floor(Number(l[t.id])); clean[t.id] = Number.isFinite(v) ? Math.max(0, Math.min(UPGRADE_MAX, v)) : 0; }
    if (clean.power + clean.focus + clean.guard > 0) out[id] = clean;
  }
  save.upgrades = out;
}

/** The equipped weapon's multipliers for the sim: all exactly 1 outside the Pixel look or at level 0. */
export interface UpgMods { power: number; focus: number; guard: number }
const ONE: UpgMods = { power: 1, focus: 1, guard: 1 };
export function upgMods(weaponId: string): UpgMods {
  if (!DRAW.ink || !UPGRADES_LIVE) return ONE;
  const l = save.upgrades?.[weaponId];
  if (!l) return ONE;
  return { power: 1 + l.power * TRACKS[0].per, focus: 1 + l.focus * TRACKS[1].per, guard: 1 - l.guard * TRACKS[2].per };
}
