import { and, asc, desc, eq, like, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import {
  bookmarks,
  deletionEventDevices,
  deletionEvents,
  devices,
  historyEntries,
  plans,
  users,
} from "./schema.ts";

export type Database = ReturnType<typeof drizzle>;
type DatabaseExecutor = Pick<Database, "select" | "insert" | "update" | "delete">;

export interface McpContext {
  db: Database;
  userId: string;
  plan: typeof plans.$inferSelect;
  actorId: string;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_QUERY_LENGTH = 512;
const MAX_URL_LENGTH = 8_192;
const MAX_NAME_LENGTH = 2_048;
const MAX_FOLDER_LENGTH = 512;

class ToolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function optionalString(
  args: Record<string, unknown>,
  key: string,
  maxLength: number,
): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > maxLength) {
    throw new ToolError("invalid_arguments", `${key} must be a string up to ${maxLength} characters`);
  }
  return value;
}

function requiredString(
  args: Record<string, unknown>,
  key: string,
  maxLength: number,
): string {
  const value = optionalString(args, key, maxLength);
  if (value === undefined || value.trim().length === 0) {
    throw new ToolError("invalid_arguments", `${key} is required and must not be empty`);
  }
  return value;
}

function optionalTimestamp(
  args: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new ToolError("invalid_arguments", `${key} must be a non-negative integer timestamp`);
  }
  return value;
}

function pagination(args: Record<string, unknown>): { limit: number; offset: number } {
  const rawLimit = args.limit;
  const rawOffset = args.offset;
  const limit = rawLimit === undefined ? DEFAULT_LIMIT : rawLimit;
  const offset = rawOffset === undefined ? 0 : rawOffset;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new ToolError("invalid_arguments", `limit must be an integer between 1 and ${MAX_LIMIT}`);
  }
  if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0) {
    throw new ToolError("invalid_arguments", "offset must be a non-negative integer");
  }
  return { limit, offset };
}

function optionalUrl(args: Record<string, unknown>, key = "url"): string | undefined {
  const value = optionalString(args, key, MAX_URL_LENGTH);
  if (value === undefined) return undefined;
  return validUrl(value, key);
}

function requiredUrl(args: Record<string, unknown>, key = "url"): string {
  const value = requiredString(args, key, MAX_URL_LENGTH);
  return validUrl(value, key);
}

function validUrl(value: string, key: string): string {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("unsupported protocol");
    return value;
  } catch {
    throw new ToolError("invalid_arguments", `${key} must be an http(s) URL`);
  }
}

function formatBookmark(row: typeof bookmarks.$inferSelect) {
  return {
    itemId: row.itemId,
    url: row.url,
    name: row.name,
    folder: row.folder,
    createdAt: row.createdAt,
    updatedAt: row.serverUpdatedAt,
  };
}

function bumpRevisionStatement(db: DatabaseExecutor, userId: string) {
  return db
    .update(users)
    .set({ revision: sql`${users.revision} + 1` })
    .where(eq(users.id, userId));
}

function currentRevisionSql(userId: string) {
  return sql<number>`(select ${users.revision} from ${users} where ${users.id} = ${userId})`;
}

async function searchHistory(ctx: McpContext, args: Record<string, unknown>) {
  const query = optionalString(args, "query", MAX_QUERY_LENGTH)?.trim();
  const from = optionalTimestamp(args, "from");
  const to = optionalTimestamp(args, "to");
  const { limit, offset } = pagination(args);
  const conditions = [eq(historyEntries.userId, ctx.userId)];
  if (query) {
    const pattern = `%${query}%`;
    const match = or(
      like(historyEntries.url, pattern),
      like(historyEntries.title, pattern),
    );
    if (match) conditions.push(match);
  }
  if (from !== undefined) conditions.push(sql`${historyEntries.visitedAt} >= ${from}`);
  if (to !== undefined) conditions.push(sql`${historyEntries.visitedAt} <= ${to}`);

  const rows = await ctx.db
    .select({
      itemId: historyEntries.itemId,
      url: historyEntries.url,
      title: historyEntries.title,
      visitedAt: historyEntries.visitedAt,
      updatedAt: historyEntries.serverUpdatedAt,
    })
    .from(historyEntries)
    .where(and(...conditions))
    .orderBy(desc(historyEntries.visitedAt), desc(historyEntries.serverRevision))
    .limit(limit + 1)
    .offset(offset)
    .all();

  return {
    items: rows.slice(0, limit),
    limit,
    offset,
    hasMore: rows.length > limit,
  };
}

