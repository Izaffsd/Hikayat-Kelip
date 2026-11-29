import { EV } from '../core/events.js';
import { inputLabel } from './inputLabel.js';

/** Seconds the page stays when the buah is not tried (it leaves as soon as it is). */
const PAGE_SECONDS = 14;
/** Seconds it stays after the first try, so the success reads. */
const AFTER_USE_SECONDS = 1.2;

/**
 * Input tokens on a buah's page (data/combat/buah.json `input`): an action shown with its key, button or touch
 * control, or a moment (a perfect langkah or tangkis) shown with the action's control and a word.
 */
const TOKENS = {
  strike: { action: 'strike' },
  heavy: { action: 'heavy' },
  langkah: { action: 'langkah' },
  kelip: { action: 'kelip' },
  glide: { action: 'jump', word: 'buah.input.glide' },
  perfectLangkah: { action: 'langkah', word: 'buah.input.perfect' },
  perfectTangkis: { action: 'tangkis', word: 'buah.input.perfect' },
};

/**
 * A page of Tok Wan's hikayat when Bayu learns a buah (GDD: each buah comes from a page): the buah's name, Tok Wan's
 * note and the inputs, at the left under the vitals. It never stops play: it stays until the buah is first used
 * (or a while), announced politely to screen readers. The journal lists every buah learned.
 */
export class BuahPage {
  /**
   * @param {object} options
   * @param {HTMLElement} options.root
   * @param {import('../core/EventBus.js').EventBus} options.bus
   * @param {import('../core/I18n.js').I18n} options.i18n
   * @param {import('../core/Input.js').Input} options.input
   * @param {object} options.buah data/combat/buah.json
   */
  constructor({ root, bus, i18n, input, buah }) {
    Object.assign(this, { i18n, input, buah });
    this.element = document.createElement('section');
    this.element.className = 'hk-buah-page';
    this.element.setAttribute('role', 'status');
    this.element.setAttribute('aria-live', 'polite');
    this.element.innerHTML = `<p class="hk-buah-page__kicker"></p><h2 class="hk-buah-page__title"></h2><p class="hk-buah-page__note"></p><p class="hk-buah-page__inputs"></p>`;
    root.appendChild(this.element);
    this._kicker = this.element.querySelector('.hk-buah-page__kicker');
    this._title = this.element.querySelector('.hk-buah-page__title');
    this._note = this.element.querySelector('.hk-buah-page__note');
    this._inputs = this.element.querySelector('.hk-buah-page__inputs');
    /** The buah on the page, or null. */
    this.id = null;
    this._left = 0;
    this._device = null;
    this._off = [
      bus.on(EV.BUAH_LEARNED, ({ id }) => this.show(id)),
      bus.on(EV.BUAH_USED, ({ id }) => {
        if (id === this.id) this._left = Math.min(this._left, AFTER_USE_SECONDS);
      }),
      bus.on(EV.LANGUAGE_CHANGED, () => this.id && this._fill()),
    ];
  }

  /**
   * Opens the page for a buah.
   * @param {string} id
   */
  show(id) {
    if (!this.buah.buah[id]) return;
    this.id = id;
    this._fill();
    this.element.classList.add('is-visible');
    this._left = PAGE_SECONDS;
  }

  /**
   * @param {number} dt real seconds
   */
  update(dt) {
    if (!this.id) return;
    // The controls follow the device in use (keyboard ↔ gamepad ↔ touch).
    if (this.input.device !== this._device) this._fill();
    this._left -= Math.min(dt, 0.1);
    if (this._left <= 0) {
      this.element.classList.remove('is-visible');
      this.id = null;
    }
  }

  dispose() {
    for (const off of this._off) off();
    this.element.remove();
  }

  _fill() {
    const t = (key) => this.i18n.t(key);
    const def = this.buah.buah[this.id];
    this._device = this.input.device;
    this._kicker.textContent = t('buah.kicker');
    this._title.textContent = t(`buah.${this.id}.name`);
    this._note.textContent = t(`buah.${this.id}.note`);
    this._inputs.replaceChildren();
    def.input.forEach((token, i) => {
      if (i > 0) {
        const then = document.createElement('span');
        then.className = 'hk-buah-page__then';
        then.setAttribute('aria-hidden', 'true');
        then.textContent = '›';
        this._inputs.append(then);
      }
      const spec = TOKENS[token];
      const step = document.createElement('span');
      step.className = 'hk-buah-page__step';
      const key = document.createElement('kbd');
      key.textContent = inputLabel(this.input, this.i18n, spec.action);
      step.append(key);
      if (spec.word) step.append(` ${t(spec.word)}`);
      this._inputs.append(step);
    });
  }
}
