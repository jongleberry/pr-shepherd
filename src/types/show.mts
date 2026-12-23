import type { AuthorType, CommentAuthorAssociation } from "./github.mts";

interface ShownBody {
  id: string;
  author: string;
  authorType: AuthorType;
  authorAssociation?: CommentAuthorAssociation;
  viewerDidAuthor?: true;
  isMinimized?: true;
  url: string;
  /** Full text as GitHub stores it; never capped. */
  body: string;
}

export interface ShownThread {
  type: "thread";
  id: string;
  /** Absent when the transport cannot read thread state; `isOutdated` is then unknown too. */
  isResolved?: boolean;
  isOutdated?: true;
  path: string | null;
  line: number | null;
  startLine: number | null;
  url: string;
  /** Whole transcript, oldest first. */
  comments: ShownBody[];
}

interface ShownReview extends ShownBody {
  type: "review";
  /** GitHub's review state, e.g. `CHANGES_REQUESTED`. */
  state: string;
}

/** A PR-level comment, or one comment of a review thread. */
export interface ShownComment extends ShownBody {
  type: "comment";
}

export type ShownItem = ShownThread | ShownReview | ShownComment;

export interface ShowResult {
  pr: number;
  repo: string;
  /** Requested items in request order. */
  items: ShownItem[];
  /**
   * Requested IDs not matched to a review item on this PR. Over REST that includes a GraphQL thread
   * ID Shepherd never recorded, even when the thread exists. Omitted when every ID was found.
   */
  notFound?: string[];
}