async function searchBookmarks(ctx: McpContext, args: Record<string, unknown>) {
  const query = optionalString(args, "query", MAX_QUERY_LENGTH)?.trim();
  const folder = optionalString(args, "folder", MAX_FOLDER_LENGTH);
  const { limit, offset } = pagination(args);
  const conditions = [eq(bookmarks.userId, ctx.userId)];
  if (query) {
    const pattern = `%${query}%`;
    const match = or(like(bookmarks.url, pattern), like(bookmarks.name, pattern));
    if (match) conditions.push(match);
  }
  if (folder !== undefined) conditions.push(eq(bookmarks.folder, folder));

  const rows = await ctx.db
    .select({
      itemId: bookmarks.itemId,
      url: bookmarks.url,
      name: bookmarks.name,
      folder: bookmarks.folder,
      createdAt: bookmarks.createdAt,
      updatedAt: bookmarks.serverUpdatedAt,
    })
    .from(bookmarks)
    .where(and(...conditions))
    .orderBy(desc(bookmarks.createdAt), desc(bookmarks.serverRevision))
    .limit(limit + 1)
    .offset(offset)
    .all();

  return {
    items: rows.slice(0, limit),
    limit,
    offset,
    hasMore: rows.length > limit,
  };
}

async function getBookmark(ctx: McpContext, args: Record<string, unknown>) {
  const itemId = requiredString(args, "itemId", MAX_QUERY_LENGTH);
  const row = await ctx.db
    .select()
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, ctx.userId), eq(bookmarks.itemId, itemId)))
    .limit(1)
    .get();
  if (!row) throw new ToolError("not_found", `Bookmark not found: ${itemId}`);
  return { bookmark: formatBookmark(row) };
}

async function listBookmarkFolders(ctx: McpContext) {
  const rows = await ctx.db
    .select({ folder: bookmarks.folder, count: sql<number>`count(*)` })
    .from(bookmarks)
    .where(eq(bookmarks.userId, ctx.userId))
    .groupBy(bookmarks.folder)
    .orderBy(asc(bookmarks.folder))
    .all();
  return {
    folders: rows.map((row) => ({ folder: row.folder, count: Number(row.count) })),
  };
}

async function createBookmark(ctx: McpContext, args: Record<string, unknown>) {
  const url = requiredUrl(args);
  const name = requiredString(args, "name", MAX_NAME_LENGTH);
  const folder = optionalString(args, "folder", MAX_FOLDER_LENGTH) ?? "";
  const now = Date.now();
  const itemId = crypto.randomUUID();

  const duplicate = await ctx.db
    .select({ itemId: bookmarks.itemId })
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, ctx.userId), eq(bookmarks.url, url)))
    .limit(1)
    .get();
  if (duplicate) {
    throw new ToolError("url_conflict", `Bookmark already exists for this URL: ${duplicate.itemId}`);
  }
  if (ctx.plan.maxBookmarks >= 0) {
    const countResult = await ctx.db
      .select({ count: sql<number>`count(*)` })
      .from(bookmarks)
      .where(eq(bookmarks.userId, ctx.userId))
      .get();
    if (Number(countResult?.count ?? 0) >= ctx.plan.maxBookmarks) {
      throw new ToolError("bookmark_limit_reached", "Bookmark limit reached for the current plan");
    }
  }
  const row = {
    userId: ctx.userId,
    itemId,
    url,
    name,
    favicon: "",
    folder,
    createdAt: now,
    serverRevision: currentRevisionSql(ctx.userId),
    serverUpdatedAt: now,
    clientUpdatedAt: now,
    updatedBy: ctx.actorId,
  };
  await ctx.db.batch([
    bumpRevisionStatement(ctx.db, ctx.userId),
    ctx.db.insert(bookmarks).values(row),
  ]);

  return {
    bookmark: {
      itemId,
      url,
      name,
      folder,
      createdAt: now,
      updatedAt: now,
    },
  };
}

