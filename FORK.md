# Fork workflow

This is a private fork of [pingdotgg/t3code](https://github.com/pingdotgg/t3code). It adds personal features on top of the upstream code. The upstream docs do not cover fork maintenance, so this file does.

If this fork ever becomes public, it must use its own name and logo and say clearly that it is unofficial. See [TRADEMARK.md](TRADEMARK.md).

## Remotes and branches

| Name       | Points to                     | Use                                                |
| ---------- | ----------------------------- | -------------------------------------------------- |
| `origin`   | `github.com/norderan/t3code`  | This fork. Push here.                              |
| `upstream` | `github.com/pingdotgg/t3code` | The original project. Fetch only.                  |
| `custom`   | Branch on `origin`            | All fork changes. The stable app is built from it. |
| `main`     | Branch on `origin`            | Unchanged upstream code. Do not commit here.       |

## Two copies

Use two copies of T3 Code. Do not use the dev server as the daily app.

|              | Stable copy                             | Dev copy                                         |
| ------------ | --------------------------------------- | ------------------------------------------------ |
| What         | `~/Applications/T3-Code-Fork.AppImage`  | `vp run dev` in this checkout                    |
| Start        | App menu: **T3 Code (Fork)**            | `vp run dev`, then open the printed `pairingUrl` |
| Data         | `~/.t3/userdata` (real threads)         | `~/.t3/dev` (test data)                          |
| Changes when | You run `scripts/local-install.sh`      | Immediately, on every file save                  |
| Use for      | Daily work, including work on this repo | Tests of changes                                 |

Reasons:

- The dev server restarts on each server file change (`apps/server/scripts/dev.ts`). An agent that edits this repo from inside the dev copy restarts the server under its own turn.
- Broken or half-done code in the dev copy must not stop daily work.
- Experimental code must not migrate the real database. Never point a dev server at `~/.t3/userdata`.
- The packaged app is faster than the dev server.

## Change the code

1. Open the stable app and start a thread in `~/Repos/t3code`, or edit the code yourself.
2. For a large feature, make a branch from `custom`: `git switch -c feat/<name> custom`.
3. Run `vp run dev` and test the change in the dev copy.
4. Run `vp run check:changed` before you commit.
5. Commit, then merge the feature branch into `custom` (or commit on `custom` directly for small changes).
6. Push: `git push`.
7. Install the new stable copy: `scripts/local-install.sh`.

For parallel work, use a git worktree next to this checkout (`git worktree add ../t3code-<name> -b feat/<name> custom`). The dev runner gives each worktree its own data folder, seeded from a read-only copy of `~/.t3/userdata`.

To keep updates easy:

- Put new features in new files when possible.
- Change as few lines of existing upstream files as possible.
- Keep one feature per commit, so a conflict affects one commit only.

Code map and project rules: [AGENTS.md](AGENTS.md). Dev server details: [docs/operations/00_development.md](docs/operations/00_development.md).

## Update from upstream

Do this often. Small updates give small conflicts.

1. Commit or stash all work on `custom`.
2. `git fetch upstream`
3. `git switch main && git merge --ff-only upstream/main && git push origin main`
4. `git switch custom && git rebase main`
5. If a conflict occurs, fix the file, then `git add <file>` and `git rebase --continue`. To stop and go back, run `git rebase --abort`.
6. `vp i`
7. Test with `vp run dev`.
8. `git push --force-with-lease`
9. `scripts/local-install.sh`

## Install the stable copy

`scripts/local-install.sh` does all of this:

1. Runs `vp i`.
2. Builds the AppImage (and a `.deb` that is not used) with `vp run dist:desktop:linux`.
3. Copies the AppImage to `~/Applications/T3-Code-Fork.AppImage`.
4. Writes the menu entry `~/.local/share/applications/t3code-fork.desktop`. Its comment shows the branch and commit of the build.

The build takes approximately 2 minutes. The stable app can stay open during the install. Restart it to get the new build.

The local build has no update feed (`T3CODE_DESKTOP_UPDATE_REPOSITORY` is not set), so it never replaces itself with an official release. It changes only when you run the script.

## Changes to upstream files

Keep this list current. Each entry is a possible rebase conflict.

| File                                                                                                                                                                                                                      | Change                                                                                                                                                                            | Reason                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `scripts/linux-glibc.ts`                                                                                                                                                                                                  | `T3CODE_GLIBC_CEILING` overrides the glibc build ceiling (default `2.39`).                                                                                                        | Fedora 43 has glibc 2.42, and the release check rejects it. Local builds only. |
| `CLAUDE.md`                                                                                                                                                                                                               | Imports this file.                                                                                                                                                                | Claude Code reads the fork workflow.                                           |
| `AGENTS.md`                                                                                                                                                                                                               | Adds the section "Fork: ship a change to the installed app" at the end.                                                                                                           | Agents other than Claude Code do not read `CLAUDE.md`.                         |
| `apps/web/src/index.css`                                                                                                                                                                                                  | Inline math (`[data-markdown-math]`) is always LTR and bidi-isolated.                                                                                                             | Inline formulas in Hebrew (RTL) text drew glyphs on top of each other.         |
| `packages/contracts/src/{index.ts,rpc.ts,clientRpcPermissions.ts}`, `apps/server/src/{ws.ts,server.ts,auth/RpcAuthorization.ts,observability/RpcInstrumentation.ts}`, `apps/web/src/components/sidebar/SidebarChrome.tsx` | Sidebar **Fork Update** button that auto-checks `upstream/main` on launch, rebases + installs on click, and hands off conflicts or build failures to an Antigravity agent thread. | One-click fork updates with automated Antigravity conflict resolution.         |
| `apps/web/src/components/{ChatView.tsx,ChatView.logic.ts}`, `apps/web/src/components/chat/{ReadOnlyThreadTimeline.tsx,useTimelineFollow.ts}`                                                                              | Removes automatic timeline anchor release when tool/reasoning activity starts.                                                                                                    | Keeps a newly sent user message anchored at the top while tools stream.        |
| `apps/web/src/markdown/wordsHast.ts`, `apps/web/src/components/chat/{MessageCopyButton.tsx,TimelineAssistantRows.tsx,ProposedPlanCard.tsx}`                                                                               | Copies rendered and message LaTeX with `$...$` and `$$...$$` delimiters instead of `\(...\)` and `\[...\]`.                                                                       | Matches standard Markdown/Obsidian dollar-delimited LaTeX notation.            |
| `apps/desktop/src/window/DesktopWindow{,.test}.ts`                                                                                                                                                                        | Prompts for confirmation before closing the main Electron window when clicking the close button (X).                                                                              | Prevents accidentally closing the desktop app.                                 |

New files: `FORK.md`, `scripts/local-install.sh`, `packages/contracts/src/forkUpdate.ts`, `apps/server/src/forkUpdate/ForkUpdateService{,.test}.ts`, `apps/web/src/state/forkUpdate.ts`, `apps/web/src/components/sidebar/{SidebarForkUpdatePill.tsx,forkUpdate.logic.ts,forkUpdate.logic.test.ts}`, `apps/web/src/markdown/normalizeMathDelimiters{,.test}.ts`, `apps/desktop/src/window/CloseConfirmation{,.test}.ts`.

## Machine setup (Fedora 43)

Already done on this machine. Repeat on a new machine:

1. `curl -fsSL https://vite.plus | bash` (Vite+ supplies Node 26.13.1 and pnpm).
2. Install Rust: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal`
3. `sudo dnf install gcc gcc-c++ make libsecret-devel pkgconf-pkg-config ImageMagick gtk3 nss alsa-lib mesa-libgbm libxcrypt-compat`
4. `gh repo clone norderan/t3code ~/Repos/t3code && cd ~/Repos/t3code && git switch custom`
5. `vp i`
6. `scripts/local-install.sh`

`libxcrypt-compat` gives `libcrypt.so.1`, which the `.deb` packager (fpm) needs.

## Known noise

- After `vp i`, `pnpm-lock.yaml` can show as changed (the `@pnpm/exe` entries disappear). The change comes from this machine. Discard it with `git restore pnpm-lock.yaml`, unless you added a dependency.
- The dev server warns that the resource monitor is missing until you run `vp run build:resource-monitor` once.
