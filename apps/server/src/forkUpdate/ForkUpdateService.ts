import * as NodeOS from "node:os";
import {
  ForkUpdateError,
  type ForkUpdateApplyResult,
  type ForkUpdateCheckResult,
  type ForkUpdateCommit,
} from "@t3tools/contracts";
import {
  Config,
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Semaphore,
} from "effect";
import * as ProcessRunner from "../processRunner.ts";

const GIT_TIMEOUT = "60 seconds" as const;
const GIT_FETCH_TIMEOUT = "5 minutes" as const;
const INSTALL_TIMEOUT = "10 minutes" as const;
const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
const MAX_DETAILS_CHARS = 4_000;
const MAX_PENDING_COMMITS = 10;

interface CommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ForkUpdateServiceOptions {
  readonly repoDir?: string;
  readonly desktopEntryPath?: string;
  readonly installCommand?: readonly [string, ...string[]];
}

export interface ForkUpdateServiceShape {
  readonly check: () => Effect.Effect<ForkUpdateCheckResult, ForkUpdateError>;
  readonly apply: () => Effect.Effect<ForkUpdateApplyResult, ForkUpdateError>;
}

export class ForkUpdateService extends Context.Service<ForkUpdateService, ForkUpdateServiceShape>()(
  "t3/forkUpdate/ForkUpdateService",
) {}

export function parseInstalledCommitFromDesktopEntry(contents: string): string | null {
  for (const line of contents.split(/\r?\n/)) {
    if (!line.startsWith("Comment=")) continue;
    const match = /@\s*([0-9a-f]{7,40})\b/i.exec(line);
    if (match?.[1]) return match[1];
  }
  return null;
}

function trimDetails(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= MAX_DETAILS_CHARS) return trimmed;
  return `…\n${trimmed.slice(-MAX_DETAILS_CHARS)}`;
}

function combineOutput(result: CommandResult): string {
  return [result.stdout.trim(), result.stderr.trim()].filter((part) => part.length > 0).join("\n");
}

function parseDirtyFiles(porcelainOutput: string): {
  readonly dirtyFiles: ReadonlyArray<string>;
  readonly onlyLockfileDirty: boolean;
} {
  const allFiles: string[] = [];
  for (const rawLine of porcelainOutput.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    const filePath = rawLine.slice(3).trim();
    if (filePath.length > 0) allFiles.push(filePath);
  }
  const nonLockFiles = allFiles.filter((filePath) => filePath !== "pnpm-lock.yaml");
  return {
    dirtyFiles: nonLockFiles,
    onlyLockfileDirty: allFiles.length > 0 && nonLockFiles.length === 0,
  };
}

function parsePendingCommits(logOutput: string): ReadonlyArray<ForkUpdateCommit> {
  const commits: ForkUpdateCommit[] = [];
  for (const line of logOutput.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const tabIndex = trimmed.indexOf("\t");
    if (tabIndex <= 0) continue;
    const hash = trimmed.slice(0, tabIndex).trim();
    const subject = trimmed.slice(tabIndex + 1).trim();
    if (hash.length > 0) {
      commits.push({ hash, subject });
    }
  }
  return commits;
}

