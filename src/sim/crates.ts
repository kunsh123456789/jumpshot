import type { World } from './world';
import { upgradesOn } from '../data/upgrades';
import { WORLD } from '../data/tuning';
import { WEAPON_ORDER } from '../data/weapons';
import { simRng } from '../core/rng';
import { clamp } from '../core/math';

/**
 * Mid-wave weapon crates (the player's ask: "opportunities in mid level where you can swap weapons").
 * Once half of a wave's enemies are down, a crate holding a different weapon drops near the hero; walk over
 * it to switch (the Game equips it, which also lights SWITCH UP). It waits CRATE.life frames, blinking at
 * the end. Pixel look only (the player's rule), like the clip 3 sim; Classic / neon never see one.
 */
export interface Crate { x: number; y: number; vy: number; weapon: string; t: number; landed: boolean }
export const CRATE = { life: 720, blinkAt: 180, reach: 70, dropHeight: 520, gravity: 2600, minWave: 4 };

export class Crates {
  crate: Crate | null = null;
  private dropped = false;
  private total = 0;
  /** A pickup the Game should equip at the start of its next step (never mid-step). */
  pending: string | null = null;

  get on(): boolean { return upgradesOn(); }

  reset(): void { this.crate = null; this.dropped = false; this.total = 0; this.pending = null; }

  /** A wave starts: remember its size; one crate per wave. */
  waveStart(total: number): void { this.crate = null; this.dropped = false; this.total = total; }

  update(w: World): void {
    if (!this.on) return;
    const p = w.player;
    if (!this.dropped && this.total >= CRATE.minWave && w.waves.active) {
      let alive = 0;
      for (const e of w.enemies) if (e.alive && e.kind !== 'dummy') alive++;
      const down = this.total - w.waves.remainingToSpawn() - alive;
      if (down >= Math.ceil(this.total / 2)) this.drop(w);
    }
    const c = this.crate;
    if (!c) return;
    c.t++;
    if (!c.landed) {
      c.vy += CRATE.gravity / 60;
      c.y += c.vy / 60;
      if (c.y >= WORLD.groundY) { c.y = WORLD.groundY; c.landed = true; w.events.emit('crateLand', { x: c.x, y: c.y }); }
    }
    if (c.t >= CRATE.life) { this.crate = null; return; }
    if (c.landed && p.alive && Math.abs(p.x - c.x) < CRATE.reach && p.height < 140 && !w.special.busy && !w.cine.active) {
      this.pending = c.weapon;
      w.events.emit('cratePickup', { x: c.x, y: c.y, weapon: c.weapon });
      this.crate = null;
    }
  }

  private drop(w: World): void {
    this.dropped = true;
    const p = w.player;
    const pool = WEAPON_ORDER.filter((id) => id !== w.weapon.id);
    const weapon = pool[Math.floor(simRng.next() * pool.length)];
    // A short walk from the hero, toward the middle of the page.
    const side = p.x < WORLD.arenaW / 2 ? 1 : -1;
    const x = clamp(p.x + side * 230, WORLD.wallMargin + 60, WORLD.arenaW - WORLD.wallMargin - 60);
    this.crate = { x, y: WORLD.groundY - CRATE.dropHeight, vy: 0, weapon, t: 0, landed: false };
    w.events.emit('text', { text: 'WEAPON DROP!', x, y: WORLD.groundY - 300, color: '#2436e6', size: 26 });
  }
}
