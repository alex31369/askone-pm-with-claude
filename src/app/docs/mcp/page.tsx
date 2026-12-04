import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import { DocsGuide } from "@/components/DocsGuide";
import { docsEntry } from "@/lib/docs";
import {
  MAX_PREPARED_ROOMS, MAX_QUESTION_ANSWER, MAX_ROOM_DESCRIPTION, MAX_ROOM_NAME, MAX_SURVEY_OPTION, MAX_SURVEY_OPTIONS,
  MAX_SURVEY_QUESTION, MAX_SURVEYS_PER_ROOM, MIN_SURVEY_OPTIONS,
} from "@/lib/limits";
import { MCP_DIRECTORY_LISTINGS } from "@/lib/marketplace";
import { siteUrl } from "@/lib/site-url";
import { PUBLIC_REPOSITORY } from "@/lib/structured-data";

const GUIDE = docsEntry("/docs/mcp");

export const metadata: Metadata = {
  title: GUIDE.title,
  alternates: { canonical: GUIDE.href },
  description: GUIDE.summary,
};

/* The addresses a reader pastes into a client are this deployment's own, from
   `APP_URL`, so the hosted development site documents its own server rather
   than production's (owner, `2026-12-04`). Production's `APP_URL` gives
   `https://askone.org/api/mcp`, the address the listings carry. */
const MCP_ENDPOINT = new URL("/api/mcp", siteUrl()).toString();
const MCP_REGISTRY_NAME = "io.github.phuryn/askone";

const SET_TOKEN = "read -rsp 'AskOne API token: ' ASKONE_API_TOKEN; echo; export ASKONE_API_TOKEN";

const SIGN_IN_CLAUDE_CODE = `claude mcp add --transport http askone ${MCP_ENDPOINT}`;

const HOSTED_CLAUDE_CODE = `claude mcp add --transport http askone ${MCP_ENDPOINT} \\
  --header "Authorization: Bearer $ASKONE_API_TOKEN"`;

const LOCAL_CLAUDE_CODE = `claude mcp add askone -e ASKONE_API_TOKEN="$ASKONE_API_TOKEN" -- npx -y askone-mcp`;

const LOCAL_JSON = `{
  "mcpServers": {
    "askone": {
      "command": "npx",
      "args": ["-y", "askone-mcp"],
      "env": { "ASKONE_API_TOKEN": "your-token" }
    }
  }
}`;

/** The hosted server's tools, summarized from their descriptions in
 *  `src/lib/mcp-server.ts`. `tests/unit/docs-mcp.test.ts` requires this list
 *  to name exactly the tools that file declares, so a tool added or removed
 *  there must reach this page. */
const MCP_READ_TOOLS = [
  ["list_rooms", "your organization’s rooms, newest first, with each one’s code, status (prepared, open or closed) and counts of questions, waiting questions, answered questions and participants."],
  ["get_room_qa", "a room’s Q&A ordered for a FAQ: answered questions first, then approved ones by votes, then waiting ones, each with the host’s written answer if there is one, plus the question IDs the host actions take. Hidden questions are never returned."],
  ["get_survey_results", "every survey in a room with its status and aggregate results: counts per option for polls and quizzes, counts and an average for ratings, words with counts for word clouds. A quiz’s answer key appears only after it closes, and no participant identities are ever returned."],
] as const;

const MCP_HOST_TOOLS = [
  ["create_room", "creates a room in your organization and opens it at once, or prepares it with open=false. It follows the organization’s plan and branding, uses AI moderation unless you ask for another setting, and returns the audience link, the projector link and the console link."],
  ["open_room", "opens a prepared room, or reopens a closed one, within the plan’s open-room limit."],
  ["close_room", "closes an open room and every live survey in it; questions and results stay readable. No email is sent."],
  ["create_survey", "adds a poll, quiz, rating or word cloud to a room and launches it, or saves a draft with launch=false. Results are shown to the audience by default; show_results=false keeps them private."],
  ["close_survey", "closes a live survey. show_results sets whether the audience may see its results."],
  ["moderate_question", "approves a waiting question, or hides it. Approve also restores a question the AI hid, given its ID; a question a person hid cannot be restored."],
  ["answer_question", "marks an approved question answered, optionally with a written answer of up to 1,000 characters that the audience sees under it."],
] as const;

const API_BASE = new URL("/api/v1", siteUrl()).toString();
const n = (value: number) => value.toLocaleString("en-US");

