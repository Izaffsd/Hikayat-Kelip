/**
 * Which traversal moves Bayu (or young Wan) may use (TECHNICAL §5.3: abilities gate states by chapter). Sets come
 * from `data/abilities.json`; story progress grants more later. Run and jump are always available. The buah Bayu has
 * learned from the hikayat's pages (`buah_<id>`) stay with him whatever set a mission uses: they live in the save.
 */
export class Abilities {
  /**
   * @param {object} config data/abilities.json
   * @param {string} [setName='all']
   */
  constructor(config, setName = 'all') {
    this.config = config;
    /** @type {Set<string>} */
    this.granted = new Set();
    /** Buah learned (ids, e.g. 'angin'): the save's `progression.buah`, shared and kept in place. */
    this.learned = [];
    this.useSet(setName);
  }

  /**
   * Keeps the learned buah in a list owned by the save document.
   * @param {string[]} list
   */
  useLearned(list) {
    this.learned = list;
  }

  /**
   * Learns a buah (a page of the hikayat).
   * @param {string} id e.g. 'angin'
   * @returns {boolean} whether it was new
   */
  learn(id) {
    if (this.learned.includes(id)) return false;
    this.learned.push(id);
    return true;
  }

  /**
   * Replaces the granted moves with a named set.
   * @param {string} setName
   */
  useSet(setName) {
    const moves = this.config.sets[setName];
    if (!moves) throw new Error(`Abilities: unknown set "${setName}"`);
    this.granted = new Set(moves);
    this.setName = setName;
  }

  /**
   * The set a region starts with.
   * @param {string} regionId
   * @returns {string}
   */
  setForRegion(regionId) {
    return this.config.regions[regionId] ?? 'all';
  }

  /**
   * @param {string} move
   * @returns {boolean}
   */
  has(move) {
    if (this.granted.has(move)) return true;
    return move.startsWith('buah_') && this.learned.includes(move.slice(5));
  }

  /**
   * Grants one move (story unlocks).
   * @param {string} move
   */
  grant(move) {
    this.granted.add(move);
  }
}
