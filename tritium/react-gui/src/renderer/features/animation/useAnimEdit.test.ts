/**
 * Wiring contract for `useAnimEdit`.
 *
 * Pins what the hook does around the service call (the payloads are typed by
 * `ServiceMap` and passed straight through): it is inert without an active
 * scene, and a refused edit is reported. The hook holds no local
 * state -- the UI refreshes via the SEM_ANIM event listener (useAnimTimeline),
 * except for the post-add manager snapshot (start-camera seeding fires no
 * event), which is handed to `onMgrState`.
 */

import { describe, it, expect, vi } from "vitest";
import { makeRenderHook, flushPromises } from "@renderer/__test__/helpers/testHarness";
import { useAnimEdit } from "@renderer/features/animation/useAnimEdit";

function makeCm() {
  return { invokeService: vi.fn().mockResolvedValue({ ok: true }) };
}

describe("useAnimEdit", () => {
  it("hands the post-add manager snapshot to onMgrState (start-camera seeding)", async () => {
    const mgr = { lengthMs: 0, elapsedMs: 0, playState: "stop", loop: false, startcam: "__current" };
    const cm = { invokeService: vi.fn().mockResolvedValue({ ok: true, mgr }) };
    const onMgrState = vi.fn();
    const h = makeRenderHook(() =>
      useAnimEdit({ cm: cm as never, sceneId: 5, viewId: 9, onMgrState }),
    );
    h.result.addElement("SimpleSpin");
    await flushPromises();
    expect(onMgrState).toHaveBeenCalledWith(mgr);
    h.unmount();
  });

  it("is inert without an active scene", async () => {
    const cm = makeCm();
    const h = makeRenderHook(() =>
      useAnimEdit({ cm: cm as never, sceneId: undefined, viewId: undefined }),
    );
    h.result.addElement("NoopAnimObj");
    h.result.removeElement(0);
    await flushPromises();
    expect(cm.invokeService).not.toHaveBeenCalled();
    h.unmount();
  });

  it("reports a refused edit through onError and resolves false", async () => {
    const cm = {
      invokeService: vi.fn().mockResolvedValue({ ok: false, error: "no such element", code: "not-found" }),
    };
    const onError = vi.fn();
    const h = makeRenderHook(() =>
      useAnimEdit({ cm: cm as never, sceneId: 5, viewId: 9, onError }),
    );
    const accepted = h.result.setElementTime(10, 0, 100);
    h.result.removeElement(10);
    await flushPromises();
    expect(await accepted).toBe(false);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledWith("no such element");
    h.unmount();
  });

  it("still adopts the manager snapshot a refused add carries (start-camera seeding ran)", async () => {
    const mgr = { lengthMs: 0, elapsedMs: 0, playState: "stop", loop: false, startcam: "__current" };
    const cm = {
      invokeService: vi.fn().mockResolvedValue({ ok: false, error: "createObj failed", code: "native", mgr }),
    };
    const onMgrState = vi.fn();
    const onError = vi.fn();
    const h = makeRenderHook(() =>
      useAnimEdit({ cm: cm as never, sceneId: 5, viewId: 9, onMgrState, onError }),
    );
    h.result.addElement("SimpleSpin");
    await flushPromises();
    expect(onMgrState).toHaveBeenCalledWith(mgr);
    expect(onError).toHaveBeenCalledWith("createObj failed");
    h.unmount();
  });
});