async function updateBookmark(ctx: McpContext, args: Record<string, unknown>) {
  const itemId = requiredString(args, "itemId", MAX_QUERY_LENGTH);
  const url = optionalUrl(args);
  const name = optionalString(args, "name", MAX_NAME_LENGTH);
  const folder = optionalString(args, "folder", MAX_FOLDER_LENGTH);
  if (url === undefined && name === undefined && folder === undefined) {
    throw new ToolError("invalid_arguments", "At least one of url, name, or folder must be provided");
  }
  if (name !== undefined && name.trim().length === 0) {
    throw new ToolError("invalid_arguments", "name must not be empty");
  }
  const now = Date.now();

  const current = await ctx.db
    .select()
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, ctx.userId), eq(bookmarks.itemId, itemId)))
    .limit(1)
    .get();
  if (!current) throw new ToolError("not_found", `Bookmark not found: ${itemId}`);
  if (url !== undefined && url !== current.url) {
    const conflict = await ctx.db
      .select({ itemId: bookmarks.itemId })
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, ctx.userId), eq(bookmarks.url, url)))
      .limit(1)
      .get();
    if (conflict && conflict.itemId !== itemId) {
      throw new ToolError("url_conflict", `Bookmark already exists for this URL: ${conflict.itemId}`);
    }
  }
  const values = {
    url: url ?? current.url,
    name: name ?? current.name,
    folder: folder ?? current.folder,
    serverRevision: currentRevisionSql(ctx.userId),
    serverUpdatedAt: now,
    clientUpdatedAt: now,
    updatedBy: ctx.actorId,
  };
  await ctx.db.batch([
    bumpRevisionStatement(ctx.db, ctx.userId),
    ctx.db
      .update(bookmarks)
      .set(values)
      .where(and(eq(bookmarks.userId, ctx.userId), eq(bookmarks.itemId, itemId))),
  ]);

  return {
    bookmark: {
      itemId,
      url: values.url,
      name: values.name,
      folder: values.folder,
      createdAt: current.createdAt,
      updatedAt: now,
    },
  };
}

async function deleteBookmark(ctx: McpContext, args: Record<string, unknown>) {
  const itemId = requiredString(args, "itemId", MAX_QUERY_LENGTH);
  const now = Date.now();

  const current = await ctx.db
    .select({ itemId: bookmarks.itemId })
    .from(bookmarks)
    .where(and(eq(bookmarks.userId, ctx.userId), eq(bookmarks.itemId, itemId)))
    .limit(1)
    .get();
  if (!current) throw new ToolError("not_found", `Bookmark not found: ${itemId}`);

  const userDevices = await ctx.db
    .select({ deviceId: devices.deviceId })
    .from(devices)
    .where(eq(devices.userId, ctx.userId))
    .all();

  const [, , insertedRows] = await ctx.db.batch([
    bumpRevisionStatement(ctx.db, ctx.userId),
    ctx.db
      .delete(bookmarks)
      .where(and(eq(bookmarks.userId, ctx.userId), eq(bookmarks.itemId, itemId))),
    ctx.db
      .insert(deletionEvents)
      .values({
        userId: ctx.userId,
        itemId,
        kind: "bookmark",
        clientUpdatedAt: now,
        deviceId: ctx.actorId,
        serverRevision: currentRevisionSql(ctx.userId),
        serverDeletedAt: now,
      })
      .returning({ id: deletionEvents.id }),
  ]);
  const inserted = insertedRows[0];
  if (!inserted) throw new Error("Deletion event could not be recorded");

  const targets = userDevices
    .filter((device) => device.deviceId !== ctx.actorId)
    .map((device) => ({
      deletionId: inserted.id,
      deviceId: device.deviceId,
      acknowledgedAt: null,
    }));
  if (targets.length > 0) await ctx.db.insert(deletionEventDevices).values(targets).run();

  return { deleted: true, itemId, deletionId: inserted.id };
}

