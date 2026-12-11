import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect } from "vite-plus/test";
import * as ProcessRunner from "../processRunner.ts";
import { make, parseInstalledCommitFromDesktopEntry } from "./ForkUpdateService.ts";

const testLayer = Layer.mergeAll(
  NodeServices.layer,
  ProcessRunner.layer.pipe(Layer.provide(NodeServices.layer)),
);

const runGit = (cwd: string, args: readonly string[]) =>
  Effect.gen(function* () {
    const runner = yield* ProcessRunner.ProcessRunner;
    const output = yield* runner.run({
      command: "git",
      args,
      cwd,
      timeout: "30 seconds",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test User",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test User",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
    if (output.code !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${output.stdout}\n${output.stderr}`);
    }
    return output.stdout.trim();
  });

const createForkFixture = () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-fork-update-" });
    const upstreamBare = path.join(root, "upstream.git");
    const originBare = path.join(root, "origin.git");
    const upstreamWork = path.join(root, "upstream-work");
    const forkRepo = path.join(root, "fork");
    const desktopEntryPath = path.join(root, "t3code-fork.desktop");

    yield* fs.makeDirectory(upstreamBare);
    yield* fs.makeDirectory(originBare);
    yield* runGit(upstreamBare, ["init", "--bare", "--initial-branch=main"]);
    yield* runGit(originBare, ["init", "--bare", "--initial-branch=main"]);

    yield* runGit(root, ["clone", upstreamBare, upstreamWork]);
    yield* runGit(upstreamWork, ["checkout", "-b", "main"]);
    yield* fs.writeFileString(path.join(upstreamWork, "README.md"), "base\n");
    yield* fs.writeFileString(path.join(upstreamWork, "shared.txt"), "line 1\n");
    yield* runGit(upstreamWork, ["add", "."]);
    yield* runGit(upstreamWork, ["commit", "-m", "initial commit"]);
    yield* runGit(upstreamWork, ["push", "-u", "origin", "main"]);

    yield* runGit(root, ["clone", upstreamBare, forkRepo]);
    yield* runGit(forkRepo, ["remote", "rename", "origin", "upstream"]);
    yield* runGit(forkRepo, ["remote", "add", "origin", originBare]);
    yield* runGit(forkRepo, ["push", "-u", "origin", "main"]);
    yield* runGit(forkRepo, ["checkout", "-b", "custom"]);
    yield* fs.writeFileString(path.join(forkRepo, "fork-only.txt"), "custom feature\n");
    yield* runGit(forkRepo, ["add", "."]);
    yield* runGit(forkRepo, ["commit", "-m", "feat: fork feature"]);
    yield* runGit(forkRepo, ["push", "-u", "origin", "custom"]);

    const initialCustomHead = yield* runGit(forkRepo, ["rev-parse", "--short", "custom"]);
    yield* fs.writeFileString(
      desktopEntryPath,
      `[Desktop Entry]\nName=T3 Code (Fork)\nComment=Local build of custom @ ${initialCustomHead}\n`,
    );

    return {
      root,
      upstreamWork,
      forkRepo,
      desktopEntryPath,
      initialCustomHead,
    };
  });

describe("ForkUpdateService", () => {
  it("parses installed commit hash from desktop entry", () => {
    expect(
      parseInstalledCommitFromDesktopEntry(
        "[Desktop Entry]\nName=T3 Code (Fork)\nComment=Local build of custom @ c5d390b0e8\n",
      ),
    ).toBe("c5d390b0e8");
    expect(parseInstalledCommitFromDesktopEntry("[Desktop Entry]\nName=Other\n")).toBeNull();
  });

  it.layer(testLayer)((it) => {
    it.effect("returns available=false when repo directory does not exist", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-fork-missing-" });
          const service = yield* make({ repoDir: path.join(root, "nope") });
          const result = yield* service.check();
          expect(result.available).toBe(false);
          expect(result.behindCount).toBe(0);
        }),
      ),
    );

    it.effect("detects upstream commits and cleanly rebases + installs", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const fixture = yield* createForkFixture();

          yield* fs.writeFileString(path.join(fixture.upstreamWork, "upstream-new.txt"), "hello\n");
          yield* runGit(fixture.upstreamWork, ["add", "."]);
          yield* runGit(fixture.upstreamWork, ["commit", "-m", "feat: upstream improvement"]);
          yield* runGit(fixture.upstreamWork, ["push", "origin", "main"]);

          const installMarker = path.join(fixture.root, "installed.txt");
          const service = yield* make({
            repoDir: fixture.forkRepo,
            desktopEntryPath: fixture.desktopEntryPath,
            installCommand: [
              process.execPath,
              "-e",
              `const fs = require("node:fs"); const cp = require("node:child_process"); const sha = cp.execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim(); fs.writeFileSync(${JSON.stringify(installMarker)}, sha); fs.writeFileSync(${JSON.stringify(fixture.desktopEntryPath)}, "[Desktop Entry]\\nComment=Local build of custom @ " + sha + "\\n");`,
            ],
          });

          const check = yield* service.check();
          expect(check.available).toBe(true);
          expect(check.behindCount).toBe(1);
          expect(check.aheadCount).toBe(1);
          expect(check.pendingCommits).toHaveLength(1);
          expect(check.pendingCommits[0]?.subject).toBe("feat: upstream improvement");
          expect(check.needsInstall).toBe(false);

          const applied = yield* service.apply();
          expect(applied.status).toBe("installed");
          expect(applied.conflictedFiles).toEqual([]);
          expect(yield* fs.exists(installMarker)).toBe(true);
          expect(yield* fs.exists(path.join(fixture.forkRepo, "upstream-new.txt"))).toBe(true);
          expect(yield* fs.exists(path.join(fixture.forkRepo, "fork-only.txt"))).toBe(true);

          const afterCheck = yield* service.check();
          expect(afterCheck.behindCount).toBe(0);
          expect(afterCheck.needsInstall).toBe(false);
        }),
      ),
    );

    it.effect(
      "reports conflicts and leaves rebase in progress when upstream conflicts with custom",
      () =>
        Effect.scoped(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const path = yield* Path.Path;
            const fixture = yield* createForkFixture();

            yield* fs.writeFileString(path.join(fixture.forkRepo, "shared.txt"), "fork version\n");
            yield* runGit(fixture.forkRepo, ["add", "shared.txt"]);
            yield* runGit(fixture.forkRepo, ["commit", "-m", "feat: edit shared in fork"]);

            yield* fs.writeFileString(
              path.join(fixture.upstreamWork, "shared.txt"),
              "upstream version\n",
            );
            yield* runGit(fixture.upstreamWork, ["add", "shared.txt"]);
            yield* runGit(fixture.upstreamWork, ["commit", "-m", "feat: edit shared in upstream"]);
            yield* runGit(fixture.upstreamWork, ["push", "origin", "main"]);

            const service = yield* make({
              repoDir: fixture.forkRepo,
              desktopEntryPath: fixture.desktopEntryPath,
              installCommand: [process.execPath, "-e", "process.exit(0)"],
            });

            const applied = yield* service.apply();
            expect(applied.status).toBe("conflicts");
            expect(applied.conflictedFiles).toEqual(["shared.txt"]);
            expect(applied.details).toBeTruthy();

            const afterCheck = yield* service.check();
            expect(afterCheck.rebaseInProgress).toBe(true);
          }),
        ),
    );

    it.effect("blocks update when working tree has uncommitted non-lockfile changes", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const fixture = yield* createForkFixture();
          yield* fs.writeFileString(path.join(fixture.forkRepo, "README.md"), "uncommitted\n");

          const service = yield* make({
            repoDir: fixture.forkRepo,
            desktopEntryPath: fixture.desktopEntryPath,
            installCommand: [process.execPath, "-e", "process.exit(0)"],
          });

          const applied = yield* service.apply();
          expect(applied.status).toBe("dirty");
          expect(applied.dirtyFiles).toEqual(["README.md"]);
        }),
      ),
    );

    it.effect("returns build-failed when local-install command fails after clean rebase", () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const fixture = yield* createForkFixture();
          yield* fs.writeFileString(path.join(fixture.upstreamWork, "upstream-ok.txt"), "ok\n");
          yield* runGit(fixture.upstreamWork, ["add", "."]);
          yield* runGit(fixture.upstreamWork, ["commit", "-m", "chore: clean upstream commit"]);
          yield* runGit(fixture.upstreamWork, ["push", "origin", "main"]);

          const service = yield* make({
            repoDir: fixture.forkRepo,
            desktopEntryPath: fixture.desktopEntryPath,
            installCommand: [
              process.execPath,
              "-e",
              'console.error("typecheck failed in fork file"); process.exit(1);',
            ],
          });

          const applied = yield* service.apply();
          expect(applied.status).toBe("build-failed");
          expect(applied.details).toContain("typecheck failed in fork file");
        }),
      ),
    );
  });
});
