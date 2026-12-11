import type { IncomingMessage, ServerResponse } from "node:http";
import { comment, prefix } from "../github/rest-read.test-support.mts";
import { addPrShepherdMarker } from "../../src/comments/marker.mts";
import { message, type Fixture } from "./apply-review-preflight.test-support.mts";

/**
 * Replies go through REST first (issue 967): answer its viewer read, the PR's review comments,
 * and the reply POST. Returns false for any other request.
 */
export function answerRestReply(
  fixture: Fixture,
  request: { method: string; path: string },
  response: ServerResponse<IncomingMessage>,
): boolean {
  if (request.path === "/user") {
    response.end('{"login":"agent"}');
    return true;
  }
  if (request.method === "GET" && request.path.startsWith(`${prefix}/pulls/101/comments`)) {
    const reply = {
      ...comment(9999, 1),
      body: addPrShepherdMarker(message),
      user: { login: "agent" },
    };
    response.end(JSON.stringify(fixture.replied ? [reply] : []));
    return true;
  }
  if (request.method !== "POST" || !/\/pulls\/101\/comments\/\d+\/replies$/.test(request.path))
    return false;
  if (fixture.restReplyError) {
    response.statusCode = fixture.restReplyError.status;
    response.end(JSON.stringify({ message: fixture.restReplyError.message }));
    return true;
  }
  fixture.replied = true;
  if (fixture.restQuotaSpent)
    for (const [name, value] of [
      ["x-ratelimit-remaining", "0"],
      ["x-ratelimit-limit", "5000"],
      ["x-ratelimit-reset", "4102444800"],
      ["x-ratelimit-resource", "core"],
    ])
      response.setHeader(name!, value!);
  if (fixture.failMutation) {
    response.statusCode = 503;
    response.end('{"message":"Service Unavailable"}');
  } else response.end('{"id":9999}');
  return true;
}
