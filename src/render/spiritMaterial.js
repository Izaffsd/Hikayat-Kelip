import {
  cameraPosition,
  dot,
  float,
  materialColor,
  max,
  mix,
  mx_fractal_noise_float,
  normalWorld,
  normalize,
  positionGeometry,
  positionWorld,
  pow,
  sin,
  smoothstep,
  time,
  vec3,
  vec4,
} from 'three/tsl';
import { toNodeMaterial } from './inkMaterial.js';

/**
 * A keeper of the Orang Bunian (Embun): the pale shimmer of a forest spirit, never a ghost (CULTURE.md: Bunian are
 * forest keepers, never demonic). Her colours are lifted a little toward the dew colour, a soft light
 * gathers at her silhouette and drifts slowly up her body (a living green in data/tuning/npc.json: a silver tint glowed ghost-pale at night), and sparse dew glints wink on her clothes. `shimmer`
 * (0..1, a uniform) sets how strongly it shows (a scene can fade it).
 * @param {import('three').Material} source
 * @param {{ value: number }} shimmer uniform shared by one character's materials
 * @param {{ tint?: number[], rim?: number, glints?: number }} [options] tint: the dew colour (linear rgb);
 *   rim: rim light strength; glints: dew glint strength
 * @returns {import('three/webgpu').MeshStandardNodeMaterial}
 */
export function spiritMaterial(source, shimmer, { tint = [0.72, 0.9, 0.82], rim = 0.55, glints = 0.6 } = {}) {
  const material = toNodeMaterial(source);
  const amount = /** @type {any} */ (shimmer);
  const dew = vec3(...tint);
  const base = materialColor;
  const luma = dot(base.rgb, vec3(0.299, 0.587, 0.114));
  // A little paler and cooler: toward the dew colour at the base colour's own brightness, lifted.
  const lifted = mix(base.rgb, dew.mul(luma.mul(0.8).add(0.12)), amount.mul(0.22));
  material.colorNode = vec4(lifted, base.a);
  const view = normalize(cameraPosition.sub(positionWorld));
  const fresnel = pow(float(1).sub(max(dot(normalWorld, view), 0)), 2.5);
  // Light that drifts up the body (bind pose: up is +Y), slow as breathing.
  const drift = sin(positionGeometry.y.mul(5.5).sub(time.mul(0.9)))
    .mul(0.3)
    .add(0.7);
  const glow = dew.mul(fresnel.mul(drift).mul(rim));
  const sparkle = smoothstep(
    0.72,
    0.8,
    mx_fractal_noise_float(positionGeometry.mul(14).add(vec3(0, time.mul(0.25), 0))),
  );
  material.emissiveNode = glow.add(dew.mul(sparkle.mul(glints))).mul(amount);
  return material;
}
