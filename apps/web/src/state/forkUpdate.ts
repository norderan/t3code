import { WS_METHODS, type ForkUpdateCheckResult } from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";

export type ForkUpdatePhase = "idle" | "checking" | "updating" | "installed" | "handoff";

export interface ForkUpdateUiState {
  readonly check: ForkUpdateCheckResult | null;
  readonly phase: ForkUpdatePhase;
  readonly error: string | null;
  readonly autoCheckedEnvironmentId: string | null;
}

export const forkUpdateUiStateAtom = Atom.make<ForkUpdateUiState>({
  check: null,
  phase: "idle",
  error: null,
  autoCheckedEnvironmentId: null,
}).pipe(Atom.keepAlive, Atom.withLabel("fork-update-ui-state"));

export const forkUpdateCheckCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:fork-update:check",
  tag: WS_METHODS.forkUpdateCheck,
});

export const forkUpdateApplyCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:fork-update:apply",
  tag: WS_METHODS.forkUpdateApply,
});
