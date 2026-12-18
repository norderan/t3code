import type * as Electron from "electron";

export interface WindowCloseConfirmationOptions {
  readonly window: Pick<Electron.BrowserWindow, "close" | "isDestroyed">;
  readonly displayName: string;
  readonly isQuitting: () => boolean;
  readonly prompt: (options: Electron.MessageBoxOptions) => Promise<number>;
}

const CLOSE_BUTTON_INDEX = 1;

export function makeWindowCloseConfirmation(
  options: WindowCloseConfirmationOptions,
): (event?: Electron.Event) => void {
  let confirmed = false;
  let prompting = false;

  return (event) => {
    if (!event || confirmed || options.isQuitting()) {
      return;
    }

    event.preventDefault();
    if (prompting) {
      return;
    }

    prompting = true;
    void options
      .prompt({
        type: "question",
        title: options.displayName,
        message: `Close ${options.displayName}?`,
        detail: "Are you sure you want to close the app?",
        buttons: ["Cancel", "Close"],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      .then(
        (response) => {
          prompting = false;
          if (response !== CLOSE_BUTTON_INDEX || options.window.isDestroyed()) {
            return;
          }
          confirmed = true;
          options.window.close();
        },
        () => {
          prompting = false;
        },
      );
  };
}