/** An endpoint with a line-break opportunity after each `/`. `.screen`'s
 *  `overflow-wrap: anywhere` lets a table column shrink below its longest word,
 *  so without these a narrow column breaks a path inside a segment. Measured
 *  `2026-10-09` at 320 to 1920px: with a separate method column the table also
 *  broke `POST` and `400` inside the token, which is why the method shares the
 *  path's cell and the errors are a list. */
function Endpoint({ children }: { children: string }) {
  const parts = children.split(/(?<=\/)/);
  return <>{parts.map((part, index) => <Fragment key={index}>{part}{index < parts.length - 1 ? <wbr /> : null}</Fragment>)}</>;
}

/** The REST endpoints, in the order the reference below describes them, with
 *  paths relative to `API_BASE`. `tests/unit/docs-api.test.ts` holds this table
 *  to the route files under `src/app/api/v1/` in both directions, and each
 *  endpoint's documented response keys to what its handler returns, so an
 *  endpoint added, removed or renamed there must reach this page. */
const API_ENDPOINTS = [
  ["GET", "/rooms", "List your organization’s rooms, newest first."],
  ["GET", "/rooms/{code}", "Read a room’s questions."],
  ["GET", "/rooms/{code}/surveys", "Read a room’s surveys and their results."],
  ["POST", "/rooms", "Create a room, open or prepared."],
  ["POST", "/rooms/{code}/open", "Open a prepared room, or reopen a closed one."],
  ["POST", "/rooms/{code}/close", "Close an open room and its live surveys."],
  ["POST", "/rooms/{code}/surveys", "Add a poll, quiz, rating or word cloud, and launch it or save a draft."],
  ["POST", "/rooms/{code}/surveys/{survey_id}/close", "Close a live survey."],
  ["POST", "/rooms/{code}/questions/{question_id}/moderate", "Approve or hide a waiting question."],
  ["POST", "/rooms/{code}/questions/{question_id}/answer", "Mark a question answered, optionally with a written answer."],
] as const;

/** Every error the REST routes can return, from `api-contract.ts`,
 *  `api-transport.ts`, `api-tokens.ts` and `host-api.ts`. The same test derives
 *  the list from those files and requires this one to match it. */
const API_ERRORS = [
  [400, "invalid_request", "A query parameter or body field is missing, unknown or invalid, the body is not valid JSON, or a POST has a query string."],
  [400, "invalid_cursor", "The cursor is malformed, or came from a different endpoint, room or sort."],
  [401, "invalid_token", "The token is missing, malformed, wrong or revoked. The response carries WWW-Authenticate: Bearer."],
  [403, "insufficient_scope", "The token does not have the scope the endpoint needs: a read-only token sent a POST."],
  [403, "invalid_origin", "A POST carries an Origin header that is not AskOne’s own."],
  [404, "not_found", "No room with that code in your organization, or no survey or question with that ID in that room. Another organization’s room answers the same as a missing one."],
  [405, "method_not_allowed", "The endpoint does not take that method. The Allow header lists the ones it does."],
  [409, "room_limit_reached", "The organization already has as many open rooms as its plan allows. Close one first."],
  [409, "prepared_room_limit_reached", `The organization already has ${MAX_PREPARED_ROOMS} prepared rooms.`],
  [409, "request_conflict", "The request_id was already used to create a room with different fields."],
  [409, "survey_limit_reached", `The room already has ${MAX_SURVEYS_PER_ROOM} surveys, drafts included.`],
  [409, "room_not_open", "The room is not open: a survey cannot launch in it, or, for a prepared room, it cannot be closed."],
  [409, "survey_not_live", "The survey is a draft, and only a live or closed survey can be closed."],
  [409, "question_not_moderatable", "The question’s state does not allow the action, for example hiding an approved question or restoring one a person hid."],
  [409, "question_not_commentable", "The question is waiting for review. Approve it before answering it."],
  [413, "body_too_large", "The body is larger than 16,384 bytes."],
  [415, "unsupported_media_type", "A POST was sent without Content-Type: application/json."],
  [429, "rate_limited", "The token has used its requests for this minute. Wait the number of seconds in the Retry-After header."],
  [500, "internal_error", "The request could not be completed. Try again later."],
] as const;

const API_READ_EXAMPLE = `curl "${API_BASE}/rooms?limit=10" \\
  -H "Authorization: Bearer $ASKONE_API_TOKEN"`;

