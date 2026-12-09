import { EV } from '../core/events.js';
import { inputLabel } from './inputLabel.js';

/** Seconds a new objective stays large (with its hint) before it settles into the corner line. */
const NEW_OBJECTIVE_SECONDS = 6;
/** Seconds the objective stays large after a Kelip call. */
const OBJECTIVE_SECONDS = 4.5;
/** Kelip calls by button after which the "show the way" hint stops appearing (it has been learned). */
const HINT_UNTIL_CALLS = 3;
/** Seconds a prompt stays up at most (it also goes once the action is used; an `until` prompt waits for its event). */
const PROMPT_SECONDS = 7;
/** Seconds the race result card stays up (RaceHud): a new objective waits for it. */
const RACE_RESULT_SECONDS = 4.2;
/** Seconds a chapter title card stays up. */
const TITLE_SECONDS = 3.6;

/**
 * The story's on-screen layer (TECHNICAL §9, §11): subtitles (speaker and line, announced politely to screen
 * readers, honouring the subtitle settings), the objective (large for a moment when it is new or Kelip is called, with
 * the keys that show the way and open the journal, then a small line at the top unless the player chose "when new";
 * D-080), first-time prompts with
 * the key or button of the device in use (they fade once the action is used), chapter title cards, the hold-to-skip
 * ring and letterbox bars during cutscenes. Nothing here has to be read to keep playing (GDD: first ten minutes).
 */
export class StoryUi {
  /**
   * @param {object} options
   * @param {HTMLElement} options.root
   * @param {import('../core/EventBus.js').EventBus} options.bus
   * @param {import('../core/I18n.js').I18n} options.i18n
   * @param {import('../core/Input.js').Input} options.input
   * @param {{ get(path: string): any }} options.settings
   */
  constructor({ root, bus, i18n, input, settings }) {
    Object.assign(this, { i18n, input, settings });
    this.element = document.createElement('div');
    this.element.className = 'hk-story';
    this.element.innerHTML = `
      <div class="hk-letterbox" aria-hidden="true"><span></span><span></span></div>
      <div class="hk-objective" role="status">
        <p class="hk-objective__kicker"></p>
        <p class="hk-objective__text"><span class="hk-objective__compass" hidden><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1 L10.5 10 L6 7.6 L1.5 10 Z"/></svg></span><span class="hk-objective__words"></span></p>
        <p class="hk-objective__hint" aria-hidden="true"><kbd></kbd><span></span><kbd></kbd><span></span></p>
      </div>
      <p class="hk-prompt" aria-hidden="true"><kbd></kbd><span></span></p>
      <div class="hk-subtitle" role="status" aria-live="polite"><span class="hk-subtitle__speaker"></span><span class="hk-subtitle__text"></span></div>
      <div class="hk-title-card" role="status"><p class="hk-title-card__kicker"></p><h2 class="hk-title-card__title"></h2></div>
      <div class="hk-skip" aria-hidden="true"><span class="hk-skip__ring"></span><span class="hk-skip__label"></span></div>`;
    root.appendChild(this.element);
    const $ = (selector) => this.element.querySelector(selector);
    this._letterbox = $('.hk-letterbox');
    this._objective = $('.hk-objective');
    this._objectiveKicker = $('.hk-objective__kicker');
    this._objectiveText = $('.hk-objective__words');
    this._compass = $('.hk-objective__compass');
    this._objectiveHint = $('.hk-objective__hint');
    this._prompt = $('.hk-prompt');
    this._promptKey = $('.hk-prompt kbd');
    this._promptText = $('.hk-prompt span');
    this._subtitle = $('.hk-subtitle');
    this._speaker = $('.hk-subtitle__speaker');
    this._line = $('.hk-subtitle__text');
    this._skip = $('.hk-skip');
    this._skipRing = $('.hk-skip__ring');
    this._skipLabel = $('.hk-skip__label');
    this._titleCard = $('.hk-title-card');
    this._titleKicker = $('.hk-title-card__kicker');
    this._titleText = $('.hk-title-card__title');
    this._objectiveKey = null;
    /** Whether the running step has a guide point (Kelip can show the way). */
    this._guided = false;
    this._objectiveTimer = 0;
    /** Why the objective is hidden for now: a cutscene, a time trial. */
    this._objectiveBlocked = { scene: false, trial: false };
    this._kelipCalls = 0;
    /** Whether the large objective is a new goal (kicker, hint) rather than a reminder. */
    this._objectiveNew = false;
    /** A new objective waiting for the title card on screen to go (one thing at a time in the middle). */
    this._objectivePending = false;
    /** Whether the objective compass is showing. */
    this._compassOn = false;
    /** A race's clock is up: the objective is only the small line, under it. */
    this._racing = false;
    /** Seconds the race result card has left on screen. */
    this._raceHold = 0;
    this._promptAction = null;
    this._promptKeyText = null;
    /** What ends the prompt instead of a use or the timer ('glide': the wau opening), or null. */
    this._promptUntil = null;
    this._promptTimer = 0;
    this._titleTimer = 0;
    this._off = [
      bus.on(EV.DIALOGUE_LINE, ({ speaker, text }) => this._showLine(speaker, text)),
      bus.on(EV.DIALOGUE_CLEAR, () => {
        this._subtitle.classList.remove('is-visible');
        this.element.style.setProperty('--subtitle-clear', '0px');
      }),
      // A mission (re)starting shows its goal afresh, even the same one (Restart from checkpoint).
      bus.on(EV.MISSION_STARTED, () => (this._objectiveKey = null)),
      bus.on(EV.MISSION_STEP, ({ objective, guide }) => {
        this._guided = !!guide;
        if (objective === this._objectiveKey) return; // the same goal (a step split in two): no new flash
        this._objectiveKey = objective;
        if (objective) this._showObjective(true);
        else this._hideObjective();
      }),
      bus.on(EV.KELIP_CALLED, ({ source }) => {
        if (source === 'button') this._kelipCalls++;
        if (source !== 'auto') this._showObjective(false);
      }),
      bus.on(EV.RACE_STARTED, () => {
        this._racing = true;
        this._objective.classList.add('is-race');
        if (this._objectiveTimer > 0) this._settleObjective();
      }),
      bus.on(EV.RACE_FINISHED, ({ cancelled }) => {
        this._racing = false;
        this._raceHold = cancelled ? 0 : RACE_RESULT_SECONDS;
        if (cancelled) this._objective.classList.remove('is-race');
        // The result card has the top of the screen for a moment.
        else this._objective.classList.remove('is-visible', 'is-large');
      }),
      bus.on(EV.TRIAL_STARTED, () => this._blockObjective('trial', true)),
      bus.on(EV.TRIAL_EXITED, () => this._blockObjective('trial', false)),
      bus.on(
        EV.SETTINGS_CHANGED,
        ({ path }) =>
          (path === 'hud.objective' || path === '*') && !this._objectiveTimer && this._settleObjective(),
      ),
      bus.on(EV.PROMPT, ({ action, text, until }) => this._setPrompt(action, text, until)),
      bus.on(
        EV.PLAYER_GLIDE,
        ({ open }) => open && this._promptUntil === 'glide' && this._setPrompt(null, null),
      ),
      bus.on(EV.TITLE_CARD, ({ kicker, title }) => this._showTitle(kicker, title)),
      bus.on(EV.CUTSCENE_STARTED, () => {
        this._letterbox.classList.add('is-on');
        this._blockObjective('scene', true);
      }),
      bus.on(EV.CUTSCENE_ENDED, () => {
        this._letterbox.classList.remove('is-on');
        this._blockObjective('scene', false);
      }),
      bus.on(EV.CUTSCENE_SKIP_PROGRESS, ({ progress }) => this._setSkip(progress)),
      bus.on(EV.INPUT_DEVICE_CHANGED, () => {
        this._refreshPrompt();
        this._refreshObjective();
      }),
      bus.on(EV.LANGUAGE_CHANGED, () => {
        this._refreshPrompt();
        this._refreshObjective();
      }),
    ];
  }

