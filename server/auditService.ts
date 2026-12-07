import crypto from "node:crypto";
import type {
  AuditReport,
  AuditScene,
  FollowupFindingContext,
  FollowupResponse,
  LawVerification,
  RiskFinding,
  VerdictLevel,
  ZhihuCaseItem,
} from "./types.js";
import { SAMPLE_DOCUMENTS, SCENE_LABELS } from "./samples.js";
import { analyzeClausesByRule, detectCrossBorder, locateQuoteOffset, type RawFindingDraft } from "./ruleAnalyzer.js";
import { analyzeClausesWithModel, answerClauseFollowup, hasAnyModelCapability } from "./llmAuditEngine.js";
import { buildCrossBorderComparison, extractKeyDates, matchStatutoryAnchor } from "./legalAnchors.js";
import {
  fetchQuestionRecommendations,
  hasZhihuAccessSecret,
  searchGlobalLaw,
  searchZhihuPitfalls,
  trimToSentence,
} from "./zhihuClient.js";

const REPORT_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_REPORTS = 300;
const MAX_CACHE = 200;
const MAX_INPUT_CHARS = 8000;

const reportStore = new Map<string, { createdAt: number; report: AuditReport }>();
const analysisCache = new Map<string, { expiresAt: number; report: AuditReport }>();

function pruneStores(): void {
  const now = Date.now();
  for (const [id, entry] of reportStore) {
    if (now - entry.createdAt > REPORT_TTL_MS) reportStore.delete(id);
  }
  while (reportStore.size >= MAX_REPORTS) {
    const oldest = reportStore.keys().next().value;
    if (!oldest) break;
    reportStore.delete(oldest);
  }
  for (const [k, entry] of analysisCache) {
    if (now > entry.expiresAt) analysisCache.delete(k);
  }
  while (analysisCache.size >= MAX_CACHE) {
    const oldest = analysisCache.keys().next().value;
    if (!oldest) break;
    analysisCache.delete(oldest);
  }
}

function hashKey(scene: string, text: string): string {
  return crypto.createHash("sha256").update(`v2::${scene}::${text.trim()}`).digest("hex").slice(0, 24);
}

function fallbackZhihuCase(draft: RawFindingDraft): ZhihuCaseItem {
  return {
    id: `fallback-${crypto.randomUUID().slice(0, 8)}`,
    title: `知乎搜索：${draft.zhihuQuery}`,
    url: `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(draft.zhihuQuery)}`,
    authorName: "知乎过往讨论索引",
    voteUpCount: 0,
    commentCount: 0,
    excerpt: draft.whyRisky,
    metricsUnavailable: true,
  };
}

function isGbaQuery(text: string): boolean {
  return /香港|厘印|印花税|死约|生约|港硕|IANG|深圳|大湾区|雇佣条例|468/i.test(text);
}

interface LocatedDraft {
  draft: RawFindingDraft;
  start: number;
  end: number;
  matchedText: string;
}

/** Deduplicate overlapping/duplicate findings BEFORE burning Zhihu/Global Search quota, keeping highest severity. */
function dedupeDraftsBeforeEnrich(drafts: RawFindingDraft[], rawText: string): LocatedDraft[] {
  const sevWeight = { high: 3, medium: 2, low: 1 };
  const located: LocatedDraft[] = drafts.map((draft) => {
    const loc = locateQuoteOffset(rawText, draft.quote);
    return { draft, start: loc.start, end: loc.end, matchedText: loc.matchedText || draft.quote };
  });

  // Sort high-severity first so high-risk items win overlap tie-breaks
  located.sort((a, b) => sevWeight[b.draft.severity] - sevWeight[a.draft.severity]);

  const kept: LocatedDraft[] = [];
  for (const item of located) {
    const overlaps = kept.some((k) => {
      if (item.start >= 0 && k.start >= 0) {
        return Math.max(item.start, k.start) < Math.min(item.end, k.end);
      }
      const sameTitle = k.draft.title === item.draft.title || k.draft.category === item.draft.category;
      const quoteShare =
        k.matchedText.length >= 12 &&
        item.matchedText.length >= 12 &&
        (k.matchedText.includes(item.matchedText.slice(0, 12)) || item.matchedText.includes(k.matchedText.slice(0, 12)));
      return sameTitle || quoteShare;
    });
    if (!overlaps) kept.push(item);
  }

  // Final display order follows document appearance order
  kept.sort((a, b) => {
    if (a.start >= 0 && b.start >= 0) return a.start - b.start;
    if (a.start >= 0) return -1;
    if (b.start >= 0) return 1;
    return sevWeight[b.draft.severity] - sevWeight[a.draft.severity];
  });
  return kept.slice(0, 6);
}

