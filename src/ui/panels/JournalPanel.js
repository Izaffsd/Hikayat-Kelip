/**
 * The journal (pause → Jurnal; GDD 10:00 "the journal opens with one line from Tok Wan's hand"; D-080): where the
 * story stands and what to do now (the chapter, the objective, how to find the way), Bayu's quest and the Pelita
 * relit, the story so far (a recap of every mission finished), the people met, then Tok Wan's lines in the order
 * they were found, the torn pages of the hikayat that have returned (each Pelita returns one), the buah learned from
 * its pages (how each is done), and the Cahaya gathered. Read-only text: each section takes focus so keyboard and
 * gamepad can scroll through it; nothing here is needed to play.
 */
export class JournalPanel {
  /**
   * @param {object} options
   * @param {import('../../core/I18n.js').I18n} options.i18n
   * @param {() => JournalSource|null} options.source the save document, line texts and the story's missions
   * @param {{ people: Array<{ id: string, met: string, later?: string }> }} options.config data/ui/journal.json
   * @param {string[]} options.pelitaFlags the story flag of each Pelita (data/ui/map.json), in island order
   */
  constructor({ i18n, source, config, pelitaFlags }) {
    Object.assign(this, { i18n, source, config, pelitaFlags });
    this.id = 'journal';
    this.label = 'pause.journal';
    this.element = document.createElement('div');
    this.element.className = 'hk-journal';
  }

  /** Its sections take focus (up/down walk them, scrolling the page). */
  hasControls() {
    return true;
  }

  render() {
    const t = (key, params) => this.i18n.t(key, params);
    const source = this.source();
    const doc = source?.doc;
    this.element.replaceChildren();
    const title = document.createElement('h3');
    title.className = 'hk-journal__title';
    title.textContent = t('journal.title');
    this.element.appendChild(title);

    const missions = source?.missions ?? {};
    const order = missionOrder(missions);
    const flags = doc?.story.flags ?? {};
    const completed = doc?.missions.completed ?? {};

    // Now: the chapter and mission, the objective, and how to find the way.
    const current = missions[doc?.story.mission ?? ''];
    const now = this._section(t('journal.now'));
    if (current && !completed[current.id]) {
      const chapter = String(current.chapter);
      this._line(now, `${t(`chapter.${chapter}.kicker`)} · ${t(`chapter.${chapter}.title`)}`, 'kicker');
      const objective = currentObjective(current, doc.story.step);
      if (objective) this._line(now, t(objective), 'objective');
      if (flags.kelip_awake) this._line(now, t('journal.kelipTip', { key: source.kelipLabel() }));
    } else {
      this._line(now, t('journal.freeRoam'));
    }

    // The quest, once Kelip has risen and given Bayu one.
    if (flags.kelip_awake) {
      const quest = this._section(t('journal.goal'));
      this._line(quest, t('journal.quest'));
      const lit = this.pelitaFlags.filter((flag) => flags[flag] === true).length;
      this._line(quest, t('journal.pelita', { n: lit, total: this.pelitaFlags.length }), 'count');
    }

    // The story so far: every finished mission's recap, in story order.
    const story = this._section(t('journal.story'));
    const done = order.filter((id) => completed[id]);
    if (done.length) for (const id of done) this._line(story, t(`recap.${id}`));
    else this._line(story, t('journal.storyEmpty'));

    // The people met so far (what Bayu has learned about them grows with the story).
    const reached = Math.max(order.indexOf(current?.id ?? ''), ...done.map((id) => order.indexOf(id)));
    const people = this.config.people.filter(
      (p) => order.indexOf(p.met) !== -1 && order.indexOf(p.met) <= reached,
    );
    if (people.length) {
      const section = this._section(t('journal.people'));
      for (const person of people) {
        const p = this._line(section, '');
        const name = document.createElement('strong');
        name.textContent = t(`people.${person.id}.name`);
        p.append(name, ` ${t(`people.${person.id}.about`)}`);
        if (person.later && completed[person.later]) p.append(` ${t(`people.${person.id}.later`)}`);
      }
    }

    const notes = doc?.story.journal ?? [];
    const hand = this._section(t('journal.notes'));
    for (const line of notes.length ? notes.map((id) => source.text(id)) : [t('journal.empty')]) {
      this._line(hand, line, 'hand');
    }
    const pages = doc?.story.pages ?? [];
    const pageSection = this._section(t('journal.pages'));
    for (const line of pages.length
      ? pages.map((n) => `${t('journal.page', { n })} — ${source.text(`page.${n}`) ?? ''}`)
      : [t('journal.noPages')]) {
      this._line(pageSection, line);
    }
    const buah = doc?.progression.buah ?? [];
    if (buah.length) {
      const section = this._section(t('journal.buah'));
      for (const id of buah) this._line(section, `${t(`buah.${id}.name`)} — ${t(`buah.${id}.how`)}`);
    }
    const cahaya = document.createElement('p');
    cahaya.className = 'hk-journal__cahaya';
    cahaya.textContent = t('journal.cahaya', { n: doc?.progression.cahaya ?? 0 });
    this.element.appendChild(cahaya);
  }

  /** A titled section that takes focus. */
  _section(heading) {
    const section = document.createElement('section');
    section.className = 'hk-journal__section';
    section.tabIndex = 0;
    const h = document.createElement('h4');
    h.className = 'hk-journal__heading';
    h.textContent = heading;
    section.appendChild(h);
    this.element.appendChild(section);
    return section;
  }

  /**
   * @param {HTMLElement} section
   * @param {string} text
   * @param {'hand'|'kicker'|'objective'|'count'} [kind]
   */
  _line(section, text, kind) {
    const p = document.createElement('p');
    p.className = kind ? `hk-journal__line hk-journal__line--${kind}` : 'hk-journal__line';
    p.textContent = text;
    section.appendChild(p);
    return p;
  }
}

/**
 * @typedef {object} JournalSource
 * @property {any} doc the save document
 * @property {(id: string) => string|null} text a dialogue or page line's text
 * @property {Record<string, object>} missions the story's missions by id
 * @property {() => string} kelipLabel the key or button that calls Kelip on the device in use
 */

/**
 * The story's missions in play order: from the prologue along each mission's `next`.
 * @param {Record<string, any>} missions
 * @returns {string[]}
 */
export function missionOrder(missions) {
  const order = [];
  let id = missions.P ? 'P' : Object.keys(missions)[0];
  while (id && missions[id] && !order.includes(id)) {
    order.push(id);
    id = missions[id].end?.find((action) => action.next)?.next ?? null;
  }
  return order;
}

/**
 * The objective of a step, or of the last step before it that had one (a scene or a conversation has none).
 * @param {{ steps: Array<{ id: string, objective?: string }> }} mission
 * @param {string|null} stepId
 * @returns {string|null}
 */
export function currentObjective(mission, stepId) {
  const index = mission.steps.findIndex((s) => s.id === stepId);
  for (let i = index; i >= 0; i--) if (mission.steps[i].objective) return mission.steps[i].objective;
  return null;
}
