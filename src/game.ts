import { layout } from './core/layout';
import { SWITCH_UP, TRACKS, allMaxed, autoPick, upgradesOn, warpPicks, type TrackId } from './data/upgrades';
import { Camera } from './core/camera';
import { TimeControl } from './core/time';
import { noteRank, save, saveSettings, settings, wipeAllAndReload, writeSave } from './core/settings';
import { audio } from './core/audio';
import { World } from './sim/world';
import { Renderer } from './render/renderer';
import { effects } from './render/effects';
import { FxDirector } from './render/fx';
import { drawEntities } from './render/entityDraw';
import { ARENA_ORDER } from './render/background';
import { DrawPad, type SwipeEvent } from './ui/pad';
import { Keyboard } from './core/keyboard';
import { DebugOverlay } from './ui/debug';
import { Menus } from './ui/menus';
import { Tutorial } from './ui/tutorial';
import { TrainingRoom } from './ui/training';
import { PopDetector } from './ui/popDetector';
import { AnimLab } from './ui/lab';
import { CAMERA, PAD, WAVES_T, WORLD, SCORE } from './data/tuning';
import { clamp } from './core/math';
import { RhythmDirector } from './rhythm/director';
import { RhythmHud, drawRhythmWorld } from './rhythm/hud';
import { RhythmUI, type CalibView } from './rhythm/ui';
import { DRAW, syncDrawStyle } from './render/drawStyle';
import { INKLOOK } from './data/inkLook';
import { inkFx, drawEntitiesInk } from './render/inkFx';
import { clip3Fx } from './render/clip3Fx';
import { paper } from './render/paper';
import { ArcadeHud } from './ui/arcadeHud';
import { PAGE_ORDER, type PageId } from './data/paper';
import { RHYTHM } from './data/rhythm';
import { SONGS } from './data/songs';
import { weaponById } from './data/weapons';
import { WEAPON_T } from './data/weapons/tuning';
import { updateRefFx } from './render/weaponFx';
import { CodeListener, enforceLocks } from './ui/cheats';
import { SpecialInput } from './ui/specialInput';
import { UiNav } from './ui/nav';

type GState = 'title' | 'tutorial' | 'training' | 'countdown' | 'playing' | 'breather' | 'gameover';

/** Top-level game: owns world, renderer, input, UI and the state machine. */
/** Seconds the breather waits for the upgrade pick before choosing for you (no soft-lock when away). */
const UPGRADE_PICK_SEC = 15;
/** Time scale while the mid-fight weapon menu is open (a crawl, not a pause). */
const WEAPON_MENU_TIMESCALE = 0.12;
/** The pick panel opens after the WAVE CLEAR banner (1.5 s) and takes its place. */
const UPGRADE_PICK_SHOW_SEC = 1.4;

