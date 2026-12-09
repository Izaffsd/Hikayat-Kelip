import { Group, Mesh, Vector3 } from 'three/webgpu';
import { NpcActor } from '../ai/NpcActor.js';
import { TokBelang } from '../ai/TokBelang.js';
import { data } from '../core/Data.js';
import { EV } from '../core/events.js';
import { Tendrils } from '../render/Tendrils.js';

const DEG = Math.PI / 180;
/** How far a toppled prop leans (radians from upright): over on its side, the arms propping it up a little. */
const TOPPLED = 1.42;

/**
 * The story's cast in the current region (TECHNICAL §9): Tok Belang, the villagers (Adi, Mak Som), story props from
 * props/props_slice or the region's kits (a scarecrow the tiger knocks down) and Kelam's tendrils. Missions direct
 * them through host actions (`tiger`, `npc`, `prop`, `topple`, `tendrils`); models load on first use (a `load`
 * command starts the download without waiting), are compiled before they appear, and are released when the region
 * changes. When the tiger pounces at a chase stop, the prop standing there topples away from it and a wisp hiding in
 * it bursts into motes (2.3: he is chasing Kelam's wisps, not the scarecrows).
 */
export class StoryActors {
  /**
   * @param {object} options
   * @param {import('../core/Engine.js').Engine} options.engine
   * @param {(at: string|number[], offset?: number[]) => { x: number, y: number, z: number }} options.point
   *   resolves 'marker:x' / 'trigger:x' / [x, y, z]
   */
  constructor({ engine, point }) {
    this.engine = engine;
    this.point = point;
    /** @type {Map<string, Promise<any>>} character GLBs by manifest key */
    this._models = new Map();
    /** @type {Map<string, NpcActor>} */
    this.npcs = new Map();
    /** @type {Map<string, Promise<NpcActor>>} */
    this._npcLoads = new Map();
    /** @type {TokBelang|null} */
    this.tiger = null;
    this._tigerLoad = null;
    /**
     * Placed props by `name@at`: a pivot on the ground (it tips over about it) holding the prop.
     * @type {Map<string, Group>}
     */
    this.props = new Map();
    /** Props falling over: the pivot, seconds in, the fall's length. */
    this._topples = [];
    /** @type {Tendrils|null} */
    this.tendrils = null;
    this._generation = 0;
  }

  /**
   * Tok Belang: `load`, `chase` (path, end), `standoff` (at), `roar`, `hide`.
   * @param {string} command
   * @param {object} action
   */
  async tigerCommand(command, action) {
    if (command === 'load') {
      this._tigerActor();
      return;
    }
    const tiger = await this._tigerActor();
    if (command === 'chase') {
      const stops = (action.stops ?? []).map((at) => this.point(at.includes(':') ? at : `marker:${at}`));
      tiger.chase(this._path(action.path), action.end ? this._markerPose(action.end) : null, stops);
    } else if (command === 'run') tiger.run(this._path(action.path));
    else if (command === 'pounce') tiger.pounce(this.point(action.at));
    else if (command === 'standoff') {
      const pose = this._markerPose(action.at);
      tiger.standoff(pose.position, pose.yaw);
    } else if (command === 'roar') tiger.roar();
    else if (command === 'hide') tiger.hide();
    else throw new Error(`StoryActors: unknown tiger command "${command}"`);
  }

  /**
   * A villager: `{ "npc": "adi", "do": "place"|"run"|"flee"|"hold"|"face"|"ink"|"hide"|"load", … }`.
   * @param {string} id
   * @param {object} action
   */
  async npcCommand(id, action) {
    const command = action.do;
    if (command === 'load') {
      this._npc(id);
      return;
    }
    const npc = await this._npc(id);
    const tuning = data('tuning/npc');
    if (command === 'place') {
      const p = this.point(action.at, action.offset);
      const marker = typeof action.at === 'string' ? this._markerPoseOrNull(action.at) : null;
      const yaw = action.yaw !== undefined ? action.yaw * DEG : (marker?.yaw ?? npc.yaw);
      npc.place(p, yaw);
    } else if (command === 'run') {
      const pace = tuning.paces[action.pace ?? 'jog'];
      if (!pace) throw new Error(`StoryActors: unknown pace "${action.pace}"`);
      npc.run(this._path(action.path), pace);
    } else if (command === 'flee') npc.flee(this._path(action.path));
    else if (command === 'hold') npc.hold(action.state ?? null);
    else if (command === 'face') npc.face(action.on !== false);
    else if (command === 'ink') npc.setInk(action.to ?? 1, action.seconds ?? 0);
    else if (command === 'hide') npc.hide();
    else throw new Error(`StoryActors: unknown npc command "${command}"`);
  }

  /**
   * A villager if it is loaded (races ask whether the rival has arrived).
   * @param {string} id
   * @returns {NpcActor|null}
   */
  npc(id) {
    return this.npcs.get(id) ?? null;
  }

