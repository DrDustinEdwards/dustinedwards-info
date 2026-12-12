/**
 * The MCP server and its era routing. The PRIMARY handler is `legacy: "reject"` (stateless-native 2026-07-28);
 * prior-era traffic is diverted by site-runtime's routeMcpEra, given the SDK's isLegacyRequest at the ONE call
 * site below.
 *
 * REMOVAL CONDITION: stop passing `isLegacyRequest` when `node scripts/probe-report.mjs` shows the target
 * clients opening with `server/discover` instead of `initialize` (Claude Code and claude.ai still use
 * `initialize`). Delete it on the capture, never on a release note.
 */

import { adminMcpHandler } from "@dustinedwards/site-runtime/admin-mcp-kit";
import type { McpServerInfo } from "@dustinedwards/site-runtime/mcp-server";
import { isLegacyRequest, McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";

import { TOOLS, type ToolEnv } from "./tools";
import { SCOPES, type Caller } from "./auth";

export const MCP_ROUTE = "/mcp";

export const SERVER_INFO = {
  name: "dustinedwards-mcp",
  title: "Dustin Edwards Admin",
  version: "0.4.0",
  websiteUrl: "https://dustinedwards.info",
  icons: [{ src: "https://dustinedwards.info/icon.svg", mimeType: "image/svg+xml" }],
};

/** This server as refusals, the step-up challenge and the tool-call log name it. */
export const SERVER: McpServerInfo = {
  site: "dustinedwards.info",
  scopes: SCOPES,
  name: SERVER_INFO.name,
  version: SERVER_INFO.version,
};

const INSTRUCTIONS =
  "Runs dustinedwards.info: the Knowledge Base registry, citations and lab procedures. " +
  "It does not read or write posts, pages or the CV, change the media library or moderate " +
  "webmentions: Carrel owns all of that. Backups are Capsid Admin's. Every call becomes an authenticated request to the site's operator API, " +
  "which owns all the rules; this server enforces none of its own, so relay a refusal as the " +
  "API wrote it. Site health and drift repair are Capsid Admin's, for every site. One policy is worth knowing before a save: an " +
  "operator may not perform a procedure's first publication, and a 403 naming " +
  "'first-publish-requires-admin' is that policy working, not an error.";

/**
 * The handler: a stateless server per request (no instance outlives the call that made it), its tools registered by grant,
 * and the era router in front. Everything isLegacyRequest calls false, malformed envelopes and header/body mismatches
 * included, goes to the modern handler: the library documents that the modern path owns those error answers, so false
 * traffic must never reach the legacy one.
 */
export const handleMcp = adminMcpHandler<ToolEnv>({
  serverInfo: SERVER_INFO,
  server: SERVER,
  instructions: INSTRUCTIONS,
  tools: TOOLS,
  route: MCP_ROUTE,
  sdk: { McpServer, createMcpHandler, isLegacyRequest },
});
