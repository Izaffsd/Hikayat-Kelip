import { Euler, Quaternion } from 'three/webgpu';
import { GROUP, interactionGroups } from './PhysicsWorld.js';

/** Height of a kerbau's body axis above its feet, as a share of its radius (the capsule sits on the ground). */
const AXIS_HEIGHT = 1.08;

/**
 * Solid bodies for an encounter's buffalo herd (ai/Herd.js): one kinematic capsule per kerbau, lying along its
 * heading, that Bayu's character controller cannot walk through. A running kerbau's capsule is switched off (it
 * tramples instead). The capsules are in their own group (GROUP.BODY) that only the player meets: the camera,
 * the ledge probe and the ground rays ignore them, so Bayu never tries to climb a buffalo.
 * Synced once per fixed tick after the herd moves; built when a herd appears and removed when it goes.
 */
export class HerdColliders {
  /**
   * @param {import('./PhysicsWorld.js').PhysicsWorld} physics
   */
  constructor(physics) {
    this.physics = physics;
    /** @type {import('../ai/Herd.js').Herd|null} the herd the bodies belong to */
    this.herd = null;
    /** @type {Array<{ body: any, collider: any, enabled: boolean }>} */
    this.bodies = [];
    this._euler = new Euler(0, 0, 0, 'YXZ');
    this._quaternion = new Quaternion();
    this._translation = { x: 0, y: 0, z: 0 };
  }

  /**
   * Follows the herd (or builds/removes the bodies when it appears or goes).
   * @param {import('../ai/Herd.js').Herd|null} herd
   */
  sync(herd) {
    if (herd !== this.herd) {
      this._clear();
      this.herd = herd;
      if (herd) this._build(herd);
    }
    if (!herd) return;
    const y = herd.arena.y + herd.def.radius * AXIS_HEIGHT;
    for (let i = 0; i < this.bodies.length; i++) {
      const k = herd.kerbau[i];
      const entry = this.bodies[i];
      const enabled = k.state !== 'run';
      if (enabled !== entry.enabled) {
        entry.collider.setEnabled(enabled);
        entry.enabled = enabled;
      }
      const t = this._translation;
      t.x = k.x;
      t.y = y;
      t.z = k.z;
      entry.body.setNextKinematicTranslation(t);
      // The capsule's axis (local Y) turned onto the ground (+Z), then to the heading: (sin h, 0, cos h).
      this._quaternion.setFromEuler(this._euler.set(Math.PI / 2, k.heading, 0));
      entry.body.setNextKinematicRotation(this._quaternion);
    }
  }

  dispose() {
    this._clear();
    this.herd = null;
  }

  _build(herd) {
    const R = this.physics.R;
    const world = this.physics.world;
    const groups = interactionGroups(GROUP.BODY, GROUP.PLAYER);
    const y = herd.arena.y + herd.def.radius * AXIS_HEIGHT;
    for (const k of herd.kerbau) {
      this._quaternion.setFromEuler(this._euler.set(Math.PI / 2, k.heading, 0));
      const q = this._quaternion;
      const body = world.createRigidBody(
        R.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(k.x, y, k.z)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
      );
      const collider = world.createCollider(
        R.ColliderDesc.capsule(herd.def.length, herd.def.radius).setCollisionGroups(groups),
        body,
      );
      this.bodies.push({ body, collider, enabled: true });
    }
  }

  _clear() {
    for (const { body } of this.bodies) this.physics.world.removeRigidBody(body);
    this.bodies.length = 0;
  }
}
