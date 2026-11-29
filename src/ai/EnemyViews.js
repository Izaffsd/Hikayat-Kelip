import {
  BufferAttribute,
  ConeGeometry,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { uniform } from 'three/tsl';
import { EV } from '../core/events.js';
import { Avatar } from '../player/Avatar.js';
import { inkMaterial, wispMaterial } from '../render/inkMaterial.js';
import { KerbauActor } from './KerbauActor.js';

const UP = new Vector3(0, 1, 0);
const DEG = Math.PI / 180;

/** Character model per human archetype. */
const MODELS = { brawler: 'villager_man', hunter: 'villager_hunter', adi: 'adi' };

/**
 * Makes a one-component attribute float32 (once per shared geometry). Meshopt quantizes custom attributes such as
 * `_sway` to normalized 8/16-bit, and WebGPU has no one-component 8-bit vertex format.
 * @param {import('three').BufferGeometry} geometry
 * @param {string} name
 */
function floatAttribute(geometry, name) {
  const attribute = geometry.attributes[name];
  if (attribute.array instanceof Float32Array && !attribute.isInterleavedBufferAttribute) return;
  const values = new Float32Array(attribute.count);
  for (let i = 0; i < attribute.count; i++) values[i] = attribute.getX(i);
  geometry.setAttribute(name, new BufferAttribute(values, 1));
}

/**
 * What enemies look like (TECHNICAL §6, §8): shadow wisps hover, rise on their tell, jolt when hit and dissolve into
 * motes that become fireflies; cursed villagers and Cursed Adi are villager/Adi avatars under Kelam's ink, wind up
 * their swipe in time with the telegraph (with an amber flash), flinch, stagger, kneel with an arm held straight in
 * Bayu's kuncian while the ink starts to drain, and when freed the ink drains away before they nod their thanks and
 * walk off (straight to their feet after a kuncian). Hunters carry a blunted spear, throw it (or a net) on the beat
 * of their tell; thrown weapons fly turned along their path and lie where they land; a net that catches Bayu hangs
 * over him until he is free. Driven by the director's events and enemy state; interpolated between ticks like the
 * player.
 */
export class EnemyViews {
  /**
   * @param {object} options
   * @param {import('three').Scene} options.scene
   * @param {import('../core/EventBus.js').EventBus} options.bus
   * @param {import('./EnemyDirector.js').EnemyDirector} options.director
   * @param {Record<string, { scene: import('three').Object3D }>} options.models wisp, villager_man, adi GLBs
   * @param {Map<string, import('three').AnimationClip>} options.clips
   * @param {object} options.profile data/animation/cursed.json
   * @param {import('../render/MoteBurst.js').MoteBurst} options.motes
   * @param {() => ({ scene: import('three').Object3D }|null)} [options.props] props/props_slice (spear, net)
   * @param {{ bone: string, position: number[], rotationDeg: number[] }} [options.grip] how a hand holds a pole
   * @param {Record<string, object>} [options.profiles] other animation profiles by name (an archetype's `profile`)
   * @param {object} [options.kerbau] data/tuning/kerbau.json (the herd)
   */
  constructor({
    scene,
    bus,
    director,
    models,
    clips,
    profile,
    motes,
    props = () => null,
    grip = null,
    profiles = {},
    kerbau = null,
  }) {
    Object.assign(this, { scene, bus, director, models, clips, profile, motes, props, grip, profiles });
    this.kerbauTuning = kerbau;
    /** @type {KerbauActor[]} the encounter's herd, by kerbau id */
    this.herd = [];
    /** Ink claws (one geometry and material for every clawed hand). */
    this._clawGeometry = null;
    this._clawMaterial = null;
    /** @type {Map<number, import('three').Object3D>} thrown weapons by projectile id */
    this.thrown = new Map();
    /** The net over Bayu while it holds him. */
    this._snareNet = null;
    this._snareOn = false;
    this._snareDrop = 0;
    this._q = new Quaternion();
    this._dir = new Vector3();
    /** @type {Map<number, any>} */
    this.views = new Map();
    /** Freed villagers walking away after their enemy is gone. */
    this.leaving = [];
    this._off = [
      bus.on(EV.ENEMY_SPAWNED, ({ id, archetype }) => this._create(id, archetype)),
      bus.on(EV.ENEMY_TELEGRAPH, ({ id, kind, seconds }) => this._telegraph(id, kind, seconds)),
      bus.on(EV.ENEMY_HIT, ({ id }) => this._hit(id)),
      bus.on(EV.ENEMY_STAGGERED, ({ id }) => this._stagger(id)),
      bus.on(EV.ENEMY_DEFEATED, ({ id, how }) => this._defeated(id, how)),
      bus.on(EV.KUNCIAN, ({ id, stage }) => stage === 'lock' && this._locked(id)),
      bus.on(EV.PROJECTILE, (event) => this._projectile(event)),
      bus.on(EV.PLAYER_SNARED, ({ snared }) => this._snared(snared)),
      bus.on(EV.ENEMY_REMOVED, ({ id }) => this._removed(id)),
      bus.on(EV.HERD, ({ stage }) =>
        stage === 'spawn' ? this._spawnHerd() : stage === 'gone' && this._clearHerd(),
      ),
    ];
  }

  /**
   * Per rendered frame.
   * @param {number} dt animation seconds (scaled with game time)
   * @param {number} alpha tick interpolation
   * @param {import('three').Camera} camera
   * @param {number} now real seconds (bob, pulses)
   * @param {{ x: number, y: number, z: number }} [player] Bayu's feet (the net over him)
   */
  update(dt, alpha, camera, now, player = null) {
    this._updateThrown(dt, alpha, now);
    this._updateSnare(dt, player);
    const herd = this.director.herd;
    if (herd) {
      for (let i = 0; i < this.herd.length; i++)
        this.herd[i].update(dt, herd.kerbau[i], alpha, herd.arena.y, camera);
    }
    for (const [id, view] of this.views) {
      const e = view.enemy;
      const x = e.prev.x + (e.position.x - e.prev.x) * alpha;
      const y = e.prev.y + (e.position.y - e.prev.y) * alpha;
      const z = e.prev.z + (e.position.z - e.prev.z) * alpha;
      const facing = e.interpolatedFacing(alpha);
      const telling = e.state === 'windup' || e.state === 'dashWindup';
      if (view.kind === 'wisp') {
        view.flash = Math.max(0, view.flash - dt * 6);
        const rise = telling ? Math.min(1, e.stateTime / 0.3) * 0.35 : 0;
        const bob = Math.sin(now * 3 + id) * 0.08;
        view.group.position.set(x, y + bob + rise, z);
        view.group.rotation.y = facing;
        const pulse = telling ? 1 + Math.sin(now * 18) * 0.06 + 0.1 : 1;
        const squash = 1 - view.flash * 0.3;
        const stretch = e.state === 'attack' ? 1.25 : 1;
        view.root.scale.set(pulse * squash, pulse * squash, pulse * stretch);
        if (e.state === 'defeated') view.fade.value = Math.max(0, 1 - e.stateTime / e.def.dissolveSeconds);
      } else {
        const avatar = view.avatar;
        avatar.root.position.set(x, y, z);
        avatar.root.rotation.y = facing;
        const speed = Math.hypot(e.position.x - e.prev.x, e.position.z - e.prev.z) * 60;
        avatar.animator.setSpeed(e.state === 'defeated' ? 0 : speed);
        view.tell.value = telling ? 0.55 + Math.sin(now * 16) * 0.45 : Math.max(0, view.tell.value - dt * 5);
        const held = avatar.animator.state === 'stagger' || avatar.animator.state === 'locked';
        if (held && e.state !== 'stagger' && e.state !== 'locked' && e.state !== 'defeated') {
          avatar.animator.setState('ground');
        }
        // A pouncer: the leap pose from take-off to landing; a boss's roar as it enters a phase.
        const leaping = e.airborne;
        if (leaping && !view.leaping && this.clips.get('jadian_leap')) {
          const dash = e._phase().dash;
          avatar.animator.playAction('jadian_leap', {
            duration: e.dashTotal / dash.speed,
            fadeIn: 0.08,
            fadeOut: 0.12,
          });
        }
        view.leaping = leaping;
        const roaring = e.state === 'roar';
        if (roaring && !view.roaring && this.clips.get('jadian_roar')) {
          avatar.animator.playAction('jadian_roar', {
            duration: e.def.roarSeconds,
            fadeIn: 0.15,
            fadeOut: 0.25,
          });
        }
        view.roaring = roaring;
        // In the lock the ink begins to give way; freeing finishes it.
        if (e.state === 'locked') view.ink.value = Math.max(0.45, view.ink.value - dt * 0.6);
        if (e.state === 'defeated') this._freeing(view, e);
        // The spear leaves his hand with the throw and is back (another from his bundle) once he recovers.
        if (view.spear)
          view.spear.visible = !(e.state === 'throw' && e.throwKind === 'spear') && e.state !== 'defeated';
        avatar.update(dt, camera, e.arena.y);
      }
    }
    for (let i = this.leaving.length - 1; i >= 0; i--) {
      const view = this.leaving[i];
      view.leave += dt;
      const avatar = view.avatar;
      avatar.root.position.x += Math.sin(avatar.root.rotation.y) * 1.3 * dt;
      avatar.root.position.z += Math.cos(avatar.root.rotation.y) * 1.3 * dt;
      avatar.update(dt, camera, avatar.root.position.y);
      if (view.leave > 3.5) {
        avatar.dispose();
        this.leaving.splice(i, 1);
      }
    }
  }

  /** Removes every view (encounter restart, region change). */
  clear() {
    this._clearHerd();
    for (const id of [...this.views.keys()]) this._dispose(this.views.get(id));
    this.views.clear();
    for (const object of this.thrown.values()) object.removeFromParent();
    this.thrown.clear();
    this._snareNet?.removeFromParent();
    this._snareNet = null;
    for (const view of this.leaving) view.avatar.dispose();
    this.leaving.length = 0;
  }

  dispose() {
    this.clear();
    for (const off of this._off) off();
  }

  _enemy(id) {
    return this.director.enemies.find((enemy) => enemy.id === id);
  }

  _create(id, archetype) {
    const enemy = this._enemy(id);
    if (!enemy) return;
    if (enemy.kind === 'wisp') {
      const root = this.models.wisp.scene.clone(true);
      const fade = uniform(1);
      root.traverse((object) => {
        if (!object.isMesh) return;
        const sway = Object.keys(object.geometry.attributes).find((key) =>
          key.toLowerCase().includes('sway'),
        );
        if (sway) floatAttribute(object.geometry, sway);
        object.material = sway ? wispMaterial(object.material, fade, sway) : object.material;
        object.frustumCulled = false;
      });
      const group = new Group();
      group.name = `wisp:${id}`;
      group.add(root);
      this.scene.add(group);
      this.views.set(id, { kind: 'wisp', enemy, group, root, fade, flash: 0 });
      return;
    }
    const def = enemy.def;
    const model = this.models[def.model ?? MODELS[archetype] ?? 'villager_man'];
    const profile = this.profiles[def.profile] ?? this.profile;
    const avatar = new Avatar({ gltf: model, clips: this.clips, profile, name: `enemy:${id}` });
    const ink = uniform(1);
    const tell = uniform(0);
    for (const mesh of [...avatar.mainMeshes, ...avatar.lodMeshes])
      mesh.material = inkMaterial(mesh.material, ink, tell, { stripes: !!def.stripes });
    avatar.addTo(this.scene);
    const view = { kind: 'human', enemy, avatar, ink, tell, freedStage: 0, spear: null, claws: null };
    // Kelam's tiger curse grows ink claws from the fingers.
    if (def.stripes) {
      view.claws = [this._claws(), this._claws()];
      avatar.attach(view.claws[0], 'hand_l');
      avatar.attach(view.claws[1], 'hand_r');
    }
    if (enemy.ranged && this.grip) {
      // Hunters carry a spear in the right hand, held like the tongkat.
      const spear = this._prop('lembing');
      if (spear) {
        spear.position.fromArray(this.grip.position);
        spear.rotation.set(
          this.grip.rotationDeg[0] * DEG,
          this.grip.rotationDeg[1] * DEG,
          this.grip.rotationDeg[2] * DEG,
        );
        avatar.attach(spear, this.grip.bone);
        view.spear = spear;
      }
    }
    this.views.set(id, view);
  }

  /** Four curved ink claws past the fingertips (a hand bone's +Y runs along the fingers). */
  _claws() {
    if (!this._clawGeometry) {
      this._clawGeometry = new ConeGeometry(0.016, 0.13, 5).translate(0, 0.065, 0);
      this._clawMaterial = new MeshStandardNodeMaterial({
        color: 0x08060c,
        roughness: 0.3,
        emissive: 0x2a1048,
        emissiveIntensity: 0.6,
      });
    }
    const group = new Group();
    for (let i = 0; i < 4; i++) {
      const claw = new Mesh(this._clawGeometry, this._clawMaterial);
      claw.position.set(-0.03 + i * 0.02, 0.14, 0.015);
      claw.rotation.x = 0.5;
      claw.frustumCulled = false;
      group.add(claw);
    }
    return group;
  }

  /** The encounter's herd appears (one actor per kerbau). */
  _spawnHerd() {
    this._clearHerd();
    const herd = this.director.herd;
    const model = this.models.kerbau;
    if (!herd || !model || !this.kerbauTuning) return;
    herd.kerbau.forEach((k, i) =>
      this.herd.push(
        new KerbauActor({ gltf: model, parent: this.scene, tuning: this.kerbauTuning, seed: i + 1 }),
      ),
    );
  }

  _clearHerd() {
    for (const actor of this.herd) actor.dispose();
    this.herd.length = 0;
  }

  /** A clone of a props_slice piece by its hk_prop name, or null. */
  _prop(name) {
    const source = this.props()?.scene.children.find((node) => node.userData.hk_prop === name);
    if (!source) return null;
    const object = source.clone(true);
    object.traverse((node) => {
      if (node.isMesh) node.frustumCulled = false;
    });
    return object;
  }

  _projectile({ id, kind, stage }) {
    if (stage === 'thrown') {
      const object = this._prop(kind === 'spear' ? 'lembing' : 'jala');
      if (!object) return;
      object.visible = false; // placed on the next frame
      this.scene.add(object);
      this.thrown.set(id, object);
      return;
    }
    if (stage === 'landed') return;
    // Gone, hit, blocked or deflected: it leaves the scene.
    this.thrown.get(id)?.removeFromParent();
    this.thrown.delete(id);
  }

  _updateThrown(dt, alpha, now) {
    for (const p of this.director.projectiles) {
      const object = this.thrown.get(p.id);
      if (!object) continue;
      object.visible = true;
      object.position.set(
        p.px + (p.x - p.px) * alpha,
        p.py + (p.y - p.py) * alpha,
        p.pz + (p.z - p.pz) * alpha,
      );
      if (p.kind === 'spear') {
        // Turned along its path in flight; where it lands, it lies as it fell.
        if (p.landed > 0) continue;
        const dir = this._dir.set(p.vx, p.vy, p.vz).normalize();
        object.quaternion.copy(this._q.setFromUnitVectors(UP, dir));
      } else {
        // The net spins and opens as it flies; once down it lies flat and settles.
        const open = p.landed > 0 ? 1 : Math.min(1, 0.35 + (p.def.life - p.life) * 1.4);
        object.scale.setScalar(open);
        if (p.landed <= 0) object.rotation.set(0, now * 6, 0);
        else object.position.y += 0.25;
      }
    }
  }

  _snared(snared) {
    this._snareOn = snared;
    if (snared) {
      this._snareDrop = 0;
      if (!this._snareNet) {
        this._snareNet = this._prop('jala');
        if (this._snareNet) this.scene.add(this._snareNet);
      }
    }
  }

  _updateSnare(dt, player) {
    const net = this._snareNet;
    if (!net || !player) return;
    // Draped over Bayu's head and shoulders; when he is free it slips down off him and is gone.
    if (!this._snareOn) this._snareDrop = Math.min(1, this._snareDrop + dt * 2.5);
    net.position.set(player.x, player.y + 1.95 - this._snareDrop * 1.7, player.z);
    net.scale.set(0.75, 1.3, 0.75);
    if (this._snareDrop >= 1) {
      net.removeFromParent();
      this._snareNet = null;
    }
  }

  _telegraph(id, kind, seconds) {
    const view = this.views.get(id);
    if (!view || view.kind !== 'human') return;
    const enemy = view.enemy;
    if (kind === 'throw') {
      // The overhand throw: its release (about 60 % in) lands on the end of the tell.
      const clip = this.clips.get('throw');
      if (clip) {
        view.avatar.animator.playAction('throw', {
          duration: seconds + enemy.ranged.followThrough,
          timeScale: (clip.duration * 0.6) / seconds,
          fadeIn: 0.12,
        });
      }
      return;
    }
    if (kind === 'dash') {
      const dash = enemy._phase().dash;
      // A pounce coils in the crouch (the leap pose plays from take-off).
      if (dash.leap) return;
      const total = seconds + dash.distance / dash.speed;
      const clip = this.clips.get('shield_dash_rm');
      if (clip)
        view.avatar.animator.playAction('shield_dash_rm', {
          duration: total,
          timeScale: clip.duration / total,
        });
      return;
    }
    const clip = this.clips.get('cursed_swipe');
    if (!clip) return;
    // The swipe's strike sits about halfway through the clip: stretch its first half over the wind-up.
    view.avatar.animator.playAction('cursed_swipe', {
      duration: seconds + enemy.attackDef.active + 0.3,
      timeScale: (clip.duration * 0.5) / seconds,
      fadeIn: 0.12,
    });
  }

  _hit(id) {
    const view = this.views.get(id);
    if (!view) return;
    if (view.kind === 'wisp') {
      view.flash = 1;
      return;
    }
    if (view.enemy.state === 'hit') {
      view.avatar.animator.playAction('hit_chest', {
        duration: view.enemy.def.hitStunSeconds + 0.1,
        fadeIn: 0.04,
      });
    }
  }

  _stagger(id) {
    const view = this.views.get(id);
    if (!view || view.kind !== 'human') return;
    view.avatar.animator.stopAction(0.08);
    view.avatar.animator.setState('stagger', true);
  }

  _locked(id) {
    const view = this.views.get(id);
    if (!view || view.kind !== 'human') return;
    view.avatar.animator.stopAction(0.08);
    view.avatar.animator.setState('locked', true);
  }

  _defeated(id, how) {
    const view = this.views.get(id);
    if (!view) return;
    if (view.kind === 'wisp') {
      const p = view.group.position;
      this.motes.burst(p.x, p.y + 0.2, p.z);
      return;
    }
    view.avatar.animator.stopAction(0.1);
    if (how === 'kuncian') {
      // Released from the lock: up off the knee, already free.
      view.avatar.animator.setState('freed');
      view.freedStage = 2;
      return;
    }
    view.avatar.animator.setState('stagger', true);
    view.freedStage = 1;
  }

  /** The freed beat: the ink drains while he stands dazed, then a nod of thanks. */
  _freeing(view, enemy) {
    const t = enemy.stateTime;
    view.ink.value = Math.max(0, 1 - t / 1.4);
    if (view.freedStage === 1 && t > 0.6) {
      view.avatar.animator.setState('freed');
      view.freedStage = 2;
    } else if (view.freedStage === 2 && t > 1.6) {
      view.avatar.animator.setState('thanks');
      view.freedStage = 3;
    }
  }

  _removed(id) {
    const view = this.views.get(id);
    if (!view) return;
    this.views.delete(id);
    if (view.kind === 'human' && view.freedStage > 0) {
      // Walks away from the fight (GDD: freed villagers flee or thank Bayu).
      view.avatar.animator.setState('flee');
      view.leave = 0;
      this.leaving.push(view);
      return;
    }
    this._dispose(view);
  }

  _dispose(view) {
    if (view.kind === 'wisp') {
      view.group.removeFromParent();
      view.root.traverse((object) => object.isMesh && object.material.dispose());
    } else {
      view.avatar.dispose();
    }
  }
}
