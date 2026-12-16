/* oxlint-disable t3code/no-untranslated-copy -- personal fork UI kept out of upstream i18n catalogs to avoid rebase conflicts */
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  type ForkUpdateApplyResult,
  type ForkUpdateCheckResult,
  type ProjectId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  ArrowUpCircleIcon,
  CheckCircle2Icon,
  GitBranchIcon,
  Loader2Icon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import { cn, newMessageId, newProjectId, newThreadId } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProjects } from "../../state/entities";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../../state/environments";
import {
  forkUpdateApplyCommand,
  forkUpdateCheckCommand,
  forkUpdateUiStateAtom,
  type ForkUpdateUiState,
} from "../../state/forkUpdate";
import { projectEnvironment } from "../../state/projects";
import { primaryServerProvidersAtom } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { SidebarMenuItem } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  buildForkBuildFailurePrompt,
  buildForkConflictPrompt,
  buildForkDirtyUpdatePrompt,
  formatPendingCommitsSummary,
  normalizeRepoPath,
  selectAntigravityModelSelection,
} from "./forkUpdate.logic";

function updateForkUiState(patch: Partial<ForkUpdateUiState>): void {
  const current = appAtomRegistry.get(forkUpdateUiStateAtom);
  appAtomRegistry.set(forkUpdateUiStateAtom, { ...current, ...patch });
}

