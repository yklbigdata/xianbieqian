import "dotenv/config";
import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isModelReady, runAudit, runClauseFollowup } from "./auditService.js";
import { registerOAuthRoutes } from "./oauth.js";
import { SAMPLE_DOCUMENTS, SCENE_LABELS } from "./samples.js";
import { fetchHotPitfalls, hasZhihuAccessSecret } from "./zhihuClient.js";
import type { AuditScene, FollowupFindingContext } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQ = 30;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(req: express.Request): boolean {
  const ip =
    (typeof req.headers["x-forwarded-for"] === "string" ? req.headers["x-forwarded-for"].split(",")[0].trim() : "") ||
    req.socket.remoteAddress ||
    "unknown";
  if (ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1") return true;
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    if (rateBuckets.size > 500) {
      for (const [k, b] of rateBuckets) if (now > b.resetAt) rateBuckets.delete(k);
    }
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= RATE_MAX_REQ) return false;
  bucket.count += 1;
  return true;
}

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: "xianbieqian",
      version: "2.0",
      zhihuApiConfigured: hasZhihuAccessSecret(),
      llmConfigured: isModelReady(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/samples", (_req, res) => {
    res.json({ items: SAMPLE_DOCUMENTS, scenes: SCENE_LABELS });
  });

  app.get("/api/hot-pitfalls", async (_req, res) => {
    try {
      const items = await fetchHotPitfalls();
      res.json({ items });
    } catch {
      res.json({ items: [] });
    }
  });

  app.post("/api/audit/analyze", async (req, res) => {
    if (!checkRateLimit(req)) {
      res.status(429).json({ error: "请求过于频繁，请几分钟后再试" });
      return;
    }
    try {
      const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
      const text = typeof body.text === "string" ? body.text : undefined;
      const sampleId = typeof body.sampleId === "string" ? body.sampleId : undefined;
      const scene = typeof body.scene === "string" ? (body.scene as AuditScene) : undefined;
      const report = await runAudit({ text, sampleId, scene });
      res.json(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : "条款排雷失败，请重试";
      res.status(400).json({ error: message });
    }
  });

  app.post("/api/audit/followup", async (req, res) => {
    if (!checkRateLimit(req)) {
      res.status(429).json({ error: "追问过于频繁，请稍后再试" });
      return;
    }
    try {
      const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
      const auditId = typeof body.auditId === "string" ? body.auditId : "";
      const findingId = typeof body.findingId === "string" ? body.findingId : "";
      const question = typeof body.question === "string" ? body.question : "";
      const rawCtx = body.findingContext && typeof body.findingContext === "object" ? (body.findingContext as Record<string, unknown>) : undefined;
      const findingContext: FollowupFindingContext | undefined =
        rawCtx && typeof rawCtx.title === "string" && typeof rawCtx.quote === "string"
          ? {
              docTitle: typeof rawCtx.docTitle === "string" ? rawCtx.docTitle.slice(0, 60) : "协议审阅",
              category: typeof rawCtx.category === "string" ? rawCtx.category.slice(0, 20) : "条款风险",
              title: rawCtx.title.slice(0, 40),
              quote: rawCtx.quote.slice(0, 160),
              lawQuery: typeof rawCtx.lawQuery === "string" ? rawCtx.lawQuery.slice(0, 60) : rawCtx.title.slice(0, 40),
              softScript: typeof rawCtx.softScript === "string" ? rawCtx.softScript.slice(0, 160) : "",
            }
          : undefined;

      if (!auditId || !findingId || !question) {
        res.status(400).json({ error: "缺少必要参数" });
        return;
      }
      const data = await runClauseFollowup({ auditId, findingId, question, findingContext });
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : "追问查证失败，请重试";
      res.status(400).json({ error: message });
    }
  });

  registerOAuthRoutes(app);

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  return app;
}

export function startServer(port = Number(process.env.PORT) || 3001) {
  const app = createApp();
  const server = app.listen(port, "0.0.0.0", () => {
    const addr = server.address();
    const listenPort = typeof addr === "object" && addr ? addr.port : port;
    console.log(`[XianBieQian API] listening on http://localhost:${listenPort}`);
  });
  return server;
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  startServer();
}
