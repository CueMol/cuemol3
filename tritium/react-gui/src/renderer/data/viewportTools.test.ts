import { describe, it, expect } from "vitest";
import { TOOLS, CATEGORY_ORDER } from "@renderer/data/viewportTools";

describe("viewportTools data integrity", () => {
  it("all TOOLS entries have unique ids", () => {
    const ids = TOOLS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("all TOOLS entries have unique shortcuts (case-insensitive)", () => {
    const shortcuts = TOOLS.map((t) => t.shortcut.toLowerCase());
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
  });

  it("CATEGORY_ORDER includes all used categories", () => {
    const usedCategories = new Set(TOOLS.map((t) => t.category));
    for (const cat of usedCategories) {
      expect(CATEGORY_ORDER).toContain(cat);
    }
  });
});