async function enrichFinding(
  item: LocatedDraft,
  index: number,
  docCrossBorder: boolean
): Promise<RiskFinding> {
  const { draft, start, end, matchedText } = item;
  let [zhihuCases, lawItems] = await Promise.all([
    searchZhihuPitfalls(draft.zhihuQuery, 6).catch(() => [] as ZhihuCaseItem[]),
    searchGlobalLaw(draft.lawQuery, 3).catch(() => []),
  ]);
  if (zhihuCases.length === 0) {
    const broader = `${draft.category} 合同 踩坑`;
    zhihuCases = await searchZhihuPitfalls(broader, 5).catch(() => [] as ZhihuCaseItem[]);
  }

  const cases = zhihuCases.length > 0 ? zhihuCases.slice(0, 2) : [fallbackZhihuCase(draft)];
  const verifiedAnchor = matchStatutoryAnchor(`${draft.category} ${draft.title} ${matchedText} ${draft.lawQuery}`);
  const topLaw = lawItems[0];
  const gba = docCrossBorder && isGbaQuery(`${draft.title} ${matchedText} ${draft.lawQuery}`);

  // Prefer verified 2025-2026 statutory anchor when matched, enriched with live source when authoritative
  let lawCheck: LawVerification | undefined;
  if (verifiedAnchor) {
    lawCheck = {
      ...verifiedAnchor,
      sourceTitle: topLaw && /gov\.cn|gov\.hk|court\.gov|moj\.gov/i.test(topLaw.url) ? topLaw.title : verifiedAnchor.sourceTitle,
      sourceUrl: topLaw && /gov\.cn|gov\.hk|court\.gov|moj\.gov/i.test(topLaw.url) ? topLaw.url : verifiedAnchor.sourceUrl,
    };
  } else if (topLaw) {
    lawCheck = {
      kind: gba ? "gba_crossborder" : "law",
      label: gba ? "深港 / 湾区规则核验" : "现行法规 / 实务核验",
      summary: topLaw.snippet,
      sourceTitle: topLaw.title,
      sourceUrl: topLaw.url,
      checkedAt: new Date().toLocaleDateString("zh-CN"),
    };
  }

  return {
    id: `f-${index + 1}`,
    index: index + 1,
    severity: draft.severity,
    category: draft.category,
    title: draft.title,
    quote: matchedText,
    startOffset: start,
    endOffset: end,
    whyRisky: draft.whyRisky,
    revisedClause: draft.revisedClause,
    lossEstimate: draft.lossEstimate,
    negotiability: draft.negotiability,
    ifRefusedSteps: draft.ifRefusedSteps,
    zhihuQuery: draft.zhihuQuery,
    lawQuery: draft.lawQuery,
    zhihuCases: cases,
    lawCheck,
    softScript: draft.softScript,
    firmScript: draft.firmScript,
  };
}

function computeFairness(
  counts: { high: number; medium: number; low: number },
  modelScore?: number
): { score: number; label: string } {
  const heuristic = Math.max(12, Math.min(94, 92 - counts.high * 18 - counts.medium * 9 - counts.low * 4));
  const score =
    counts.high === 0 && counts.medium === 0 && counts.low === 0
      ? Math.max(85, modelScore || 90)
      : modelScore !== undefined
        ? Math.round(modelScore * 0.45 + heuristic * 0.55)
        : heuristic;

  if (score >= 78) return { score, label: "权责较对等（符合市场常规）" };
  if (score >= 52) return { score, label: "略偏甲方（建议核实关键边界）" };
  return { score, label: `明显偏甲方（严于市场常规，仅 ${score} 分）` };
}

function buildVerdict(counts: { high: number; medium: number; low: number }): {
  level: VerdictLevel;
  title: string;
  summary: string;
} {
  if (counts.high >= 2) {
    return {
      level: "stop",
      title: `先别急着签 · 发现 ${counts.high} 处高危暗坑`,
      summary: "这份文本里有多处单方免责或高额违约风险，建议先用右侧红线改法与沟通话术书面确认后再落笔。",
    };
  }
  if (counts.high === 1 || counts.medium >= 2) {
    return {
      level: "caution",
      title: `谨慎落笔 · 建议先核实修改 ${counts.high + counts.medium} 处条款`,
      summary: "整体结构常规，但存在容易在退费、退租或离职环节吃亏的关键措辞，务必把口头答复落到书面。",
    };
  }
  if (counts.medium === 1 || counts.low >= 1) {
    return {
      level: "fair",
      title: "整体较稳 · 仅有少量细节需书面确认",
      summary: "未发现极端霸王条款，对照右侧留意项与遗漏保护做好书面留痕即可安心推进。",
    };
  }
  return {
    level: "fair",
    title: "合规绿灯 · 未发现明显暗坑条款",
    summary: "这份文本的权责边界相对清晰对等，无需被法律套话吓到；核对下方基础遗漏项并保留签字副本即可。",
  };
}

