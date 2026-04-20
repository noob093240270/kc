import { describe, expect, it, vi } from "vitest";
import {
  applyDeltaPatch,
  createDeltaPatch,
  HistoryManager,
} from "../../src/library/historyManager";

describe("historyManager", () => {
  it("creates and applies nested delta patches", () => {
    const before = {
      manifests: [{ identifier: "main", url: "/base.json" }],
      traits: {
        hair: { traitId: "hair_a", color: "#ff0000" },
      },
      animation: { name: "Idle", speed: 1 },
    };

    const after = {
      manifests: [{ identifier: "main", url: "/base.json" }],
      traits: {
        hair: { traitId: "hair_b", color: "#00ff00" },
        glasses: { traitId: "glasses_a" },
      },
      animation: { name: "Walk", speed: 1.5 },
    };

    const patch = createDeltaPatch(before, after);
    const restored = applyDeltaPatch(before, patch);

    expect(restored).toEqual(after);
  });

  it("supports undo and redo with delta entries", () => {
    const history = new HistoryManager({
      initialState: { traits: { hair: "hair_a" } },
    });

    history.recordTransition(
      { traits: { hair: "hair_a" } },
      { traits: { hair: "hair_b", glasses: "glasses_a" } },
      { label: "Update look" },
    );

    expect(history.getStatus().canUndo).toBe(true);
    expect(history.undo()).toEqual({ traits: { hair: "hair_a" } });
    expect(history.getStatus().canRedo).toBe(true);
    expect(history.redo()).toEqual({
      traits: { hair: "hair_b", glasses: "glasses_a" },
    });
  });

  it("groups multiple changes into a single transaction entry", () => {
    const history = new HistoryManager({
      initialState: { traits: { hair: "hair_a" }, emotion: null },
    });

    history.beginTransaction({ label: "Randomize" });
    history.recordTransition(
      { traits: { hair: "hair_a" }, emotion: null },
      { traits: { hair: "hair_b" }, emotion: null },
      { label: "Randomize" },
    );
    history.recordTransition(
      { traits: { hair: "hair_b" }, emotion: null },
      { traits: { hair: "hair_b", glasses: "glasses_a" }, emotion: "joy" },
      { label: "Randomize" },
    );
    history.commitTransaction({ label: "Randomize" });

    expect(history.getStatus().undoCount).toBe(1);
    expect(history.undo()).toEqual({
      traits: { hair: "hair_a" },
      emotion: null,
    });
  });

  it("enforces history size limits", () => {
    const history = new HistoryManager({
      limit: 2,
      initialState: { step: 0 },
    });

    history.recordTransition({ step: 0 }, { step: 1 }, { label: "Step 1" });
    history.recordTransition({ step: 1 }, { step: 2 }, { label: "Step 2" });
    history.recordTransition({ step: 2 }, { step: 3 }, { label: "Step 3" });

    expect(history.getStatus().undoCount).toBe(2);
    expect(history.undo()).toEqual({ step: 2 });
    expect(history.undo()).toEqual({ step: 1 });
    expect(history.undo()).toBeNull();
  });

  it("serializes and deserializes history stacks", () => {
    const history = new HistoryManager({
      initialState: { traits: { hair: "hair_a" } },
    });

    history.recordTransition(
      { traits: { hair: "hair_a" } },
      { traits: { hair: "hair_c" }, overlay: ["star"] },
      { label: "Apply decal" },
    );

    const serialized = history.serialize();
    const restored = new HistoryManager();

    restored.deserialize(serialized);

    expect(restored.getStatus()).toMatchObject({
      canUndo: true,
      canRedo: false,
      undoCount: 1,
      redoCount: 0,
    });
    expect(restored.undo()).toEqual({ traits: { hair: "hair_a" } });
  });

  it("notifies subscribers when state changes", () => {
    const history = new HistoryManager({
      initialState: { step: 0 },
    });
    const listener = vi.fn();

    const unsubscribe = history.subscribe(listener);
    history.recordTransition({ step: 0 }, { step: 1 }, { label: "Increment" });
    unsubscribe();
    history.recordTransition({ step: 1 }, { step: 2 }, { label: "Increment" });

    expect(listener).toHaveBeenCalled();
    expect(listener.mock.calls.at(-1)?.[0]).toMatchObject({
      canUndo: true,
      undoCount: 1,
    });
  });
});
