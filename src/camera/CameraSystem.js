import { Vector3 } from 'three';
import { wrapAngle } from '../player/Traversal.js';

/**
 * Camera "brain" (Cinemachine equivalent, TECHNICAL §7). This first slice provides the FollowOrbit
 * virtual camera: orbit by mouse/gamepad/touch look, smoothed pivot, sphere-cast collision against
 * the world (fast in, slow out, never inside geometry) and auto-recentering behind Bayu.
 * Further virtual cameras (lock-on, wall-run, glide, rails) and blending build on this class.
 */
export class CameraSystem {
  /**
   * @param {object} options
   * @param {import('three').PerspectiveCamera} options.camera
   * @param {import('../physics/PhysicsWorld.js').PhysicsWorld} options.physics
   * @param {import('../core/Input.js').Input} options.input
   * @param {import('../core/Settings.js').Settings} options.settings
   * @param {object} options.tuning data/tuning/camera.json
   */
  constructor({ camera, physics, input, settings, tuning }) {
    this.camera = camera;
    this.physics = physics;
    this.input = input;
    this.settings = settings;
    this.tuning = tuning;
    const follow = tuning.follow;
    this.yaw = Math.PI;
    this.pitch = follow.defaultPitch;
    this.distance = follow.distance;
    this.currentDistance = follow.distance;
    this.pivot = new Vector3();
    this._pivotReady = false;
    this._desiredPivot = new Vector3();
    this._dir = new Vector3();
    this._look = { mouseX: 0, mouseY: 0, touchX: 0, touchY: 0 };
    this._ball = new physics.R.Ball(follow.collisionRadius);
    this._idleLook = 0;
    /** @type {{ position: Vector3, target: Vector3 }|null} fixed shot replacing the follow camera */
    this.override = null;
    /** Blended mode adjustments (glide, wall-run, slide). */
    this._mode = { distanceScale: 1, fovAdd: 0, pitchAdd: 0, pivotAdd: 0 };
    /** Shake energy 0..1 (TECHNICAL §7: trauma-based; off with the shake setting or reduced motion). */
    this.trauma = 0;
    this._shakeTime = 0;
    this._reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    camera.fov = tuning.fov;
    camera.near = tuning.near;
    camera.far = tuning.far;
    camera.updateProjectionMatrix();
  }