export async function runAudit(params: {
  text?: string;
  sampleId?: string;
  scene?: AuditScene;
}): Promise<AuditReport> {
  const sample = params.sampleId ? SAMPLE_DOCUMENTS.find((s) => s.id === params.sampleId) : undefined;
  const fullInput = (sample ? sample.text : params.text || "").trim();
  if (fullInput.length < 8) {
    throw new Error("请至少粘贴一句完整的合同、Offer 或报价条款（8 字以上），或直接点下方真实脱敏样本体验。");
  }
  const wasTruncated = fullInput.length > MAX_INPUT_CHARS;
  const rawText = fullInput.slice(0, MAX_INPUT_CHARS);

  const sceneHint: AuditScene = sample ? sample.scene : params.scene || "auto";
  const cacheKey = hashKey(sceneHint, rawText);
  const cached = analysisCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const cloned: AuditReport = { ...cached.report, auditId: crypto.randomUUID() };
    pruneStores();
    reportStore.set(cloned.auditId, { createdAt: Date.now(), report: cloned });
    return cloned;
  }

  const ruleBaseline = analyzeClausesByRule(rawText, sceneHint);
  const modelOutput = await analyzeClausesWithModel({ rawText, sceneHint });

  // Respect honest 0-finding green light from LLM unless a strictly guarded statutory high-risk rule fired
  let mergedDrafts: RawFindingDraft[] = modelOutput ? [...modelOutput.findings] : [...ruleBaseline.findings];
  if (modelOutput) {
    for (const rf of ruleBaseline.findings) {
      if (rf.severity !== "high") continue;
      mergedDrafts.push(rf);
    }
  }

  // Deduplicate BEFORE external API calls so we save Zhihu API quota and prevent double cards
  const locatedDrafts = dedupeDraftsBeforeEnrich(mergedDrafts, rawText);

  const docTitle = sample?.title || modelOutput?.docTitle || ruleBaseline.docTitle;
  const scene = sample?.scene || modelOutput?.scene || ruleBaseline.scene;
  const isCrossBorder = detectCrossBorder(rawText) || scene === "crossborder";
  const rawJurisdiction = modelOutput?.jurisdictionNote || ruleBaseline.jurisdictionNote;
  const jurisdictionNote =
    isCrossBorder && rawJurisdiction && !/不涉及|无跨境|无深港/.test(rawJurisdiction)
      ? rawJurisdiction
      : isCrossBorder
        ? ruleBaseline.jurisdictionNote
        : undefined;
  const crossBorderDiff = isCrossBorder ? buildCrossBorderComparison(scene, rawText) : undefined;
  const missingClauses =
    modelOutput && modelOutput.missingClauses.length >= 2 ? modelOutput.missingClauses : ruleBaseline.missingClauses;
  const fairHighlights =
    modelOutput && modelOutput.fairHighlights.length > 0 ? modelOutput.fairHighlights : ruleBaseline.fairHighlights;
  const keyDates = extractKeyDates(scene, rawText, isCrossBorder);

  const findings: RiskFinding[] = [];
  for (let i = 0; i < locatedDrafts.length; i += 2) {
    const batch = locatedDrafts.slice(i, i + 2);
    const res = await Promise.all(batch.map((item, offset) => enrichFinding(item, i + offset, isCrossBorder)));
    findings.push(...res);
  }

  const counts = {
    high: findings.filter((f) => f.severity === "high").length,
    medium: findings.filter((f) => f.severity === "medium").length,
    low: findings.filter((f) => f.severity === "low").length,
  };
  const verdict = buildVerdict(counts);
  const fairness = computeFairness(counts, modelOutput?.fairnessScore);

  const seenUrl = new Set<string>();
  const allRealCases: ZhihuCaseItem[] = [];
  for (const f of findings) {
    for (const c of f.zhihuCases) {
      if (c.metricsUnavailable || seenUrl.has(c.url)) continue;
      seenUrl.add(c.url);
      allRealCases.push(c);
    }
  }
  allRealCases.sort((a, b) => (b.voteUpCount || 0) - (a.voteUpCount || 0));
  const recommendedReads = allRealCases.slice(0, 2);

  const recQuery = findings[0]?.zhihuQuery || `${SCENE_LABELS[scene] || "合同"} 避坑`;
  let relatedQuestions = await fetchQuestionRecommendations(recQuery, 5).catch(() => []);
  if (relatedQuestions.length === 0) {
    relatedQuestions = [
      {
        title: `在知乎搜「${recQuery}」查看更多避坑实录`,
        url: `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(recQuery)}`,
      },
    ];
  } else {
    relatedQuestions = relatedQuestions.slice(0, 3);
  }

  const topTitles = findings
    .slice(0, 3)
    .map((f) => `「${f.title}」`)
    .join("、");
  const zhihuIdeaDraft =
    findings.length === 0
      ? `落笔前用「先别签」核验了一遍《${docTitle}》，整体权责对等拿到合规绿灯，顺手确认了几条基础留痕细节，签得更踏实了。\n#知乎黑客松2026 #先别签`
      : `落笔前用「先别签」拿知乎过来人的踩坑经验审了一遍《${docTitle}》，一共划出 ${findings.length} 处风险（其中高危必改 ${counts.high} 处），最容易吃亏的是${topTitles}。对照了知乎原答和 2025–2026 现行法规，准备先把红线改法与沟通话术发给对方书面确认再签。\n#知乎黑客松2026 #先别签`;

  const isLive = hasZhihuAccessSecret() && (Boolean(modelOutput) || allRealCases.length > 0);
  const report: AuditReport = {
    auditId: crypto.randomUUID(),
    docTitle,
    scene,
    sceneLabel: SCENE_LABELS[scene] || "协议条款审阅",
    rawText,
    wasTruncated: wasTruncated || undefined,
    isCrossBorder,
    jurisdictionNote,
    crossBorderDiff,
    verdictLevel: verdict.level,
    verdictTitle: verdict.title,
    verdictSummary: verdict.summary,
    fairnessScore: fairness.score,
    fairnessLabel: fairness.label,
    fairHighlights,
    counts,
    findings,
    missingClauses,
    keyDates,
    recommendedReads,
    relatedQuestions,
    zhihuIdeaDraft,
    mode: isLive ? "live_zhihu" : "fallback_rule",
    modeNotice: isLive ? "知乎开放平台实时踩坑实证 + 现行法规核验" : "本地规则排雷模式",
    generatedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
  };

  pruneStores();
  reportStore.set(report.auditId, { createdAt: Date.now(), report });
  // Never long-cache degraded fallback results so transient API hiccups self-heal immediately
  if (isLive) {
    analysisCache.set(cacheKey, { expiresAt: Date.now() + REPORT_TTL_MS, report });
  }
  return report;
}

