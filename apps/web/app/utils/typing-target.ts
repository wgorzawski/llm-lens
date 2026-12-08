/**
 * True when the event target is a place the user types into: a text field, a
 * select's typeahead, or anything editable content. Single-key page shortcuts
 * must stand down there so the key reaches the field (#102).
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}

/**
 * True when a browser/OS chord is being pressed, so the page must not treat the
 * key as one of its own (Ctrl+R reloads, Cmd+K focuses the address bar, Alt+Tab
 * switches windows).
 *
 * Shift is deliberately not a shortcut modifier: Shift+key is still a character
 * the user is typing (Shift+J is a capital J, which the `e.key` comparisons look
 * at anyway), and keys.vue intentionally accepts both `n` and `N` for the create
 * dialog. The chords worth protecting all carry Ctrl, Cmd or Alt.
 */
export function hasShortcutModifier(e: KeyboardEvent): boolean {
  return Boolean(e.ctrlKey || e.metaKey || e.altKey);
}