  /**
   * Updates the camera once per rendered frame.
   * @param {number} dt real seconds
   * @param {Vector3} targetFeet interpolated player feet position
   * @param {number} targetFacing interpolated player facing yaw
   * @param {number} targetSpeed player horizontal speed (m/s)
   * @param {string} [mode='ground'] traversal state; glide, wallRun and slide adjust the framing
   */
  update(dt, targetFeet, targetFacing, targetSpeed, mode = 'ground') {
    if (this.override) {
      // Fixed shot (cutscenes, test screenshots).
      this.camera.position.copy(this.override.position);
      this.camera.lookAt(this.override.target);
      return;
    }
    const { follow, look } = this.tuning;
    const modeDef = this.tuning.modes?.[mode];
    this._blendMode(dt, modeDef);
    const sensitivity = this.settings.get('camera.sensitivity');
    const invert = this.settings.get('camera.invertY') ? -1 : 1;
    const l = this.input.consumeLook(this._look);
    const stick = this.input.lookStick;

    const yawInput =
      l.mouseX * look.mouseSensitivity + l.touchX * look.touchSensitivity + stick.x * look.gamepadSpeed * dt;
    const pitchInput =
      l.mouseY * look.mouseSensitivity + l.touchY * look.touchSensitivity + stick.y * look.gamepadSpeed * dt;
    this.yaw -= yawInput * sensitivity;
    this.pitch += pitchInput * sensitivity * invert;
    this.pitch = Math.min(follow.pitchMax, Math.max(follow.pitchMin, this.pitch));
    this.yaw = wrapAngle(this.yaw);

    // Auto-recenter behind the player after a moment without look input, while moving. Glides and wall-runs
    // recenter on their own (fast moves along a line), unless the player is looking around.
    const looking = Math.abs(yawInput) + Math.abs(pitchInput) > 1e-5;
    this._idleLook = looking ? 0 : this._idleLook + dt;
    const modeRecenter = modeDef?.recenter && this._idleLook > 0.4;
    if (
      (modeRecenter || (this._recenterEnabled() && this._idleLook > follow.recenterDelay)) &&
      targetSpeed > 0.5
    ) {
      const behind = wrapAngle(targetFacing + Math.PI);
      const delta = wrapAngle(behind - this.yaw);
      const speed = modeRecenter ? modeDef.recenterSpeed : follow.recenterSpeed;
      const step = speed * dt * Math.min(1, targetSpeed / 4);
      this.yaw = wrapAngle(this.yaw + Math.sign(delta) * Math.min(Math.abs(delta), step));
    }

    // Pivot follows the target with exponential smoothing (frame-rate independent).
    const m = this._mode;
    this._desiredPivot.set(targetFeet.x, targetFeet.y + follow.pivotHeight + m.pivotAdd, targetFeet.z);
    if (!this._pivotReady) {
      this.pivot.copy(this._desiredPivot);
      this._pivotReady = true;
    } else {
      const k = 1 - Math.exp(-follow.pivotLerp * dt);
      this.pivot.lerp(this._desiredPivot, k);
    }

    // Collision: sweep a sphere from the pivot toward the desired camera position.
    const pitch = Math.min(follow.pitchMax, this.pitch + m.pitchAdd);
    const cp = Math.cos(pitch);
    this._dir.set(Math.sin(this.yaw) * cp, Math.sin(pitch), Math.cos(this.yaw) * cp);
    const distance = this.distance * m.distanceScale;
    const hitDistance = this.physics.sphereCast(
      this._ball,
      this.pivot,
      this._dir,
      distance + follow.collisionMargin,
    );
    const allowed = Math.max(follow.minDistance, hitDistance - follow.collisionMargin);
    if (allowed < this.currentDistance) {
      // Snap in immediately so the camera is never inside geometry, even for one frame.
      this.currentDistance = allowed;
    } else {
      this.currentDistance = Math.min(allowed, this.currentDistance + follow.pushOutSpeed * dt);
    }

    this.camera.position.copy(this.pivot).addScaledVector(this._dir, this.currentDistance);
    this.camera.lookAt(this.pivot);
    this._shake(dt);
    const fov = this.tuning.fov + m.fovAdd;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Adds shake energy (hits, parries); it decays by itself.
   * @param {number} amount 0..1
   */
  addTrauma(amount) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Trauma² drives a small positional jitter and roll (smooth noise from sines, frame-rate independent). */
  _shake(dt) {
    if (this.trauma <= 0) return;
    const s = this.tuning.shake;
    this._shakeTime += dt;
    const reduced = this._reducedMotion || this.settings.get('accessibility.reducedMotion') === true;
    if (this.settings.get('camera.shake') !== false && !reduced) {
      const k = this.trauma * this.trauma;
      const t = this._shakeTime * s.frequency;
      const n = (a, b) => Math.sin(t * a + b) * 0.6 + Math.sin(t * a * 2.3 + b * 1.7) * 0.4;
      this.camera.position.x += n(1, 0.3) * s.maxOffset * k;
      this.camera.position.y += n(1.13, 2.1) * s.maxOffset * k;
      this.camera.position.z += n(0.91, 4.2) * s.maxOffset * k;
      this.camera.rotateZ(n(0.77, 1.1) * ((s.maxRollDeg * Math.PI) / 180) * k);
    }
    this.trauma = Math.max(0, this.trauma - s.decay * dt);
  }

  /**
   * Eases the framing adjustments toward the current mode's (or back to none).
   * @param {number} dt
   * @param {object|undefined} def
   */
  _blendMode(dt, def) {
    const m = this._mode;
    const k = 1 - Math.exp(-(this.tuning.modes?.blend ?? 4) * dt);
    m.distanceScale += ((def?.distanceScale ?? 1) - m.distanceScale) * k;
    m.fovAdd += ((def?.fovAdd ?? 0) - m.fovAdd) * k;
    m.pitchAdd += ((def?.pitchAdd ?? 0) - m.pitchAdd) * k;
    m.pivotAdd += ((def?.pivotAdd ?? 0) - m.pivotAdd) * k;
  }

  /**
   * Snaps behind the player (spawn, respawn, cutscene exit).
   * @param {number} facing
   */
  snapBehind(facing) {
    this.yaw = wrapAngle(facing + Math.PI);
    this.pitch = this.tuning.follow.defaultPitch;
    this._pivotReady = false;
    this.currentDistance = this.distance;
  }

  /**
   * The player was carried somewhere at once (a Bunian shortcut): the camera turns with them and its pivot snaps
   * there instead of sweeping across the world.
   * @param {number} turn radians about Y
   */
  carry(turn) {
    this.yaw = wrapAngle(this.yaw + turn);
    this._pivotReady = false;
  }

  /**
   * Turns the follow camera to look past the player toward a point (a cutscene's `exitLook`: where the action went).
   * @param {{ x: number, z: number }} target
   * @param {{ x: number, z: number }} [from] where the player stands (default: the camera's pivot)
   */
  lookToward(target, from = this.pivot) {
    const dx = target.x - from.x;
    const dz = target.z - from.z;
    if (Math.hypot(dx, dz) < 0.5) return;
    // The camera sits opposite the target, so the player is between them.
    this.yaw = wrapAngle(Math.atan2(-dx, -dz));
    this.pitch = this.tuning.follow.defaultPitch;
  }

  /** Whether auto-recentering is on ('auto' = on for touch, where the GDD asks for auto-follow). */
  _recenterEnabled() {
    const setting = this.settings.get('camera.autoCamera');
    if (setting === 'auto') return this.input.device !== 'keyboard';
    return setting === true;
  }
}
