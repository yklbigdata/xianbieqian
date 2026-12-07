import type { HotPitfallItem, RelatedZhihuQuestion, ZhihuCaseItem } from "./types.js";

const ZHIHU_API_BASE = "https://developer.zhihu.com";
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 400;

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();

function getCached<T>(key: string): T | null {
  const hit = memoryCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return hit.value as T;
}

function setCached<T>(key: string, value: T, ttlMs = CACHE_TTL_MS): void {
  if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest) memoryCache.delete(oldest);
  }
  memoryCache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

export function cleanWebTitle(raw: string): string {
  let t = (raw || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  if (t.includes("|")) {
    const first = t.split("|")[0].trim();
    if (first.length >= 6) t = first;
  }
  t = t
    .replace(/[_-]\s*(手机网易网|网易订阅|网易新闻|搜狐网|新浪网|腾讯网|腾讯新闻|百度百家号|知乎|今日头条|澎湃新闻).*$/i, "")
    .replace(/_[^_\s]{1,10}(?:_[^_\s]{1,10})+$/g, "")
    .replace(/^\s*【[^】]{1,8}】\s*/, "")
    .trim();
  return t || "公开法规与报道资料";
}

export function cleanWebSnippet(raw: string): string {
  let s = (raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(
      /(打开网易新闻|查看精彩图片|点击查看更多|原标题：|来源：[^\s，。]+|责任编辑：[^\s，。]+|扫一扫在手机打开当前页|展开全文|收起全文)/g,
      " "
    )
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return s.replace(/^[，。、：:；;|\-\s]+/, "");
}

export function trimToSentence(raw: string, maxLen: number): string {
  const s = cleanWebSnippet(raw);
  if (s.length <= maxLen) return s;
  const slice = s.slice(0, maxLen);
  const lastEnd = Math.max(
    slice.lastIndexOf("。"),
    slice.lastIndexOf("！"),
    slice.lastIndexOf("？"),
    slice.lastIndexOf("；")
  );
  if (lastEnd >= Math.floor(maxLen * 0.45)) {
    return slice.slice(0, lastEnd + 1).replace(/；$/, "。");
  }
  const lastComma = Math.max(slice.lastIndexOf("，"), slice.lastIndexOf(","));
  if (lastComma >= Math.floor(maxLen * 0.6)) {
    return slice.slice(0, lastComma) + "。";
  }
  return slice.replace(/[，、：:；;\-\s]+$/, "") + "。";
}

export function hasZhihuAccessSecret(): boolean {
  return Boolean(process.env.ZHIHU_ACCESS_SECRET && process.env.ZHIHU_ACCESS_SECRET.trim());
}

function buildAuthHeaders(): Record<string, string> {
  const secret = (process.env.ZHIHU_ACCESS_SECRET || "").trim();
  return {
    Authorization: `Bearer ${secret}`,
    "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
    "Content-Type": "application/json",
  };
}

async function fetchJsonWithTimeout<T>(url: string, init: RequestInit, timeoutMs = 10000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      const detail = errText.replace(/\s+/g, " ").slice(0, 120);
      throw new Error(`Zhihu API HTTP ${resp.status}${detail ? `: ${detail}` : ""}`);
    }
    return (await resp.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

const AGENCY_AUTHOR =
  /留学|教育|咨询|顾问|机构|官方|小助手|中介|课程|港研|港硕|申研|保研|考研|学姐|学长|师姐|师兄|老师|续签|移民|签证|移居|择校|培训|offer\s*max|工作室|直通车|精选|百科|律所营销/i;

function scorePitfallAnswer(item: ZhihuCaseItem, query: string): number {
  let s = Math.log10((item.voteUpCount || 0) + 1) * 38 + Math.min(item.commentCount || 0, 100) * 0.25;
  const isAgency =
    AGENCY_AUTHOR.test(`${item.authorName} ${item.authorBadgeText || ""}`) ||
    /老牌专业机构|一句话定位|免费评估|私信领资料|专注.{1,8}申请\d+年|主打低分逆袭/.test(item.excerpt);
  if (/我(当时|自己|去年|今年|被|签|租|离职|维权)|亲身|踩坑|吃亏|仲裁|实测|血泪/.test(item.excerpt)) s += 14;
  if (/\d/.test(item.excerpt.slice(0, 240))) s += 8;
  if (!isAgency && item.authorityLevel && /高|优|专业|权威|high|top|3|4|5/i.test(item.authorityLevel)) s += 8;
  if (item.isOutdated) s -= 8;
  if (isAgency) s -= 32;
  const tokens = query
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  let hits = 0;
  for (const tok of tokens) {
    if (`${item.title} ${item.excerpt}`.includes(tok)) hits += 1;
  }
  s += hits * 10;
  return s;
}

interface RawZhihuSearchResp {
  Code?: number;
  Message?: string;
  Data?: {
    Items?: Array<{
      Title?: string;
      ContentID?: string;
      ContentText?: string;
      Url?: string;
      CommentCount?: number;
      VoteUpCount?: number;
      AuthorName?: string;
      AuthorAvatar?: string;
      AuthorBadgeText?: string;
      EditTime?: number;
      CommentInfoList?: Array<{ Content?: string }>;
      AuthorityLevel?: string;
    }>;
  };
}

export async function searchZhihuPitfalls(query: string, count = 6): Promise<ZhihuCaseItem[]> {
  if (!hasZhihuAccessSecret() || !query.trim()) return [];
  const cacheKey = `zhihu_pitfall:${query}:${count}`;
  const cached = getCached<ZhihuCaseItem[]>(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({ Query: query, Count: String(Math.min(Math.max(count, 1), 10)) });
  const data = await fetchJsonWithTimeout<RawZhihuSearchResp>(
    `${ZHIHU_API_BASE}/api/v1/content/zhihu_search?${params.toString()}`,
    { method: "GET", headers: buildAuthHeaders() },
    10000
  );
  if (data.Code && data.Code !== 0) {
    throw new Error(`zhihu_search error ${data.Code}: ${data.Message || ""}`);
  }

  const nowYear = new Date().getFullYear();
  const seenAuthor = new Set<string>();
  const items: ZhihuCaseItem[] = [];

  for (let idx = 0; idx < (data.Data?.Items || []).length; idx += 1) {
    const raw = data.Data!.Items![idx];
    const excerpt = cleanWebSnippet(raw.ContentText || "");
    if (excerpt.length < 36) continue;
    const editTime = Number(raw.EditTime || 0) || undefined;
    const editYear = editTime ? new Date(editTime * 1000).getFullYear() : undefined;
    const comments = (raw.CommentInfoList || [])
      .map((c) => cleanWebSnippet(c.Content || ""))
      .filter((c) => c.length >= 12 && c.length <= 120);
    items.push({
      id: `zh-${raw.ContentID || idx}`,
      title: cleanWebTitle(raw.Title || query),
      url: raw.Url || `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(query)}`,
      authorName: raw.AuthorName || "知乎答主",
      authorAvatar: raw.AuthorAvatar || undefined,
      authorBadgeText: raw.AuthorBadgeText || undefined,
      authorityLevel: raw.AuthorityLevel || undefined,
      voteUpCount: Number(raw.VoteUpCount || 0),
      commentCount: Number(raw.CommentCount || 0),
      editYear,
      isOutdated: editYear ? nowYear - editYear >= 3 : false,
      excerpt: trimToSentence(excerpt, 240),
      topComment: comments[0],
    });
  }

  items.sort((a, b) => scorePitfallAnswer(b, query) - scorePitfallAnswer(a, query));
  const deduped: ZhihuCaseItem[] = [];
  for (const item of items) {
    if (seenAuthor.has(item.authorName)) continue;
    seenAuthor.add(item.authorName);
    deduped.push(item);
  }

  setCached(cacheKey, deduped);
  return deduped;
}

export interface GlobalEvidenceItem {
  title: string;
  url: string;
  snippet: string;
  publishTime?: string;
}

interface RawGlobalSearchResp {
  Code?: number;
  Message?: string;
  Data?: {
    Items?: Array<{
      Title?: string;
      Url?: string;
      ContentText?: string;
      PublishTime?: string;
    }>;
  };
}

export async function searchGlobalLaw(query: string, count = 4): Promise<GlobalEvidenceItem[]> {
  if (!hasZhihuAccessSecret() || !query.trim()) return [];
  const cacheKey = `global_law:${query}:${count}`;
  const cached = getCached<GlobalEvidenceItem[]>(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({
    Query: query,
    Count: String(Math.min(Math.max(count, 1), 10)),
    SearchMode: "realtime",
  });
  const data = await fetchJsonWithTimeout<RawGlobalSearchResp>(
    `${ZHIHU_API_BASE}/api/v1/content/global_search?${params.toString()}`,
    { method: "GET", headers: buildAuthHeaders() },
    9000
  );
  if (data.Code && data.Code !== 0) {
    throw new Error(`global_search error ${data.Code}: ${data.Message || ""}`);
  }

  const items: GlobalEvidenceItem[] = (data.Data?.Items || [])
    .map((item) => ({
      title: cleanWebTitle(item.Title || "法规与公开政策"),
      url: item.Url || "",
      snippet: trimToSentence(item.ContentText || "", 125),
      publishTime: item.PublishTime,
    }))
    .filter((i) => i.url && i.snippet.length >= 18);

  const scoreItem = (item: GlobalEvidenceItem) => {
    let s = 1;
    if (/gov\.cn|court\.gov|mohrss|hklii|labour\.gov\.hk|elegislation\.gov\.hk|ird\.gov\.hk|xinhuanet|thepaper|caixin/i.test(item.url)) {
      s += 5;
    }
    if (/第[一二三四五六七八九十百\d]+条|条例|民法典|劳动合同法|印花税|雇佣条例|消费者权益|最高法|司法解释/.test(item.title + item.snippet)) {
      s += 4;
    }
    if (/\d+(?:\.\d+)?(?:%|元|万|个月|年|日|倍|港币|港元)/.test(item.snippet)) s += 2;
    if (/本文结合|本文将|为您拆解|提供参考|一文看懂|全说清|收藏起来|最全攻略/.test(item.title + item.snippet)) s -= 4;
    if (/m\.163\.com|3g\.163\.com|m\.sohu\.com/i.test(item.url)) s -= 1;
    return s;
  };
  items.sort((a, b) => scoreItem(b) - scoreItem(a));

  setCached(cacheKey, items);
  return items;
}

interface RawQuestionRecommendResp {
  Code?: number;
  Message?: string;
  Data?: {
    Items?: Array<{ Title?: string; Url?: string }>;
  };
}

export async function fetchQuestionRecommendations(query: string, count = 6): Promise<RelatedZhihuQuestion[]> {
  if (!hasZhihuAccessSecret() || !query.trim()) return [];
  const cacheKey = `q_rec:${query}:${count}`;
  const cached = getCached<RelatedZhihuQuestion[]>(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({ Query: query, Count: String(Math.min(Math.max(count, 1), 12)) });
  const data = await fetchJsonWithTimeout<RawQuestionRecommendResp>(
    `${ZHIHU_API_BASE}/api/v1/user/question_recommendations?${params.toString()}`,
    { method: "GET", headers: buildAuthHeaders() },
    8000
  );
  if (data.Code && data.Code !== 0) return [];

  const items: RelatedZhihuQuestion[] = (data.Data?.Items || [])
    .filter((i) => i.Title && i.Url)
    .map((i) => ({ title: cleanWebTitle(i.Title || ""), url: i.Url || "" }));

  setCached(cacheKey, items);
  return items;
}

interface RawHotListResp {
  Code?: number;
  Message?: string;
  Data?: {
    Items?: Array<{ Title?: string; Url?: string; Summary?: string }>;
  };
}

const PITFALL_HOT_KEYWORDS =
  /合同|Offer|offer|试用期|竞业|裁员|年终奖|租房|押金|房东|水电|中介|留学|保录|定金|订金|维权|赔偿|商家|退费|保费|分期|违约|霸王条款|职场|消费|买车|装修/;

export async function fetchHotPitfalls(): Promise<HotPitfallItem[]> {
  const fallback: HotPitfallItem[] = [
    {
      id: "fp-1",
      title: "试用期 6 个月薪资打 8 折，离职前不发年终奖合法吗？",
      queryText: "录用通知书约定试用期6个月、试用期工资按转正薪资80%发放，年终奖视公司经营及在职状态发放，发放前离职的不予发放。",
      url: "https://www.zhihu.com/search?type=content&q=%E8%AF%95%E7%94%A8%E6%9C%9F%E5%B7%A5%E8%B5%8480%25%20%E5%B9%B4%E7%BB%88%E5%A5%96%E7%A6%BB%E8%81%8C%E4%B8%8D%E5%8F%91",
      tag: "职场 Offer",
    },
    {
      id: "fp-2",
      title: "深圳租房水电按 1.5 元/度代收、提前退租押金全扣能签吗？",
      queryText: "租赁合同约定水费按8元/吨、电费按1.5元/度由房东统一代收；租期未满提前退租的，两个月押金不予退还，且租客须自行找到下家。",
      url: "https://www.zhihu.com/search?type=content&q=%E6%B7%B1%E5%9C%B3%E7%A7%9F%E6%88%BF%E7%94%B5%E8%B4%B91.5%E5%85%83%20%E6%8A%BC%E9%87%91%E4%B8%8D%E9%80%80",
      tag: "深港租房",
    },
    {
      id: "fp-3",
      title: "港硕留学中介「保录协议」拒录保底专业就不退费，有什么坑？",
      queryText: "乙方承诺保录香港前五高校硕士，若未获任何录取则退还服务费40%；客户须配合申请保底冷门专业，如获保底录取但客户放弃则视为履约完成不予退费。",
      url: "https://www.zhihu.com/search?type=content&q=%E6%B8%AF%E7%A1%95%E7%95%99%E5%AD%A6%E4%B8%AD%E4%BB%8B%E4%BF%9D%E5%BD%95%E9%80%80%E8%B4%B9%E5%9D%91",
      tag: "港硕留学",
    },
  ];
  if (!hasZhihuAccessSecret()) return fallback;

  const cacheKey = "hot_pitfalls_v1";
  const cached = getCached<HotPitfallItem[]>(cacheKey);
  if (cached) return cached;

  try {
    const params = new URLSearchParams({ Limit: "30" });
    const data = await fetchJsonWithTimeout<RawHotListResp>(
      `${ZHIHU_API_BASE}/api/v1/content/hot_list?${params.toString()}`,
      { method: "GET", headers: buildAuthHeaders() },
      8000
    );
    const live: HotPitfallItem[] = (data.Data?.Items || [])
      .filter((i) => i.Title && PITFALL_HOT_KEYWORDS.test(`${i.Title} ${i.Summary || ""}`))
      .slice(0, 3)
      .map((i, idx) => ({
        id: `hot-pit-${idx}`,
        title: cleanWebTitle(i.Title || ""),
        queryText: cleanWebTitle(i.Title || ""),
        url: i.Url || "https://www.zhihu.com/hot",
        tag: "知乎热议",
      }));
    const merged = [...live, ...fallback].slice(0, 3);
    setCached(cacheKey, merged, 30 * 60 * 1000);
    return merged;
  } catch {
    return fallback;
  }
}

export async function callZhidaChat(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  model: "zhida-fast-1p5" | "zhida-thinking-1p5" | "zhida-agent" = "zhida-fast-1p5",
  timeoutMs = 22000
): Promise<string> {
  if (!hasZhihuAccessSecret()) {
    throw new Error("Missing ZHIHU_ACCESS_SECRET");
  }
  interface ZhidaResp {
    choices?: Array<{ message?: { content?: string } }>;
  }
  const data = await fetchJsonWithTimeout<ZhidaResp>(
    `${ZHIHU_API_BASE}/v1/chat/completions`,
    {
      method: "POST",
      headers: buildAuthHeaders(),
      body: JSON.stringify({ model, messages, stream: false }),
    },
    timeoutMs
  );
  return data.choices?.[0]?.message?.content || "";
}
