import * as Schema from "effect/Schema";
import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export class ForkUpdateError extends Schema.TaggedError<ForkUpdateError>()("ForkUpdateError", {
  message: TrimmedNonEmptyString,
}) {}

export const ForkUpdateCommit = Schema.Struct({
  hash: TrimmedNonEmptyString,
  subject: Schema.String,
});
export type ForkUpdateCommit = typeof ForkUpdateCommit.Type;

export const ForkUpdateCheckResult = Schema.Struct({
  available: Schema.Boolean,
  repoDir: Schema.String,
  branch: Schema.String,
  customHead: Schema.NullOr(Schema.String),
  upstreamHead: Schema.NullOr(Schema.String),
  installedCommit: Schema.NullOr(Schema.String),
  behindCount: NonNegativeInt,
  aheadCount: NonNegativeInt,
  pendingCommits: Schema.Array(ForkUpdateCommit),
  dirtyFiles: Schema.Array(Schema.String),
  rebaseInProgress: Schema.Boolean,
  needsInstall: Schema.Boolean,
  checkedAt: Schema.String,
});
export type ForkUpdateCheckResult = typeof ForkUpdateCheckResult.Type;

export const ForkUpdateApplyStatus = Schema.Literals([
  "up-to-date",
  "installed",
  "conflicts",
  "dirty",
  "build-failed",
]);
export type ForkUpdateApplyStatus = typeof ForkUpdateApplyStatus.Type;

export const ForkUpdateApplyResult = Schema.Struct({
  status: ForkUpdateApplyStatus,
  repoDir: Schema.String,
  message: Schema.String,
  installedCommit: Schema.NullOr(Schema.String),
  conflictedFiles: Schema.Array(Schema.String),
  dirtyFiles: Schema.Array(Schema.String),
  details: Schema.NullOr(Schema.String),
});
export type ForkUpdateApplyResult = typeof ForkUpdateApplyResult.Type;
