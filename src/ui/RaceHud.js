import { EV } from '../core/events.js';
import { formatRaceTime } from '../competitive/RaceTimer.js';

/** Seconds the result stays on screen. */
const RESULT_SECONDS = 4;
/** Seconds a missed hoop's penalty stays on screen. */
const PENALTY_SECONDS = 1.4;

/**
 * The race clock at the top centre while a race runs (GDD 3:30: "a visible timer"), then the result — won or lost
 * against the rival, the time and the best time — fading after a few seconds. Through a course of hoops (2.1) a
 * counter sits under the clock and a missed hoop flashes its penalty. Text is the device-independent information;
 * the clock is announced to screen readers only at the result, the hoops as they are passed.
 */
export class RaceHud {
  /**
   * @param {object} options
   * @param {HTMLElement} options.root
   * @param {import('../core/EventBus.js').EventBus} options.bus
   * @param {import('../core/I18n.js').I18n} options.i18n
   * @param {import('../competitive/RaceTimer.js').RaceTimer} options.timer
   */
  constructor({ root, bus, i18n, timer }) {
    Object.assign(this, { i18n, timer });
    this.element = document.createElement('div');
    this.element.className = 'hk-race';
    this.element.innerHTML = `
      <p class="hk-race__clock" aria-hidden="true"></p>
      <p class="hk-race__hoops" aria-live="polite"></p>
      <p class="hk-race__penalty" aria-hidden="true"></p>
      <div class="hk-race__result" role="status"><p class="hk-race__verdict"></p><p class="hk-race__times"></p></div>`;
    root.appendChild(this.element);
    this._clock = this.element.querySelector('.hk-race__clock');
    this._result = this.element.querySelector('.hk-race__result');
    this._verdict = this.element.querySelector('.hk-race__verdict');
    this._times = this.element.querySelector('.hk-race__times');
    this._hoops = this.element.querySelector('.hk-race__hoops');
    this._penalty = this.element.querySelector('.hk-race__penalty');
    this._shown = '';
    this._resultTimer = 0;
    this._penaltyTimer = 0;
    this._missed = 0;
    this._off = [
      bus.on(EV.RACE_STARTED, () => {
        this._result.classList.remove('is-visible');
        this._clock.classList.add('is-visible');
      }),
      bus.on(EV.RACE_FINISHED, (result) => this._finish(result)),
      bus.on(EV.RACE_COURSE, ({ active, total }) => {
        this._hoops.classList.toggle('is-visible', active);
        if (!active) return;
        this._missed = 0;
        this._hoops.textContent = i18n.t('race.hoops', { n: 0, total });
      }),
      bus.on(EV.RACE_GATE, ({ index, passed, total, penalty }) => {
        this._hoops.textContent = i18n.t('race.hoops', { n: index + 1, total });
        if (passed) return;
        this._missed++;
        this._penalty.textContent = i18n.t('race.missed', { seconds: formatSeconds(penalty / this._missed) });
        this._penalty.classList.add('is-visible');
        this._penaltyTimer = PENALTY_SECONDS;
      }),
    ];
  }

  /**
   * @param {number} dt real seconds
   */
  update(dt) {
    if (this.timer.running) {
      const text = formatRaceTime(this.timer.seconds);
      if (text !== this._shown) {
        this._clock.textContent = text;
        this._shown = text;
      }
    }
    if (this._penaltyTimer > 0) {
      this._penaltyTimer -= Math.min(dt, 0.1);
      if (this._penaltyTimer <= 0) this._penalty.classList.remove('is-visible');
    }
    if (this._resultTimer > 0) {
      this._resultTimer -= Math.min(dt, 0.1);
      if (this._resultTimer <= 0) {
        this._result.classList.remove('is-visible');
        this._clock.classList.remove('is-visible');
      }
    }
  }

  dispose() {
    for (const off of this._off) off();
    this.element.remove();
  }

  _finish({ seconds, won, best, record, cancelled, penalty = 0, verdict = null }) {
    if (cancelled) {
      this._clock.classList.remove('is-visible');
      return;
    }
    const t = (key, params) => this.i18n.t(key, params);
    this._clock.textContent = formatRaceTime(seconds);
    this._verdict.textContent = t(won ? (verdict?.won ?? 'race.won') : (verdict?.lost ?? 'race.lost'));
    const times = record
      ? t('race.newBest', { time: formatRaceTime(seconds) })
      : t('race.time', { time: formatRaceTime(seconds), best: formatRaceTime(best) });
    this._times.textContent =
      penalty > 0
        ? `${times} · ${t('race.penalty', { seconds: formatSeconds(penalty), count: this._missed })}`
        : times;
    this._result.classList.add('is-visible');
    this._resultTimer = RESULT_SECONDS;
  }
}

/**
 * Seconds without trailing zeros (2 → "2", 2.5 → "2.5").
 * @param {number} seconds
 * @returns {string}
 */
function formatSeconds(seconds) {
  return String(Math.round(seconds * 10) / 10);
}