export async function runClauseFollowup(params: {
  auditId: string;
  findingId: string;
  question: string;
  findingContext?: FollowupFindingContext;
}): Promise<FollowupResponse> {
  const rec = reportStore.get(params.auditId);
  const storedFinding = rec?.report.findings.find((f) => f.id === params.findingId);
  const ctx = storedFinding
    ? {
        docTitle: rec!.report.docTitle,
        category: storedFinding.category,
        title: storedFinding.title,
        quote: storedFinding.quote,
        lawQuery: storedFinding.lawQuery,
        softScript: storedFinding.softScript,
      }
    : params.findingContext;

  if (!ctx) throw new Error("审阅记录已过期，请重新点击开始划红线。");
  const q = params.question.trim().slice(0, 120);
  if (q.length < 3) throw new Error("请输入你想追问的具体问题。");

  const searchQ = `${ctx.category} ${q.slice(0, 24)}`;
  const [zhihuCases, webItems] = await Promise.all([
    searchZhihuPitfalls(searchQ, 4).catch(() => [] as ZhihuCaseItem[]),
    searchGlobalLaw(`${ctx.lawQuery.slice(0, 20)} ${q.slice(0, 20)}`, 2).catch(() => []),
  ]);

  const cases = zhihuCases.length > 0 ? zhihuCases.slice(0, 2) : storedFinding?.zhihuCases.slice(0, 1) || [];
  const webRef = webItems[0];
  const { answer, actionTip } = await answerClauseFollowup({
    docTitle: ctx.docTitle,
    finding: ctx,
    question: q,
    zhihuCases: cases,
    webRef,
  });

  return {
    findingId: params.findingId,
    question: q,
    answer: trimToSentence(answer, 145),
    actionTip,
    zhihuCases: cases,
    webReference: webRef ? { title: webRef.title, snippet: webRef.snippet, url: webRef.url } : undefined,
  };
}

export function isModelReady(): boolean {
  return hasAnyModelCapability();
}