  /**
   * Sets a prop at a point, facing the marker's way: a node of props/props_slice, or else a piece of the region's
   * kits (sharing the kit's geometry and materials). Placing the same prop at the same point again does nothing, so
   * mission setups can repeat it.
   * @param {string} name e.g. 'hikayat_open', 'orang_orang_a'
   * @param {string} at 'marker:x'
   * @param {{ scale?: number }} [options]
   */
  prop(name, at, { scale = 1 } = {}) {
    const key = `${name}@${at}`;
    if (this.props.has(key)) return;
    const object = this._propObject(name);
    object.scale.setScalar(scale);
    const p = this.point(at);
    const pivot = new Group();
    pivot.name = `prop:${key}`;
    pivot.position.set(p.x, p.y, p.z);
    pivot.rotation.order = 'YXZ';
    pivot.rotation.y = this._markerPoseOrNull(at)?.yaw ?? 0;
    pivot.userData.at = at;
    pivot.add(object);
    this.engine.scene.add(pivot);
    this.props.set(key, pivot);
    this._registerPelita(name, pivot, object);
  }

  /**
   * A great light set as a story prop (the Pelita Air) joins the world's Pelitas with its own materials, lit or dark
   * as the story stands.
   */
  _registerPelita(name, pivot, object) {
    const source = this.engine.props?.scene.getObjectByName(name);
    const id = source?.userData.hk_pelita;
    const pelitas = this.engine.world?.pelitas;
    if (!id || !pelitas) return;
    const meshes = [];
    object.traverse((node) => {
      if (!node.isMesh) return;
      node.material = node.material.clone();
      meshes.push(node);
    });
    const [x, y, z] = String(source.userData.hk_light_offset ?? '0,0,1.5')
      .split(',')
      .map(Number);
    pivot.updateMatrixWorld(true);
    const position = new Vector3(x, z, -y).applyMatrix4(object.matrixWorld);
    pelitas.add(id, meshes, position);
    pelitas.setLit(id, this.engine.saveDoc.story.flags[`pelita_${id}`] === true);
  }

  /**
   * Tips over the prop standing at a point, falling toward `yaw` (radians; default: the marker's right), over
   * `seconds` (0: already down).
   * @param {string} at 'marker:x'
   * @param {{ seconds?: number, yaw?: number }} [options]
   */
  topple(at, { seconds = 0.7, yaw } = {}) {
    for (const pivot of this.props.values()) {
      if (pivot.userData.at !== at || pivot.userData.fallen) continue;
      pivot.userData.fallen = true;
      const facing = pivot.rotation.y;
      const fall = yaw ?? facing - Math.PI / 2;
      // Turn the pivot to the fall's direction and the prop inside back, so only the tip shows.
      pivot.rotation.y = fall;
      pivot.children[0].rotation.y += facing - fall;
      if (seconds <= 0) pivot.rotation.x = TOPPLED;
      else this._topples.push({ pivot, t: 0, seconds });
    }
  }

  /**
   * Kelam's tendrils: `{ "tendrils": "rise", "path": "tendrils_jetty", "seconds": 3 }`, `{ "tendrils": "sink" }`.
   * @param {string} command
   * @param {object} action
   */
  tendrilsCommand(command, action) {
    if (command === 'rise') {
      if (!this.tendrils) {
        this.tendrils = new Tendrils(this._path(action.path));
        this.engine.scene.add(this.tendrils.mesh);
      }
      this.tendrils.rise(action.seconds ?? 2.5);
      if ((action.seconds ?? 2.5) > 0)
        this.engine.bus.emit(EV.SOUND, { id: 'kelam_rise', gain: -2, priority: 3 });
    } else if (command === 'sink') this.tendrils?.sink(action.seconds ?? 2);
    else throw new Error(`StoryActors: unknown tendrils command "${command}"`);
  }

  /**
   * @param {number} dt seconds
   * @param {{ x: number, y: number, z: number }} feet the player
   */
  update(dt, feet) {
    for (let i = this._topples.length - 1; i >= 0; i--) {
      const fall = this._topples[i];
      fall.t += dt;
      const u = Math.min(1, fall.t / fall.seconds);
      // Slow to start, fast at the end (it falls), with a small bounce as it lands.
      const bounce =
        u >= 1 ? 0 : Math.max(0, Math.sin((u - 0.85) * Math.PI * 6.7)) * 0.06 * (u > 0.85 ? 1 : 0);
      fall.pivot.rotation.x = TOPPLED * Math.min(1, u * u) - bounce;
      if (u >= 1) this._topples.splice(i, 1);
    }
    const camera = this.engine.camera;
    this.tiger?.update(dt, feet, camera);
    for (const npc of this.npcs.values()) npc.update(dt, feet, camera);
    this.tendrils?.update(dt);
  }

  /** Drops everything that belonged to the previous region (props, actors, effects) and releases their models. */
  clearRegion() {
    this._generation++;
    for (const object of this.props.values()) object.removeFromParent();
    this.props.clear();
    this._topples.length = 0;
    this.tiger?.dispose();
    this.tiger = null;
    this._tigerLoad = null;
    for (const npc of this.npcs.values()) npc.dispose();
    this.npcs.clear();
    this._npcLoads.clear();
    this.tendrils?.dispose();
    this.tendrils = null;
    const manifest = data('generated/assets').assets;
    for (const key of this._models.keys()) this.engine.assets.release(manifest[key].url);
    this._models.clear();
  }