export function SidebarForkUpdatePill() {
  const m = useMessages();
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const projects = useProjects();
  const uiState = useAtomValue(forkUpdateUiStateAtom);

  const checkForkUpdate = useAtomCommand(forkUpdateCheckCommand, { reportFailure: false });
  const applyForkUpdate = useAtomCommand(forkUpdateApplyCommand, { reportFailure: false });
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });

  const isPrimaryConnected =
    environmentId !== null && connectedEnvironmentIds.includes(environmentId);

  const runCheck = async (options?: { readonly silent?: boolean }) => {
    if (environmentId === null) return;
    const current = appAtomRegistry.get(forkUpdateUiStateAtom);
    if (current.phase === "checking" || current.phase === "updating") return;

    updateForkUiState({ phase: "checking", error: null });
    const exit = await checkForkUpdate({ environmentId, input: {} });
    if (exit._tag === "Failure") {
      const error = squashAtomCommandFailure(exit);
      const description = thrownErrorMessage(error, m) ?? "Could not check upstream for updates.";
      updateForkUiState({ phase: "idle", error: description });
      if (!options?.silent) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Fork update check failed",
            description,
          }),
        );
      }
      return;
    }

    const result: ForkUpdateCheckResult = exit.value;
    updateForkUiState({
      check: result,
      phase: "idle",
      error: null,
    });
  };

  const runAutoCheck = useEffectEvent((targetEnvironmentId: string) => {
    const current = appAtomRegistry.get(forkUpdateUiStateAtom);
    if (current.autoCheckedEnvironmentId === targetEnvironmentId) return;
    updateForkUiState({ autoCheckedEnvironmentId: targetEnvironmentId });
    void runCheck({ silent: true });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-check upstream once when entering T3 and connecting to the primary environment
  useEffect(() => {
    if (!isPrimaryConnected || environmentId === null) return;
    runAutoCheck(environmentId);
  }, [environmentId, isPrimaryConnected]);

  const launchAntigravityHandoff = async (
    title: string,
    prompt: string,
    repoDir: string,
  ): Promise<boolean> => {
    if (environmentId === null) return false;

    const modelSelection = selectAntigravityModelSelection(providers);
    if (modelSelection === null) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Antigravity provider not available",
          description:
            "Enable the Antigravity provider in Settings to resolve fork update conflicts automatically.",
        }),
      );
      return false;
    }

    const normalizedRepoDir = normalizeRepoPath(repoDir);
    let projectId: ProjectId | null =
      projects.find(
        (project) =>
          project.environmentId === environmentId &&
          normalizeRepoPath(project.workspaceRoot) === normalizedRepoDir,
      )?.id ?? null;

    if (projectId === null) {
      const createdProjectId = newProjectId();
      const created = await createProject({
        environmentId,
        input: {
          projectId: createdProjectId,
          title: "t3code",
          workspaceRoot: normalizedRepoDir,
        },
      });
      if (created._tag === "Failure") {
        const error = squashAtomCommandFailure(created);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not open fork project",
            description:
              thrownErrorMessage(error, m) ??
              `Add ${normalizedRepoDir} as a project to let Antigravity resolve conflicts.`,
          }),
        );
        return false;
      }
      projectId = createdProjectId;
    }

    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const started = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: prompt,
          attachments: [],
        },
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        bootstrap: {
          createThread: {
            projectId,
            title,
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: "custom",
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
      },
    });

    if (started._tag === "Failure") {
      const error = squashAtomCommandFailure(started);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not start Antigravity agent",
          description: thrownErrorMessage(error, m) ?? "Failed to start conflict resolution.",
        }),
      );
      return false;
    }

    updateForkUiState({ phase: "handoff" });
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
    return true;
  };

  const handleApplyResult = async (result: ForkUpdateApplyResult) => {
    if (result.status === "installed") {
      updateForkUiState({ phase: "installed", error: null });
      toastManager.add(
        stackedThreadToast({
          type: "success",
          title: "Fork updated and installed",
          description: "Restart T3 Code (Fork) to load the new build.",
        }),
      );
      void runCheck({ silent: true });
      return;
    }

    if (result.status === "up-to-date") {
      updateForkUiState({ phase: "idle", error: null });
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: "Fork is up to date",
          description: result.message,
        }),
      );
      void runCheck({ silent: true });
      return;
    }

    if (result.status === "conflicts") {
      const launched = await launchAntigravityHandoff(
        "Resolve upstream fork update conflicts",
        buildForkConflictPrompt(result),
        result.repoDir,
      );
      if (launched) {
        toastManager.add(
          stackedThreadToast({
            type: "info",
            title: "Antigravity is resolving conflicts",
            description: "Opened an Antigravity thread to finish the upstream rebase.",
          }),
        );
      } else {
        updateForkUiState({ phase: "idle" });
      }
      return;
    }

    if (result.status === "build-failed") {
      const launched = await launchAntigravityHandoff(
        "Fix fork build after upstream update",
        buildForkBuildFailurePrompt(result),
        result.repoDir,
      );
      if (launched) {
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: "Antigravity is fixing the fork build",
            description: "Rebase succeeded, but rebuilding the AppImage failed.",
          }),
        );
      } else {
        updateForkUiState({ phase: "idle" });
      }
      return;
    }

    // Dirty working tree: warn and offer a one-click handoff to Antigravity.
    updateForkUiState({ phase: "idle" });
    const toastId = toastManager.add(
      stackedThreadToast({
        type: "warning",
        title: "Uncommitted changes in fork repo",
        description: `${result.dirtyFiles.length} modified file(s) in ${result.repoDir}. Commit/stash or let Antigravity help.`,
        actionProps: {
          children: "Use Antigravity",
          onClick: () => {
            toastManager.close(toastId);
            void launchAntigravityHandoff(
              "Update fork with uncommitted changes",
              buildForkDirtyUpdatePrompt(result),
              result.repoDir,
            );
          },
        },
      }),
    );
  };

  const handleClick = async () => {
    if (environmentId === null) return;
    if (uiState.phase === "checking" || uiState.phase === "updating") return;

    const check = uiState.check;
    const hasActionableUpdate =
      check !== null && (check.behindCount > 0 || check.needsInstall || check.rebaseInProgress);

    if (!hasActionableUpdate) {
      await runCheck({ silent: false });
      return;
    }

    updateForkUiState({ phase: "updating", error: null });
    const exit = await applyForkUpdate({ environmentId, input: {} });
    if (exit._tag === "Failure") {
      const error = squashAtomCommandFailure(exit);
      const description = thrownErrorMessage(error, m) ?? "Fork update failed.";
      updateForkUiState({ phase: "idle", error: description });
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Fork update failed",
          description,
        }),
      );
      return;
    }

    await handleApplyResult(exit.value);
  };

  if (!isPrimaryConnected) return null;
  if (uiState.check !== null && !uiState.check.available) return null;

  const check = uiState.check;
  const isBusy = uiState.phase === "checking" || uiState.phase === "updating";
  const hasUpstreamUpdates = (check?.behindCount ?? 0) > 0;
  const hasConflicts = check?.rebaseInProgress === true;
  const needsInstall = check?.needsInstall === true;
  const isInstalled = uiState.phase === "installed";

  const showPill =
    uiState.phase === "updating" ||
    isInstalled ||
    hasUpstreamUpdates ||
    hasConflicts ||
    needsInstall;

  const pendingSummary = check ? formatPendingCommitsSummary(check) : null;
  const tooltipTitle =
    uiState.phase === "updating"
      ? "Updating fork from upstream and building AppImage…"
      : uiState.phase === "checking"
        ? "Checking upstream for fork updates…"
        : isInstalled
          ? "Fork updated. Restart T3 Code (Fork) to load the new build."
          : hasConflicts
            ? "Fork rebase has conflicts. Click to resolve with Antigravity."
            : hasUpstreamUpdates
              ? `${check?.behindCount ?? 0} upstream commit(s) available. Click to update fork.`
              : needsInstall
                ? "Local custom branch has changes not yet installed. Click to rebuild AppImage."
                : "Fork is up to date with upstream. Click to check again.";

  const pillLabel =
    uiState.phase === "updating"
      ? "Updating…"
      : isInstalled
        ? "Restart T3"
        : hasConflicts
          ? "Resolve conflicts"
          : hasUpstreamUpdates
            ? `Update (${check?.behindCount})`
            : "Install build";

  const icon = isBusy ? (
    <Loader2Icon className="size-3.5 animate-spin" />
  ) : isInstalled ? (
    <CheckCircle2Icon className="size-3.5 text-success" />
  ) : hasConflicts ? (
    <TriangleAlertIcon className="size-3.5 text-warning" />
  ) : hasUpstreamUpdates || needsInstall ? (
    <ArrowUpCircleIcon className="size-3.5" />
  ) : check !== null ? (
    <GitBranchIcon className="size-3.5" />
  ) : (
    <RefreshCwIcon className="size-3.5" />
  );

  return (
    <SidebarMenuItem className="ml-auto shrink-0">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              aria-label={tooltipTitle}
              className={cn(
                "inline-flex h-7 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60",
                showPill
                  ? hasConflicts
                    ? "bg-warning/15 px-2.5 text-warning hover:bg-warning/25"
                    : isInstalled
                      ? "bg-success/15 px-2.5 text-success hover:bg-success/25"
                      : "bg-primary/15 px-2.5 text-primary hover:bg-primary/25"
                  : "w-7 text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
              data-testid="sidebar-fork-update-button"
              disabled={isBusy}
              onClick={() => void handleClick()}
              type="button"
            >
              {icon}
              {showPill ? <span className="truncate">{pillLabel}</span> : null}
            </button>
          }
        />
        <TooltipPopup side="top">
          <div className="max-w-xs space-y-1">
            <div className="font-medium">{tooltipTitle}</div>
            {pendingSummary ? (
              <pre className="whitespace-pre-wrap font-mono text-2xs text-muted-foreground">
                {pendingSummary}
              </pre>
            ) : null}
          </div>
        </TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}
