import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import type { AuthStatus } from "./types.js";

interface SessionRecord {
  accessToken: string;
  expiresAt: number;
  user: {
    name: string;
    avatarUrl?: string;
    headline?: string;
  };
}

const pendingStates = new Map<string, number>();
const userSessions = new Map<string, SessionRecord>();
const COOKIE_NAME = "xbq_sid";

function pruneAuthMaps(): void {
  const now = Date.now();
  for (const [k, exp] of pendingStates) if (now > exp) pendingStates.delete(k);
  for (const [k, rec] of userSessions) if (now > rec.expiresAt) userSessions.delete(k);
  if (userSessions.size > 500) {
    const oldest = userSessions.keys().next().value;
    if (oldest) userSessions.delete(oldest);
  }
}

function cookieAttributes(): string {
  const isHttps = /^https:\/\//i.test(process.env.ZHIHU_OAUTH_REDIRECT_URI || "");
  return isHttps ? "Path=/; HttpOnly; SameSite=None; Secure" : "Path=/; HttpOnly; SameSite=Lax";
}

function isOAuthConfigured(): boolean {
  return Boolean(
    process.env.ZHIHU_OAUTH_APP_ID?.trim() &&
      process.env.ZHIHU_OAUTH_APP_KEY?.trim() &&
      process.env.ZHIHU_OAUTH_REDIRECT_URI?.trim()
  );
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie || "";
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

export function registerOAuthRoutes(app: Express): void {
  app.get("/api/auth/status", (req: Request, res: Response) => {
    const enabled = isOAuthConfigured();
    if (!enabled) {
      const payload: AuthStatus = { enabled: false, loggedIn: false };
      res.json(payload);
      return;
    }

    const cookies = parseCookies(req);
    const sid = cookies[COOKIE_NAME];
    const record = sid ? userSessions.get(sid) : undefined;
    if (!record || Date.now() > record.expiresAt) {
      if (sid) userSessions.delete(sid);
      const payload: AuthStatus = { enabled: true, loggedIn: false };
      res.json(payload);
      return;
    }

    const payload: AuthStatus = {
      enabled: true,
      loggedIn: true,
      user: record.user,
    };
    res.json(payload);
  });

  app.get("/api/auth/login", (_req: Request, res: Response) => {
    if (!isOAuthConfigured()) {
      res.status(400).json({ error: "知乎 OAuth 尚未配置环境变量" });
      return;
    }
    pruneAuthMaps();
    const state = crypto.randomBytes(16).toString("hex");
    pendingStates.set(state, Date.now() + 10 * 60 * 1000);

    const params = new URLSearchParams({
      response_type: "code",
      client_id: process.env.ZHIHU_OAUTH_APP_ID!.trim(),
      redirect_uri: process.env.ZHIHU_OAUTH_REDIRECT_URI!.trim(),
      state,
    });
    res.redirect(`https://openapi.zhihu.com/authorize?${params.toString()}`);
  });

  app.get("/api/auth/callback", async (req: Request, res: Response) => {
    if (!isOAuthConfigured()) {
      res.status(400).send("OAuth not configured");
      return;
    }
    const code = String(req.query.code || "");
    const state = String(req.query.state || "");
    const stateExpire = pendingStates.get(state);
    pendingStates.delete(state);

    if (!code || !state || !stateExpire || Date.now() > stateExpire) {
      res.redirect("/?auth_error=invalid_state");
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const tokenResp = await fetch("https://openapi.zhihu.com/access_token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grant_type: "authorization_code",
          client_id: process.env.ZHIHU_OAUTH_APP_ID!.trim(),
          client_secret: process.env.ZHIHU_OAUTH_APP_KEY!.trim(),
          redirect_uri: process.env.ZHIHU_OAUTH_REDIRECT_URI!.trim(),
          code,
        }),
        signal: controller.signal,
      });
      if (!tokenResp.ok) {
        res.redirect("/?auth_error=token_exchange_failed");
        return;
      }
      const tokenJson = (await tokenResp.json()) as {
        access_token?: string;
        expires_in?: number;
        user_info?: { name?: string; avatar_url?: string; headline?: string };
      };
      if (!tokenJson.access_token) {
        res.redirect("/?auth_error=empty_token");
        return;
      }

      pruneAuthMaps();
      const sid = crypto.randomBytes(24).toString("hex");
      userSessions.set(sid, {
        accessToken: tokenJson.access_token,
        expiresAt: Date.now() + (tokenJson.expires_in || 7200) * 1000,
        user: {
          name: tokenJson.user_info?.name || "知乎授权用户",
          avatarUrl: tokenJson.user_info?.avatar_url,
          headline: tokenJson.user_info?.headline,
        },
      });

      res.setHeader("Set-Cookie", `${COOKIE_NAME}=${encodeURIComponent(sid)}; ${cookieAttributes()}`);
      res.redirect("/");
    } catch {
      res.redirect("/?auth_error=network_error");
    } finally {
      clearTimeout(timer);
    }
  });

  app.post("/api/auth/logout", (req: Request, res: Response) => {
    const cookies = parseCookies(req);
    const sid = cookies[COOKIE_NAME];
    if (sid) userSessions.delete(sid);
    res.setHeader("Set-Cookie", `${COOKIE_NAME}=; Max-Age=0; ${cookieAttributes()}`);
    res.json({ ok: true });
  });
}
