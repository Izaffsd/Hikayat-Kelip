/** Readable labels for keyboard codes. */
const KEY_LABELS = {
  Space: 'Space',
  ShiftLeft: 'Shift',
  ControlLeft: 'Ctrl',
  Mouse0: 'LMB',
  Mouse1: 'MMB',
  Mouse2: 'RMB',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  Tab: 'Tab',
};

/**
 * The key, button or touch control for an action on the device in use (prompts: "E", "Y", "Action").
 * @param {import('../core/Input.js').Input} input
 * @param {import('../core/I18n.js').I18n} i18n
 * @param {string} action
 * @returns {string}
 */
export function inputLabel(input, i18n, action) {
  const device = input.device;
  if (device === 'touch') return i18n.t(`touch.${action}`);
  const code = input.bindingsFor(device === 'gamepad' ? 'gamepad' : 'keyboard', action)[0] ?? action;
  if (device === 'gamepad') return code;
  return KEY_LABELS[code] ?? code.replace(/^Key/, '').replace(/^Digit/, '');
}
