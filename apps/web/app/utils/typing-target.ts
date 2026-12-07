// True when the event target is a place the user types into: a text field, a
// select's typeahead, or anything contenteditable. Single-key shortcuts must
// stand down there, and with a modifier held the chord belongs to the
// browser, not the page (#102).
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}

export function hasShortcutModifier(e: KeyboardEvent): boolean {
  return e.ctrlKey || e.metaKey || e.altKey;
}
