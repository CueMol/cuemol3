import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { ViewportToolPalette } from "@renderer/features/molview/ViewportToolPalette";
import type { ToolId } from "@renderer/data/viewportTools";

// The palette reads the theme (for the options popover portal) and embeds the
// measure / bond-edit options popovers (which pull in worker hooks). Stub them
// all: this suite only exercises the tool buttons, not the popover content.
vi.mock("@renderer/contexts/ThemeContext", () => ({
  useTheme: () => ({ theme: "dark" }),
}));
vi.mock("@renderer/features/molview/MeasureOptionsPopover", () => ({
  MeasureOptionsPopover: () => null,
}));
vi.mock("@renderer/features/molview/BondEditOptionsPopover", () => ({
  BondEditOptionsPopover: () => null,
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => { root.unmount(); });
  document.body.removeChild(container);
});

function renderPalette(activeTool: ToolId, onSelect = vi.fn()) {
  act(() => {
    root.render(
      React.createElement(ViewportToolPalette, {
        activeTool,
        onSelect,
        measureTarget: "",
        onMeasureTargetChange: vi.fn(),
        collapsed: false,
        onToggleCollapse: vi.fn(),
      }),
    );
  });
  return { container, onSelect };
}

describe("ViewportToolPalette", () => {
  it("clicking a button calls onSelect with the tool id", () => {
    const onSelect = vi.fn();
    const { container } = renderPalette("navigate", onSelect);
    const rectSelectBtn = container.querySelector('button[aria-label^="Rect Select"]') as HTMLButtonElement;
    expect(rectSelectBtn).not.toBeNull();
    act(() => { rectSelectBtn.click(); });
    expect(onSelect).toHaveBeenCalledWith("rectSelect");
  });

  it("collapsed draws only the cap, and the cap toggles", () => {
    const onToggleCollapse = vi.fn();
    act(() => {
      root.render(
        React.createElement(ViewportToolPalette, {
          activeTool: "navigate",
          onSelect: vi.fn(),
          measureTarget: "",
          onMeasureTargetChange: vi.fn(),
          collapsed: true,
          onToggleCollapse,
        }),
      );
    });
    expect(container.querySelectorAll("button.tool-btn").length).toBe(0);
    const cap = container.querySelector("button.tool-palette-collapse") as HTMLButtonElement;
    expect(cap).not.toBeNull();
    expect(cap.getAttribute("aria-label")).toBe("Show tool palette");
    act(() => { cap.click(); });
    expect(onToggleCollapse).toHaveBeenCalledTimes(1);
  });
});