export class Game {
  readonly time = new TimeControl();
  readonly cam = new Camera();
  readonly pad = new DrawPad();
  readonly debug = new DebugOverlay();
  readonly keyboard: Keyboard;
  readonly renderer: Renderer;
  readonly menus = new Menus();
  /** The Arcade Fighter HUD (DOM, pass 8 UI). */
  readonly hud: ArcadeHud;
  readonly world = new World();
  readonly fx: FxDirector;
  readonly tutorial: Tutorial;
  readonly training: TrainingRoom;
  readonly pops = new PopDetector();
  readonly lab = new AnimLab();
  // ---- Rhythm Mode (src/rhythm). Inert in Classic Mode: world.rhythm stays null. ----
  readonly rhythm = new RhythmDirector();
  readonly rhud = new RhythmHud();
  readonly rui = new RhythmUI();
  /** Special trace + QTE input phases (pass 8). */
  readonly specialInput: SpecialInput;
  /** Keyboard / gamepad menu navigation and gamepad gameplay (pass 8 UI). */
  readonly nav: UiNav;
  /** performance.now()-domain time the current sim step advances to (set by the main loop). */
  simNow = 0;
  state: GState = 'title';
  paused = false;
  /** Debug time controls: [ toggles 0.1x, ] freezes and steps one frame, \ resumes. */
  debugScale = 1;
  debugFrozen = false;
  stepRequests = 0;
  private labelTime = 0;
  private lastAlpha = 0;
  private inputs: SwipeEvent[] = [];
  private renderTime = 0;
  private stateTime = 0;
  private nextWave = 1;
  private overTimer = 0;
  /** Rhythm Mode: the bar the next wave starts on (-1 = not chosen yet). */
  private waitBar = -1;
  /** Any cheat used this run (no high score / records). */
  private cheated = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    this.hud = new ArcadeHud(document.getElementById('ui')!);
    this.renderer.drawExtras = (ctx, alpha, time) => {
      if (DRAW.ink) drawEntitiesInk(ctx, this.world, alpha, time, 1 / ((settings.look === 'pixel' ? settings.pixelRes : INKLOOK.refRes) * this.cam.effectiveZoom()));
      else drawEntities(ctx, this.world, alpha, time);
      if (this.world.rhythm) drawRhythmWorld(ctx, this.rhythm, this.world, alpha, this.rhythm.heardAt(performance.now()), this.rhud.pulse);
    };
    this.pad.attach(canvas);
    this.keyboard = new Keyboard(this.pad);
    this.specialInput = new SpecialInput(this.pad, this.keyboard, this.cam, this.rhythm);
    this.nav = new UiNav(this.pad, () => !this.paused && !this.specialInput?.active && (this.state === 'playing' || this.state === 'tutorial' || this.state === 'training' || this.state === 'countdown' || this.state === 'breather'));
    this.nav.onPause = () => { if (this.state === 'playing' || this.state === 'tutorial' || this.state === 'training' || this.state === 'countdown' || this.state === 'breather') this.togglePause(); };
    this.keyboard.onToggleDebug = () => { this.debug.visible = !this.debug.visible; settings.debug = this.debug.visible; };
    this.keyboard.onPause = () => this.togglePause();
    // Easter-egg cheat codes typed anywhere.
    enforceLocks();
    const codes = new CodeListener((msg) => { this.menus.banner('🔓 ' + msg, 'cheat', 1400); this.menus.setPlayButtons(this.state === 'playing' || this.state === 'countdown' || this.state === 'breather'); });
    this.keyboard.onAnyKey = (code, key) => codes.feed(code, key);
    this.keyboard.onKey = (code) => this.menus.loadoutKey(code) || this.menus.swapKey(code) || (code === 'KeyC' && this.toggleWeaponMenu()) || (code === 'KeyN' && this.nuke());
    this.menus.onNuke = () => this.nuke();
    this.keyboard.onDebugSlow = () => { this.debugScale = this.debugScale < 1 ? 1 : 0.1; this.debugFrozen = false; };
    this.keyboard.onDebugStep = () => { this.debugFrozen = true; this.stepRequests++; };
    this.keyboard.onDebugResume = () => { this.debugFrozen = false; this.debugScale = 1; };
    this.menus.onPause = () => this.togglePause();
    this.menus.onWeaponMenu = () => { this.toggleWeaponMenu(); };
    this.nav.onWeaponMenu = () => { this.toggleWeaponMenu(); };
    window.addEventListener('jumpshot-debug', () => { this.debug.visible = settings.debug; });
    // Animation Lab: #lab route or F2.
    window.addEventListener('keydown', (e) => {
      if (this.lab.onKey(e)) return;
      if (e.code === 'F2') { e.preventDefault(); if (this.lab.active) this.lab.exit(); else this.openLab(); }
    }, { capture: true });
    window.addEventListener('hashchange', () => { if (location.hash === '#lab') this.openLab(); else if (this.lab.active) this.lab.exit(); });
    this.debug.visible = settings.debug;
    this.fx = new FxDirector(this.cam, this.time, this.pad);
    this.fx.bind(this.world);
    this.tutorial = new Tutorial(this.pad, this.menus, () => this.endTutorial());
    this.training = new TrainingRoom(this.menus);
    this.renderer.resize();
    this.renderer.bg.preload();
    window.addEventListener('resize', () => { this.renderer.resize(); this.publishPadTop(); });
    window.addEventListener('blur', () => { if ((this.state === 'playing' || this.state === 'tutorial' || this.state === 'training') && !this.paused) this.togglePause(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && (this.state === 'playing' || this.state === 'tutorial' || this.state === 'training') && !this.paused) this.togglePause(); });
    this.world.events.on('waveClear', () => this.onWaveClear());
    this.world.events.on('rankUp', (e) => noteRank(e.rank));
    // Special (pass 8): the input phases open after the activation beat; first READY shows a hint.
    this.world.events.on('specialInput', () => this.specialInput.begin(this.world));
    this.world.events.on('specialReady', () => {
      audio.ready();
      if (!save.specialHintSeen && (this.state === 'playing' || this.state === 'tutorial' || this.state === 'training')) {
        save.specialHintSeen = true; writeSave();
        this.menus.banner('SPECIAL READY!', 'hold still on the pad (or press X) to unleash it', 2200);
      }
    });
    inkFx.bind(this.world);
    clip3Fx.bind(this.world);
    // Pages bake handwriting into their doodles: re-bake once the bundled fonts are ready.
    document.fonts?.ready.then(() => paper.invalidate());
    // Settings -> Movesets: re-equip so the new / original moveset takes effect at once.
    window.addEventListener('jumpshot-moveset', () => { this.world.setWeapon(this.world.weapon.id); });
    window.addEventListener('jumpshot-look', () => { paper.invalidate(); if (this.state === 'title') paper.setPage(this.pageFor(1)); });
    this.rhythm.onJudge = (j, broke) => this.rhud.judged(j, broke, this.rhythm.now);
    window.addEventListener('jumpshot-mode', () => { this.rhythm.clock.inputOffsetMs = settings.rhythmOffset; });
    this.publishPadTop();
    this.toTitle();
  }

  openLab(): void {
    if (this.state === 'playing' && !this.paused) this.togglePause();
    this.menus.closeAll();
    this.lab.onExit = () => { this.menus.closeAll(); this.paused = false; this.toTitle(); };
    this.lab.enter();
  }

  private publishPadTop(): void { (window as unknown as { __padTop: number }).__padTop = layout.pad.y; }

  // ------------------------------------------------------------ states
  private setState(s: GState): void { this.state = s; this.stateTime = 0; }

  toTitle(): void {
    this.startWave = 1;
    this.menus.closeAll();
    this.training.active = false;
    this.world.reset();
    this.renderer.bg.set('dojo');
    this.setState('title');
    this.pad.demo = true;
    this.pad.hint = -1;
    this.menus.setPlayButtons(false);
    this.hud.visible = false;
    this.menus.showTitle(save.highScore, () => this.openSettings(true),
      { rhythm: settings.rhythmMode, onToggle: (r) => { settings.rhythmMode = r; saveSettings(); } },
      { name: weaponById(save.weapon).name, open: () => this.openHome() }, () => this.startFromTitle(),
      { tutorial: () => { audio.unlock(); this.startTutorial(); }, training: () => { audio.unlock(); this.startTraining(); }, roadmap: () => this.menus.showRoadmap(save.bestWave, () => {}, (w) => this.startAtWave(w)), reset: () => wipeAllAndReload() });
    this.cam.targetX = this.world.player.x;
    this.cam.snap();
    audio.stopMusic();
    this.endRhythm();
    this.rhythm.stopMic();
    this.rui.closeAll();
    paper.resetTransitions();
    paper.setPage(this.pageFor(1));
  }

  /** Cheat: KO every enemy and end the wave's spawns (Settings -> Cheats -> Nuke). */
  private nuke(): boolean {
    if (!settings.cheatNuke || this.state !== 'playing' || this.paused) return false;
    this.cheated = true;
    this.world.nuke();
    return true;
  }

  /** Pre-run loadout (from the title). */
  private openLoadout(fromHome = false): void {
    this.menus.close('title');
    this.menus.showLoadout(weaponById(save.weapon).id, (id) => { save.weapon = id; writeSave(); this.world.setWeapon(id); }, () => (fromHome ? this.openHome() : this.toTitle()));
  }

  /** The Character screen from the pause menu: cosmetics only (weapon and traits change between runs); Done goes back to pause. */
  private openCharacterFromPause(): void {
    this.menus.close('pause');
    this.menus.showHome({ onWeapon: () => {}, onTraining: () => {}, onClose: () => { this.paused = false; this.togglePause(); }, fromPause: true });
  }

  /** Character (was Home): the fighter, the equipped weapon, two trait slots and cosmetics. */
  private openHome(): void {
    this.menus.close('title');
    this.menus.showHome({ onWeapon: () => this.openLoadout(true), onTraining: () => this.startTraining(), onClose: () => this.toTitle() });
  }

  /** Equip a weapon for this run (loadout choice or a between-wave swap); first time: show its tooltip. */
  /** Mid-fight weapon menu (button next to pause, C, gamepad Back). Returns true if it opened or closed. */
  toggleWeaponMenu(): boolean {
    if (this.menus.isOpen('wmenu')) { this.closeWeaponMenu(); return true; }
    const fighting = this.state === 'playing' || this.state === 'countdown' || this.state === 'breather' || this.state === 'training';
    const w = this.world;
    if (!fighting || this.paused || w.special.busy || w.cine.active || !w.player.alive) return false;
    this.menus.showWeaponMenu(w.weapon.id, (id) => { this.closeWeaponMenu(); if (id !== w.weapon.id) this.equip(id, true); }, () => this.closeWeaponMenu());
    return true;
  }
  private closeWeaponMenu(): void { this.menus.close('wmenu'); }

  private equip(id: string, swap: boolean): void {
    const prev = this.world.weapon.id;
    // A swap mid-fight drops the rope and ends the move in progress cleanly (no stale swing / old weapon's move).
    if (swap && id !== prev) {
      const p = this.world.player;
      this.world.grapple.cut(p);
      if (p.move) { this.world.wpn.endMove(p); p.move = null; p.setState(p.grounded ? 'idle' : 'fall'); }
    }
    this.world.setWeapon(id);
    // SWITCH UP: changing weapons mid-run (breather strip or a crate) gives a short boost (Pixel look).
    if (swap && upgradesOn() && this.world.weapon.id !== prev && (this.state === 'playing' || this.state === 'breather' || this.state === 'countdown')) {
      this.world.switchUp = SWITCH_UP.frames;
      const p = this.world.player;
      this.world.events.emit('text', { text: 'SWITCH UP!', x: p.x, y: p.y - 260, color: '#e22424', size: 28 });
    }
    if (this.world.weapon.id === 'raygun') this.cheated = true;
    save.weapon = this.world.weapon.id;
    const p = this.world.player;
    if (swap) { p.cue = 'draw'; p.cueSerial++; }
    this.menus.setWeaponIcon(this.world.weapon.id);
    if (!save.weaponTips.includes(save.weapon)) {
      save.weaponTips.push(save.weapon);
      this.menus.weaponTip(this.world.weapon, WEAPON_T.tipMs);
    }
    writeSave();
  }

  /** Roadmap pick: start a run at any wave. Waves past 1 are practice (no high score / best wave / combo record). Retry restarts at the same wave. */
  private startAtWave(wave: number): void {
    audio.unlock();
    this.pad.demo = false;
    this.menus.close('title');
    this.menus.close('settings');
    this.startWave = Math.max(1, Math.min(40, wave));
    this.beginRun(null);
  }
  /** The wave a run starts at (1 unless picked on the Roadmap). */
  private startWave = 1;
  /** After a wave: the run's upgrade pick is open, and the breather waits for it (auto-pick after UPGRADE_PICK_SEC). */
  private pickPending = false;
  private pickShown = false;
  /** A Roadmap jump's upgrade-pick spending panel is open (the first countdown waits for START). */
  private allocOpen = false;

  private startFromTitle(): void {
    this.startWave = 1;
    audio.unlock();
    this.pad.demo = false;
    this.menus.close('title');
    this.menus.close('settings');
    if (!save.tutorialDone) this.startTutorial();
    else this.beginRun(null);
  }

  /** Settings panel; Rhythm calibration entry point. */
  private openSettings(fromTitle: boolean): void {
    this.menus.showSettings(() => {}, fromTitle ? () => this.startTutorial() : null, () => this.startCalibration(() => this.openSettings(fromTitle)), () => wipeAllAndReload());
  }

  /** Dev/tests: force a mode (null = Classic) and skip the song picker. */
  forceMode(songId: string | null): void {
    settings.rhythmMode = !!songId;
    const s = SONGS.find((x) => x.id === songId);
    if (s) this.rhythm.selectSong(s);
    this.skipPicker = true;
  }
  private skipPicker = false;

  /** Start a run: Classic goes straight in; Rhythm Mode picks a song first. */
  private beginRun(after: (() => void) | null): void {
    if (!settings.rhythmMode || this.skipPicker) { this.startRun(); after?.(); return; }
    const go = () => { this.rui.close('picker'); this.startRun(); after?.(); };
    this.rui.showPicker({
      current: this.rhythm.source === 'song' ? 'song:' + this.rhythm.song.id : this.rhythm.source,
      onSong: (s) => { this.rhythm.selectSong(s); saveSettings(); go(); },
      onFile: (f, st) => {
        st.busy(true);
        st.set('Loading…');
        this.rhythm.loadFile(f, (fr, label) => { st.progress(fr); st.set(`Finding the beat… ${label} ${Math.round(fr * 100)}%`); })
          .then((song) => {
            st.progress(1);
            st.set(`✓ ${song.name} — ${Math.round(song.map.bpm)} BPM${song.map.grid ? '' : ' (live tempo)'}`);
            this.rhythm.selectFile(song);
            window.setTimeout(() => { if (this.rui.isOpen('picker')) go(); }, 700);
          })
          .catch((e: unknown) => { st.progress(-1); st.set(e instanceof Error ? e.message : String(e), true); })
          .finally(() => st.busy(false));
      },
      onMic: (st) => {
        st.busy(true);
        st.set('Asking for the microphone…');
        this.rhythm.selectMic().then((ok) => {
          st.busy(false);
          if (!ok) { st.set(this.rhythm.tracker.error || 'Microphone unavailable', true); return; }
          go();
        });
      },
      onCalibrate: () => { this.rui.close('picker'); this.startCalibration(() => this.beginRun(after)); },
      onBack: () => { this.rui.close('picker'); this.toTitle(); },
    });
  }

  /** Rhythm Mode run start: music + clock + sim hooks. */
  private startRhythm(): void {
    this.rhythm.startRun();
    this.world.rhythm = this.rhythm;
    this.time.locked = true;
    this.fx.pitchFn = (combo) => this.rhythm.hitPitch(combo);
    this.rhud.reset();
  }

  private endRhythm(): void {
    this.rhythm.stop();
    this.world.rhythm = null;
    this.time.locked = false;
    this.fx.pitchFn = null;
  }

  /**
   * Ink look camera: a locked wide shot. Fixed zoom (small figures), floor at
   * ~79 % of the view height, and a slow drift only when the player leaves the
   * central dead zone. Punch-ins stay small; finishers may still focus.
   */
  private inkCamera(alpha: number): void {
    const cam = this.cam, p = this.world.player;
    const px = p.px + (p.x - p.px) * alpha;
    cam.groundScreen = layout.viewY0 + INKLOOK.groundScreenFrac * layout.viewH;
    cam.followOmega = INKLOOK.driftOmega;
    cam.punchScale = INKLOOK.punchScale;
    cam.targetZoom = INKLOOK.zoom;
    cam.targetY = WORLD.groundY;
    // Gentle lift (refinement pass 2): when the hero, an enemy being juggled or the grapple's roof anchor climbs
    // into the HUD band, raise the shot just enough to keep it in view; never so far that the floor leaves the screen.
    if (this.state !== 'title') {
      const w = this.world, z = INKLOOK.zoom;
      let top = p.y - 150 * p.scale;
      for (const e of w.enemies) if (e.alive && !e.grounded && e.juggleHits > 0 && Math.abs(e.x - px) < 700) top = Math.min(top, e.y - 150 * e.scale);
      if (w.grapple.active && w.grapple.phase !== 'cling') top = Math.min(top, w.grapple.ay - 30);
      const room = (cam.groundScreen - layout.viewY0 - (layout.portrait ? 50 : 110)) / z;
      const maxLift = Math.max(0, (layout.viewY0 + layout.viewH - cam.groundScreen - 60) / z);
      const lift = Math.min(maxLift, Math.max(0, WORLD.groundY - room - top));
      cam.targetY = WORLD.groundY - lift;
    }
    const half = layout.viewW / 2 / INKLOOK.zoom;
    const dz = half * INKLOOK.deadzoneFrac;
    if (px > cam.targetX + dz) cam.targetX = px - dz;
    else if (px < cam.targetX - dz) cam.targetX = px + dz;
    if (cam.focusZoom > 0.01) cam.targetX += (px - cam.targetX) * Math.min(1, cam.focusZoom / 0.25);
    if (this.state === 'title') { cam.targetX = p.x; }
  }

  // ------------------------------------------------------------ rhythm latency calibration
  private calib: { view: CalibView; deltas: number[]; done: boolean; prevDemo: boolean; onDone: () => void } | null = null;

  /** Metronome + live pad: flick on each click; the median offset becomes the input latency offset. */
  startCalibration(onDone: () => void): void {
    this.menus.close('settings');
    const view = this.rui.showCalibration(() => this.endCalibration());
    this.calib = { view, deltas: [], done: false, prevDemo: this.pad.demo, onDone };
    this.pad.demo = false;
    this.rhythm.startMetronome(RHYTHM.calibrateBpm);
    view.onRetry = () => {
      this.rhythm.startMetronome(RHYTHM.calibrateBpm);
      if (this.calib) { this.calib.deltas = []; this.calib.done = false; }
      view.reset();
    };
  }

  private endCalibration(): void {
    const c = this.calib;
    if (!c) return;
    this.rui.close('calib');
    this.pad.demo = c.prevDemo;
    this.calib = null;
    this.rhythm.stopMetronome();
    c.onDone();
  }

  /** Route pad input to the calibration instead of the game. */
  private calibInput(): void {
    const c = this.calib!;
    const clock = this.rhythm.metro.clock;
    const ev = this.pad.events;
    for (const e of ev) {
      if (c.done || (e.kind !== 'swipe' && e.kind !== 'tap') || !clock.ready) continue;
      // Raw (uncalibrated) offset from the nearest click, in ms.
      const t = clock.heardAt(e.time);
      const b = clock.beatAt(t);
      const k = Math.round(b);
      if (k < RHYTHM.calibrateCountIn) continue;
      const d = (t - clock.timeOfBeat(k)) * 1000;
      if (Math.abs(d) > 250) continue;
      c.deltas.push(d);
      const med = median(c.deltas);
      c.view.value(med, c.deltas.length, RHYTHM.calibrateTaps);
      if (c.deltas.length >= RHYTHM.calibrateTaps) {
        c.done = true;
        const ms = clamp(Math.round(med / 5) * 5, RHYTHM.offsetMin, RHYTHM.offsetMax);
        c.view.done(ms, (v) => { settings.rhythmOffset = v; saveSettings(); this.rhythm.clock.inputOffsetMs = v; this.endCalibration(); });
      }
    }
    ev.length = 0;
    if (clock.ready) { const now = clock.heardAt(performance.now()); c.view.beat(clock.beat(now)); }
  }

  startTutorial(): void {
    this.menus.closeAll();
    this.world.reset();
    this.world.setWeapon('fists'); // the tutorial teaches the base moveset
    this.world.tapJump = settings.tapAction === 'jump';
    this.effectsReset();
    this.renderer.bg.set('dojo');
    this.pad.demo = false;
    this.hud.visible = true;
    this.hud.waveLabel = 'TRAINING';
    this.setState('tutorial');
    this.menus.setPlayButtons(true);
    this.tutorial.start(this.world);
  }

  /** The Training Room: your weapon and traits against a target, no waves, no game over. */
  startTraining(): void {
    this.menus.closeAll();
    this.endRhythm();
    this.world.reset();
    this.world.setTraits(save.hero.traits);
    this.world.tapJump = settings.tapAction === 'jump';
    this.effectsReset();
    this.equip(save.weapon, false);
    this.renderer.bg.set('dojo');
    paper.resetTransitions();
    paper.setPage(this.pageFor(1));
    this.pad.demo = false;
    this.hud.visible = true;
    this.hud.waveLabel = 'TRAINING ROOM';
    audio.stopMusic();
    this.setState('training');
    this.menus.setPlayButtons(true);
    this.training.start(this.world, {
      onExit: () => { this.training.stop(this.world); this.paused = false; this.toTitle(); this.openHome(); },
      onWeapon: () => this.menus.showSwap(this.world.weapon.id, (id) => this.equip(id, true)),
    });
  }

  private endTutorial(): void {
    save.tutorialDone = true;
    writeSave();
    this.beginRun(() => this.menus.banner('READY?', 'the real fight starts now', 1400));
  }

  /** Dev helper: jump straight into a run at a given wave. */
  devStart(wave: number): void {
    this.startRun();
    this.nextWave = wave;
    this.beginCountdown();
  }

  startRun(): void {
    this.menus.closeAll();
    this.world.reset();
    this.world.setTraits(save.hero.traits);
    this.nextWave = this.startWave;
    this.pickPending = false;
    this.allocOpen = false;
    this.menus.close('ualloc');
    this.pad.demo = false;
    this.pad.hint = -1;
    this.pad.hintLabel = '';
    this.hud.visible = true;
    this.menus.setPlayButtons(true);
    this.effectsReset();
    this.equip(save.weapon, false);
    this.world.tapJump = settings.tapAction === 'jump';
    this.cheated = settings.cheatGod || settings.cheatNuke || this.world.weapon.id === 'raygun' || this.startWave > 1;
    if (settings.rhythmMode) this.startRhythm();
    else { this.endRhythm(); audio.startMusic(); }
    this.pops.reset();
    if (!save.padHintSeen) { this.pad.labelAlpha = 1; this.labelTime = 7; }
    // Presentation: the hero drops onto the page.
    const hp = this.world.player; hp.cue = 'entrance'; hp.cueSerial++;
    // Roadmap jump with round upgrades on: first spend the picks the skipped waves would have given.
    const picks = upgradesOn() ? warpPicks(this.startWave) : 0;
    if (picks > 0) {
      this.allocOpen = true;
      this.setState('breather');
      this.menus.showUpgradeAlloc(this.startWave, picks, (l) => {
        this.allocOpen = false;
        this.world.runUpg = l;
        const p = this.world.player;
        p.cue = 'powerUp'; p.cueSerial++;
        this.world.events.emit('text', { text: `${TRACKS.map((t) => `${t.name} ${l[t.id]}`).join(' · ')}`, x: p.x, y: p.y - 240, color: '#2436e6', size: 22 });
        this.beginCountdown();
      });
    } else this.beginCountdown();
  }

  private effectsReset(): void {
    effects.clear();
    paper.resetTransitions();
    inkFx.clearFloor();
    this.time.reset();
    this.fx.popups.length = 0;
    this.fx.lastComboEnd = null;
  }

  /** Show the WAVE banner; the wave spawns WAVES_T.countdownSec later (on a bar line in Rhythm Mode). */
  private beginCountdown(): void {
    const wave = this.nextWave;
    const arena = ARENA_ORDER[Math.floor((wave - 1) / WAVES_T.arenaRotateEvery) % ARENA_ORDER.length];
    if (arena !== this.renderer.bg.current) this.renderer.bg.set(arena);
    this.setState('countdown');
    this.waitBar = -1;
    const boss = wave % 10 === 0, elite = !boss && wave % 5 === 0;
    // Paper world: turn to this wave's page.
    paper.flipTo(this.pageFor(wave));
    this.menus.banner(`WAVE ${wave}`, boss ? '⚠ BOSS INCOMING ⚠' : elite ? 'ELITE INCOMING' : '', 1400);
    this.hud.waveLabel = `WAVE ${wave}`;
    audio.ui('wave');
  }

  /** Rhythm Mode: hold the wave start until the next bar line after the countdown. */
  private onBarLine(): boolean {
    if (!this.world.rhythm || !this.rhythm.live) return true;
    const bar = this.rhythm.clock.barInfo(this.rhythm.now).bar;
    if (this.waitBar < 0) this.waitBar = bar + 1;
    return bar >= this.waitBar;
  }

  /** The page for a wave: the chosen page, or rotate pages every few waves with kraft for bosses. */
  private pageFor(wave: number): PageId {
    if (settings.page !== 'auto') return settings.page;
    if (wave % 10 === 0) return 'kraft';
    return PAGE_ORDER[Math.floor((Math.max(1, wave) - 1) / WAVES_T.arenaRotateEvery) % PAGE_ORDER.length];
  }

  private onWaveClear(): void {
    if (this.state !== 'playing') return;
    paper.cleared();
    this.world.combo.end(false);
    this.world.combo.score += SCORE.waveClear * this.nextWave;
    const p = this.world.player;
    p.hp = Math.min(p.maxHp, p.hp + p.maxHp * WAVES_T.healFraction);
    if (p.state === 'idle' || p.state === 'walk') { p.cue = 'victory'; p.cueSerial++; }
    if (this.startWave <= 1) save.bestWave = Math.max(save.bestWave, this.nextWave);
    this.menus.banner('WAVE CLEAR', `+${(SCORE.waveClear * this.nextWave).toLocaleString()}  ·  +${Math.round(WAVES_T.healFraction * 100)}% HP`, 1500);
    audio.ui('clear');
    // Breather: the arena is already empty; reset the floor cracks, then the
    // next wave's title comes up and it auto-continues. Nothing blocks on a choice.
    inkFx.clearFloor();
    this.nextWave++;
    this.setState('breather');
    this.menus.showSwap(this.world.weapon.id, (id) => this.equip(id, true));
    // Pixel look: pick one upgrade for ALL weapons (this run only). The breather waits for the choice.
    // (The panel opens once the WAVE CLEAR banner has gone, in its place: see updateState.)
    if (upgradesOn() && !allMaxed(this.world.runUpg)) { this.pickPending = true; this.pickShown = false; }
  }

  /** Apply the run's upgrade pick (every weapon shares it). */
  private pickUpgrade(t: TrackId): void {
    if (!this.pickPending) return;
    this.pickPending = false;
    this.world.runUpg[t]++;
    this.menus.close('upick');
    const def = TRACKS.find((x) => x.id === t)!;
    const p = this.world.player;
    this.world.events.emit('text', { text: `${def.name} LV ${this.world.runUpg[t]}!`, x: p.x, y: p.y - 230, color: '#2436e6', size: 26 });
    p.cue = 'powerUp'; p.cueSerial++;
    audio.ui('clear');
  }

  private toGameOver(): void {
    this.setState('gameover');
    this.overTimer = 0;
    audio.ui('gameover');
    audio.stopMusic();
    paper.crumple();
    if (this.world.rhythm) this.endRhythm();
    this.time.slowmo(0.3, 1.0);
  }

  private showResults(): void {
    const c = this.world.combo;
    c.end(true);
    const score = c.score;
    // Cheated runs never set records.
    const newHigh = !this.cheated && score > save.highScore;
    if (newHigh) save.highScore = score;
    if (!this.cheated) { save.bestCombo = Math.max(save.bestCombo, c.bestHits); save.bestWave = Math.max(save.bestWave, this.world.wave); }
    writeSave();
    this.menus.setPlayButtons(false);
    this.menus.showResults({
      score, high: save.highScore, newHigh, wave: Math.max(1, this.world.wave), bestHits: c.bestHits, bestDamage: c.bestDamage,
      bestRank: c.bestRank, kos: c.totalKOs, parries: c.parries, finishers: c.finishers, maxRank: c.maxRankRun,
      upgrades: upgradesOn() ? TRACKS.map((t) => `${t.name} ${this.world.runUpg[t.id]}`).join(' · ') : undefined,
      rhythm: settings.rhythmMode && this.rhythm.stats.judged > 0
        ? { label: this.rhythm.label(), counts: this.rhythm.stats.counts, bestStreak: this.rhythm.stats.bestStreak, accuracy: this.rhythm.accuracy() } : null,
    }, () => this.startRun(), () => this.toTitle());
  }

  togglePause(): void {
    // Esc / Start with the weapon menu open just closes the menu.
    if (this.menus.isOpen('wmenu')) { this.closeWeaponMenu(); return; }
    if (this.state === 'title' || this.state === 'gameover') return;
    if (this.calib) return;
    this.paused = !this.paused;
    if (this.paused) {
      this.menus.showPause(
        () => this.togglePause(),
        () => this.openSettings(false),
        () => { this.paused = false; this.tutorial.active = false; if (this.state === 'training') this.startTraining(); else this.startRun(); },
        () => { this.paused = false; this.tutorial.active = false; this.toTitle(); },
        () => this.openCharacterFromPause(),
      );
      if (this.world.rhythm) this.rhythm.pause(); else audio.stopMusic();
    } else {
      this.menus.close('pause');
      this.menus.close('settings');
      if (this.world.rhythm) this.rhythm.resume();
      else if (this.state !== 'tutorial' && this.state !== 'training') audio.startMusic();
    }
  }

  // ------------------------------------------------------------ loop
  /** One fixed simulation step (1/60 s). */
  step(): void {
    this.inputs.length = 0;
    const crate = this.world.crates.pending;
    if (crate) { this.world.crates.pending = null; this.equip(crate, true); const hp = this.world.player; hp.cue = 'catch'; hp.cueSerial++; }
    const nowMs = performance.now();
    this.keyboard.poll(nowMs);
    this.pad.pollHold(nowMs);
    if (this.calib) { this.calibInput(); return; }
    const ev = this.pad.events;
    if (this.state === 'title') {
      for (const e of ev) {
        if (e.kind === 'swipe' || e.kind === 'tap' || e.kind === 'jump') { ev.length = 0; this.startFromTitle(); return; }
      }
    }
    const acceptInput = this.state === 'playing' || this.state === 'tutorial' || this.state === 'training' || this.state === 'countdown' || this.state === 'breather';
    if (acceptInput) for (let i = 0; i < ev.length; i++) this.inputs.push(ev[i]);
    ev.length = 0;
    syncDrawStyle();
    DRAW.gridTick = false;
    DRAW.gridMode = false;
    if (this.world.rhythm) {
      // Rhythm Mode: this step's time on the audio clock, then judge its inputs.
      this.rhythm.now = this.rhythm.heardAt(this.simNow || performance.now());
      this.rhythm.judgeInputs(this.inputs);
      DRAW.gridTick = this.rhythm.drawGridTick();
      DRAW.gridMode = this.rhythm.live;
    }
    this.world.camLeft = this.cam.viewLeft();
    this.world.camRight = this.cam.viewRight();
    const axis = acceptInput ? clamp(this.pad.moveX + this.keyboard.moveAxis + this.nav.moveX, -1, 1) : 0;
    this.world.jumpCharge = acceptInput ? Math.max(this.pad.jumpCharge, this.keyboard.jumpCharge(nowMs)) : 0;
    this.world.crouch = acceptInput && (this.pad.crouching || this.keyboard.crouching);
    this.world.attackHeld = this.pad.touching || this.keyboard.attackHeld || this.nav.attackHeld;
    this.world.step(this.inputs, axis);
    if (this.world.rhythm) this.rhythm.afterStep(this.world);
    this.pops.log = this.debug.visible;
    this.pops.check(this.world);
    if ((this.state === 'playing' || this.state === 'countdown' || this.state === 'breather') && this.world.gameOver) this.toGameOver();
  }

  render(alpha: number, realDt: number, simSteps = 0, frameDt = realDt): void {
    // Weapon menu open: time crawls (not a full pause), and the menu closes itself if the fight moment passes.
    if (this.menus.isOpen('wmenu')) {
      const w = this.world;
      if (this.paused || w.special.busy || w.cine.active || !w.player.alive || !(this.state === 'playing' || this.state === 'countdown' || this.state === 'breather' || this.state === 'training')) this.closeWeaponMenu();
      else this.time.slowmo(WEAPON_MENU_TIMESCALE, 0.2);
    }
    if (this.world.rhythm || this.rhythm.conductor.playing || this.rhythm.metro.playing) this.rhythm.frame(performance.now());
    if (this.calib) this.calibInput();
    const dt = realDt * this.time.scale;
    this.lastAlpha = alpha;
    this.renderTime += dt;
    this.stateTime += realDt;
    this.debug.tick(frameDt, simSteps);
    if (this.labelTime > 0) {
      this.labelTime -= realDt;
      if (this.labelTime < 1.5) this.pad.labelAlpha = Math.max(0, this.labelTime / 1.5);
      if (this.labelTime <= 0) { this.pad.labelAlpha = 0; save.padHintSeen = true; writeSave(); }
    }
    this.updateState(realDt);
    effects.update(dt);
    updateRefFx(dt);
    effects.paperText = DRAW.ink;
    inkFx.update(dt);
    clip3Fx.update(realDt, this.world);
    paper.update(realDt);
    this.renderer.beatPulse = this.world.rhythm ? this.rhud.pulse : 0;
    this.fx.update(realDt);
    this.updateCamera(alpha);
    this.cam.update(realDt);
    audio.updateMusic();
    this.renderer.render(this.world, this.cam, alpha, this.renderTime, dt);
    const ctx = this.renderer.ctx;
    this.renderer.cssTransform();
    this.hud.update(this.world, this.fx, realDt);
    this.nav.facing = this.world.player.facing;
    this.nav.update(realDt);
    if (this.world.rhythm && this.hud.visible && this.state !== 'gameover') {
      const now = this.rhythm.heardAt(performance.now());
      // On each heard beat: a soft count tick while any enemy is winding up.
      if (this.rhud.update(this.rhythm, now, realDt)) {
        for (const e of this.world.enemies) if (e.state === 'windup' && this.rhythm.enemyBeatsLeft(e, now) > 0) { audio.telegraph(); break; }
        // Groove: the camera breathes on every beat, harder on downbeats and in loud sections.
        const I = this.rhythm.clock.section(now).intensity;
        if (settings.shake > 0) this.cam.punchZoom(RHYTHM.beatZoomPulse * I * (this.rhud.downbeat ? 1.6 : 1));
      }
      if (this.rhud.sectionChanged && this.rhud.sectionKind === 'drop') {
        this.cam.shake(9 * settings.shake, 0, 1);
        this.cam.punchZoom(0.05);
        if (!settings.reduceFlashes) { effects.screenFlash = Math.max(effects.screenFlash, 0.35); effects.screenFlashColor = '#ff9af0'; }
      }
      this.rhud.draw(ctx, this.rhythm, this.world, now);
    }
    if (this.state !== 'gameover' && !this.specialInput.active) this.pad.draw(ctx, performance.now(), realDt);
    this.specialInput.update(realDt, this.paused);
    // While paused the pause menu owns the screen: the Special picker / trace overlay isn't drawn over it.
    if (!this.paused) this.specialInput.draw(ctx, performance.now());
    if (this.debug.visible) {
      const p = this.world.player;
      const c = this.world.ctrl;
      const cb = this.world.combo;
      this.debug.draw(ctx, this.pad, this.pops, [
        `buffer [${c.bufDesc}]  latency ${c.latency}f  ${this.debugFrozen ? 'FROZEN ( ] step, \\ resume)' : this.debugScale < 1 ? 'SLOW-MO 0.1x' : ''}`,
        `state ${p.state} f${p.stateFrame} move ${p.move?.id ?? '-'}:${p.moveFrame}/${p.effStartup}`,
        `pos ${p.x.toFixed(0)},${p.y.toFixed(0)} v ${p.vx.toFixed(0)},${p.vy.toFixed(0)} stall ${p.stall}`,
        `combo ${cb.hits} air ${cb.airJuggle} style ${cb.style.toFixed(0)} special ${this.world.special.charge.toFixed(0)} ${this.world.special.phase}${this.world.cine.active ? ' cine ' + this.world.cine.script!.id + ':' + this.world.cine.ctx!.f : ''}`,
        `jump: slow drag up ${PAD.jumpDragPx}px (slope ${PAD.jumpMinSlope}, < ${Math.round(PAD.flickSpeed * PAD.jumpMaxSpeedFrac)}px/s) · flick up = launcher · hold ${PAD.holdMs}ms = SPECIAL · charge ${this.pad.jumpCharge.toFixed(2)}`,
        ...this.specialInput.debugLines(),
        `enemies ${this.world.enemies.length} tokens ${this.world.ai.tokens} particles ${effects.parts.count}`,
        `timescale ${this.time.scale.toFixed(2)} zoom ${this.cam.effectiveZoom().toFixed(2)} ${layout.portrait ? 'portrait' : 'landscape'}`,
      ], 8, layout.portrait ? layout.world.y + 40 : layout.world.y + 100, this.lastAlpha);
    }
  }

  private updateState(dt: number): void {
    switch (this.state) {
      case 'countdown':
        if (this.stateTime >= WAVES_T.countdownSec && this.onBarLine()) {
          this.world.wave = this.nextWave;
          this.world.waves.start(this.world, this.nextWave);
          this.menus.close('swap');
          this.menus.close('upick');
          this.setState('playing');
        }
        break;
      case 'breather':
        if (this.allocOpen) break;
        if (this.pickPending && !this.pickShown && this.stateTime >= UPGRADE_PICK_SHOW_SEC) {
          this.pickShown = true;
          this.menus.showUpgradePick(this.world.runUpg, (t) => this.pickUpgrade(t));
        }
        if (this.pickPending && this.stateTime >= UPGRADE_PICK_SEC) this.pickUpgrade(autoPick(this.world.runUpg));
        if (!this.pickPending && this.stateTime >= WAVES_T.breatherSec - WAVES_T.countdownSec) this.beginCountdown();
        break;
      case 'tutorial':
        this.tutorial.update(this.world, dt);
        break;
      case 'training':
        this.training.update(this.world);
        break;
      case 'gameover':
        if (this.overTimer < 1.0 && this.overTimer + dt >= 1.0) clip3Fx.titleCard();
        this.overTimer += dt;
        if (this.overTimer > 1.6 && !this.menus.isOpen('results')) this.showResults();
        break;
    }
  }

  private updateCamera(alpha: number): void {
    syncDrawStyle();
    if (DRAW.ink) { this.inkCamera(alpha); return; }
    this.cam.groundScreen = WORLD.groundScreenY;
    this.cam.followOmega = 0;
    this.cam.punchScale = 1;
    const w = this.world;
    const p = w.player;
    const px = p.px + (p.x - p.px) * alpha;
    const py = p.py + (p.y - p.py) * alpha;
    // Weighted centroid of the action: player weighted heavily, nearby enemies lightly.
    let sx = px * 3, sw = 3, minX = px, maxX = px, minY = py;
    for (const e of w.enemies) {
      if (!e.alive && e.state !== 'ko') continue;
      const ex = e.px + (e.x - e.px) * alpha, ey = e.py + (e.y - e.py) * alpha;
      const d = Math.abs(ex - px);
      if (d > 750) continue;
      const wt = e.inHitState ? 1.2 : 0.5;
      sx += ex * wt; sw += wt;
      if (ex < minX) minX = ex;
      if (ex > maxX) maxX = ex;
      if (ey < minY && d < 400 && e.state !== 'ko') minY = ey;
    }
    // Grappling: keep the rope's roof bite in view.
    if (w.grapple.active && w.grapple.phase !== 'cling') minY = Math.min(minY, w.grapple.ay + 60);
    this.cam.targetX = sx / sw + p.facing * CAMERA.lookAheadX;
    const spread = maxX - minX;
    let z = CAMERA.baseZoom - clamp((spread - CAMERA.crowdSpreadStart) / (CAMERA.crowdSpreadFull - CAMERA.crowdSpreadStart), 0, 1) * (CAMERA.baseZoom - CAMERA.minZoom);
    // Aerial: zoom out around the ground line (so the floor never slides under the pad).
    const height = WORLD.groundY - Math.min(py, minY);
    if (height > CAMERA.aerialHeightStart) {
      const zAir = clamp(WORLD.groundScreenY / (height + CAMERA.aerialHeadroom), CAMERA.minAerialZoom, 1);
      z = Math.min(z, zAir);
    }
    this.cam.targetZoom = z;
    const over = Math.max(0, height + CAMERA.aerialHeadroom - WORLD.groundScreenY / CAMERA.minAerialZoom);
    this.cam.targetY = WORLD.groundY - over * CAMERA.aerialFollowY;
    // Cinematic focus (finishers): pull the camera onto the player.
    if (this.cam.focusZoom > 0.01) {
      const k = clamp(this.cam.focusZoom / 0.25, 0, 1);
      const ez = this.cam.effectiveZoom();
      this.cam.targetX += (px - this.cam.targetX) * k;
      this.cam.targetY += (py - 60 + (WORLD.groundScreenY - 330) / ez - this.cam.targetY) * k;
    }
    if (this.state === 'title') { this.cam.targetZoom = 1.25; this.cam.targetY = WORLD.groundY; }
  }
}

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const n = s.length;
  return n === 0 ? NaN : n % 2 ? s[(n - 1) >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2;
}
