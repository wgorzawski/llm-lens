import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "../safe-redirect";

describe("safeRedirectPath", () => {
  it("allows same-site relative paths with query strings and hashes", () => {
    expect(safeRedirectPath("/")).toBe("/");
    expect(safeRedirectPath("/keys")).toBe("/keys");
    expect(safeRedirectPath("/path?x=1&y=2#top")).toBe("/path?x=1&y=2#top");
    expect(safeRedirectPath("/invite/abc-123")).toBe("/invite/abc-123");
  });

  it("rejects protocol-relative and backslash-prefixed open redirects", () => {
    expect(safeRedirectPath("//host")).toBe("/");
    expect(safeRedirectPath("//evil.example/path")).toBe("/");
    expect(safeRedirectPath("/\\host")).toBe("/");
    expect(safeRedirectPath("/\\evil.example/path")).toBe("/");
  });

  it("rejects absolute URLs, non-leading-slash paths, and empty strings", () => {
    expect(safeRedirectPath("https://evil.example/path")).toBe("/");
    expect(safeRedirectPath("http://evil.example")).toBe("/");
    expect(safeRedirectPath("javascript:alert(1)")).toBe("/");
    expect(safeRedirectPath("keys")).toBe("/");
    expect(safeRedirectPath("")).toBe("/");
  });

  it("rejects non-string values including query arrays", () => {
    expect(safeRedirectPath(undefined)).toBe("/");
    expect(safeRedirectPath(null)).toBe("/");
    expect(safeRedirectPath(123)).toBe("/");
    expect(safeRedirectPath(["/keys", "/settings"])).toBe("/");
    expect(safeRedirectPath({ path: "/keys" })).toBe("/");
  });

  it("uses a custom fallback when provided", () => {
    expect(safeRedirectPath("//evil.example", "/dashboard")).toBe("/dashboard");
    expect(safeRedirectPath(null, "/dashboard")).toBe("/dashboard");
  });
});