  /**
   * @param {number} dt real seconds
   */
  update(dt) {
    if (this._raceHold > 0) {
      this._raceHold -= dt;
      if (this._raceHold <= 0) {
        this._objective.classList.remove('is-race');
        if (this._objectivePending) this._showObjective(true);
        else this._settleObjective();
      }
    }
    // The large moment waits while the objective is hidden (a cutscene, a trial).
    if (this._objectiveTimer > 0 && !this._objectiveBlocked.scene && !this._objectiveBlocked.trial) {
      this._objectiveTimer -= dt;
      if (this._objectiveTimer <= 0) this._settleObjective();
    }
    if (this._promptAction && !this._promptUntil) {
      this._promptTimer -= dt;
      // Used it (after a moment on screen, so a button already held does not hide it at once) or timed out.
      const used = PROMPT_SECONDS - this._promptTimer > 1 && this.input.held(this._promptAction);
      if (this._promptTimer <= 0 || used) this._setPrompt(null, null);
    }
    if (this._titleTimer > 0) {
      this._titleTimer -= dt;
      if (this._titleTimer <= 0) {
        this._titleCard.classList.remove('is-visible');
        if (this._objectivePending) this._showObjective(true);
      }
    }
  }

  dispose() {
    for (const off of this._off) off();
    this.element.remove();
  }

  _showLine(speaker, text) {
    if (this.settings.get('subtitles') === false) return;
    this.element.style.setProperty(
      '--subtitle-scale',
      String(this.settings.get('accessibility.subtitleSize') ?? 1),
    );
    this._speaker.textContent = speaker;
    this._speaker.hidden = !speaker;
    this._line.textContent = text;
    this._subtitle.classList.add('is-visible');
    // A context prompt stays above the line (two or three lines on a phone reach the prompt's usual height).
    const top = this._subtitle.getBoundingClientRect().top;
    const bottom = this.element.getBoundingClientRect().bottom;
    this.element.style.setProperty('--subtitle-clear', `${Math.round(bottom - top + 10)}px`);
  }

