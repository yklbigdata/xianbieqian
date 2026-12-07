import type {
  AuditReport,
  AuditScene,
  AuthStatus,
  FollowupFindingContext,
  FollowupResponse,
  HotPitfallItem,
  SampleDocumentMeta,
} from "./types";

async function parseJson<T>(res: Response): Promise<T> {
  const raw = await res.text();
  let data: Record<string, unknown> = {};
  if (raw) {
    try {
      data = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      throw new Error(res.ok ? "服务返回格式异常，请稍后重试" : `服务暂时繁忙（HTTP ${res.status}），请稍后重试`);
    }
  }
  if (!res.ok) {
    throw new Error(typeof data.error === "string" ? data.error : `请求失败（HTTP ${res.status}）`);
  }
  return data as T;
}

export function safeHref(url?: string): string {
  if (!url) return "https://www.zhihu.com";
  return /^https?:\/\//i.test(url.trim()) ? url.trim() : "https://www.zhihu.com";
}

export async function apiGetSamples(): Promise<{ items: SampleDocumentMeta[]; scenes: Record<string, string> }> {
  const res = await fetch("/api/samples");
  return parseJson(res);
}

export async function apiGetHotPitfalls(): Promise<{ items: HotPitfallItem[] }> {
  const res = await fetch("/api/hot-pitfalls");
  return parseJson(res);
}

export async function apiAnalyzeDocument(payload: {
  text?: string;
  sampleId?: string;
  scene?: AuditScene;
}): Promise<AuditReport> {
  const res = await fetch("/api/audit/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJson<AuditReport>(res);
}

export async function apiClauseFollowup(payload: {
  auditId: string;
  findingId: string;
  question: string;
  findingContext?: FollowupFindingContext;
}): Promise<FollowupResponse> {
  const res = await fetch("/api/audit/followup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJson<FollowupResponse>(res);
}

export async function apiGetAuthStatus(): Promise<AuthStatus> {
  const res = await fetch("/api/auth/status");
  return parseJson<AuthStatus>(res);
}

export async function apiLogout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" });
}
