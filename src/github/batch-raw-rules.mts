export interface RawBranchProtectionRule {
  requiresApprovingReviews: boolean;
  requiredApprovingReviewCount: number;
  requiresConversationResolution: boolean;
  requiresStatusChecks: boolean;
  requiredStatusCheckContexts: string[] | null;
  requiresCodeOwnerReviews?: boolean;
  requireLastPushApproval?: boolean;
  requiresCommitSignatures?: boolean;
  requiresLinearHistory?: boolean;
  requiresStrictStatusChecks?: boolean;
  requiresDeployments?: boolean;
  requiredDeploymentEnvironments?: string[] | null;
}

import type { RawContextNode } from "./batch-raw-types.mts";
import type { StackMemberRefs } from "./stack-read.mts";

interface RawCheckCommit {
  oid: string;
  committedDate?: string;
  parents?: { nodes: Array<{ oid: string }> };
  statusCheckRollup?: {
    contexts: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<RawContextNode | null>;
    };
  } | null;
}

interface RawMergeQueueEntry {
  position: number;
  state: string;
  estimatedTimeToMerge: number | null;
  headCommit?: RawCheckCommit | null;
  enqueuedAt?: string;
  enqueuer?: { login: string } | null;
}

interface RawAutoMergeRequest {
  enabledAt: string;
  mergeMethod: string;
  enabledBy?: { login: string } | null;
}

interface RawMergeQueueRemoval {
  reason: string | null;
  actor?: { login: string } | null;
  createdAt: string;
  beforeCommit?: RawCheckCommit | null;
}

interface RawStack {
  number: number;
  size: number;
  baseRefName: string;
  /** Selected only by `BatchPr`: the topology `PollStackTopology` would otherwise read. */
  id?: string;
  entries?: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: Array<{ position: number; pullRequest: StackMemberRefs | null } | null>;
  };
  /** Selected only by `BatchPr`: the bottom entry, whose base is normally the trunk. */
  trunkEntry?: {
    nodes: Array<{
      pullRequest: { baseRefName: string; baseRef: RawBaseRef | null } | null;
    } | null>;
  };
}

export interface RawRepositoryRule {
  type: string;
  parameters: RawRuleParameters | null;
}

interface RawRuleParameters {
  requiredApprovingReviewCount?: number;
  requiredReviewThreadResolution?: boolean;
  requireCodeOwnerReview?: boolean;
  requireLastPushApproval?: boolean;
  strictRequiredStatusChecksPolicy?: boolean;
  requiredStatusChecks?: Array<{ context: string }>;
  requiredDeploymentEnvironments?: string[];
  codeScanningTools?: Array<{ tool: string }>;
}

export interface RawBaseRef {
  branchProtectionRule: RawBranchProtectionRule | null;
  rules: { pageInfo?: { hasNextPage: boolean }; nodes: RawRepositoryRule[] } | null;
  /** Live base branch tip; selected only by `BatchPr`. */
  target?: { oid?: string } | null;
}

export interface RawPrMergeFields {
  isInMergeQueue?: boolean;
  isMergeQueueEnabled?: boolean;
  mergeQueueEntry?: RawMergeQueueEntry | null;
  autoMergeRequest?: RawAutoMergeRequest | null;
  mergeQueueRemovals?: { nodes: RawMergeQueueRemoval[] } | null;
  mergeQueueAdditions?: { nodes: Array<{ createdAt: string }> } | null;
  /** The latest auto-merge enable, disable, or queue removal; only an enable event is dated. */
  autoMergeHistory?: {
    nodes: Array<{ __typename?: string; createdAt?: string }>;
    /** Set by `dropNullNodes` when it dropped an unreadable event. */
    pageInfo?: { hasNextPage: boolean };
  } | null;
  /**
   * The last 10 queue removals with the parents of each queue commit; counts repeat ejections of
   * one head on one base tip.
   */
  mergeQueueRemovalTimes?: {
    nodes: Array<{
      createdAt: string;
      beforeCommit?: {
        oid?: string;
        parents?: { nodes: Array<{ oid: string }>; pageInfo?: { hasNextPage: boolean } } | null;
      } | null;
    }>;
    /** Set by `dropNullNodes` when it dropped an unreadable event. */
    pageInfo?: { hasNextPage: boolean };
  } | null;
  /** The latest force-push, which dates a head whose commit time predates its push. */
  headRefForcePushes?: {
    nodes: Array<{ createdAt: string }>;
    /** Set by `dropNullNodes` when it dropped an unreadable event. */
    pageInfo?: { hasNextPage: boolean };
  } | null;
  /**
   * The latest draft-to-ready event. Only `BatchPr` selects it: absent means unknown, empty nodes
   * mean the PR was never marked ready from draft.
   */
  readyForReviewEvents?: { nodes: Array<{ createdAt: string }> } | null;
  stack?: RawStack | null;
  stackEntry?: { position: number } | null;
  baseRef?: RawBaseRef | null;
}