const TOOLS: Tool[] = [
  {
    name: "search_history",
    description:
      "Search the user's synced browser history (read-only). Returns entries ordered by most recent visit.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Substring to match against URL or title." },
        from: { type: "integer", minimum: 0, description: "Minimum visitedAt timestamp (ms)." },
        to: { type: "integer", minimum: 0, description: "Maximum visitedAt timestamp (ms)." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_LIMIT,
          description: `Maximum number of entries to return (default ${DEFAULT_LIMIT}).`,
        },
        offset: { type: "integer", minimum: 0, description: "Number of entries to skip." },
      },
    },
  },
  {
    name: "search_bookmarks",
    description:
      "Search the user's synced bookmarks. Filter by substring and/or exact folder, ordered by newest first.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Substring to match against URL or name." },
        folder: { type: "string", description: "Exact folder name to filter by." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: MAX_LIMIT,
          description: `Maximum number of bookmarks to return (default ${DEFAULT_LIMIT}).`,
        },
        offset: { type: "integer", minimum: 0, description: "Number of bookmarks to skip." },
      },
    },
  },
  {
    name: "get_bookmark",
    description: "Get a single bookmark by its itemId.",
    inputSchema: {
      type: "object",
      properties: {
        itemId: { type: "string", description: "Bookmark itemId." },
      },
      required: ["itemId"],
    },
  },
  {
    name: "list_bookmark_folders",
    description: "List bookmark folders with their bookmark counts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "create_bookmark",
    description: "Create a bookmark. It will be synced to the user's browsers on their next sync.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "http(s) URL of the bookmark." },
        name: { type: "string", description: "Display name of the bookmark." },
        folder: { type: "string", description: "Folder name (default empty)." },
      },
      required: ["url", "name"],
    },
  },
  {
    name: "update_bookmark",
    description: "Update a bookmark's URL, name, and/or folder. Omitted fields are left unchanged.",
    inputSchema: {
      type: "object",
      properties: {
        itemId: { type: "string", description: "Bookmark itemId to update." },
        url: { type: "string", description: "New http(s) URL." },
        name: { type: "string", description: "New display name." },
        folder: { type: "string", description: "New folder name." },
      },
      required: ["itemId"],
    },
  },
  {
    name: "delete_bookmark",
    description: "Delete a bookmark. The deletion will be synced to the user's browsers on their next sync.",
    inputSchema: {
      type: "object",
      properties: {
        itemId: { type: "string", description: "Bookmark itemId to delete." },
      },
      required: ["itemId"],
    },
  },
];

async function callTool(
  ctx: McpContext,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
    case "search_history":
      return searchHistory(ctx, args);
    case "search_bookmarks":
      return searchBookmarks(ctx, args);
    case "get_bookmark":
      return getBookmark(ctx, args);
    case "list_bookmark_folders":
      return listBookmarkFolders(ctx);
    case "create_bookmark":
      return createBookmark(ctx, args);
    case "update_bookmark":
      return updateBookmark(ctx, args);
    case "delete_bookmark":
      return deleteBookmark(ctx, args);
    default:
      throw new ToolError("unknown_tool", `Unknown tool: ${name}`);
  }
}

export function createMcpServer(ctx: McpContext): Server {
  const server = new Server(
    { name: "mugen-history-and-stars", version: "1.0.0" },
    {
      capabilities: { tools: {} },
      instructions:
        "Access the user's synced browser history (read-only) and bookmarks (create, read, update, delete).",
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const args = isRecord(request.params.arguments) ? request.params.arguments : {};
    try {
      const result = await callTool(ctx, request.params.name, args);
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    } catch (error) {
      if (error instanceof ToolError) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ error: error.code, message: error.message }),
            },
          ],
          isError: true,
        };
      }
      throw error;
    }
  });

  return server;
}

export async function handleMcpRequest(request: Request, ctx: McpContext): Promise<Response> {
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createMcpServer(ctx);
  await server.connect(transport);
  return transport.handleRequest(request);
}