  dispose() {
    this.clearRegion();
  }

  /** A prop's meshes: a clone of a props_slice node, or a kit piece's parts (shared geometry and materials). */
  _propObject(name) {
    const source = this.engine.props?.scene.getObjectByName(name);
    let object;
    if (source) object = source.clone(true);
    else {
      const piece = this.engine.world?.pieces?.get(name);
      if (!piece) throw new Error(`StoryActors: no prop "${name}"`);
      object = new Group();
      for (const part of piece.parts) {
        const mesh = new Mesh(part.geometry, part.material);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(part.matrix);
        mesh.castShadow = true;
        object.add(mesh);
      }
    }
    object.name = name;
    object.traverse((node) => {
      if (node.isMesh) node.frustumCulled = false;
    });
    return object;
  }

  /**
   * The tiger reached a chase stop: the prop there falls away from him and the wisp hiding in it bursts.
   * @param {string} kind
   * @param {number} index
   * @param {{ x: number, y: number, z: number }} point
   */
  _tigerEvent(kind, index, point) {
    if (kind !== 'pounce' || !point) return;
    const tiger = this.tiger;
    const away = tiger ? Math.atan2(point.x - tiger.position.x, point.z - tiger.position.z) : undefined;
    for (const pivot of this.props.values()) {
      const p = pivot.position;
      if (Math.hypot(p.x - point.x, p.z - point.z) < 0.6) this.topple(pivot.userData.at, { yaw: away });
    }
    this.engine.motes.burst(point.x, point.y + 1.3, point.z);
    const bus = this.engine.bus;
    bus.emit(EV.SOUND, { id: 'wisp_dissolve', at: point, gain: -2, ref: 10, priority: 3 });
    bus.emit(EV.TIGER_POUNCE, { index });
  }

  /** A character GLB by manifest key, loaded once per region (one reference held until `clearRegion`). */
  _model(key) {
    let load = this._models.get(key);
    if (!load) {
      const entry = data('generated/assets').assets[key];
      if (!entry) throw new Error(`StoryActors: no asset "${key}"`);
      load = this.engine.assets.loadAll([entry]).then((loaded) => loaded.get(entry.url));
      this._models.set(key, load);
    }
    return load;
  }

  /** Builds an actor's root, compiles its shaders while hidden, and checks the region did not change meanwhile. */
  async _prepare(root, generation) {
    const visible = root.visible;
    root.visible = true;
    await this.engine.renderer.three.compileAsync(root, this.engine.camera, this.engine.scene);
    root.visible = visible;
    return generation === this._generation;
  }

  _tigerActor() {
    if (this._tigerLoad) return this._tigerLoad;
    const generation = this._generation;
    this._tigerLoad = this._model('characters/tokbelang').then(async (gltf) => {
      const tiger = new TokBelang({ gltf, parent: this.engine.scene, tuning: data('tuning/tiger') });
      tiger.onSound = (id, gain) =>
        this.engine.bus.emit(EV.SOUND, { id, at: tiger.position, gain, ref: 8, priority: 3 });
      tiger.onEvent = (kind, index, point) => this._tigerEvent(kind, index, point);
      if (!(await this._prepare(tiger.root, generation))) {
        tiger.dispose();
        return tiger;
      }
      this.tiger = tiger;
      return tiger;
    });
    return this._tigerLoad;
  }

  _npc(id) {
    let load = this._npcLoads.get(id);
    if (load) return load;
    const tuning = data('tuning/npc');
    const model = tuning.models[id];
    if (!model) throw new Error(`StoryActors: no villager "${id}"`);
    const generation = this._generation;
    load = this._model(`characters/${model}`).then(async (gltf) => {
      const npc = new NpcActor({
        id,
        gltf,
        clips: this.engine.clips,
        profile: data('animation/human'),
        parent: this.engine.scene,
        tuning,
        props: this.engine.props ?? null,
      });
      if (!(await this._prepare(npc.avatar.root, generation))) {
        npc.dispose();
        return npc;
      }
      this.npcs.set(id, npc);
      return npc;
    });
    this._npcLoads.set(id, load);
    return load;
  }

  _path(name) {
    const path = this.engine.world?.paths[name];
    if (!path) throw new Error(`StoryActors: no path "${name}"`);
    return path;
  }

  _markerPoseOrNull(at) {
    if (typeof at !== 'string' || !at.startsWith('marker:')) return null;
    const marker = this.engine.world?.markers[at.slice(7)];
    return marker ? { position: marker.p, yaw: marker.yaw } : null;
  }

  _markerPose(at) {
    const pose = this._markerPoseOrNull(at.includes(':') ? at : `marker:${at}`);
    if (!pose) throw new Error(`StoryActors: no marker "${at}"`);
    return pose;
  }
}