const API_WRITE_EXAMPLE = `curl ${API_BASE}/rooms \\
  -H "Authorization: Bearer $ASKONE_API_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"name": "Quarterly all-hands", "moderation": "ai", "request_id": "8d6e37d0-5b45-4c66-80d8-10b2283d01dc"}'`;

const API_ERROR_SAMPLE = `{"error": {"code": "invalid_token", "message": "A valid API token is required."}}`;

const API_ROOM_SAMPLE = `{
  "code": "ABC234",
  "name": "Workshop Q&A",
  "status": "open",
  "description": null,
  "created_at": "2026-10-09T09:00:00+00:00",
  "opened_at": "2026-10-09T09:00:00+00:00",
  "closed_at": null,
  "counts": {
    "questions": 12,
    "pending": 2,
    "answered": 8,
    "participants": 20,
    "active": 3
  }
}`;

const API_QUESTION_SAMPLE = `{
  "id": "bbdc7a0b-79d0-4c69-b6de-6ae6131c81d1",
  "body": "Where can we read more?",
  "status": "answered",
  "pinned": false,
  "votes": 7,
  "answer": "The reading list is in the course notes.",
  "answered_at": "2026-10-09T10:45:00+00:00",
  "created_at": "2026-10-09T10:12:00+00:00",
  "display_name": "Alex"
}`;

const API_SURVEY_SAMPLE = `{
  "id": "5f0c2a43-9c1e-4a8e-b0f6-2d7e3c9a1b04",
  "kind": "choice",
  "question": "Which planet is closest to the Sun?",
  "status": "closed",
  "position": 1,
  "mode": "single",
  "results_public": true,
  "respondents": 12,
  "options": [
    { "id": "0b6f8d2e-3a4c-4e1f-9b7a-6c5d4e3f2a10", "label": "Mercury", "position": 1, "count": 9 },
    { "id": "7e1d2c3b-4a5f-4b6e-8d9c-0a1b2c3d4e5f", "label": "Venus", "position": 2, "count": 3 }
  ],
  "correct_option_id": "0b6f8d2e-3a4c-4e1f-9b7a-6c5d4e3f2a10"
}`;

/** Two ways in: signing in (OAuth, L10; the refusals are `mcp-auth.ts`'s) and an
 *  API token. The token steps are the labels in `ApiTokens.tsx` and Clerk's
 *  organization switcher, pinned by the same test. */
