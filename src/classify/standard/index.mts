import type { ClassifyRule } from "../types.mts";
import claudeNotices from "./claude-notices.mts";
import coderabbitNotices from "./coderabbit-notices.mts";
import coderabbitWalkthrough from "./coderabbit-walkthrough.mts";
import codecovReport from "./codecov-report.mts";
import codexNotices from "./codex-notices.mts";
import dependabotNotices from "./dependabot-notices.mts";
import dependencyReviewNoIssues from "./dependency-review-no-issues.mts";
import devinNoIssues from "./devin-no-issues.mts";
import devinSupersededReviews from "./devin-superseded-reviews.mts";
import geminiNotices from "./gemini-notices.mts";
import greptileNoIssues from "./greptile-no-issues.mts";
import kiloNoIssues from "./kilo-no-issues.mts";
import snykNoIssues from "./snyk-no-issues.mts";
import socketReports from "./socket-reports.mts";
import sonarqubeGatePassed from "./sonarqube-gate-passed.mts";
import sourceryNotices from "./sourcery-notices.mts";
import sourceryReviewGuide from "./sourcery-review-guide.mts";

/**
 * Bundled classification rules that `classify.standard` can enable by name.
 * Rules match conversation comments (`pr-comment`) only, except `coderabbit-notices` also
 * suppresses CodeRabbit's chat rate-limit notice on review-thread replies (`review-thread-reply`),
 * `devin-no-issues` also matches Devin's no-issues review (`review-summary`), and
 * `devin-superseded-reviews` matches only Devin's superseded findings reviews (`review-summary`).
 */
export const STANDARD_RULES: Readonly<Record<string, ClassifyRule>> = {
  "claude-notices": claudeNotices,
  "coderabbit-notices": coderabbitNotices,
  "coderabbit-walkthrough": coderabbitWalkthrough,
  "codecov-report": codecovReport,
  "codex-notices": codexNotices,
  "dependabot-notices": dependabotNotices,
  "dependency-review-no-issues": dependencyReviewNoIssues,
  "devin-no-issues": devinNoIssues,
  "devin-superseded-reviews": devinSupersededReviews,
  "gemini-notices": geminiNotices,
  "greptile-no-issues": greptileNoIssues,
  "kilo-no-issues": kiloNoIssues,
  "snyk-no-issues": snykNoIssues,
  "socket-reports": socketReports,
  "sonarqube-gate-passed": sonarqubeGatePassed,
  "sourcery-notices": sourceryNotices,
  "sourcery-review-guide": sourceryReviewGuide,
};

export const STANDARD_RULE_NAMES: readonly string[] = Object.keys(STANDARD_RULES);
