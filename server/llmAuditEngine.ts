import type { AuditScene, NegotiabilityLevel, RiskFinding, ZhihuCaseItem } from "./types.js";
import type { GlobalEvidenceItem } from "./zhihuClient.js";
import { callZhidaChat, cleanWebSnippet, hasZhihuAccessSecret, trimToSentence } from "./zhihuClient.js";
import type { RawFindingDraft, RuleAnalysisOutput } from "./ruleAnalyzer.js";
import { detectCrossBorder, detectScene, inferDocTitle } from "./ruleAnalyzer.js";

function hasExternalLlmConfig(): boolean {
  return Boolean(process.env.LLM_API_KEY && process.env.LLM_API_KEY.trim());
}

export function hasAnyModelCapability(): boolean {
  return hasExternalLlmConfig() || hasZhihuAccessSecret();
}

async function callOpenAiCompatible(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  timeoutMs = 22000
): Promise<string> {
  const apiKey = (process.env.LLM_API_KEY || "").trim();
  const baseUrl = (process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = (process.env.LLM_MODEL || "gpt-4o-mini").trim();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model, messages, temperature: 0.2 }),
      signal: controller.signal,
    });
    if (!resp.ok) throw new Error(`External LLM HTTP ${resp.status}`);
    const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return data.choices?.[0]?.message?.content || "";
  } finally {
    clearTimeout(timer);
  }
}

async function runChat(
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  timeoutMs = 24000
): Promise<string> {
  if (hasExternalLlmConfig()) {
    try {
      return await callOpenAiCompatible(messages, timeoutMs);
    } catch {
      // fall through to Zhida
    }
  }
  if (!hasZhihuAccessSecret()) throw new Error("No LLM configured");

  const delays = [3000];
  let lastErr: unknown;
  for (let i = 0; i <= delays.length; i += 1) {
    try {
      return await callZhidaChat(messages, "zhida-fast-1p5", Math.max(timeoutMs, 20000));
    } catch (err) {
      lastErr = err;
      const msg = String(err);
      if (/HTTP 40[0134]/.test(msg)) break;
      if (i < delays.length && /429|50[0234]|abort/i.test(msg)) {
        await new Promise((r) => setTimeout(r, delays[i]));
        continue;
      }
      break;
    }
  }
  throw lastErr;
}