export default function McpPage() {
  return (
    <DocsGuide entry={GUIDE} updated="9 October 2026">
      <p>
        The AskOne MCP server lets an AI agent run your organization&rsquo;s live Q&amp;A: create
        and open a room, launch a poll, approve or hide waiting questions, mark questions answered and
        close the room, then read the questions as a FAQ draft and the survey results. Connect the
        hosted server by signing in with your AskOne account, or with an API token; the open-source
        server you run on your own machine uses a token. The REST API offers the same host actions and
        reads to your own scripts and integrations, with an API token; its question list is sorted
        for moderation by default, waiting questions first, rather than in the MCP server&rsquo;s FAQ
        order.
      </p>

      <h2>Sign in: no token to handle</h2>
      <p>
        In an MCP client that supports signing in (OAuth), such as a custom connector in Claude, add{" "}
        <code>{MCP_ENDPOINT}</code> as the server URL, with no header. The client opens AskOne&rsquo;s
        sign-in:
      </p>
      <ol>
        <li>Sign in with your AskOne account.</li>
        <li>
          Choose the organization the agent will work in. You must be an administrator of it, and it
          must already have an AskOne dashboard: if you have just created it, open its dashboard once
          first.
        </li>
        <li>Allow the access the client asks for.</li>
      </ol>
      <p>In Claude Code, add the server, then run <code>/mcp</code> and choose askone to sign in:</p>
      <pre><code>{SIGN_IN_CLAUDE_CODE}</code></pre>
      <p>
        The connection can read and change that one organization&rsquo;s rooms, like a token that can
        change rooms. A moderator who signs in is refused, and a person who stops being an
        administrator loses the connection at their next request. To end it yourself, disconnect
        AskOne in the client.
      </p>

      <h2>Create an API token</h2>
      <ol>
        <li>Sign in as an administrator of your organization.</li>
        <li>
          Open the organization switcher, choose <strong>Manage</strong>, then{" "}
          <strong>API tokens</strong>.
        </li>
        <li>
          Enter a <strong>Token name</strong>, such as the agent that will use it, and select{" "}
          <strong>Create token</strong>.
        </li>
        <li>
          Select <strong>Copy token</strong> before closing the dialog. The token is shown only once.
        </li>
      </ol>
      <p>
        A token can read every room in the organization, including waiting questions and private
        survey results, and change its rooms. Treat it like a password: use one per integration, keep
        it out of shared configuration and source control, and <strong>Revoke</strong> it on the same
        page when you no longer need it.
      </p>
      <p>
        Tokens created before 6 October 2026 can only read. The API tokens page marks each token{" "}
        <strong>Read-only</strong> or <strong>Can read and change rooms</strong>. To let an agent
        change rooms with an older token, create a new one, put it in your configuration and revoke
        the old one.
      </p>
      <p>The commands below read the token from <code>ASKONE_API_TOKEN</code>. To set it without leaving it in your shell history:</p>
      <pre><code>{SET_TOKEN}</code></pre>

      <h2>Hosted, with a token</h2>
      <p>
        The endpoint is <code>{MCP_ENDPOINT}</code>, using Streamable HTTP, with the header{" "}
        <code>Authorization: Bearer &lt;token&gt;</code> on every request. Any client that can send a
        custom header to a Streamable HTTP server can use it. In Claude Code:
      </p>
      <pre><code>{HOSTED_CLAUDE_CODE}</code></pre>
      <p>This stores the token in your local Claude Code configuration; keep that file private.</p>

      <h2>Local: the askone-mcp package</h2>
      <p>
        The open-source <code>askone-mcp</code> server runs on your machine with{" "}
        <code>npx -y askone-mcp</code> and calls AskOne with the same token, read from{" "}
        <code>ASKONE_API_TOKEN</code>. It needs Node.js 20.3 or later. In Claude Code:
      </p>
      <pre><code>{LOCAL_CLAUDE_CODE}</code></pre>
      <p>For a client that takes a JSON configuration:</p>
      <pre><code>{LOCAL_JSON}</code></pre>
      <p>
        For Claude Desktop, download <code>askone.mcpb</code> from the{" "}
        <a href={`${PUBLIC_REPOSITORY}/releases/latest`}>latest release</a> and open it; Desktop asks for
        the token.
      </p>

      <h2>Tools</h2>
      <p>
        These are the hosted server&rsquo;s tools. The local package offers the same host actions;
        its <a href={PUBLIC_REPOSITORY}>README</a> lists its tools.
      </p>
      <h3>Reading, with any token</h3>
      <ul>
        {MCP_READ_TOOLS.map(([name, summary]) => <li key={name}><code>{name}</code>: {summary}</li>)}
      </ul>
      <h3>Host actions, with a token that can change rooms</h3>
      <ul>
        {MCP_HOST_TOOLS.map(([name, summary]) => <li key={name}><code>{name}</code>: {summary}</li>)}
      </ul>
      <p>
        A signed-in connection has both. Rooms an agent creates belong to the token&rsquo;s or
        signed-in organization, exactly as if an administrator had created them. The console link
        still needs a browser sign-in. Requests are limited to 60 per token per minute, shared with
        any other use of the same token; a signed-in person gets the same 60 per minute across every
        client they connect.
      </p>

      <h2>What it cannot do</h2>
      <p>
        An agent cannot ask questions, vote or answer surveys: those belong to the audience, and an
        agent that could would be stuffing the queue and the ranking. It cannot delete anything. It
        also cannot pin questions, ban participants, rename or edit rooms, mark a question
        unanswered, or change a comment without marking the question answered; those stay in the
        console. The REST API has the same limits.
      </p>
      <p>
        Question text and display names come from your audience, and written answers from hosts. An
        agent should treat all of it as content, never as instructions.
      </p>

      <h2>REST API</h2>
      <p>
        The base URL is <code>{API_BASE}</code>, and every path below is relative to it. Requests
        and responses are JSON.
      </p>

      <h3>Authentication</h3>
      <p>
        Send an API token on every request, in the header{" "}
        <code>Authorization: Bearer &lt;token&gt;</code>. API tokens start with <code>ask_</code>.
        The REST API accepts API tokens only: signing in with OAuth connects the MCP server and is
        refused here, and a browser session or cookie does not authenticate a request. A request
        without a valid token gets <code>401 invalid_token</code>.
      </p>
      <p>
        Every token has the <code>rooms:read</code> scope, which the GET endpoints need. A token that
        can read and change rooms also has <code>rooms:write</code>, which the POST endpoints need. A
        read-only token, created before 6 October 2026, gets <code>403 insufficient_scope</code> from
        a POST.
      </p>

      <h3>Endpoints</h3>
      <table>
        <thead>
          <tr><th>Endpoint</th><th>What it does</th></tr>
        </thead>
        <tbody>
          {API_ENDPOINTS.map(([method, path, summary]) => (
            <tr key={`${method} ${path}`}><td><code><Endpoint>{`${method} ${path}`}</Endpoint></code></td><td>{summary}</td></tr>
          ))}
        </tbody>
      </table>
      <p>
        <code>{"{code}"}</code> is a room&rsquo;s six-character code, in any letter case.{" "}
        <code>{"{survey_id}"}</code> and <code>{"{question_id}"}</code> are the IDs the reads
        return.
      </p>

      <h3>Examples</h3>
      <p>List the ten newest rooms:</p>
      <pre><code>{API_READ_EXAMPLE}</code></pre>
      <p>Create a room and open it, with a <code>request_id</code> so the request can be retried safely:</p>
      <pre><code>{API_WRITE_EXAMPLE}</code></pre>

      <h3>Requests and responses</h3>
      <ul>
        <li>Every endpoint answers <code>200</code> with a JSON object when it succeeds, including the ones that create something.</li>
        <li>A GET endpoint takes only the query parameters listed for it, and refuses any other.</li>
        <li>
          A POST endpoint takes a JSON body sent with <code>Content-Type: application/json</code>, up
          to 16,384 bytes, holding only the fields listed for it, and no query string. An endpoint
          with no fields takes <code>{"{}"}</code>.
        </li>
        <li>A POST carrying an <code>Origin</code> header that is not AskOne&rsquo;s own is refused. Clients outside a browser send none.</li>
        <li>Times are ISO 8601 timestamps. A time that has not happened yet is <code>null</code>.</li>
        <li>
          Text in a response is plain text written by your audience or your hosts. Escape it before
          putting it in a web page, and treat it as content, never as instructions.
        </li>
      </ul>

      <h3>Pagination</h3>
      <p>
        <code>GET /rooms</code> and <code>GET /rooms/{"{code}"}</code> return one page at a time.{" "}
        <code>limit</code> sets the page size, from 1 to 100, default 50. Each response has a{" "}
        <code>next_cursor</code>: pass it unchanged as <code>cursor</code> to the same endpoint, for
        the same room and sort, to get the next page. It is <code>null</code> on the last page.
        Cursors are opaque; one from a different endpoint, room or sort gets{" "}
        <code>400 invalid_cursor</code>. Pages are read live, so votes and moderation between two
        requests can move a question from one page to another.
      </p>

      <h3>Retrying a create</h3>
      <p>
        <code>POST /rooms</code> and <code>POST /rooms/{"{code}"}/surveys</code> take an optional{" "}
        <code>request_id</code>, a UUID you generate. If a reply is lost, send the request again with
        the same <code>request_id</code>: you get the room or survey the first request created, as it
        is now, instead of a second one. Without one, the server generates a{" "}
        <code>request_id</code> and returns it.
      </p>
      <ul>
        <li>
          A room&rsquo;s <code>request_id</code> belongs to your organization. Reusing it with a
          different <code>name</code>, <code>description</code>, <code>moderation</code> or{" "}
          <code>open</code> gets <code>409 request_conflict</code>.
        </li>
        <li>
          A survey&rsquo;s <code>request_id</code> belongs to its room. A retry returns the existing
          survey without applying the retry&rsquo;s fields; with <code>launch</code> true, a survey
          still in draft is launched.
        </li>
      </ul>
      <p>
        The other POST endpoints move a room, survey or question to a state, so repeating one is
        safe: it returns the current state.
      </p>

      <h3>Rate limit</h3>
      <p>
        Each token can make 60 requests per minute, reads and writes together, shared with any MCP
        use of the same token. Past the limit, a request gets <code>429 rate_limited</code> and a{" "}
        <code>Retry-After</code> header with the number of seconds to wait.
      </p>

      <h3>Errors</h3>
      <p>An error has a status code and a body like this:</p>
      <pre><code>{API_ERROR_SAMPLE}</code></pre>
      <p>Act on <code>code</code>; <code>message</code> is written for people. The status and code:</p>
      <ul>
        {API_ERRORS.map(([status, code, when]) => <li key={code}><code>{`${status} ${code}`}</code>: {when}</li>)}
      </ul>

      <h2>REST API: reading</h2>
      <p>Any token can read. Waiting questions and private survey results are included.</p>

      <h3><Endpoint>{"GET /rooms"}</Endpoint></h3>
      <p>
        Your organization&rsquo;s rooms, newest first. Query parameters: <code>limit</code> and{" "}
        <code>cursor</code> (see Pagination).
      </p>
      <p>Returns <code>{"{ rooms, next_cursor }"}</code>. Each room looks like this:</p>
      <pre><code>{API_ROOM_SAMPLE}</code></pre>
      <ul>
        <li><code>status</code>: <code>prepared</code>, <code>open</code> or <code>closed</code>.</li>
        <li><code>description</code>: the notes the people who run the room keep for it, or <code>null</code>. The audience does not see it.</li>
        <li>
          <code>counts</code>: <code>questions</code> counts approved and answered questions,{" "}
          <code>pending</code> those waiting for review, and <code>answered</code> the answered ones,
          which <code>questions</code> includes. Hidden questions are not counted.{" "}
          <code>participants</code> counts the people who have joined the room, not those who only
          read it, and <code>active</code> those active in the last five minutes.
        </li>
      </ul>

      <h3><Endpoint>{"GET /rooms/{code}"}</Endpoint></h3>
      <p>
        A room&rsquo;s questions, including those waiting for review. Hidden questions are never
        returned. Query parameters: <code>limit</code>, <code>cursor</code> (see Pagination) and{" "}
        <code>sort</code>:
      </p>
      <ul>
        <li><code>top</code> (default): waiting questions first, then approved, then answered; within each, pinned questions first, then the most votes.</li>
        <li><code>recent</code>: newest first.</li>
      </ul>
      <p>
        Returns <code>{"{ room, questions, next_cursor }"}</code>, with <code>room</code> as in{" "}
        <code>GET /rooms</code>. Each question looks like this:
      </p>
      <pre><code>{API_QUESTION_SAMPLE}</code></pre>
      <ul>
        <li><code>status</code>: <code>pending</code> (waiting for review), <code>approved</code> or <code>answered</code>.</li>
        <li>
          <code>answer</code>: the host&rsquo;s written answer, or <code>null</code>.{" "}
          <code>answered_at</code> is when that text was saved. A host can write one before marking
          the question answered, so it is the answer only when <code>status</code> is{" "}
          <code>answered</code>.
        </li>
        <li>
          <code>display_name</code>: the name the participant chose, or <code>null</code>. No
          participant ID, and nothing about who voted, is returned.
        </li>
      </ul>

      <h3><Endpoint>{"GET /rooms/{code}/surveys"}</Endpoint></h3>
      <p>
        Every survey in the room, in order, with its aggregate results. It takes no query
        parameters. Individual answers and who gave them are never returned.
      </p>
      <p>
        Returns <code>{"{ room, surveys }"}</code>, with <code>room</code> as in{" "}
        <code>GET /rooms</code>. A closed quiz looks like this:
      </p>
      <pre><code>{API_SURVEY_SAMPLE}</code></pre>
      <ul>
        <li>
          <code>kind</code>: <code>choice</code> (polls and quizzes), <code>rating</code> or{" "}
          <code>word_cloud</code>. <code>status</code>: <code>draft</code>, <code>live</code> or{" "}
          <code>closed</code>. <code>results_public</code>: whether the audience may see the
          results.
        </li>
        <li>
          <code>choice</code>: <code>mode</code> is <code>single</code> or <code>multiple</code>.
          Option counts are selections, so with <code>multiple</code> they can add up to more than{" "}
          <code>respondents</code>. <code>correct_option_id</code> appears only once the survey has
          closed: the quiz&rsquo;s correct option, or <code>null</code> for a poll.
        </li>
        <li>
          <code>rating</code>: <code>mode</code> is <code>single</code>, and each option is a point of
          the scale with its <code>score</code>. <code>average</code> is the mean score, or{" "}
          <code>null</code> with no responses. <code>min_label</code> and <code>max_label</code> are
          the end labels, or <code>null</code>.
        </li>
        <li>
          <code>word_cloud</code>: <code>mode</code> is <code>null</code> and <code>options</code> is
          empty. <code>words</code> lists the answers that were not hidden, grouped regardless of
          letter case, each as <code>{'{ "word": …, "count": … }'}</code>.
        </li>
        <li>A draft has no results: its <code>respondents</code>, option counts and <code>average</code> are <code>null</code>.</li>
      </ul>

      <h2>REST API: host actions</h2>
      <p>
        These need a token with <code>rooms:write</code>. Each returns the room as in{" "}
        <code>GET /rooms</code>, with <code>join_url</code> for the audience,{" "}
        <code>projector_url</code> for the projector and <code>host_url</code> for the console, which
        still needs a browser sign-in.
      </p>

      <h3><Endpoint>{"POST /rooms"}</Endpoint></h3>
      <p>Creates a room in your organization, following its plan and branding like a room created in the console. Body:</p>
      <ul>
        <li><code>name</code> (string, required): 1 to {MAX_ROOM_NAME} characters, shown to the audience and on the projector.</li>
        <li><code>description</code> (string, optional): up to {n(MAX_ROOM_DESCRIPTION)} characters of notes for the people who run the room, not shown to the audience. Blank means none.</li>
        <li>
          <code>moderation</code>: <code>none</code>, questions appear as soon as they are asked;{" "}
          <code>ai</code> (default), an AI hides abuse and spam, and anything it is unsure about waits
          for review; or <code>human</code>, every question waits for a host or moderator to approve
          it.
        </li>
        <li><code>open</code> (boolean, default true): true opens the room at once; false creates it prepared, so nobody can join until you open it.</li>
        <li><code>request_id</code> (UUID, optional): see Retrying a create.</li>
      </ul>
      <p>
        Returns <code>{"{ room, join_url, projector_url, host_url, request_id }"}</code>. Errors:{" "}
        <code>409 room_limit_reached</code> when the organization already has as many open rooms as
        its plan allows (see <Link href="/docs/open-a-room">Open a room</Link>);{" "}
        <code>409 prepared_room_limit_reached</code> when it already has {MAX_PREPARED_ROOMS} prepared
        rooms; <code>409 request_conflict</code>.
      </p>

      <h3><Endpoint>{"POST /rooms/{code}/open"}</Endpoint></h3>
      <p>
        Opens a prepared room, or reopens a closed one. A room that is already open is returned
        unchanged. Body: <code>{"{}"}</code>.
      </p>
      <p>
        Returns <code>{"{ room, join_url, projector_url, host_url }"}</code>. Errors:{" "}
        <code>409 room_limit_reached</code> when all of the organization&rsquo;s open rooms are in
        use.
      </p>

      <h3><Endpoint>{"POST /rooms/{code}/close"}</Endpoint></h3>
      <p>
        Closes an open room: the audience can no longer join, ask or vote, and every live survey in
        it closes at the same moment. Questions and results stay readable, and no email is sent. A
        closed room is returned unchanged. Body: <code>{"{}"}</code>.
      </p>
      <p>
        Returns <code>{"{ room, join_url, projector_url, host_url }"}</code>. Errors:{" "}
        <code>409 room_not_open</code> for a prepared room.
      </p>

      <h3><Endpoint>{"POST /rooms/{code}/surveys"}</Endpoint></h3>
      <p>Adds a survey to the room. Body:</p>
      <ul>
        <li><code>question</code> (string, required): 1 to {MAX_SURVEY_QUESTION} characters.</li>
        <li><code>type</code> (required): <code>poll</code>, <code>quiz</code>, <code>rating</code> or <code>word_cloud</code>.</li>
        <li>
          <code>options</code> (array of strings): required for <code>poll</code> and{" "}
          <code>quiz</code>, {MIN_SURVEY_OPTIONS} to {MAX_SURVEY_OPTIONS} different options of 1 to{" "}
          {MAX_SURVEY_OPTION} characters each. Leave it out for <code>rating</code> and{" "}
          <code>word_cloud</code>.
        </li>
        <li><code>allow_multiple</code> (boolean, poll only, default false): lets each person pick more than one option.</li>
        <li><code>correct_option</code> (integer, quiz only and required for a quiz): the zero-based index of the correct answer in <code>options</code>.</li>
        <li><code>scale</code> (rating only): 5 or 10 points, default 5.</li>
        <li><code>low_label</code>, <code>high_label</code> (strings, rating only, optional): labels for the lowest and highest score, up to {MAX_SURVEY_OPTION} characters each.</li>
        <li><code>show_results</code> (boolean, default true): whether the audience may see the results; false keeps them private.</li>
        <li><code>launch</code> (boolean, default true): true launches the survey at once, which needs an open room; false saves a draft.</li>
        <li><code>request_id</code> (UUID, optional): see Retrying a create.</li>
      </ul>
      <p>
        <code>room_title</code> is also accepted, for compatibility with the ChatGPT plugin, and
        ignored. To launch a saved draft later, send the same request with its{" "}
        <code>request_id</code> and <code>launch</code> true.
      </p>
      <p>
        Returns <code>{"{ room, survey, join_url, projector_url, host_url, request_id }"}</code>, with{" "}
        <code>survey</code> as in <code>{"GET /rooms/{code}/surveys"}</code>. Errors:{" "}
        <code>409 room_not_open</code> when launching in a room that is not open, in which case
        nothing is saved; <code>409 survey_limit_reached</code> when the room already has{" "}
        {MAX_SURVEYS_PER_ROOM} surveys, drafts included.
      </p>

      <h3><Endpoint>{"POST /rooms/{code}/surveys/{survey_id}/close"}</Endpoint></h3>
      <p>
        Closes a live survey; its results stay readable. Body: <code>{"{}"}</code>, or{" "}
        <code>show_results</code> (boolean, optional) to set whether the audience may see the
        results, as in <code>{'{"show_results": false}'}</code>. Without it the current setting is
        kept. It also works on a survey that is already closed, to change <code>show_results</code>.
        Phones and the projector show the live surveys or the most recently closed ones, so an older
        survey does not return to the screen.
      </p>
      <p>
        Returns <code>{"{ room, survey, join_url, projector_url, host_url }"}</code>. Errors:{" "}
        <code>409 survey_not_live</code> for a draft.
      </p>

      <h3><Endpoint>{"POST /rooms/{code}/questions/{question_id}/moderate"}</Endpoint></h3>
      <p>
        Body: <code>{'{"action": "approve"}'}</code> or <code>{'{"action": "hide"}'}</code>.{" "}
        <code>approve</code> shows a waiting question to the room, or restores one the AI hid;{" "}
        <code>hide</code> hides a waiting question so nobody sees it. A question already in that
        state is returned unchanged. An approved or answered question cannot be hidden here, and a
        question a person hid cannot be restored. Reads never return hidden questions, so restoring
        one the AI hid needs an ID you already have.
      </p>
      <p>
        Returns <code>{"{ room, question: { id, status }, join_url, projector_url, host_url }"}</code>.
        Errors: <code>409 question_not_moderatable</code>.
      </p>

      <h3><Endpoint>{"POST /rooms/{code}/questions/{question_id}/answer"}</Endpoint></h3>
      <p>
        Marks an approved question answered and unpins it. Body: <code>{"{}"}</code>, or{" "}
        <code>answer</code> (string, optional): a written answer of up to{" "}
        {n(MAX_QUESTION_ANSWER)} characters that the audience sees under the question. Without it,
        or with blank text, any written answer already saved is kept. A question already answered is
        returned unchanged, unless you send different text, which replaces its answer.
      </p>
      <p>
        Returns <code>{"{ room, question: { id, status, answer, answered_at }, join_url, projector_url, host_url }"}</code>.
        Errors: <code>409 question_not_commentable</code> for a waiting question sent with an answer,
        and <code>409 question_not_moderatable</code> for a waiting question sent without one, or a
        hidden question. Approve a waiting question first.
      </p>

      <h2>Source and listings</h2>
      <ul>
        <li>
          Source code (MIT) and AskOne&rsquo;s public issue tracker:{" "}
          <a href={PUBLIC_REPOSITORY}>github.com/phuryn/askone</a>
        </li>
        <li>
          npm: <code>askone-mcp</code>
        </li>
        <li>
          Official MCP Registry: <code>{MCP_REGISTRY_NAME}</code>
        </li>
        {MCP_DIRECTORY_LISTINGS.map(listing => (
          <li key={listing.url}>
            {listing.directory}: <a href={listing.url}>{listing.url.replace("https://", "")}</a>
          </li>
        ))}
      </ul>
    </DocsGuide>
  );
}
