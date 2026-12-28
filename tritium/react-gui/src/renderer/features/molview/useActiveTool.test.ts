import { describe, it, expect, beforeEach, afterEach } from "vitest";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { useActiveTool } from "@renderer/features/molview/useActiveTool";

// Required for React's act() checks in test environment
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// Minimal renderHook without @testing-library/react
function makeRenderHook<T>(useHookFn: () => T) {
  let result!: T;
  let root!: Root;
  const container = document.createElement("div");
  document.body.appendChild(container);

  function TestComponent() {
    result = useHookFn();
    return null;
  }

  act(() => {
    root = createRoot(container);
    root.render(React.createElement(TestComponent));
  });

  return {
    get result() {
      return result;
    },
    unmount() {
      act(() => {
        root.unmount();
      });
      document.body.removeChild(container);
    },
  };
}

function fireKeydown(key: string, modifiers: Partial<KeyboardEventInit> = {}) {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...modifiers }));
  });
}

let hookHandle: ReturnType<typeof makeRenderHook<ReturnType<typeof useActiveTool>>>;

beforeEach(() => {
  hookHandle = makeRenderHook(() => useActiveTool());
});

afterEach(() => {
  hookHandle.unmount();
});

describe("useActiveTool", () => {
  it("keydown lowercase 'n' also activates navigate", () => {
    act(() => {
      hookHandle.result.setActiveTool("rectSelect");
    });
    fireKeydown("n");
    expect(hookHandle.result.activeTool).toBe("navigate");
  });

  it("keydown 'N' with ctrlKey is ignored", () => {
    act(() => {
      hookHandle.result.setActiveTool("rectSelect");
    });
    fireKeydown("N", { ctrlKey: true });
    expect(hookHandle.result.activeTool).toBe("rectSelect");
  });

  it("keydown 'N' with metaKey is ignored", () => {
    act(() => {
      hookHandle.result.setActiveTool("rectSelect");
    });
    fireKeydown("N", { metaKey: true });
    expect(hookHandle.result.activeTool).toBe("rectSelect");
  });
});

describe("useActiveTool -- focus guard", () => {
  it("keydown while INPUT is focused does nothing", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    // Dispatch on the focused element so e.target is the input (bubbles to window)
    act(() => {
      input.focus();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "B", bubbles: true }));
    });
    document.body.removeChild(input);
    expect(hookHandle.result.activeTool).toBe("navigate");
  });
});