export const make = Effect.fn("ForkUpdateService.make")(function* (
  options: ForkUpdateServiceOptions = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const processRunner = yield* ProcessRunner.ProcessRunner;

  const configuredDirOption = yield* Config.option(Config.String("T3CODE_FORK_REPO_DIR")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const configuredDir = Option.getOrUndefined(configuredDirOption)?.trim();
  const repoDir =
    options.repoDir ??
    (configuredDir && configuredDir.length > 0
      ? path.resolve(configuredDir)
      : path.join(NodeOS.homedir(), "Repos", "t3code"));
  const desktopEntryPath =
    options.desktopEntryPath ??
    path.join(NodeOS.homedir(), ".local", "share", "applications", "t3code-fork.desktop");
  const installCommand = options.installCommand ?? (["bash", "scripts/local-install.sh"] as const);
  const lock = yield* Semaphore.make(1);

  const runCommand = (
    command: string,
    args: readonly string[],
    timeout: typeof GIT_TIMEOUT | typeof GIT_FETCH_TIMEOUT | typeof INSTALL_TIMEOUT,
  ): Effect.Effect<CommandResult, ForkUpdateError> =>
    processRunner
      .run({
        command,
        args,
        cwd: repoDir,
        timeout,
        maxOutputBytes: MAX_OUTPUT_BYTES,
        outputMode: "truncate",
        env: { GIT_TERMINAL_PROMPT: "0" },
      })
      .pipe(
        Effect.map((output) => ({
          code: output.code ?? 1,
          stdout: output.stdout,
          stderr: output.stderr,
        })),
        Effect.mapError(
          (error) =>
            new ForkUpdateError({
              message: `Failed to run "${command} ${args.join(" ")}": ${error.message}`,
            }),
        ),
      );

  const git = (args: readonly string[]) => runCommand("git", args, GIT_TIMEOUT);

  const readInstalledCommit = (): Effect.Effect<string | null> =>
    fs.readFileString(desktopEntryPath).pipe(
      Effect.map(parseInstalledCommitFromDesktopEntry),
      Effect.orElseSucceed(() => null),
    );

  const isRebaseInProgress = (): Effect.Effect<boolean> =>
    Effect.all([
      fs.exists(path.join(repoDir, ".git", "rebase-merge")),
      fs.exists(path.join(repoDir, ".git", "rebase-apply")),
    ]).pipe(
      Effect.map(([mergeExists, applyExists]) => mergeExists || applyExists),
      Effect.orElseSucceed(() => false),
    );

  const nowIso = (): Effect.Effect<string> => DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const unavailableResult = (): Effect.Effect<ForkUpdateCheckResult> =>
    nowIso().pipe(
      Effect.map((checkedAt) => ({
        available: false,
        repoDir,
        branch: "",
        customHead: null,
        upstreamHead: null,
        installedCommit: null,
        behindCount: 0,
        aheadCount: 0,
        pendingCommits: [],
        dirtyFiles: [],
        rebaseInProgress: false,
        needsInstall: false,
        checkedAt,
      })),
    );

  const inspectRepo = Effect.fn("ForkUpdateService.inspectRepo")(function* (
    fetchUpstream: boolean,
  ) {
    const hasGitDir = yield* fs
      .exists(path.join(repoDir, ".git"))
      .pipe(Effect.orElseSucceed(() => false));
    if (!hasGitDir) {
      return yield* unavailableResult();
    }

    const [remoteCheck, customRefCheck] = yield* Effect.all([
      git(["remote", "get-url", "upstream"]),
      git(["rev-parse", "--verify", "refs/heads/custom"]),
    ]);
    if (remoteCheck.code !== 0 || customRefCheck.code !== 0) {
      return yield* unavailableResult();
    }

    if (fetchUpstream) {
      const fetched = yield* runCommand(
        "git",
        ["fetch", "--no-tags", "upstream", "+refs/heads/main:refs/remotes/upstream/main"],
        GIT_FETCH_TIMEOUT,
      );
      if (fetched.code !== 0) {
        return yield* new ForkUpdateError({
          message: `git fetch upstream main failed: ${combineOutput(fetched) || `exit ${fetched.code}`}`,
        });
      }
    }

    const [
      branchRes,
      customHeadRes,
      upstreamHeadRes,
      behindRes,
      aheadRes,
      pendingLogRes,
      statusRes,
      installedCommit,
      rebaseInProgress,
      checkedAt,
    ] = yield* Effect.all([
      git(["rev-parse", "--abbrev-ref", "HEAD"]),
      git(["rev-parse", "--short", "custom"]),
      git(["rev-parse", "--short", "upstream/main"]),
      git(["rev-list", "--count", "custom..upstream/main"]),
      git(["rev-list", "--count", "upstream/main..custom"]),
      git([
        "log",
        `--max-count=${MAX_PENDING_COMMITS}`,
        "--format=%h\t%s",
        "custom..upstream/main",
      ]),
      git(["status", "--porcelain"]),
      readInstalledCommit(),
      isRebaseInProgress(),
      nowIso(),
    ]);

    const branch = branchRes.code === 0 ? branchRes.stdout.trim() : "";
    const customHead = customHeadRes.code === 0 ? customHeadRes.stdout.trim() || null : null;
    const upstreamHead = upstreamHeadRes.code === 0 ? upstreamHeadRes.stdout.trim() || null : null;
    const behindCount =
      behindRes.code === 0 ? Math.max(0, Number.parseInt(behindRes.stdout.trim(), 10) || 0) : 0;
    const aheadCount =
      aheadRes.code === 0 ? Math.max(0, Number.parseInt(aheadRes.stdout.trim(), 10) || 0) : 0;
    const pendingCommits =
      pendingLogRes.code === 0 ? parsePendingCommits(pendingLogRes.stdout) : [];
    const { dirtyFiles } = parseDirtyFiles(statusRes.stdout);
    const needsInstall =
      installedCommit !== null &&
      customHead !== null &&
      !customHead.startsWith(installedCommit) &&
      !installedCommit.startsWith(customHead);

    return {
      available: true,
      repoDir,
      branch,
      customHead,
      upstreamHead,
      installedCommit,
      behindCount,
      aheadCount,
      pendingCommits,
      dirtyFiles,
      rebaseInProgress,
      needsInstall,
      checkedAt,
    } satisfies ForkUpdateCheckResult;
  });

  const listConflictedFiles = Effect.fn("ForkUpdateService.listConflictedFiles")(function* () {
    const res = yield* git(["diff", "--name-only", "--diff-filter=U"]);
    if (res.code !== 0) return [] as ReadonlyArray<string>;
    return res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  });

  const check: ForkUpdateServiceShape["check"] = Effect.fn("ForkUpdateService.check")(function* () {
    return yield* lock.withPermits(1)(inspectRepo(true));
  });

  const apply: ForkUpdateServiceShape["apply"] = Effect.fn("ForkUpdateService.apply")(function* () {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const preflight = yield* inspectRepo(false);
        if (!preflight.available) {
          return yield* new ForkUpdateError({
            message: `Fork repository not found or missing upstream/custom at ${repoDir}.`,
          });
        }

        if (preflight.rebaseInProgress) {
          const conflictedFiles = yield* listConflictedFiles();
          const statusRes = yield* git(["status", "--short"]);
          return {
            status: "conflicts",
            repoDir,
            message: "A git rebase is already in progress and needs conflict resolution.",
            installedCommit: preflight.installedCommit,
            conflictedFiles,
            dirtyFiles: preflight.dirtyFiles,
            details: trimDetails(combineOutput(statusRes)),
          } satisfies ForkUpdateApplyResult;
        }

        const statusRes = yield* git(["status", "--porcelain"]);
        const { dirtyFiles, onlyLockfileDirty } = parseDirtyFiles(statusRes.stdout);
        if (dirtyFiles.length > 0) {
          return {
            status: "dirty",
            repoDir,
            message: "Commit or stash local changes before updating from upstream.",
            installedCommit: preflight.installedCommit,
            conflictedFiles: [],
            dirtyFiles,
            details: null,
          } satisfies ForkUpdateApplyResult;
        }
        if (onlyLockfileDirty) {
          yield* git(["checkout", "--", "pnpm-lock.yaml"]);
        }

        const latest = yield* inspectRepo(true);
        if (latest.behindCount === 0 && !latest.needsInstall) {
          return {
            status: "up-to-date",
            repoDir,
            message: "Your fork is already up to date with upstream.",
            installedCommit: latest.installedCommit,
            conflictedFiles: [],
            dirtyFiles: [],
            details: null,
          } satisfies ForkUpdateApplyResult;
        }

        if (latest.behindCount > 0) {
          const switchMain = yield* git(["switch", "main"]);
          if (switchMain.code !== 0) {
            return yield* new ForkUpdateError({
              message: `Failed to switch to main: ${combineOutput(switchMain)}`,
            });
          }

          const mergeMain = yield* git(["merge", "--ff-only", "upstream/main"]);
          if (mergeMain.code !== 0) {
            yield* git(["switch", "custom"]);
            return yield* new ForkUpdateError({
              message: `Could not fast-forward main to upstream/main: ${combineOutput(mergeMain)}`,
            });
          }

          // Push updated main to origin when available; ignore if offline/no origin push.
          yield* git(["push", "origin", "main"]);

          const switchCustom = yield* git(["switch", "custom"]);
          if (switchCustom.code !== 0) {
            return yield* new ForkUpdateError({
              message: `Failed to switch back to custom: ${combineOutput(switchCustom)}`,
            });
          }

          const rebase = yield* git(["rebase", "main"]);
          if (rebase.code !== 0) {
            const conflictedFiles = yield* listConflictedFiles();
            return {
              status: "conflicts",
              repoDir,
              message: "Rebasing custom onto upstream/main hit merge conflicts.",
              installedCommit: latest.installedCommit,
              conflictedFiles,
              dirtyFiles: [],
              details: trimDetails(combineOutput(rebase)),
            } satisfies ForkUpdateApplyResult;
          }

          const pushCustom = yield* git(["push", "--force-with-lease", "origin", "custom"]);
          if (pushCustom.code !== 0) {
            return {
              status: "build-failed",
              repoDir,
              message: "Rebase succeeded, but pushing custom to origin failed.",
              installedCommit: latest.installedCommit,
              conflictedFiles: [],
              dirtyFiles: [],
              details: trimDetails(combineOutput(pushCustom)),
            } satisfies ForkUpdateApplyResult;
          }
        } else if (latest.branch !== "custom") {
          const switchCustom = yield* git(["switch", "custom"]);
          if (switchCustom.code !== 0) {
            return yield* new ForkUpdateError({
              message: `Failed to switch to custom: ${combineOutput(switchCustom)}`,
            });
          }
        }

        const [installBin, ...installArgs] = installCommand;
        const installRes = yield* runCommand(installBin, installArgs, INSTALL_TIMEOUT);

        // Clean up known pnpm-lock.yaml noise produced by `vp i` on this machine.
        const postStatus = yield* git(["status", "--porcelain"]);
        if (parseDirtyFiles(postStatus.stdout).onlyLockfileDirty) {
          yield* git(["checkout", "--", "pnpm-lock.yaml"]);
        }

        if (installRes.code !== 0) {
          return {
            status: "build-failed",
            repoDir,
            message: "Rebase succeeded, but rebuilding and installing the AppImage failed.",
            installedCommit: yield* readInstalledCommit(),
            conflictedFiles: [],
            dirtyFiles: [],
            details: trimDetails(combineOutput(installRes)),
          } satisfies ForkUpdateApplyResult;
        }

        const newHeadRes = yield* git(["rev-parse", "--short", "HEAD"]);
        const installedCommit =
          (yield* readInstalledCommit()) ??
          (newHeadRes.code === 0 ? newHeadRes.stdout.trim() || null : null);

        return {
          status: "installed",
          repoDir,
          message: "Fork updated and installed. Restart T3 Code (Fork) to use the new build.",
          installedCommit,
          conflictedFiles: [],
          dirtyFiles: [],
          details: null,
        } satisfies ForkUpdateApplyResult;
      }),
    );
  });

  return ForkUpdateService.of({ check, apply });
});

export const layer = Layer.effect(ForkUpdateService, make()).pipe(
  Layer.provide(ProcessRunner.layer),
);