  /**
   * Shows the objective large for a moment (a new goal, or Kelip called), then it settles.
   * @param {boolean} isNew a new goal: "New objective" and the keys that help
   */
  _showObjective(isNew) {
    this._objectivePending = false;
    if (!this._objectiveKey) return;
    if (isNew && (this._titleTimer > 0 || this._raceHold > 0)) {
      this._objectivePending = true;
      return;
    }
    // Racing: the clock and hoops own the top of the screen; the goal is only the small line under them.
    if (this._racing) {
      this._objectiveNew = false;
      this._refreshObjective();
      this._settleObjective();
      return;
    }
    this._objectiveNew = isNew;
    this._objective.classList.add('is-visible', 'is-large');
    this._objectiveTimer = isNew ? NEW_OBJECTIVE_SECONDS : OBJECTIVE_SECONDS;
    this._refreshObjective();
  }

  /** After the large moment: the small line at the top, or nothing if the player chose "when new". */
  _settleObjective() {
    this._objectiveTimer = 0;
    this._objective.classList.remove('is-large');
    const always = this.settings.get('hud.objective') !== 'new';
    this._objective.classList.toggle('is-visible', !!this._objectiveKey && always);
  }

  _hideObjective() {
    this._objective.classList.remove('is-visible', 'is-large');
    this._objectiveTimer = 0;
    this._objectivePending = false;
  }

  /**
   * Points the objective compass (assist; GDD accessibility) at the goal: radians from straight ahead, positive to the
   * right, or null when there is nothing to point at.
   * @param {number|null} radians
   */
  setGoalBearing(radians) {
    const show = radians !== null && this.settings.get('assists.compass') === true;
    if (show !== this._compassOn) {
      this._compassOn = show;
      this._compass.hidden = !show;
      this._objective.classList.toggle('has-compass', show);
    }
    if (show) this._compass.style.transform = `rotate(${radians.toFixed(3)}rad)`;
  }

  _blockObjective(reason, on) {
    this._objectiveBlocked[reason] = on;
    this._objective.classList.toggle(
      'is-blocked',
      this._objectiveBlocked.scene || this._objectiveBlocked.trial,
    );
  }

  _refreshObjective() {
    if (!this._objectiveKey) return;
    const t = (key) => this.i18n.t(key);
    this._objectiveKicker.textContent = t(
      this._objectiveNew ? 'objective.kicker.new' : 'objective.kicker.now',
    );
    this._objectiveText.textContent = t(this._objectiveKey);
    // The keys that help: Kelip shows the way (while it is still being learned), the journal keeps the goal.
    const [kelipKey, kelipText, journalKey, journalText] = this._objectiveHint.children;
    const showKelip = this._guided && this._kelipCalls < HINT_UNTIL_CALLS;
    const showJournal = this.input.device !== 'touch';
    kelipKey.textContent = this._label('kelip');
    kelipText.textContent = t('objective.hint.kelip');
    // (Touch has no journal button: the pause button opens it.)
    journalKey.textContent = showJournal ? this._label('journal') : '';
    journalText.textContent = t('objective.hint.journal');
    kelipKey.hidden = kelipText.hidden = !showKelip;
    journalKey.hidden = journalText.hidden = !showJournal;
    this._objectiveHint.hidden = !(this._objectiveNew && (showKelip || showJournal));
  }

  _showTitle(kicker, title) {
    this._titleKicker.textContent = this.i18n.t(kicker);
    this._titleText.textContent = this.i18n.t(title);
    this._titleCard.classList.add('is-visible');
    this._titleTimer = TITLE_SECONDS;
  }

  _setPrompt(action, textKey, until = null) {
    this._promptAction = action;
    this._promptKeyText = textKey;
    this._promptUntil = action ? until : null;
    this._promptTimer = PROMPT_SECONDS;
    this._refreshPrompt();
  }

  _refreshPrompt() {
    const action = this._promptAction;
    if (!action) {
      this._prompt.classList.remove('is-visible');
      return;
    }
    const label = this._label(action);
    const text = this._promptKeyText ? this.i18n.t(this._promptKeyText) : '';
    this._promptKey.textContent = label;
    // On touch the control's name is often the prompt itself ("Jump"): say it once.
    this._promptText.textContent = text === label ? '' : text;
    this._promptText.hidden = !this._promptText.textContent;
    this._prompt.classList.add('is-visible');
  }

  /** The key, button or touch control for an action on the device in use. */
  _label(action) {
    return inputLabel(this.input, this.i18n, action);
  }

  _setSkip(progress) {
    this._skip.classList.toggle('is-visible', progress > 0);
    this._skipRing.style.setProperty('--progress', String(progress));
    this._skipLabel.textContent = this.i18n.t('ui.holdToSkip');
  }
}
