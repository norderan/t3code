import {
  ANTIGRAVITY_DEFAULT_MODEL,
  type ForkUpdateApplyResult,
  type ForkUpdateCheckResult,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";

export function normalizeRepoPath(input: string): string {
  return input.replace(/\/+$/, "");
}

export function selectAntigravityModelSelection(
  providers: ReadonlyArray<ServerProvider>,
): ModelSelection | null {
  const provider =
    providers.find((candidate) => candidate.driver === "antigravity" && candidate.enabled) ??
    providers.find((candidate) => candidate.driver === "antigravity");
  if (!provider) return null;

  const availableModels = provider.models.filter(
    (option) => option.slug !== ANTIGRAVITY_DEFAULT_MODEL,
  );
  const model =
    availableModels.find((option) => option.isDefault)?.slug ??
    availableModels.find((option) => option.aliases?.includes(ANTIGRAVITY_DEFAULT_MODEL))?.slug ??
    availableModels[0]?.slug ??
    ANTIGRAVITY_DEFAULT_MODEL;

  return {
    instanceId: provider.instanceId,
    model,
  };
}

export function buildForkConflictPrompt(result: ForkUpdateApplyResult): string {
  const filesList =
    result.conflictedFiles.length > 0
      ? result.conflictedFiles.map((file) => `- \`${file}\``).join("\n")
      : "- (run `git status` to inspect conflicted files)";

  const detailsBlock = result.details
    ? `\nGit rebase output:\n\`\`\`\n${result.details}\n\`\`\`\n`
    : "";

  return [
    "An upstream fork update (`git rebase main` on `custom`) hit merge conflicts and paused with the rebase in progress.",
    "",
    "Conflicted files:",
    filesList,
    detailsBlock.trimEnd(),
    "Please finish the fork update following `FORK.md`:",
    "1. Read `FORK.md` (especially the 'Changes to upstream files' table) so every fork feature is preserved.",
    "2. Resolve all merge conflicts, stage the resolved files (`git add <file>`), and run `git rebase --continue` (repeating if subsequent commits conflict).",
    "3. Run `vp i` and discard `pnpm-lock.yaml` noise (`git checkout -- pnpm-lock.yaml`) unless a dependency was intentionally changed.",
    "4. Run `vp run check:changed` to verify types and tests pass.",
    "5. Push `custom` with `git push --force-with-lease origin custom`.",
    "6. Run `scripts/local-install.sh` (with a 10-minute timeout) to rebuild and install the AppImage, then tell me to restart **T3 Code (Fork)**.",
  ]
    .filter((line, index, arr) => !(line === "" && arr[index - 1] === ""))
    .join("\n");
}

export function buildForkBuildFailurePrompt(result: ForkUpdateApplyResult): string {
  const detailsBlock = result.details
    ? `\nFailure output:\n\`\`\`\n${result.details}\n\`\`\`\n`
    : "";

  return [
    "The fork rebased cleanly onto `upstream/main`, but finishing the update (push or `scripts/local-install.sh`) failed.",
    detailsBlock.trimEnd(),
    "Please diagnose and fix the failure following `FORK.md`:",
    "1. Inspect the error above and fix any compatibility break with upstream while preserving fork features.",
    "2. Run `vp run check:changed` to verify types and tests pass.",
    "3. Commit any fix on `custom` (leaving out `pnpm-lock.yaml` noise) and push with `git push --force-with-lease origin custom`.",
    "4. Run `scripts/local-install.sh` (with a 10-minute timeout) to rebuild and install the AppImage, then tell me to restart **T3 Code (Fork)**.",
  ]
    .filter((line, index, arr) => !(line === "" && arr[index - 1] === ""))
    .join("\n");
}

export function buildForkDirtyUpdatePrompt(result: ForkUpdateApplyResult): string {
  const filesList =
    result.dirtyFiles.length > 0
      ? result.dirtyFiles.map((file) => `- \`${file}\``).join("\n")
      : "- (run `git status` to inspect local changes)";

  return [
    "I clicked Update Fork, but the repo has uncommitted local changes:",
    filesList,
    "",
    "Please help me safely update the fork from upstream following `FORK.md`:",
    "1. Inspect `git status` and `git diff`. Stash or commit the local work safely as appropriate (never discard real work).",
    "2. Fetch `upstream`, fast-forward `main` to `upstream/main` and push `origin main`, then rebase `custom` onto `main` and resolve any conflicts.",
    "3. Run `vp i` (discarding `pnpm-lock.yaml` noise if unchanged), verify with `vp run check:changed`, and push `custom` with `git push --force-with-lease origin custom`.",
    "4. Run `scripts/local-install.sh` (with a 10-minute timeout) to install the updated AppImage, and restore any stashed work if applicable.",
  ].join("\n");
}

export function formatPendingCommitsSummary(check: ForkUpdateCheckResult): string | null {
  if (check.pendingCommits.length === 0) return null;
  const lines = check.pendingCommits
    .slice(0, 5)
    .map((commit) => `${commit.hash} ${commit.subject}`);
  const remaining = check.behindCount - lines.length;
  if (remaining > 0) {
    lines.push(`+${remaining} more`);
  }
  return lines.join("\n");
}
