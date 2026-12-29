import { describe, expect, it } from "vitest";
import { hasShortcutModifier, isTypingTarget } from "../typing-target";

const target = (props: Record<string, unknown>) => props as unknown as EventTarget;

describe("isTypingTarget", () => {
  it("is true for inputs, textareas, selects and editable content", () => {
    expect(isTypingTarget(target({ tagName: "INPUT" }))).toBe(true);
    expect(isTypingTarget(target({ tagName: "TEXTAREA" }))).toBe(true);
    expect(isTypingTarget(target({ tagName: "SELECT" }))).toBe(true);
    expect(isTypingTarget(target({ tagName: "DIV", isContentEditable: true }))).toBe(true);
  });

  it("is false for non-editable elements and for null targets", () => {
    expect(isTypingTarget(target({ tagName: "DIV", isContentEditable: false }))).toBe(false);
    expect(isTypingTarget(target({ tagName: "BUTTON" }))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    // window / document style targets have no tagName
    expect(isTypingTarget(target({}))).toBe(false);
  });
});

describe("hasShortcutModifier", () => {
  const event = (props: Record<string, unknown>) => props as unknown as KeyboardEvent;

  it("is true for ctrl, cmd and alt chords", () => {
    expect(hasShortcutModifier(event({ ctrlKey: true }))).toBe(true);
    expect(hasShortcutModifier(event({ metaKey: true }))).toBe(true);
    expect(hasShortcutModifier(event({ altKey: true }))).toBe(true);
  });

  it("is false for a plain key and for shift alone", () => {
    // shift is not a chord: Shift+J is just a capital J, and keys.vue relies on
    // both "n" and "N" reaching it.
    expect(hasShortcutModifier(event({}))).toBe(false);
    expect(hasShortcutModifier(event({ shiftKey: true }))).toBe(false);
  });
});
