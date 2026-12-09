import { PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';
import { AudioDirector } from '../audio/AudioDirector.js';
import { CameraSystem } from '../camera/CameraSystem.js';
import { CharacterController } from '../physics/CharacterController.js';
import { PhysicsWorld } from '../physics/PhysicsWorld.js';
import { Abilities } from '../player/Abilities.js';
import { prepareClips } from '../player/Animator.js';
import { Avatar } from '../player/Avatar.js';
import { PlayerController } from '../player/Controller.js';
import { EnemyDirector } from '../ai/EnemyDirector.js';
import { HerdColliders } from '../physics/HerdColliders.js';
import { EnemyViews } from '../ai/EnemyViews.js';
import { CombatSystem } from '../combat/CombatSystem.js';
import { Encounters } from '../combat/Encounters.js';
import { Traversal } from '../player/Traversal.js';
import { Wau } from '../player/Wau.js';
import { MoteBurst } from '../render/MoteBurst.js';
import { BuahPage } from '../ui/BuahPage.js';
import { CombatHud } from '../ui/CombatHud.js';
import { StoryDirector } from '../narrative/StoryDirector.js';
import { PostFX } from '../render/PostFX.js';
import { SEE_THROUGH_TARGET } from '../render/occlusion.js';
import { rimMaterial } from '../render/rimMaterial.js';
import { QualityManager } from '../render/QualityManager.js';
import { Renderer } from '../render/Renderer.js';
import { DebugOverlay } from '../ui/DebugOverlay.js';
import { Trials } from '../competitive/Trials.js';
import { Achievements } from '../progression/Achievements.js';
import { Notices } from '../progression/Notices.js';
import { PauseMenu } from '../ui/PauseMenu.js';
import { Toast } from '../ui/Toast.js';
import { TrialHud } from '../ui/TrialHud.js';
import { TrialsPanel } from '../ui/panels/TrialsPanel.js';
import { JournalPanel } from '../ui/panels/JournalPanel.js';
import { inputLabel } from '../ui/inputLabel.js';
import { MapPanel } from '../ui/panels/MapPanel.js';
import { SettingsPanel } from '../ui/panels/SettingsPanel.js';
import { ScreenFade } from '../ui/ScreenFade.js';
import { TouchControls } from '../ui/touch/TouchControls.js';
import { SandboxLevel } from '../world/SandboxLevel.js';
import { World } from '../world/World.js';
import { AssetLoader } from './AssetLoader.js';
import { data, loadData } from './Data.js';
import { EV } from './events.js';
import { Input } from './Input.js';
import { log } from './Log.js';
import { Loop } from './Loop.js';
import { PerfMonitor } from './PerfMonitor.js';
import { isPortrait } from './Platform.js';
import { SaveManager } from './SaveManager.js';
import { Telemetry, telemetryAllowed } from './Telemetry.js';
import { Time } from './Time.js';

const TELEMETRY_FPS_INTERVAL = 60;

/** Character model per enemy archetype (data/combat/enemies.json). */
const ENEMY_MODELS = {
  wisp: 'characters/wisp',
  brawler: 'characters/villager_man',
  hunter: 'characters/villager_hunter',
  adi: 'characters/adi',
  pakmail: 'characters/pakmail',
};

/** Milliseconds for the screen to go dark before a region is swapped (the fade's fast duration, rounded up). */
const REGION_FADE_MS = 260;

/** Height above the feet the player hears from (positional sound). */
const LISTENER_HEIGHT = 1.5;

/** Height above the feet the see-through window centres on (chest). */
const SEE_THROUGH_HEIGHT = 1.1;

/** Intent of a player standing still (cutscenes). */
const STILL = Object.freeze({ x: 0, z: 0, magnitude: 0, sprintHeld: false });

/**
 * @param {number} value
 * @returns {number} rounded to centimetres (save positions)
 */
const round2 = (value) => Math.round(value * 100) / 100;

/** Animator states the traversal sync may leave alone on the ground or in the air. */
const FREE_ANIM_STATES = ['ground', 'land', 'hardLand', 'air', 'jumpStart'];

/** Gameplay presses swallowed while a cutscene holds control (holding them skips it instead). */
const CUTSCENE_SWALLOW = [
  'jump',
  'strike',
  'heavy',
  'langkah',
  'tangkis',
  'slide',
  'context',
  'kelip',
  'lockon',
];

/**
 * Manifest keys of the enemy models a region's encounters use (the prologue needs just the wisp).
 * @param {Record<string, any>} defs data/encounters.json
 * @param {string} regionId
 * @param {Record<string, any>} archetypes data/combat/enemies.json
 * @returns {Set<string>}
 */
function enemyModelKeys(defs, regionId, archetypes) {
  const keys = new Set();
  for (const [id, def] of Object.entries(defs)) {
    if (id === 'comment' || def.region !== regionId) continue;
    for (const spawn of def.spawns) {
      keys.add(ENEMY_MODELS[spawn.archetype]);
      // Shadows a boss calls in a phase.
      for (const phase of archetypes[spawn.archetype]?.phases ?? [])
        if (phase.summon) keys.add(ENEMY_MODELS[phase.summon.archetype]);
    }
    if (def.herd) keys.add('characters/kerbau');
  }
  return keys;
}

/**
 * Owns every runtime system and the frame/tick order (TECHNICAL §2.2). Core services that the title
 * screen also needs (bus, settings, i18n, platform, storage, audio) are created in main.js and passed in.
 */
export class Engine {
  /**
   * @param {object} services
   * @param {HTMLCanvasElement} services.canvas
   * @param {HTMLElement} services.uiRoot
   * @param {HTMLElement} services.touchRoot
   * @param {import('./EventBus.js').EventBus} services.bus
   * @param {import('./Settings.js').Settings} services.settings
   * @param {import('./I18n.js').I18n} services.i18n
   * @param {import('./Platform.js').PlatformInfo} services.platform
   * @param {import('./storage.js').KeyValueStorage} services.storage
   * @param {import('../audio/AudioManager.js').AudioManager} services.audio
   */
  constructor(services) {
    Object.assign(this, services);
    this.time = new Time(60);
    this.perf = new PerfMonitor(600);
    this.started = false;
    this.portraitBlocked = false;
    this._feet = new Vector3();
    this._tickFeet = { x: 0, y: 0, z: 0 };
    /** Animation state a story scene holds the player in (setPose), or null. */
    this._pose = null;
    /** Whether the pause menu is open (setPaused). */
    this.paused = false;
    this._hadPointerLock = false;
    this._justResumed = false;
    this._down = { x: 0, y: -1, z: 0 };
    this._probe = { x: 0, y: 0, z: 0 };
    this.groundY = 0;
    this._frameStartMs = 0;
    this._fpsTimer = 0;
    this._resizeQueued = false;
    this._listener = new Vector3();
    this._listenerForward = new Vector3();
    /** What the sound needs from this frame (reused). */
    this._audioView = {
      listener: this._listener,
      forward: this._listenerForward,
      preset: /** @type {string|null} */ (null),
      fighting: false,
      glideSpeed: 0,
      paused: false,
    };
    /** @type {Map<string, string>} sound bank id → url, loaded or loading */
    this._audioUrls = new Map();
    /** @type {'wood'|'thatch'|'mud'|'water'} last surface underfoot (kept when the probe slips past an edge) */
    this._surface = 'wood';
  }

  /**
   * Initialises renderer, physics, content and shaders, reporting progress 0..1.
   * @param {(fraction: number) => void} onProgress
   */
  async boot(onProgress) {
    const { bus, settings, platform, canvas } = this;
    const query = platform.query;
    const forceWebGL =
      query.get('webgl') === '1' ||
      (query.get('webgl') !== '0' && settings.get('graphics.forceWebGL') === true);

    onProgress(0.05);
    /** Milliseconds since navigation at each boot stage (debug overlay, test hook; pillar 1 is judged on the phone). */
    this.bootTimes = {};
    const mark = (stage) => (this.bootTimes[stage] = Math.round(performance.now()));
    mark('engine');
    // The renderer and the physics engine need nothing below: they start now and are awaited once the downloads run.
    const gpuReady = Promise.all([
      Renderer.create({ canvas, forceWebGL, bus }).then((renderer) => (mark('renderer'), renderer)),
      PhysicsWorld.create().then((physics) => (mark('physics'), physics)),
    ]);
    gpuReady.catch(() => {}); // handled where it is awaited (boot's error screen); no "uncaught" before that
    // Where play starts: `?mission=<id>` starts a mission; `?scene=<id>` loads a region with no story (tests, free
    // roam, `sandbox` = the Phase 1 movement course); otherwise the save resumes (a new save starts the prologue).
    this.saves = new SaveManager({ storage: this.storage, bus });
    const loadedSave = this.saves.load();
    this.saveDoc = loadedSave.doc;
    if (loadedSave.status !== 'loaded' && loadedSave.status !== 'new')
      log.add('warn', `Save: ${loadedSave.status}`);
    if (!this.storage.available) log.add('warn', this.i18n.t('save.storageUnavailable'));
    this.storyContent = query.has('scene') ? null : await StoryDirector.loadData();
    this._storyStart = this.storyContent ? this._storyStartPoint(query) : null;
    this.sceneId = query.get('scene') ?? this._storyStart?.region ?? 'prologue';
    const encounterDefs = data('encounters');
    const enemyKeys = enemyModelKeys(encounterDefs, this.sceneId, data('combat/enemies'));
    const manifest = data('generated/assets').assets;
    // The player's model: the mission's (young Wan in the prologue), else Bayu.
    const playerModel = this._storyStart?.avatar ?? 'bayu';
    const keys = [
      'anim/anim_core',
      'anim/anim_villager',
      'anim/anim_cursed',
      `characters/${playerModel}`,
      ...(this.storyContent ? ['characters/kelip'] : []),
      'props/props_slice',
      ...enemyKeys,
    ];
    // Downloads start now (unless the title script already started them), while the renderer and the physics engine
    // start up (pillar 1: every second between the link and control counts); the region's kits too.
    this.assets = new AssetLoader({ basisPath: `/vendor/three-${__THREE_VERSION__}/basis/` });
    this.assets.decodeAudio = (bytes) => this.audio.decode(bytes);
    const coreEntries = keys.map((key) => manifest[key]);
    this.assets.prefetch(coreEntries);
    this.assets.prefetchTranscoder();
    if (this.sceneId !== 'sandbox') {
      loadData(`regions/${this.sceneId}`)
        .then((region) => this.assets.prefetch(region.kits.map((key) => manifest[key])))
        .catch(() => {}); // World.load reports a missing region
    }
    [this.renderer, this.physics] = await gpuReady;
    this.assets.setRenderer(this.renderer.three);
    onProgress(0.35);
    const assets = await this.assets.loadAll(coreEntries, (done, total) =>
      onProgress(0.35 + (0.25 * done) / total),
    );
    mark('assets');
    const byKey = (key) => assets.get(manifest[key].url);
    this._enemyAssetUrls = [...enemyKeys].map((key) => manifest[key].url);
    this.clips = new Map();
    for (const pack of ['anim/anim_core', 'anim/anim_villager', 'anim/anim_cursed']) {
      for (const [name, clip] of prepareClips(byKey(pack).animations)) this.clips.set(name, clip);
    }
    const props = byKey('props/props_slice');
    onProgress(0.6);

    this.scene = new Scene();
    this.camera = new PerspectiveCamera(60, 1, 0.1, 600);
    this.quality = new QualityManager({
      renderer: this.renderer,
      settings,
      bus,
      config: data('quality'),
      platform,
    });
    this._resize();
    this.quality.apply();

    this.input = new Input({ bus, bindings: data('input/bindings'), overrides: settings.get('bindings') });
    this.input.attach({ window, canvas });
    if (platform.isTouch) this.input.device = 'touch';

    let spawn;
    let facing;
    if (this.sceneId === 'sandbox') {
      this.level = new SandboxLevel({ scene: this.scene, physics: this.physics });
      ({ spawn, facing } = this.level.build());
    } else {
      this.world = this._newWorld();
      await this.world.load(this.sceneId, (fraction) => onProgress(0.6 + fraction * 0.1));
      this._applyPelitas();
      const marker = this.world.markers.spawn;
      spawn = { x: marker.p.x, y: marker.p.y, z: marker.p.z };
      facing = marker.yaw;
    }
    this.character = new CharacterController(this.physics, data('tuning/player'), spawn);
    this.abilities = new Abilities(data('abilities'));
    this.abilities.useSet(this._storyStart?.abilities ?? this.abilities.setForRegion(this.sceneId));
    this.abilities.useLearned(this.saveDoc.progression.buah);
    this.traversal = new Traversal({
      character: this.character,
      tuning: data('tuning/player'),
      input: this.input,
      time: this.time,
      bus,
      physics: this.physics,
      abilities: this.abilities,
      tagsOf: this.world ? (collider) => this.world.tagsOf(collider) : null,
    });
    this.traversal.facing = this.traversal.prevFacing = facing;
    this.controller = new PlayerController(this.input);
    this._lean = 0;
    this._pitch = 0;
    /** Swinging: the hands on the rope and the rope's direction up toward its anchor (per frame). */
    this._ropeHands = new Vector3();
    this._ropeUp = new Vector3();
    this._contextHint = null;
    /** Whether a point is in Kelam's ink (Traversal's hazard; one closure, not one per tick). */
    this._inkTest = (x, y, z) => this.world?.inkPools?.contains(x, y, z) ?? false;
    this.props = props;
    this._buildAvatar(byKey(`characters/${playerModel}`), playerModel);
    bus.on(EV.PLAYER_GLIDE, ({ open }) => this.wau.setOpen(open));

    // Silat: the enemy director, Bayu's combat, enemy visuals, the region's encounters.
    const combatData = data('combat/moves');
    this.director = new EnemyDirector({
      bus,
      archetypes: data('combat/enemies'),
      tokens: combatData.attackTokens[settings.get('assists.difficulty')] ?? 2,
    });
    /** The herd's solid bodies (a standing kerbau blocks Bayu). */
    this.herdColliders = new HerdColliders(this.physics);
    this.combat = new CombatSystem({
      traversal: this.traversal,
      character: this.character,
      input: this.input,
      time: this.time,
      bus,
      data: combatData,
      abilities: this.abilities,
      director: this.director,
      settings,
      buah: data('combat/buah'),
    });
    this.motes = new MoteBurst();
    this.scene.add(this.motes.mesh);
    this.enemyViews = new EnemyViews({
      scene: this.scene,
      bus,
      director: this.director,
      models: this._enemyModels(enemyKeys, byKey),
      clips: this.clips,
      profile: data('animation/cursed'),
      profiles: { jadian: data('animation/jadian') },
      kerbau: data('tuning/kerbau'),
      motes: this.motes,
      props: () => this.props,
      grip: data('animation/human').tongkat,
    });
    this.encounters = this._createEncounters();
    const engine = this;
    this._playerAdapter = {
      get feet() {
        return engine._currentFeet();
      },
      get dodgeOrigin() {
        return engine.combat.dodgeOrigin;
      },
      radius: this.character.radius,
      receiveStrike: (enemy) => this.combat.receiveStrike(enemy),
      snare: (seconds, slow) => this.combat.snare(seconds, slow),
      receiveImpact: (from, damage, dirX, dirZ) => this.combat.receiveImpact(from, damage, dirX, dirZ),
    };
    this._guardAnim = false;
    this._diveAnim = false;
    bus.on(EV.COMBAT_ACTION, (action) => this._playCombatAction(action));
    bus.on(EV.PLAYER_JUMPED, () => this.avatar.animator.setState('jumpStart', true));
    bus.on(EV.PLAYER_LANDED, ({ speed }) =>
      this.avatar.animator.setState(
        speed > data('tuning/player').hardLandingSpeed ? 'hardLand' : 'land',
        true,
      ),
    );
    bus.on(EV.PLAYER_MANTLE, ({ kind, duration }) => {
      if (kind === 'step') return;
      const clip = this.clips.get('climb_up_1m_rm');
      if (!clip) return;
      this.avatar.animator.playAction('climb_up_1m_rm', {
        duration,
        timeScale: clip.duration / duration,
        fadeIn: 0.06,
        fadeOut: 0.16,
      });
    });
    this.cameraSystem = new CameraSystem({
      camera: this.camera,
      physics: this.physics,
      input: this.input,
      settings,
      tuning: data('tuning/camera'),
    });
    this.cameraSystem.snapBehind(facing);
    this.fade = new ScreenFade({ root: this.uiRoot, bus });
    this.achievements = new Achievements({ bus, config: data('achievements'), doc: this.saveDoc });
    this.notices = new Notices({ bus, trials: data('trials') });
    this.story = this.storyContent
      ? new StoryDirector({ engine: this, content: this.storyContent, kelipModel: byKey('characters/kelip') })
      : null;
    this.trials = this._createTrials();
    this.audioDirector = new AudioDirector({
      audio: this.audio,
      bus,
      sounds: data('audio/sounds'),
      regions: data('audio/regions'),
      locate: {
        enemy: (id) => this.director.enemies.find((enemy) => enemy.id === id)?.position ?? null,
        kelip: () => (this.story?.kelip?.visible ? this.story.kelip.position : null),
      },
      surfaceAt: () => this._surfaceAt(),
    });
    this.audioDirector.sfx.hrtf = this.quality.presetName === 'high';
    bus.on(EV.QUALITY_CHANGED, ({ preset }) => (this.audioDirector.sfx.hrtf = preset === 'high'));
    this.audioDirector.setRegion(this.sceneId);
    // Sound banks download and decode behind the title and never hold it up; the first sounds play once they land.
    this._loadAudio(this.sceneId);
    this.postfx = new PostFX(this.renderer);
    this.postfx.build(this.scene, this.camera, this.quality.preset);
    mark('world');
    onProgress(0.75);

    // Warm up shaders behind the title so the first gameplay frame does not hitch.
    this.character.interpolatedFeet(1, this._feet);
    this.avatar.root.position.copy(this._feet);
    this.avatar.update(0, this.camera, this._feet.y);
    this.cameraSystem.update(0, this._feet, facing, 0);
    await this.renderer.three.compileAsync(this.scene, this.camera);
    mark('shaders');
    // compileAsync covers the plain scene render, not the variants the post-processing pass and shadows build on their
    // first use (~0.4 s of node building on this PC): one real frame here, hidden by the title, moves that cost before
    // the start tap instead of after it. Likewise a zero-length physics step builds Rapier's broad phase over the
    // region's static colliders (~60 ms on its first step).
    this.renderer.render(this.scene, this.camera);
    this.physics.step(0);
    mark('warm');
    onProgress(0.95);

    this.telemetry = new Telemetry({
      enabled: telemetryAllowed({
        settingEnabled: settings.get('telemetry'),
        production: import.meta.env.PROD,
      }),
      build: __BUILD_ID__,
    });

    this.loop = new Loop({
      time: this.time,
      onFrameStart: (dt) => this._frameStart(dt),
      onFixed: (dt) => this._fixed(dt),
      onFrame: (dt) => this._frame(dt),
    });
    this.loop.setFpsCap(this.quality.fpsCap);

    this._createUi();
    this._bindPlatformEvents();
    this._bindSettings();
    if (query.has('test')) this._exposeTestHook();
    mark('ready');
    onProgress(1);
    bus.emit(EV.BOOT_READY, { backend: this.renderer.backend });
  }

  /** Starts gameplay (called from the title's start gesture). */
  start() {
    if (this.started) return;
    this.started = true;
    this.loop.start(this.renderer.animationLoopDriver);
    // The key that started the game must not also jump: gameplay input opens after this gesture's events. (The
    // starting click is handled in Input: a mouse button pressed while gameplay was closed is ignored until up.)
    setTimeout(() => {
      this.input.gameplayEnabled = !this.portraitBlocked;
    }, 0);
    this.canvas.focus({ preventScroll: true });
    this.bus.emit(EV.GAME_START, {});
    if (this.story && this._storyStart) {
      const { id, step } = this._storyStart;
      let { checkpoint } = this._storyStart;
      // A saved spot with no ground under it any more (a layout changed since the save): the step's spawn instead.
      if (checkpoint?.position && !this._standable(checkpoint.position))
        checkpoint = { ...checkpoint, position: null };
      if (checkpoint?.position) this.placePlayer(checkpoint.position, checkpoint.yaw);
      // No saved position (a link to a step): the step's own spawn marker places him.
      if (id) this.story.start(id, step, { spawn: !checkpoint?.position });
    }
    this.telemetry.track('session_start', {
      backend: this.renderer.backend,
      preset: this.quality.presetName,
      device: this.platform.isTouch ? 'touch' : 'desktop',
      lang: this.i18n.language,
    });
  }

  /**
   * @param {number} dt
   */
  _frameStart(dt) {
    this._frameStartMs = performance.now();
    this.input.update(dt);
  }

  /**
   * One fixed simulation tick.
   * @param {number} dt
   */
  _fixed(dt) {
    this.input.beginTick(this.time.tick);
    // Pause (P, Start, the touch button) toggles the menu; the journal key opens it on the journal.
    if (this.input.pressed('pause') || this.input.pressed('journal')) {
      const journal = this.input.pressed('journal');
      this.input.consume('pause');
      this.input.consume('journal');
      this.setPaused(!this.paused, journal ? 'journal' : null);
    }
    if (this.paused || this._regionLoading) {
      // The old region is gone and the new one is not built: hold everything still behind the fade.
      this.bus.flush();
      return;
    }
    // A cutscene or a mission's hold (a race's "ready… go") keeps Bayu still and swallows his presses.
    const still = (this.story?.still ?? false) || this.trials.holding;
    if (still) for (const action of CUTSCENE_SWALLOW) this.input.consume(action);
    const intent = still ? STILL : (this._testIntent ?? this.controller.update(this.cameraSystem.yaw));
    if (this.world?.deadlyWater) this.traversal.hazardWaterLevel = this.world.waterLevel;
    this.traversal.ropes = this.world?.ropes ?? null;
    this.traversal.hazard = this.world?.inkPools ? this._inkTest : null;
    this._updateAssists();
    if (!still) this.combat.fixedUpdate(dt, intent);
    this.traversal.fixedUpdate(dt, intent);
    this._updateContextHint();
    this.physics.step(dt);
    this._throughArches(dt);
    this.director.fixedUpdate(dt, this._playerAdapter);
    this.herdColliders.sync(this.director.herd);
    this.encounters.fixedUpdate(dt, this._currentFeet());
    // A time trial sets the story aside (missions resume from their checkpoint when it ends).
    if (this.trials.active) this.trials.fixedUpdate(dt);
    else this.story?.fixedUpdate(dt);
    this._probeGround();
    this.audioDirector.fixedUpdate(dt, this.traversal.state, this.traversal.speed);
    this.bus.flush();
  }

  /**
   * Where the story starts: `?mission=<id>[&step=<id>]`, or the save (its checkpoint when it belongs to the saved
   * mission). Returns the mission (null once the slice's last mission is done: free roam), step, region and ability
   * set, or null when the save names no known mission.
   * @param {URLSearchParams} query
   * @returns {{ id: string|null, step: string|null, region: string, abilities: string|null,
   *   avatar: string|null, checkpoint: object|null }|null}
   */
  _storyStartPoint(query) {
    const missions = this.storyContent.missions;
    const story = this.saveDoc.story;
    const requested = query.get('mission');
    let id = requested ?? story.mission;
    let mission = missions[id];
    if (!mission) {
      if (requested) log.add('warn', `Unknown mission "${requested}"`);
      return null;
    }
    // Saved after a mission ended but before the next one began (closed during the region change): go on.
    let finished = !requested && this.saveDoc.missions.completed[id] === true;
    const next = mission.end?.find((action) => action.next)?.next;
    if (finished && missions[next]) {
      id = next;
      mission = missions[next];
      finished = false;
    }
    const saved = this.saveDoc.checkpoint;
    const checkpoint = !requested && saved?.mission === id ? saved : null;
    // finished: the slice's last mission is done; free roam where it ended.
    return {
      id: finished ? null : id,
      step: requested ? query.get('step') : (checkpoint?.step ?? null),
      region: checkpoint?.region ?? mission.region,
      abilities: mission.abilities ?? null,
      avatar: mission.avatar ?? null,
      checkpoint,
    };
  }

  /**
   * Places Bayu (mission teleports, checkpoints): feet position, optional facing; the camera snaps behind.
   * @param {{ x: number, y: number, z: number }|number[]} point
   * @param {number} [yaw] radians
   */
  placePlayer(point, yaw) {
    const [x, y, z] = Array.isArray(point) ? point : [point.x, point.y, point.z];
    this.combat.reset();
    this.traversal.respawnAt({ x, y, z });
    if (Number.isFinite(yaw)) this.traversal.facing = this.traversal.prevFacing = yaw;
    this.cameraSystem.snapBehind(this.traversal.facing);
  }

  /**
   * Saves progress here (mission checkpoints and every mission's end, TECHNICAL §9).
   * @param {{ mission: string|null, step: string|null }} at
   * @returns {boolean} whether the save was written
   */
  checkpoint({ mission, step }) {
    const feet = this._currentFeet();
    this.saveDoc.checkpoint = {
      region: this.sceneId,
      mission,
      step,
      position: [round2(feet.x), round2(feet.y), round2(feet.z)],
      yaw: round2(this.traversal.facing),
    };
    return this.saves.save(this.saveDoc);
  }

  /**
   * Moves play to another region behind the fade (end of the prologue): drops the old region's world, enemies and
   * encounters, builds the new one, loads its enemy models, and places Bayu at a marker.
   * @param {string} id region
   * @param {string} [markerName='spawn']
   * @param {string|null} [abilitySet] ability set for the new region (default: the region's)
   */
  async changeRegion(id, markerName = 'spawn', abilitySet = null) {
    const wasDark = this.fade.dark;
    this.bus.emit(EV.REGION_CHANGE, { id, marker: markerName });
    if (!wasDark) await new Promise((resolve) => setTimeout(resolve, REGION_FADE_MS));
    const manifest = data('generated/assets').assets;
    // Kits both regions share stay loaded across the swap (one extra reference until the new world holds its own).
    const kits = (await loadData(`regions/${id}`)).kits.map((key) => manifest[key]);
    await this.assets.loadAll(kits);
    this._regionLoading = true;
    this.combat.reset();
    this.director.stop();
    this.herdColliders.sync(null);
    this.enemyViews.clear();
    this.encounters.dispose();
    this.world.dispose();
    for (const url of this._enemyAssetUrls) this.assets.release(url);
    this.sceneId = id;
    const enemyKeys = enemyModelKeys(data('encounters'), id, data('combat/enemies'));
    const enemyEntries = [...enemyKeys].map((key) => manifest[key]);
    this._enemyAssetUrls = enemyEntries.map((entry) => entry.url);
    this.world = this._newWorld();
    const [enemyAssets] = await Promise.all([this.assets.loadAll(enemyEntries), this.world.load(id)]);
    this._applyPelitas();
    for (const entry of kits) this.assets.release(entry.url);
    this.enemyViews.models = this._enemyModels(enemyKeys, (key) => enemyAssets.get(manifest[key].url));
    this.encounters = this._createEncounters();
    this.abilities.useSet(abilitySet ?? this.abilities.setForRegion(id));
    const marker = this.world.markers[markerName];
    this.placePlayer(marker.p, marker.yaw);
    await this.renderer.three.compileAsync(this.scene, this.camera);
    // Warm frame and physics step behind the fade (see boot).
    this.renderer.render(this.scene, this.camera);
    this.physics.step(0);
    this._regionLoading = false;
    this._loadAudio(id);
    this.audioDirector.setRegion(id);
    this.bus.emit(EV.REGION_READY, { id });
  }

  /** The region's great lights as the save has them: lit once their story flag is set (world/Pelitas.js). */
  _applyPelitas() {
    const pelitas = this.world?.pelitas;
    if (!pelitas) return;
    for (const id of pelitas.ids) pelitas.setLit(id, this.saveDoc.story.flags[`pelita_${id}`] === true);
  }

  _newWorld() {
    return new World({
      scene: this.scene,
      physics: this.physics,
      assets: this.assets,
      renderer: this.renderer,
      bus: this.bus,
      preset: this.quality.preset,
    });
  }

  _createEncounters() {
    return new Encounters({
      bus: this.bus,
      director: this.director,
      combat: this.combat,
      traversal: this.traversal,
      defs: data('encounters'),
      regionId: this.sceneId,
      world: this.world,
      // With a story running, missions start the fights; free roam (`?scene=`) keeps the layout triggers.
      autoStart: !this.storyContent,
    });
  }

  /**
   * Enemy models by name for EnemyViews.
   * @param {Set<string>} keys manifest keys loaded for this region
   * @param {(key: string) => { scene: import('three').Object3D }} byKey
   */
  _enemyModels(keys, byKey) {
    // Every model the region's encounters use, by its short name (EnemyViews looks them up per archetype).
    const models = {};
    for (const key of keys) models[key.slice('characters/'.length)] = byKey(key);
    return models;
  }

  /** Current (tick) feet position, shared object. */
  /**
   * Bunian shortcuts (D-083): a doorway crossed this tick carries Bayu out of its twin, speed kept, camera with him.
   * @param {number} dt
   */
  _throughArches(dt) {
    const feet = this._currentFeet();
    const prev = (this._archFeet ??= { x: feet.x, y: feet.y, z: feet.z });
    const arches = this.world?.arches;
    const open = this.abilities.has('shortcut');
    if (this.world) this.world.shortcutsOpen = open;
    const usable = arches?.any && open && this.traversal.state !== 'respawn';
    const through = usable ? arches.check(prev, feet, dt) : null;
    if (through) {
      const from = { x: feet.x, y: feet.y, z: feet.z };
      this.traversal.carryThrough(through, through.turn);
      this.cameraSystem.carry(through.turn);
      this.motes.burst(from.x, from.y + 1.2, from.z);
      this.motes.burst(through.x, through.y + 1.2, through.z);
      this.bus.emit(EV.PLAYER_SHORTCUT, {
        id: through.id,
        from,
        to: { x: through.x, y: through.y, z: through.z },
      });
    }
    const now = this._currentFeet();
    prev.x = now.x;
    prev.y = now.y;
    prev.z = now.z;
  }

  _currentFeet() {
    const cc = this.character;
    this._tickFeet.x = cc.position.x;
    this._tickFeet.y = cc.feetY;
    this._tickFeet.z = cc.position.z;
    return this._tickFeet;
  }

  /**
   * Plays Bayu's silat on the action layer: strikes, steps, guards, hits, the finisher.
   * @param {{ action: string, clip: string, seconds: number }} action
   */
  _playCombatAction({ action, clip, seconds, startAt = 0 }) {
    const animator = this.avatar.animator;
    const source = this.clips.get(clip);
    if (!source) return;
    if (action === 'guard') {
      animator.playAction(clip, { loop: true, fadeIn: 0.05 });
      this._guardAnim = true;
      return;
    }
    if (action === 'dive') {
      // Buah Angin: the authored dive pose, held until the landing.
      animator.playAction(clip, { loop: true, fadeIn: 0.08 });
      this._diveAnim = true;
      return;
    }
    if (action === 'impact') {
      // The landing strike: the rest of the library swing from its downward cut, into the recovery.
      this._diveAnim = false;
      const from = source.duration * startAt;
      animator.playAction(clip, {
        startAt: from,
        duration: seconds,
        timeScale: Math.max(1, (source.duration - from) / seconds),
        fadeIn: 0.03,
        fadeOut: 0.14,
      });
      return;
    }
    if (action === 'kuncian') {
      // A held lock: the authored pose, eased in as Bayu steps to the villager's side.
      animator.playAction(clip, { duration: seconds, fadeIn: 0.14, fadeOut: 0.2 });
      return;
    }
    // Swings and steps are short on purpose: compress the library clip into the move's duration.
    animator.playAction(clip, {
      duration: seconds,
      timeScale: Math.max(1, source.duration / seconds),
      fadeIn: action === 'hit' ? 0.03 : 0.05,
      fadeOut: 0.12,
    });
  }

  /**
   * Builds the player's avatar from a character GLB, with the wau and the tongkat (replacing any previous one).
   * @param {{ scene: import('three').Object3D }} gltf
   * @param {string} key character name, e.g. 'bayu', 'wan_young'
   */
  _buildAvatar(gltf, key) {
    if (this.avatar) {
      this.wau.dispose();
      this.avatar.dispose();
      for (const material of this._avatarMaterials) material.dispose();
    }
    this.avatar = new Avatar({ gltf, clips: this.clips, profile: data('animation/human'), name: key });
    // A moonlight rim keeps the player readable on dark roofs at night (strength from the lighting preset).
    this._avatarMaterials = [];
    for (const mesh of [...this.avatar.mainMeshes, ...this.avatar.lodMeshes]) {
      mesh.material = rimMaterial(mesh.material);
      this._avatarMaterials.push(mesh.material);
    }
    this.avatar.addTo(this.scene);
    this.avatar.root.rotation.order = 'YXZ';
    this.wau = new Wau({ gltf: this.props, avatar: this.avatar, config: data('animation/human').wau });
    this._attachTongkat(this.props);
    this.playerModel = key;
    this.playerGltf = gltf;
  }

  /**
   * Opens or closes the pause menu. Paused, the simulation, the story's clocks and animation stop while the frame
   * stays on screen; gameplay input is off (menus use the UI actions), the mouse is released and the touch controls
   * hide.
   * @param {boolean} paused
   * @param {string|null} [panel] the menu panel to show (e.g. 'journal')
   */
  setPaused(paused, panel = null) {
    if (!this.started || paused === this.paused) return;
    this.paused = paused;
    this.input.releaseAll();
    this.input.gameplayEnabled = !paused && !this.portraitBlocked;
    if (paused) {
      if (document.pointerLockElement) document.exitPointerLock();
      this.touch.setVisible(false);
      this.pauseMenu.show(panel);
    } else {
      this.pauseMenu.hide();
      this._swallowBack();
      this.touch.setVisible(this.input.device === 'touch');
      this.canvas.focus({ preventScroll: true });
    }
    this.bus.emit(EV.PAUSE_CHANGED, { paused, reason: panel ?? 'menu' });
  }

  /** The key event that just closed a menu is still being delivered: it must not open the pause menu again. */
  _swallowBack() {
    this._justResumed = true;
    setTimeout(() => {
      this._justResumed = false;
    }, 0);
  }

  /** Time trials (data/trials.json) and their glue: the restart prompt, the gold achievement, leaving a trial. */
  _createTrials() {
    const engine = this;
    const trials = new Trials({
      bus: this.bus,
      config: data('trials'),
      doc: this.saveDoc,
      host: {
        world: () => engine.world,
        region: () => engine.sceneId,
        feet: () => engine._currentFeet(),
        facing: () => engine.traversal.facing,
        state: () => engine.traversal.state,
        place: (p, yaw) => engine.placePlayer(p, yaw),
        save: () => engine.saves.save(engine.saveDoc),
        input: this.input,
        playerGltf: () => engine.playerGltf,
        clips: this.clips,
        profile: data('animation/human'),
        scene: this.scene,
        camera: this.camera,
      },
    });
    this.bus.on(EV.TRIAL_GO, () =>
      this.bus.emit(EV.PROMPT, { action: 'context', text: 'trial.restartHint' }),
    );
    this.bus.on(EV.KUNCIAN, ({ stage }) => {
      if (stage === 'freed') this.achievements.unlock('kuncian_pertama');
    });
    this.bus.on(EV.BUAH_USED, () => this.achievements.unlock('buah_pertama'));
    this.bus.on(EV.ENEMY_BLOCKED, () => this.achievements.unlock('perisai_kerbau'));
    this.bus.on(EV.TRIAL_FINISHED, ({ medal }) => {
      this.bus.emit(EV.PROMPT, { action: null, text: null });
      if (medal === 'gold') this.achievements.unlock('emas_pertama');
    });
    // Back to the story where it was saved (free roam simply stays at the finish).
    this.bus.on(EV.TRIAL_EXITED, () => {
      if (this.story?.missions.mission) this.restartFromCheckpoint();
    });
    return trials;
  }

  /**
   * Starts a time trial (pause → Trials): the fight on screen and the story's lines and race stop first.
   * @param {string} id
   */
  startTrial(id) {
    if (this.story?.blocking || this._regionLoading) return;
    this.director.stop();
    this.enemyViews.clear();
    this.combat.reset();
    this.story?.dialogue.clear();
    this.story?.race.cancel();
    this.trials.start(id);
  }

  /**
   * Goes back to the last save point (pause → Restart from checkpoint): the fight on screen ends, Bayu stands where
   * the checkpoint was saved and the mission resumes at its step. In free roam, back to the region's spawn.
   */
  restartFromCheckpoint() {
    const checkpoint = this.saveDoc.checkpoint;
    this.director.stop();
    this.enemyViews.clear();
    this.combat.reset();
    if (!this.story || !checkpoint?.mission || checkpoint.region !== this.sceneId) {
      const marker = this.world?.markers.spawn;
      if (marker) this.placePlayer(marker.p, marker.yaw);
      return;
    }
    if (this._standable(checkpoint.position)) this.placePlayer(checkpoint.position, checkpoint.yaw);
    else {
      // Saved before a layout change left the spot over nothing: the step's spawn marker, or the region's.
      const spawn = this.storyContent.missions[checkpoint.mission]?.steps.find(
        (s) => s.id === checkpoint.step,
      )?.spawn;
      const marker =
        this.world?.markers[String(spawn ?? '').replace(/^marker:/, '')] ?? this.world?.markers.spawn;
      if (marker) this.placePlayer(marker.p, marker.yaw);
    }
    this.story.restart(checkpoint.mission, checkpoint.step);
  }

  /**
   * Whether Bayu can stand at a saved feet position: ground within 3.5 m below it, and above the water when the
   * water is deadly. A checkpoint saved before a layout change can sit over the flood (the prologue's ridge row
   * moved 15 m in D-079). Needs the broad phase built (the boot's zero-length step does that).
   * @param {number[]|null|undefined} position
   * @returns {boolean}
   */
  _standable(position) {
    if (!position) return false;
    const probe = this.traversal.probe;
    if (!probe) return true;
    const from = { x: position[0], y: position[1] + 0.5, z: position[2] };
    const drop = probe.groundBelow(from, 3.5);
    if (!Number.isFinite(drop)) return false;
    return !(this.world?.deadlyWater && from.y - drop < this.world.waterLevel);
  }

  /**
   * Holds the player's avatar in an animation state (story scenes), or hands it back to the traversal (null).
   * @param {string|null} state a state of data/animation/human.json, e.g. 'stance'
   */
  setPose(state) {
    if (state === this._pose) return;
    this._pose = state;
    if (!state) this.avatar.animator.setState('ground');
  }

  /**
   * Changes the player's character model (missions: young Wan in the prologue, Bayu after). Loads it if needed and
   * releases the previous one; a no-op when it is already in use.
   * @param {string} key character name under `characters/`
   */
  async setPlayerModel(key) {
    if (key === this.playerModel) return;
    const manifest = data('generated/assets').assets;
    const entry = manifest[`characters/${key}`];
    if (!entry) throw new Error(`Unknown character model "${key}"`);
    const previous = this.playerModel;
    const loaded = await this.assets.loadAll([entry]);
    this._buildAvatar(loaded.get(entry.url), key);
    if (previous) this.assets.release(manifest[`characters/${previous}`].url);
  }

  /**
   * Puts Tok Wan's tongkat in Bayu's right hand.
   * @param {{ scene: import('three').Object3D }} props
   */
  _attachTongkat(props) {
    const config = data('animation/human').tongkat;
    const source = props.scene.children.find((node) => node.userData.hk_prop === 'tongkat');
    if (!source || !config) return;
    const tongkat = source.clone(true);
    tongkat.name = 'Tongkat';
    tongkat.position.fromArray(config.position);
    const [rx, ry, rz] = config.rotationDeg.map((deg) => (deg * Math.PI) / 180);
    tongkat.rotation.set(rx, ry, rz);
    tongkat.traverse((object) => {
      if (object.isMesh) object.frustumCulled = false;
    });
    this.avatar.attach(tongkat, config.bone);
    this.tongkat = tongkat;
  }

  /** Movement assists from settings: ledge magnet radius ('auto' follows the device) and auto-mantle. */
  _updateAssists() {
    const setting = this.settings.get('assists.ledgeMagnet');
    const radii = data('tuning/player').magnet;
    let radius = radii.keyboard;
    if (setting === 'auto') radius = radii[this.input.device] ?? radii.keyboard;
    else if (setting === false || setting === 'off') radius = 0;
    else if (typeof setting === 'number') radius = setting;
    this.traversal.assist.magnetRadius = radius;
    this.traversal.assist.autoMantle = this.settings.get('assists.autoMantle') !== false;
  }

  /**
   * Keeps the animator's base state in line with the traversal state, and leans the body away from the wall on a
   * wall-run (feet on the wall). Mantles and climbs play on the action layer (PLAYER_MANTLE).
   * @param {number} dt
   */
  _syncAnimator(dt) {
    const animator = this.avatar.animator;
    const state = this.traversal.state;
    const free = FREE_ANIM_STATES;
    animator.setSpeed(this.traversal.speed);
    if (this._pose) {
      // A story scene holds a pose (Wan raising the tongkat at the standoff).
      if (animator.state !== this._pose) animator.setState(this._pose);
      this.wau.update(dt);
      return;
    }
    switch (state) {
      case 'air':
        if (animator.state !== 'air' && animator.state !== 'jumpStart') animator.setState('air');
        break;
      case 'ground':
      case 'step':
        if (!free.includes(animator.state) || animator.state === 'air') animator.setState('ground');
        break;
      case 'wallRun':
      case 'slide':
      case 'glide':
      case 'hang':
      case 'swing':
        animator.setState(state);
        break;
      default:
        break;
    }
    const profile = data('animation/human');
    const root = this.avatar.root;
    const leanDeg = data('tuning/player').wallRun.leanDeg;
    let targetLean = -this.traversal.wallSide * leanDeg * (Math.PI / 180);
    // Gliding: lean into the flight, pivoting about the hands on the wau so the kite stays put.
    const glide = profile.glide;
    let targetPitch = state === 'glide' ? (glide.pitchDeg * Math.PI) / 180 : 0;
    // Diving (Buah Angin): pitched down along the plunge until the landing.
    if (this.combat.state === 'dive' && !this.combat.diveLanded)
      targetPitch = (profile.dive.pitchDeg * Math.PI) / 180;
    let leanBlend = 10;
    let pitchBlend = glide.blend;
    // Swinging: the body hangs along the rope from the hands.
    const swinging = state === 'swing' && this._ropeFrame();
    if (swinging) {
      const u = this._ropeUp;
      const yaw = root.rotation.y;
      const upRight = u.x * Math.cos(yaw) - u.z * Math.sin(yaw);
      const upForward = u.x * Math.sin(yaw) + u.z * Math.cos(yaw);
      targetLean = -Math.asin(Math.max(-1, Math.min(1, upRight)));
      targetPitch = Math.atan2(upForward, u.y);
      leanBlend = pitchBlend = profile.swing.blend;
    }
    this._lean += (targetLean - this._lean) * Math.min(1, dt * leanBlend);
    this._pitch += (targetPitch - this._pitch) * Math.min(1, dt * pitchBlend);
    root.rotation.z = this._lean;
    root.rotation.x = this._pitch;
    if (swinging) {
      // The avatar's grip stays on the rope whatever the tilt: place the feet below the hands along its own up
      // (Euler YXZ), and draw the rope through the hands.
      const h = data('tuning/player').rope.handHeight;
      const yaw = root.rotation.y;
      const sinP = Math.sin(this._pitch);
      const cosP = Math.cos(this._pitch);
      const sinL = Math.sin(this._lean);
      const cosL = Math.cos(this._lean);
      const hands = this._ropeHands;
      root.position.set(
        hands.x - (-sinL * Math.cos(yaw) + cosL * sinP * Math.sin(yaw)) * h,
        hands.y - cosL * cosP * h,
        hands.z - (sinL * Math.sin(yaw) + cosL * sinP * Math.cos(yaw)) * h,
      );
      this.world.ropes.hold(this.traversal.swing.rope, hands);
    } else if (Math.abs(this._pitch) > 1e-4) {
      const h = glide.pivotHeight;
      const s = Math.sin(this._pitch);
      root.position.x -= Math.sin(root.rotation.y) * h * s;
      root.position.y += h * (1 - Math.cos(this._pitch));
      root.position.z -= Math.cos(root.rotation.y) * h * s;
    }
    this.wau.update(dt);
  }

  /**
   * The rope being swung on, this frame: the hands (where the rope runs from its anchor through the interpolated
   * body) and the direction up the rope. False when there is none.
   * @returns {boolean}
   */
  _ropeFrame() {
    const s = this.traversal.swing;
    if (!this.world?.ropes || s.rope < 0) return false;
    const dx = this._feet.x - s.ax;
    const dy = this._feet.y + this.character.centerOffset - s.ay;
    const dz = this._feet.z - s.az;
    const len = Math.hypot(dx, dy, dz) || 1;
    this._ropeUp.set(-dx / len, -dy / len, -dz / len);
    this._ropeHands.set(s.ax + (dx / len) * s.grip, s.ay + (dy / len) * s.grip, s.az + (dz / len) * s.grip);
    return true;
  }

  /** What the context button would do now (GDD: its icon changes): 'rope' while a rope is in reach or held. */
  _updateContextHint() {
    const t = this.traversal;
    let kind = null;
    if (this.combat.kuncianTarget) kind = 'kuncian';
    else if (t.state === 'swing') kind = 'rope';
    else if (t.ropes && (t.state === 'air' || t.state === 'glide') && t.abilities.has('rope')) {
      if (t.ropes.nearest(t._handsPoint(), data('tuning/player').rope.pressRadius)) kind = 'rope';
    }
    if (kind === this._contextHint) return;
    this._contextHint = kind;
    this.bus.emit(EV.CONTEXT_HINT, { kind });
  }

  /**
   * Loads the sound banks a region needs in the background (never holding up play) and drops the ones it does not.
   * @param {string} regionId
   * @returns {Promise<void>}
   */
  async _loadAudio(regionId) {
    const manifest = data('generated/assets').assets;
    const wanted = this.audioDirector.banksFor(regionId).filter((id) => manifest[`audio/${id}`]);
    for (const [id, url] of [...this._audioUrls]) {
      if (wanted.includes(id)) continue;
      this.audioDirector.removeBank(id);
      this.assets.release(url);
      this._audioUrls.delete(id);
    }
    const missing = wanted.filter((id) => !this._audioUrls.has(id));
    for (const id of missing) this._audioUrls.set(id, manifest[`audio/${id}`].url);
    await Promise.all(
      missing.map(async (id) => {
        const entry = manifest[`audio/${id}`];
        try {
          const loaded = await this.assets.loadAll([entry]);
          // The region changed while it loaded and no longer needs it.
          if (this._audioUrls.get(id) !== entry.url) this.assets.release(entry.url);
          else this.audioDirector.addBank(id, entry, loaded.get(entry.url));
        } catch (error) {
          this._audioUrls.delete(id);
          log.add('warn', `Sound bank "${id}" could not load`, error);
        }
      }),
    );
  }

  /**
   * What Bayu stands on, for footsteps: wood (kit pieces), thatch (attap roofs), mud (the ground) or water (wading).
   * @returns {'wood'|'thatch'|'mud'|'water'}
   */
  _surfaceAt() {
    const cc = this.character;
    const foley = data('audio/sounds').foley;
    if (this.world && cc.feetY < this.world.waterLevel + foley.wadeDepth) return 'water';
    this._probe.x = cc.position.x;
    this._probe.y = cc.feetY + 0.3;
    this._probe.z = cc.position.z;
    const hit = this.physics.castRay(this._probe, this._down, foley.probe);
    if (!hit.hit) return this._surface;
    const tags = this.world ? this.world.tagsOf(hit.collider) : [];
    this._surface = tags.includes('roof') ? 'thatch' : tags.length ? 'wood' : 'mud';
    return this._surface;
  }

  /** Height of the ground under the player (for the blob shadow); one short ray per tick while airborne. */
  _probeGround() {
    const cc = this.character;
    if (cc.grounded) {
      this.groundY = cc.feetY;
      return;
    }
    this._probe.x = cc.position.x;
    this._probe.y = cc.feetY + 0.1;
    this._probe.z = cc.position.z;
    const hit = this.physics.castRay(this._probe, this._down, 8);
    this.groundY = hit.hit ? hit.point.y : NaN;
  }

  /**
   * One rendered frame.
   * @param {number} dt
   */
  _frame(dt) {
    if (this._resizeQueued) this._resize();
    const alpha = this.time.alpha;
    // Animation follows game time: frozen in hit-stop and while paused, slowed after a perfect langkah.
    const frozen = this.paused;
    const animDt = frozen || this.time.hitStopRemaining > 0 ? 0 : dt * this.time.scale;
    const liveDt = frozen ? 0 : dt;
    this.combat.frameUpdate(liveDt);
    this.character.interpolatedFeet(alpha, this._feet);
    const facing = this.traversal.interpolatedFacing(alpha);
    this.avatar.root.position.copy(this._feet);
    this.avatar.root.rotation.y = facing;
    this._syncAnimator(animDt);
    if (this._guardAnim && this.combat.state !== 'guard') {
      this.avatar.animator.stopAction(0.12);
      this._guardAnim = false;
    }
    if (this._diveAnim && this.combat.state !== 'dive') {
      this.avatar.animator.stopAction(0.12);
      this._diveAnim = false;
    }
    this.physics.interpolate(alpha);
    if (this.combat.trauma > 0) {
      this.cameraSystem.addTrauma(this.combat.trauma);
      this.combat.trauma = 0;
    }
    // Story first: a cutscene sets this frame's camera shot. (Its clocks stop while paused.)
    if (!frozen) this.story?.frameUpdate(dt, this.time.realTime, this._feet, facing);
    // Hard lock-on: the camera settles behind Bayu, looking at the target.
    const target = this.combat.hardLock ? this.combat.target : null;
    const lookYaw = target
      ? Math.atan2(target.position.x - this._feet.x, target.position.z - this._feet.z)
      : facing;
    const combatState = this.combat.state;
    const cameraMode =
      combatState === 'kuncian' || combatState === 'dive'
        ? combatState
        : target
          ? 'lockOn'
          : this.traversal.state;
    this.cameraSystem.update(
      liveDt,
      this._feet,
      lookYaw,
      Math.max(this.traversal.speed, target ? 1 : 0),
      cameraMode,
    );
    this.avatar.update(animDt, this.camera, this.groundY);
    this._listener.set(this._feet.x, this._feet.y + LISTENER_HEIGHT, this._feet.z);
    this.camera.getWorldDirection(this._listenerForward);
    const view = this._audioView;
    view.preset = this.world?.dayNight?.preset ?? null;
    view.fighting = this.director.fighting;
    view.glideSpeed = this.traversal.state === 'glide' ? this.traversal.speed : 0;
    view.paused = this.paused;
    this.audioDirector.frameUpdate(dt, view);
    // Kit between the follow camera and Bayu turns see-through; scripted shots frame things themselves.
    if (this.cameraSystem.override) SEE_THROUGH_TARGET.value.set(0, -1e4, 0);
    else SEE_THROUGH_TARGET.value.set(this._feet.x, this._feet.y + SEE_THROUGH_HEIGHT, this._feet.z);
    this.enemyViews.update(animDt, alpha, this.camera, this.time.realTime, this._feet);
    this.motes.update(this.time.realTime);
    this.hud.update(
      liveDt,
      this.camera,
      this.combat.inCombat,
      this.combat.hardLock,
      this.combat.kuncianTarget,
    );
    this.trials.frameUpdate(animDt);
    this.trialHud.update(liveDt);
    this.toast.update(dt);
    this.buahPage.update(dt);
    if (!this._regionLoading) {
      this.world?.update(liveDt, this.camera, this._feet);
      this.renderer.render(this.scene, this.camera);
    }
    this.overlay.update(dt);
    this.perf.record(dt);
    this.quality.update(dt, (performance.now() - this._frameStartMs) / 1000);

    this._fpsTimer += dt;
    if (this._fpsTimer >= TELEMETRY_FPS_INTERVAL) {
      this._fpsTimer = 0;
      const window60 = this.perf.takeWindow();
      const p95 = this.perf.percentileFrameTime(600, 0.95);
      this.telemetry.track('fps_summary', {
        fpsAvg: Math.round(window60.fpsAvg * 10) / 10,
        fpsP5: p95 > 0 ? Math.round((1 / p95) * 10) / 10 : 0,
        backend: this.renderer.backend,
        preset: this.quality.presetName,
      });
    }
  }

  _resize() {
    this._resizeQueued = false;
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.renderer.resize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  _createUi() {
    this.overlay = new DebugOverlay({
      root: this.uiRoot,
      bus: this.bus,
      log,
      forceWebGL: this.renderer.backend === 'webgl2' && this.platform.hasWebGPU,
      onToggleWebGL: (force) => {
        this.settings.set('graphics.forceWebGL', force);
        this.settings.persist();
        const url = new URL(location.href);
        if (force) url.searchParams.set('webgl', '1');
        else url.searchParams.delete('webgl');
        location.replace(url);
      },
      collect: () => this._stats(),
    });
    if (this.platform.query.get('debug') === '1') this.overlay.setVisible(true);
    this.hud = new CombatHud({
      root: this.uiRoot,
      bus: this.bus,
      i18n: this.i18n,
      director: this.director,
      input: this.input,
    });
    this.touch = new TouchControls({
      root: this.touchRoot,
      input: this.input,
      bus: this.bus,
      i18n: this.i18n,
      settings: this.settings,
      layout: data('ui/touchLayout'),
      startVisible: this.platform.isTouch,
    });
    this.trialHud = new TrialHud({
      root: this.uiRoot,
      bus: this.bus,
      i18n: this.i18n,
      trials: this.trials,
      // The results card owns input: Space and Enter are Retry there, not a jump.
      onResults: (open) => {
        this.input.gameplayEnabled = !open && !this.paused && !this.portraitBlocked;
        if (!open) this._swallowBack();
      },
    });
    this.toast = new Toast({ root: this.uiRoot, bus: this.bus, i18n: this.i18n });
    this.buahPage = new BuahPage({
      root: this.uiRoot,
      bus: this.bus,
      i18n: this.i18n,
      input: this.input,
      buah: data('combat/buah'),
    });
    this.pauseMenu = new PauseMenu({
      root: this.uiRoot,
      bus: this.bus,
      i18n: this.i18n,
      panels: [
        new JournalPanel({
          i18n: this.i18n,
          config: data('ui/journal'),
          pelitaFlags: data('ui/map').regions.map((region) => region.flag),
          source: () => ({
            doc: this.saveDoc,
            text: (id) => (this.story?.dialogue.lines[id] ? this.story.dialogue.text(id) : null),
            missions: this.storyContent?.missions ?? {},
            kelipLabel: () => inputLabel(this.input, this.i18n, 'kelip'),
          }),
        }),
        new MapPanel({
          i18n: this.i18n,
          map: data('ui/map'),
          state: () => ({ region: this.sceneId, flags: this.saveDoc.story.flags }),
        }),
        new TrialsPanel({
          i18n: this.i18n,
          trials: this.trials,
          config: data('trials'),
          onStart: (id) => {
            this.setPaused(false);
            this.startTrial(id);
          },
        }),
        new SettingsPanel({
          settings: this.settings,
          i18n: this.i18n,
          menu: data('ui/settingsMenu'),
          touch: this.platform.isTouch,
        }),
      ],
      onResume: () => this.setPaused(false),
      onRestart: () => {
        this.setPaused(false);
        this.restartFromCheckpoint();
      },
      canRestart: () => !!this.story && !!this.saveDoc.checkpoint?.mission,
    });
    if (this.sceneId === 'sandbox') {
      const hint = document.createElement('p');
      hint.className = 'hk-sandbox-hint';
      hint.dataset.i18n = 'sandbox.hint';
      hint.textContent = this.i18n.t('sandbox.hint');
      this.uiRoot.appendChild(hint);
    }
  }

  _stats() {
    const info = this.renderer.three.info;
    const avg = this.perf.averageFrameTime(60);
    const max = this.perf.maxFrameTime(60);
    const memory = /** @type {any} */ (performance).memory;
    return {
      FPS: avg > 0 ? (1 / avg).toFixed(1) : '-',
      'Frame ms': `${(avg * 1000).toFixed(2)} avg / ${(max * 1000).toFixed(1)} max`,
      'Draw calls': info.render.drawCalls,
      Triangles: info.render.triangles,
      'Geo / Tex': `${info.memory.geometries} / ${info.memory.textures}`,
      'GPU mem est': `${(info.memory.total / 1048576).toFixed(1)} MB`,
      Physics: `${this.physics.bodyCount} bodies / ${this.physics.colliderCount} colliders`,
      'JS heap': memory ? `${(memory.usedJSHeapSize / 1048576).toFixed(1)} MB` : 'n/a',
      Backend: this.renderer.backend,
      Preset: `${this.quality.presetName}${this.quality.fpsCap ? ` @${this.quality.fpsCap}` : ''}`,
      'Render scale': `${this.renderer.renderScale.toFixed(2)} (${this.renderer.pixelRatio.toFixed(2)}x)`,
      'Ticks/frame': `${this.loop.lastSteps} (dropped ${this.loop.droppedFrames})`,
      Player: `${this.traversal.state} ${this.traversal.speed.toFixed(2)} m/s${this.traversal.sprinting ? ' sprint' : ''}`,
      Input: this.input.device,
      Audio: `${this.audio.state}, ${this.audioDirector.sfx.active} voices, music ${this.audioDirector.music.state ?? '-'}`,
      Boot: Object.entries(this.bootTimes)
        .map(([stage, ms]) => `${stage} ${(ms / 1000).toFixed(1)}`)
        .join(' · '),
    };
  }

  _bindPlatformEvents() {
    const queueResize = () => {
      this._resizeQueued = true;
      if (!this.loop.running) this._resize();
    };
    window.addEventListener('resize', queueResize);
    window.visualViewport?.addEventListener('resize', queueResize);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        // Coming back to a paused game, never into the middle of a fight (phones switch apps often).
        this.setPaused(true);
        this.loop.stop();
        this.audio.suspend();
        this.settings.persist();
        this.bus.emit(EV.APP_HIDDEN, {});
      } else if (this.started) {
        this.loop.resetClock();
        this.loop.start(this.renderer.animationLoopDriver);
        this.audio.resume();
        this.bus.emit(EV.APP_VISIBLE, {});
      }
    });
    window.addEventListener('pagehide', () => {
      this.settings.persist();
      this.telemetry.track('quit', { seconds: Math.round(this.time.realTime) });
      this.telemetry.flush(true);
    });
    const orientation = () => {
      const blocked = this.platform.isTouch && isPortrait();
      if (blocked === this.portraitBlocked) return;
      this.portraitBlocked = blocked;
      if (blocked) this.input.releaseAll();
      this.input.gameplayEnabled = !blocked && this.started;
      this.bus.emit(EV.ORIENTATION_CHANGED, { portrait: blocked });
    };
    window.matchMedia('(orientation: portrait)').addEventListener('change', orientation);
    orientation();
    this.canvas.addEventListener('click', () => {
      if (this.started && !this.paused && this.input.device === 'keyboard') this.input.requestPointerLock();
    });
    // Esc on a keyboard opens the menu (it is the menu's "back" too, so it is not a gameplay binding). Leaving the
    // mouse lock (the browser takes the first Esc for that) pauses as well.
    this.bus.on(EV.UI_ACTION, ({ action }) => {
      // (Not the same Esc that just closed the menu: the menu hears it first.)
      if (action === 'uiBack' && !this.paused && !this._justResumed && this.input.device === 'keyboard') {
        if (!this.portraitBlocked) this.setPaused(true);
      }
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement === this.canvas) this._hadPointerLock = true;
      else if (this._hadPointerLock && !this.paused) this.setPaused(true);
    });
  }

  /** High-contrast fireflies (accessibility): Kelip's call and the colonies switch to bright yellow. */
  _applyKelipContrast() {
    const on = this.settings.get('accessibility.highContrastKelip') === true ? 1 : 0;
    const fireflies = this.world?.fireflies;
    if (fireflies) fireflies.uniforms.highContrast.value = on;
  }

  _bindSettings() {
    this.bus.on(EV.REGION_READY, () => this._applyKelipContrast());
    this._applyKelipContrast();
    this.bus.on(EV.SETTINGS_CHANGED, ({ path }) => {
      if (path === '*' || path.startsWith('graphics.')) {
        this.quality.apply();
        this.loop.setFpsCap(this.quality.fpsCap);
        this.postfx.build(this.scene, this.camera, this.quality.preset);
      }
      if (path === '*' || path.startsWith('audio.')) this.audio.applyVolumes();
      if (path === '*' || path === 'accessibility.highContrastKelip') this._applyKelipContrast();
      if (path === '*' || path === 'assists.difficulty') {
        this.director.tokens =
          data('combat/moves').attackTokens[this.settings.get('assists.difficulty')] ?? 2;
      }
      if (path === '*' || path === 'telemetry') this.telemetry.setEnabled(this.settings.get('telemetry'));
      if (path === '*' || path === 'bindings') this.input.setBindings(this.settings.get('bindings'));
    });
    this.bus.on(EV.LANGUAGE_CHANGED, () => this.i18n.applyTo(document));
  }

  _exposeTestHook() {
    const engine = this;
    Object.defineProperty(window, '__hk', {
      configurable: true,
      value: Object.freeze({
        get ready() {
          return true;
        },
        get started() {
          return engine.started;
        },
        get backend() {
          return engine.renderer.backend;
        },
        get frame() {
          return engine.time.frame;
        },
        stats: () => engine._stats(),
        /** The engine itself, for diagnostics in tests (test hook only). */
        get engine() {
          return engine;
        },
        player: () => ({
          x: engine.character.position.x,
          y: engine.character.feetY,
          z: engine.character.position.z,
          state: engine.traversal.state,
          speed: engine.traversal.speed,
          vy: engine.traversal.velocity.y,
        }),
        errors: () => log.entries.filter((e) => e.level !== 'info').map((e) => `${e.level}: ${e.message}`),
        /**
         * Fixed camera shot for screenshots: view([px, py, pz], [tx, ty, tz]); view(null) returns to the follow camera.
         * @param {number[]|null} position
         * @param {number[]} [target]
         */
        view: (position, target) => {
          engine.cameraSystem.override = position
            ? { position: new Vector3(...position), target: new Vector3(...target) }
            : null;
        },
        /**
         * Teleports the player (feet position) for tests.
         * @param {number[]} feet
         */
        teleport: (feet) => engine.traversal.respawnAt({ x: feet[0], y: feet[1], z: feet[2] }),
        /**
         * Drives the player with a world-space intent instead of the camera-relative controls (bots, tests);
         * null hands control back.
         * @param {{ x: number, z: number, magnitude: number, sprintHeld?: boolean }|null} intent
         */
        drive: (intent) => {
          engine._testIntent = intent ? { sprintHeld: false, ...intent } : null;
        },
        /**
         * Holds or releases a game action as a virtual button.
         * @param {string} action
         * @param {boolean} down
         */
        button: (action, down) => engine.input.setVirtualButton(action, down),
        /**
         * Starts one of this region's encounters (data/encounters.json).
         * @param {string} id
         */
        encounter: (id) => engine.encounters.start(id),
        /** Learns a buah as a page would (tests of moves the story teaches later). */
        learnBuah: (id) => {
          if (engine.abilities.learn(id)) engine.bus.emit(EV.BUAH_LEARNED, { id });
        },
        buah: () => ({ learned: [...engine.abilities.learned], page: engine.buahPage.id }),
        /** Bayu's combat state. */
        combat: () => ({
          state: engine.combat.state,
          move: engine.combat.moveName,
          health: engine.combat.health,
          semangat: engine.combat.semangat,
          target: engine.combat.target?.id ?? null,
          hardLock: engine.combat.hardLock,
          inCombat: engine.combat.inCombat,
          timeScale: engine.time.scale,
        }),
        /** Milliseconds since navigation at each boot stage. */
        get bootTimes() {
          return { ...engine.bootTimes };
        },
        /** Sound: context state, decoded banks, plays per sound, music state and stem levels, ambience beds. */
        audio: () => engine.audioDirector.stats(),
        /** Where the story stands (null in free roam). */
        story: () => {
          const story = engine.story;
          if (!story) return null;
          const doc = engine.saveDoc;
          return {
            region: engine.sceneId,
            mission: story.missions.mission?.id ?? null,
            step: story.missions.step?.id ?? null,
            cutscene: story.cutscenes.active?.def.id ?? null,
            dialogue: story.dialogue.current?.id ?? null,
            loading: !!engine._regionLoading,
            flags: { ...doc.story.flags },
            journal: [...doc.story.journal],
            pages: [...doc.story.pages],
            cahaya: doc.progression.cahaya,
            completed: Object.keys(doc.missions.completed),
            checkpoint: doc.checkpoint,
            kelip: story.kelip?.visible ?? false,
          };
        },
        /** Tok Belang's state (null until a mission loads it). */
        tiger: () => {
          const tiger = engine.story?.tiger;
          if (!tiger) return null;
          const p = tiger.position;
          return { mode: tiger.mode, x: p.x, y: p.y, z: p.z, yaw: tiger.yaw, speed: tiger.speed };
        },
        /** The story's villagers: id → { mode, position, speed, ink, arrived }. */
        npcs: () => {
          const out = {};
          for (const [id, npc] of engine.story?.actors.npcs ?? []) {
            const p = npc.position;
            out[id] = {
              mode: npc.mode,
              x: p.x,
              y: p.y,
              z: p.z,
              speed: npc.speed,
              ink: npc.inkAmount.value,
              arrived: npc.arrived,
              eta: npc.eta,
            };
          }
          return out;
        },
        /** The race clock: { running, seconds, best }. */
        race: () => {
          const race = engine.story?.race;
          if (!race) return null;
          const course = engine.story.course.course;
          return {
            running: race.running,
            seconds: race.seconds,
            best: engine.saveDoc.missions.best,
            course: course
              ? {
                  id: engine.story.course.id,
                  next: course.next,
                  passed: course.passed,
                  missed: course.missed,
                }
              : null,
          };
        },
        /** The rope being swung on and the region's ropes (anchors, free ends, held). */
        ropes: () => {
          const ropes = engine.world?.ropes;
          const s = engine.traversal.swing;
          return {
            held: s.rope,
            grip: s.grip,
            hands: [s.hx, s.hy, s.hz],
            ropes: (ropes?.ropes ?? []).map((r) => ({
              anchor: [r.ax, r.ay, r.az],
              end: [r.ex, r.ey, r.ez],
              length: r.length,
              held: r.held,
            })),
          };
        },
        /** Current water level (the tide). */
        water: () => engine.world?.waterLevel ?? null,
        /** The player's model and held pose. */
        playerModel: () => ({ model: engine.playerModel, pose: engine._pose }),
        /** Starts a mission (at a step) as if the story had reached it. */
        mission: (id, step = null) => engine.story.start(id, step),
        /** The saved document as written to storage. */
        savedDoc: () => engine.saves.load().doc,
        /** The current encounter's enemies. */
        enemies: () =>
          engine.director.enemies.map((e) => ({
            id: e.id,
            archetype: e.archetype,
            state: e.state,
            vitality: e.vitality,
            x: e.position.x,
            y: e.position.y,
            z: e.position.z,
          })),
        /**
         * Loads manifest entries with the real AssetLoader (KTX2 + Meshopt on this renderer), summarises what came
         * back, then releases everything. Test hook only (`?test=1`).
         * @param {string[]} keys manifest keys, e.g. `kits/kampung_kit`
         */
        loadAssets: async (keys) => {
          // The engine's loader: a second KTX2Loader on one renderer makes three warn (and wastes workers).
          const loader = engine.assets;
          const manifest = data('generated/assets').assets;
          const entries = keys.map((key) => manifest[key]);
          const loaded = await loader.loadAll(entries);
          const summary = {};
          keys.forEach((key, index) => {
            const gltf = loaded.get(entries[index].url);
            const textures = new Set();
            let meshes = 0;
            let triangles = 0;
            gltf.scene.traverse((object) => {
              if (!object.isMesh) return;
              meshes++;
              const geometry = object.geometry;
              triangles += (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
              for (const material of [object.material].flat()) {
                for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
              }
            });
            summary[key] = {
              meshes,
              triangles: Math.round(triangles),
              textures: textures.size,
              compressed: [...textures].filter((t) => t.isCompressedTexture).length,
              clips: gltf.animations.length,
            };
          });
          for (const entry of entries) loader.release(entry.url);
          return summary;
        },
      }),
    });
  }
}
