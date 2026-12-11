import {
  ANTIGRAVITY_DEFAULT_MODEL,
  ProviderDriverKind,
  ProviderInstanceId,
  type ForkUpdateApplyResult,
  type ForkUpdateCheckResult,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  buildForkBuildFailurePrompt,
  buildForkConflictPrompt,
  buildForkDirtyUpdatePrompt,
  formatPendingCommitsSummary,
  normalizeRepoPath,
  selectAntigravityModelSelection,
} from "./forkUpdate.logic";

function makeProvider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    driver: ProviderDriverKind.make("antigravity"),
    instanceId: ProviderInstanceId.make("antigravity_default"),
    label: "Antigravity",
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-11T00:00:00.000Z",
    models: [
      {
        slug: ANTIGRAVITY_DEFAULT_MODEL,
        name: "Default",
        isCustom: false,
        supportsReasoning: false,
      },
      {
        slug: "gemini-4-neon",
        name: "Gemini 4 Neon",
        isCustom: false,
        isDefault: true,
        supportsReasoning: true,
      },
    ],
    slashCommands: [],
    skills: [],
    ...overrides,
  } as ServerProvider;
}

describe("forkUpdate.logic", () => {
  it("normalizes trailing slashes on repo paths", () => {
    expect(normalizeRepoPath("/home/user/Repos/t3code/")).toBe("/home/user/Repos/t3code");
    expect(normalizeRepoPath("/home/user/Repos/t3code")).toBe("/home/user/Repos/t3code");
  });

  it("selects the enabled Antigravity provider and default non-sentinel model", () => {
    const selection = selectAntigravityModelSelection([
      makeProvider({
        driver: ProviderDriverKind.make("claudeAgent"),
        instanceId: ProviderInstanceId.make("claude"),
      }),
      makeProvider({
        instanceId: ProviderInstanceId.make("antigravity_disabled"),
        enabled: false,
      }),
      makeProvider({
        instanceId: ProviderInstanceId.make("antigravity_active"),
        enabled: true,
      }),
    ]);

    expect(selection).toEqual({
      instanceId: ProviderInstanceId.make("antigravity_active"),
      model: "gemini-4-neon",
    });
  });

  it("returns null when no Antigravity provider is configured", () => {
    expect(
      selectAntigravityModelSelection([
        makeProvider({
          driver: ProviderDriverKind.make("codex"),
          instanceId: ProviderInstanceId.make("codex"),
        }),
      ]),
    ).toBeNull();
  });

  it("builds a conflict prompt with conflicted files and FORK.md steps", () => {
    const result: ForkUpdateApplyResult = {
      status: "conflicts",
      repoDir: "/home/user/Repos/t3code",
      message: "Rebase hit conflicts",
      installedCommit: "abc1234",
      conflictedFiles: ["apps/web/src/index.css", "apps/web/src/components/ChatView.tsx"],
      dirtyFiles: [],
      details: "CONFLICT (content): Merge conflict in apps/web/src/index.css",
    };

    const prompt = buildForkConflictPrompt(result);
    expect(prompt).toContain("apps/web/src/index.css");
    expect(prompt).toContain("apps/web/src/components/ChatView.tsx");
    expect(prompt).toContain("FORK.md");
    expect(prompt).toContain("git rebase --continue");
    expect(prompt).toContain("scripts/local-install.sh");
  });

  it("builds a build failure prompt with error output", () => {
    const result: ForkUpdateApplyResult = {
      status: "build-failed",
      repoDir: "/home/user/Repos/t3code",
      message: "Install failed",
      installedCommit: "abc1234",
      conflictedFiles: [],
      dirtyFiles: [],
      details: "TS2307: Cannot find module",
    };

    const prompt = buildForkBuildFailurePrompt(result);
    expect(prompt).toContain("TS2307: Cannot find module");
    expect(prompt).toContain("scripts/local-install.sh");
  });

  it("builds a dirty working tree prompt listing dirty files", () => {
    const result: ForkUpdateApplyResult = {
      status: "dirty",
      repoDir: "/home/user/Repos/t3code",
      message: "Dirty",
      installedCommit: "abc1234",
      conflictedFiles: [],
      dirtyFiles: ["apps/web/src/components/ChatView.tsx"],
      details: null,
    };

    const prompt = buildForkDirtyUpdatePrompt(result);
    expect(prompt).toContain("apps/web/src/components/ChatView.tsx");
    expect(prompt).toContain("FORK.md");
  });

  it("formats up to 5 pending commits with overflow count", () => {
    const check: ForkUpdateCheckResult = {
      available: true,
      repoDir: "/home/user/Repos/t3code",
      branch: "custom",
      customHead: "1111111",
      upstreamHead: "2222222",
      installedCommit: "1111111",
      behindCount: 7,
      aheadCount: 2,
      pendingCommits: [
        { hash: "a1", subject: "one" },
        { hash: "a2", subject: "two" },
        { hash: "a3", subject: "three" },
        { hash: "a4", subject: "four" },
        { hash: "a5", subject: "five" },
        { hash: "a6", subject: "six" },
      ],
      dirtyFiles: [],
      rebaseInProgress: false,
      needsInstall: false,
      checkedAt: "2026-12-11T00:00:00.000Z",
    };

    expect(formatPendingCommitsSummary(check)).toBe(
      "a1 one\na2 two\na3 three\na4 four\na5 five\n+2 more",
    );
  });
});