function extractJson<T>(raw: string): T | null {
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

interface ModelAuditJson {
  docTitle?: string;
  scene?: string;
  jurisdictionNote?: string;
  fairnessScore?: number;
  fairHighlights?: string[];
  findings?: Array<{
    severity?: string;
    category?: string;
    title?: string;
    quote?: string;
    whyRisky?: string;
    revisedClause?: string;
    lossEstimate?: string;
    negotiability?: string;
    ifRefusedSteps?: string[];
    zhihuQuery?: string;
    lawQuery?: string;
    softScript?: string;
    firmScript?: string;
  }>;
  missingClauses?: Array<{
    title?: string;
    whyImportant?: string;
    suggestedAddition?: string;
    zhihuSearchQuery?: string;
  }>;
}

/** Keeps both beginning and ending clauses when a document exceeds 4,800 chars. */
function buildModelTextWindow(rawText: string): string {
  if (rawText.length <= 4800) return rawText;
  return `${rawText.slice(0, 3200)}\n\n[...中间部分略...]\n\n${rawText.slice(-1400)}`;
}

export async function analyzeClausesWithModel(params: {
  rawText: string;
  sceneHint?: AuditScene;
}): Promise<RuleAnalysisOutput | null> {
  if (!hasAnyModelCapability()) return null;
  const textSlice = buildModelTextWindow(params.rawText);
  const isCrossBorder = detectCrossBorder(params.rawText);

  const systemPrompt = `你是「先别签」条款红线审阅专家，帮普通人在签字前识别 Offer、租房合同、留学协议、消费协议中的真实暗坑。
严格原则：
1. 必须输出严格合法 JSON，不要输出 markdown 或多余解释。
2. **反误报铁律**：如果这份条款本身权责对等、合规公平、没有真实暗坑，请诚实返回 "findings": [] 并在 fairHighlights 列出合规亮点，绝对不要为了凑数强行挑刺或把「不要求竞业」「按政府定价水电」「依法代扣个税」判成风险！
3. 若确实存在风险，挑出最重要的 1 到 5 处：
   - quote 必须是原文中逐字连续出现的一句或半句话（12-85字，严禁改写）；
   - revisedClause 给出可以直接替换原文的规范公平改写句（65字内）；
   - lossEstimate 结合原文金额估算最坏情况潜在经济损失（如「提前退租约损失 ¥12,000」或「年多掏电费约 ¥2,700」，无法估算则留空）；
   - negotiability 诚实分级：easy（小房东/销售易协商改）| addendum（建议加补充协议/附件）| hard_evidence（大厂/机构制式模板难改，重在邮件微信留痕防身）；
   - ifRefusedSteps 给 2 条对方说「统一模板改不了」时的实操防身动作（每条45字内）；
   - softScript 给不伤和气的温和探口风话术，firmScript 给要求书面修改的底线话术；
   - zhihuQuery 为知乎搜索真实踩坑经历的 3–5 个词，lawQuery 为现行法规/深港制度检索词。
4. fairnessScore 给 0–100 整数（0=极端霸王条款偏向对方，50=市场常规平衡，85+=非常公平透明）。
5. 仅当原文确实涉及香港/大湾区/跨境差异时填写 jurisdictionNote，否则留空字符串。`;

  const userPrompt = `场景提示：${params.sceneHint || "auto"}${isCrossBorder ? "（涉及深港/湾区/跨境制度差异）" : ""}
待审阅原文：
"""
${textSlice}
"""

严格返回以下 JSON 结构：
{
  "docTitle": "简短标题(18字内)",
  "scene": "offer|rent|study|consume|crossborder",
  "jurisdictionNote": "仅涉及深港/跨境时写一句两地差异提示，否则留空字符串",
  "fairnessScore": 35,
  "fairHighlights": ["若存在公平合规亮点写1-2条，无则空数组"],
  "findings": [
    {
      "severity": "high|medium|low",
      "category": "4-6字分类",
      "title": "16字内直白坑点标题",
      "quote": "原文逐字连续摘录",
      "whyRisky": "70字内大白话解释坑在哪",
      "revisedClause": "65字内建议替换原文的公平条款",
      "lossEstimate": "28字内具体潜在经济损失估算，无具体数字则留空",
      "negotiability": "easy|addendum|hard_evidence",
      "ifRefusedSteps": ["对方拒改时的防身动作1", "防身动作2"],
      "zhihuQuery": "知乎踩坑检索词",
      "lawQuery": "现行法规或深港制度检索词",
      "softScript": "温和试探话术",
      "firmScript": "底线书面话术"
    }
  ],
  "missingClauses": [
    {
      "title": "16字内遗漏条款名",
      "whyImportant": "45字内后果",
      "suggestedAddition": "建议补充的一句话",
      "zhihuSearchQuery": "知乎查证词"
    }
  ]
}`;

  try {
    const raw = await runChat(
      [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      24000
    );
    const parsed = extractJson<ModelAuditJson>(raw);
    if (!parsed || !Array.isArray(parsed.findings)) return null;

    const validScenes = new Set(["offer", "rent", "study", "consume", "crossborder"]);
    const scene = (
      parsed.scene && validScenes.has(parsed.scene) ? parsed.scene : detectScene(params.rawText, params.sceneHint)
    ) as Exclude<AuditScene, "auto">;

    const validNeg = new Set<NegotiabilityLevel>(["easy", "addendum", "hard_evidence"]);
    const findings: RawFindingDraft[] = parsed.findings
      .filter((f) => f && f.quote && f.title && f.whyRisky)
      .slice(0, 6)
      .map((f) => {
        const neg = validNeg.has(f.negotiability as NegotiabilityLevel)
          ? (f.negotiability as NegotiabilityLevel)
          : "addendum";
        const steps = Array.isArray(f.ifRefusedSteps)
          ? f.ifRefusedSteps
              .map((s) => trimToSentence(String(s || ""), 60))
              .filter((s) => s.length >= 6)
              .slice(0, 2)
          : [];
        return {
          severity: f.severity === "high" || f.severity === "low" ? f.severity : "medium",
          category: cleanWebSnippet(f.category || "风险条款").slice(0, 10),
          title: cleanWebSnippet(f.title || "").slice(0, 24),
          quote: String(f.quote || "").trim(),
          whyRisky: trimToSentence(f.whyRisky || "", 90),
          revisedClause:
            trimToSentence(f.revisedClause || "", 85) ||
            "建议在补充协议中明确双方对等权责、费用上限与客观违约触发条件。",
          lossEstimate: f.lossEstimate ? cleanWebSnippet(f.lossEstimate).slice(0, 42) : undefined,
          negotiability: neg,
          ifRefusedSteps:
            steps.length > 0
              ? steps
              : ["用微信或邮件把对方的口头解释留痕截屏，作为后续履约凭证。", "对照同行业标准核算隐性成本后再决定是否落笔。"],
          zhihuQuery: cleanWebSnippet(f.zhihuQuery || f.title || "").slice(0, 36),
          lawQuery: cleanWebSnippet(f.lawQuery || f.title || "").slice(0, 40),
          softScript: cleanWebSnippet(f.softScript || "方便书面再确认一下这一条的具体执行标准吗？").slice(0, 130),
          firmScript: cleanWebSnippet(f.firmScript || "建议在补充协议中把这条的边界和上限写清楚再签字。").slice(0, 145),
        };
      });

    const missingClauses = (parsed.missingClauses || [])
      .filter((m) => m && m.title && m.whyImportant)
      .slice(0, 3)
      .map((m, idx) => ({
        id: `miss-${idx + 1}`,
        title: cleanWebSnippet(m.title || "").slice(0, 26),
        whyImportant: trimToSentence(m.whyImportant || "", 65),
        suggestedAddition: trimToSentence(m.suggestedAddition || "", 78),
        zhihuSearchQuery: cleanWebSnippet(m.zhihuSearchQuery || m.title || "").slice(0, 24),
      }));

    const fairHighlights = Array.isArray(parsed.fairHighlights)
      ? parsed.fairHighlights.map((h) => trimToSentence(String(h || ""), 55)).filter((h) => h.length >= 4).slice(0, 3)
      : [];

    const rawScore = Number(parsed.fairnessScore);
    const fairnessScore = Number.isFinite(rawScore) ? Math.min(98, Math.max(8, Math.round(rawScore))) : undefined;

    return {
      docTitle: cleanWebSnippet(parsed.docTitle || "").slice(0, 28) || inferDocTitle(params.rawText, scene),
      scene,
      jurisdictionNote:
        isCrossBorder && parsed.jurisdictionNote?.trim() && !/不涉及|无跨境|无深港/.test(parsed.jurisdictionNote)
          ? trimToSentence(parsed.jurisdictionNote, 90)
          : undefined,
      fairnessScore,
      fairHighlights,
      findings,
      missingClauses,
    };
  } catch {
    return null;
  }
}

export async function answerClauseFollowup(params: {
  docTitle: string;
  finding: Pick<RiskFinding, "title" | "quote" | "softScript">;
  question: string;
  zhihuCases: ZhihuCaseItem[];
  webRef?: GlobalEvidenceItem;
}): Promise<{ answer: string; actionTip: string }> {
  const fallback = {
    answer: `针对「${params.finding.title}」，现实里最怕对方口头安抚却不落纸面。${
      params.webRef
        ? `公开资料显示：${params.webRef.snippet}`
        : "知乎过来人的普遍经验是先用邮件或微信把对方解释文字留痕，能改条款优先加补充协议。"
    }`,
    actionTip: `你可以先这样回复对方：「${params.finding.softScript}」`,
  };

  if (!hasAnyModelCapability()) return fallback;

  const evidenceLines = params.zhihuCases
    .slice(0, 2)
    .map((c, idx) => `知乎案例${idx + 1}(${c.authorName}, ${c.voteUpCount}赞)：${c.excerpt.slice(0, 160)}`)
    .join("\n");
  const webLine = params.webRef ? `法规/公开资料(${params.webRef.title})：${params.webRef.snippet}` : "";

  try {
    const raw = await runChat(
      [
        {
          role: "system",
          content:
            "你是「先别签」条款谈判顾问。请只基于给定条款、知乎案例和法规资料回答用户的具体追问，语气务实冷静、不编造条文。输出严格 JSON：{\"answer\":\"115字内直白解答\",\"actionTip\":\"60字内一句立刻能用的行动建议或回复话术\"}。",
        },
        {
          role: "user",
          content: `文档：${params.docTitle}
风险条款：${params.finding.title}
原文：${params.finding.quote}
用户追问：${params.question}
${evidenceLines}
${webLine}`,
        },
      ],
      18000
    );
    const parsed = extractJson<{ answer?: string; actionTip?: string }>(raw);
    if (parsed?.answer && parsed.answer.length >= 12) {
      return {
        answer: trimToSentence(parsed.answer, 145),
        actionTip: trimToSentence(parsed.actionTip || fallback.actionTip, 85),
      };
    }
  } catch {
    // fall through
  }
  return fallback;
}
