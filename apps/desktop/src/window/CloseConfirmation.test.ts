import type * as Electron from "electron";
import { describe, expect, it, vi } from "vite-plus/test";

import { makeWindowCloseConfirmation } from "./CloseConfirmation.ts";

function makeEvent() {
  return { preventDefault: vi.fn() } as unknown as Electron.Event & {
    preventDefault: ReturnType<typeof vi.fn>;
  };
}

describe("makeWindowCloseConfirmation", () => {
  it("prevents closing when canceled and allows re-prompting on the next attempt", async () => {
    const close = vi.fn();
    const prompt = vi.fn<(_: Electron.MessageBoxOptions) => Promise<number>>().mockResolvedValue(0);
    const onClose = makeWindowCloseConfirmation({
      window: { close, isDestroyed: () => false },
      displayName: "T3 Code",
      isQuitting: () => false,
      prompt,
    });

    const first = makeEvent();
    onClose(first);
    expect(first.preventDefault).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();

    const second = makeEvent();
    onClose(second);
    expect(second.preventDefault).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledTimes(2);
  });

  it("closes without re-prompting once confirmed", async () => {
    let onClose: (event?: Electron.Event) => void = () => {};
    const reentrantEvent = makeEvent();
    const close = vi.fn(() => {
      onClose(reentrantEvent);
    });
    const prompt = vi.fn<(_: Electron.MessageBoxOptions) => Promise<number>>().mockResolvedValue(1);
    onClose = makeWindowCloseConfirmation({
      window: { close, isDestroyed: () => false },
      displayName: "T3 Code",
      isQuitting: () => false,
      prompt,
    });

    const initial = makeEvent();
    onClose(initial);
    expect(initial.preventDefault).toHaveBeenCalledTimes(1);
    await Promise.resolve();

    expect(close).toHaveBeenCalledTimes(1);
    expect(reentrantEvent.preventDefault).not.toHaveBeenCalled();
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it("ignores duplicate close events while a confirmation prompt is already open", async () => {
    let resolvePrompt: (value: number) => void = () => {};
    const prompt = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          resolvePrompt = resolve;
        }),
    );
    const close = vi.fn();
    const onClose = makeWindowCloseConfirmation({
      window: { close, isDestroyed: () => false },
      displayName: "T3 Code",
      isQuitting: () => false,
      prompt,
    });

    const first = makeEvent();
    const second = makeEvent();
    onClose(first);
    onClose(second);

    expect(first.preventDefault).toHaveBeenCalledTimes(1);
    expect(second.preventDefault).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledTimes(1);

    resolvePrompt(0);
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();
  });

  it("skips prompting when the app is already quitting", () => {
    const close = vi.fn();
    const prompt = vi.fn<(_: Electron.MessageBoxOptions) => Promise<number>>().mockResolvedValue(0);
    const onClose = makeWindowCloseConfirmation({
      window: { close, isDestroyed: () => false },
      displayName: "T3 Code",
      isQuitting: () => true,
      prompt,
    });

    const event = makeEvent();
    onClose(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(prompt).not.toHaveBeenCalled();
  });
});
