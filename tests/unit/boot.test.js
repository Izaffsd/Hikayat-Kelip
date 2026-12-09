import { describe, expect, it } from 'vitest';
import { data } from '../../src/core/Data.js';
import { SAVE_KEY } from '../../src/core/SaveManager.js';

const BOOT = data('boot');
const MANIFEST = data('generated/assets').assets;

describe('early downloads (data/boot.json)', () => {
  it('names built assets and both player models', () => {
    for (const key of BOOT.assets) expect(MANIFEST[key], key).toBeDefined();
    for (const avatar of [BOOT.avatar, BOOT.prologueAvatar])
      expect(MANIFEST[`characters/${avatar}`], avatar).toBeDefined();
  });

  it('reads the same save key as the SaveManager', () => {
    expect(BOOT.saveKey).toBe(SAVE_KEY);
  });

  it('the kits it fetches are the ones both slice regions use', async () => {
    const { loadData } = await import('../../src/core/Data.js');
    for (const region of ['prologue', 'kampung']) {
      const { kits } = await loadData(`regions/${region}`);
      for (const kit of kits) expect(BOOT.assets, `${region}: ${kit}`).toContain(kit);
    }
  });
});

describe('render backend choice (D-082)', () => {
  it('sends Safari 26.0–26.3 to WebGL2 (WebKit 301627, 302711), keeps WebGPU from 26.4 and elsewhere', async () => {
    const { webgpuBuggySafari } = await import('../../src/render/Renderer.js');
    const iphone = (v) =>
      `Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Mobile/15E148 Safari/604.1`;
    expect(webgpuBuggySafari(iphone('26.0'))).toBe(true);
    expect(webgpuBuggySafari(iphone('26.3'))).toBe(true);
    expect(webgpuBuggySafari(iphone('26.4'))).toBe(false);
    expect(webgpuBuggySafari(iphone('27.0'))).toBe(false);
    const mac =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15';
    expect(webgpuBuggySafari(mac)).toBe(true);
    const chrome =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
    expect(webgpuBuggySafari(chrome)).toBe(false);
    const android =
      'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36';
    expect(webgpuBuggySafari(android)).toBe(false);
  });
});
