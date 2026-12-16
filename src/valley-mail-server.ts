import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { registerValleyMail, valleyMailCredentials } from "./valley-mail.js";

async function main() {
  const credentials = valleyMailCredentials();
  const newServer = () => {
    const server = new McpServer({ name: "givegigs-valley-mail", version: "1.0.0" });
    registerValleyMail(server, credentials);
    return server;
  };
  if (process.argv.includes("--stdio")) {
    await newServer().connect(new StdioServerTransport());
    return;
  }

  const ingressToken = process.env.GIVEGIGS_VALLEY_MCP_BEARER?.trim() ?? "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(ingressToken)) throw new Error("Configure GIVEGIGS_VALLEY_MCP_BEARER before starting HTTP.");
  const digest = (value: string) => createHash("sha256").update(value).digest();
  const bearerHash = digest(`Bearer ${ingressToken}`);
  const port = Number(process.env.VALLEY_MCP_PORT ?? 3210);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid VALLEY_MCP_PORT.");
  const http = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.url !== "/mcp") { res.writeHead(404).end(); return; }
    if (req.headers.origin) { res.writeHead(403).end(); return; }
    if (!timingSafeEqual(digest(req.headers.authorization ?? ""), bearerHash)) {
      res.writeHead(401, { "WWW-Authenticate": "Bearer" }).end();
      return;
    }
    if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
    if (req.headers["content-type"]?.split(";")[0]?.trim() !== "application/json") {
      res.writeHead(415).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 128 * 1024) { res.writeHead(413, { Connection: "close" }).end(); return; }
        chunks.push(chunk);
      }
      let body: unknown;
      try {
        body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
      } catch {
        res.writeHead(400).end();
        return;
      }
      const server = newServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.once("close", () => { void server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      if (!res.writableEnded) res.end();
    }
  });
  http.listen(port, "127.0.0.1");
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not start Valley mail MCP.");
  process.exitCode = 1;
});
