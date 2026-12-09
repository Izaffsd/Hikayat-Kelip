import {
  AdditiveBlending,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
} from 'three/webgpu';
import { abs, float, mix, sin, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl';

/** The doorway between the arch's roots (kit `hk_portal`: 2.4 m wide, 3.4 m tall, centred 1.7 m up). */
const WIDTH = 2.2;
const HEIGHT = 3.2;
const CENTRE = 1.7;

/**
 * The shimmering doorways of linked Bunian arches (GDD: "step through shimmering arches"; D-083): a soft veil of
 * dew-silver and leaf-green light ripples between the roots of every arch that leads somewhere — bright once the way is
 * open (Embun opens it in 3.1), a faint glimmer before. One shared TSL material, one plane per arch; the light is a
 * few slow sines (no texture), additive, never written to depth.
 */
export class BunianDoorways {
  /**
   * @param {Array<{ x: number, y: number, z: number, yaw: number }>} arches feet and facing (radians)
   */
  constructor(arches) {
    this.group = new Group();
    this.group.name = 'bunian-doorways';
    this.time = uniform(0);
    this.open = uniform(0);
    const p = uv();
    // Soft at every edge, rounded at the top like the arch.
    const edgeX = smoothstep(0, 0.22, p.x).mul(smoothstep(1, 0.78, p.x));
    const top = smoothstep(1, 0.72, p.y.add(abs(p.x.sub(0.5)).mul(0.5)));
    const bottom = smoothstep(0, 0.08, p.y);
    const veil = edgeX.mul(top).mul(bottom);
    // Slow ripples rising through it, and threads of light drifting down.
    const t = this.time;
    const ripple = sin(
      p.y
        .mul(18)
        .sub(t.mul(1.6))
        .add(sin(p.x.mul(9).add(t.mul(0.7))).mul(1.4)),
    )
      .mul(0.5)
      .add(0.5);
    const threads = sin(p.x.mul(41).add(sin(p.y.mul(3).add(t.mul(0.4))).mul(2)))
      .mul(0.5)
      .add(0.5)
      .pow(8);
    const light = ripple.mul(0.55).add(threads.mul(0.6)).add(0.18);
    const colour = mix(vec3(0.45, 0.85, 0.55), vec3(0.85, 0.95, 0.92), ripple);
    const strength = mix(float(0.05), float(0.5), this.open);
    this.material = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    });
    this.material.colorNode = colour.mul(light);
    this.material.opacityNode = veil.mul(strength);
    this.material.fog = true;
    this._uvNudge = vec2(0, 0);
    this.geometry = new PlaneGeometry(WIDTH, HEIGHT);
    for (const a of arches) {
      const mesh = new Mesh(this.geometry, this.material);
      mesh.position.set(a.x, a.y + CENTRE, a.z);
      // The plane faces +z; the doorway faces along the arch's yaw.
      mesh.rotation.y = a.yaw;
      mesh.renderOrder = 2;
      mesh.frustumCulled = true;
      this.group.add(mesh);
    }
  }

  /**
   * @param {number} seconds real clock
   * @param {boolean} open whether the shortcuts work now
   * @param {number} dt
   */
  update(seconds, open, dt) {
    this.time.value = seconds;
    const target = open ? 1 : 0;
    this.open.value += (target - this.open.value) * Math.min(1, dt * 2);
  }

  dispose() {
    this.group.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
