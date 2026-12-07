import { useEffect, useRef, useState } from "react";
import { toPng } from "html-to-image";
import {
  ArrowLeft,
  CalendarPlus,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Coins,
  Copy,
  Download,
  ExternalLink,
  FileDiff,
  Globe,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquarePlus,
  Scale,
  Send,
  Share2,
  ShieldAlert,
  Square,
  ThumbsUp,
  X,
} from "lucide-react";
import type {
  AuditReport,
  FollowupResponse,
  LeverageLevel,
  NegotiabilityLevel,
  RiskFinding,
  RiskSeverity,
  ZhihuCaseItem,
} from "../types";
import { apiClauseFollowup, safeHref } from "../api";
import { copyTextSafe } from "../clipboard";
import { buildFormalEmailText, downloadKeyDatesIcs } from "../icsExport";
import { AuthorAvatar } from "./AuthorAvatar";
import { MissingClausesCard, RedlineDocumentPaper } from "./RedlineDocument";

interface AuditWorkbenchProps {
  report: AuditReport;
  onReset: () => void;
  onOpenSource: (source: ZhihuCaseItem, clauseTitle: string) => void;
}

const SEVERITY_META: Record<RiskSeverity, { label: string; pill: string; border: string; dot: string }> = {
  high: {
    label: "高危必改",
    pill: "bg-[#FFF1F2] text-[#DC2626] border-[#FECDD3]",
    border: "border-l-[#DC2626]",
    dot: "bg-[#DC2626]",
  },
  medium: {
    label: "易踩套路",
    pill: "bg-[#FFFBEB] text-[#D97706] border-[#FDE68A]",
    border: "border-l-[#D97706]",
    dot: "bg-[#D97706]",
  },
  low: {
    label: "留意核实",
    pill: "bg-[#EBF5FF] text-[#1772F6] border-[#BFDBFE]",
    border: "border-l-[#1772F6]",
    dot: "bg-[#1772F6]",
  },
};

const NEGOTIABILITY_META: Record<NegotiabilityLevel, { label: string; cls: string }> = {
  easy: { label: "易协商改", cls: "bg-[#ECFDF5] text-[#047857]" },
  addendum: { label: "建议补协议", cls: "bg-[#FFFBEB] text-[#B45309]" },
  hard_evidence: { label: "模板难改·重留痕", cls: "bg-[#F3F4F6] text-[#4B5563]" },
};

const LEVERAGE_OPTIONS: Array<{ key: LeverageLevel; label: string; hint: string }> = [
  { key: "cautious", label: "刚需保底·先稳妥", hint: "默认启用温和探口风话术，不伤和气先留痕" },
  { key: "balanced", label: "常规对比", hint: "平衡沟通与修改，按条款可改度给出建议" },
  { key: "strong", label: "手握多选·可硬谈", hint: "默认启用底线书面改条款版，直接要求加补充协议" },
];

const QUICK_FOLLOWUPS = [
  "对方说这是公司/门店统一模板改不了怎么办？",
  "如果对方只肯微信口头承诺，怎么留证据？",
];

type CardPlaybookTab = "script" | "diff" | "refused";

export function AuditWorkbench({ report, onReset, onOpenSource }: AuditWorkbenchProps) {
  const [activeId, setActiveId] = useState<string | null>(report.findings[0]?.id || null);
  const [severityFilter, setSeverityFilter] = useState<"all" | RiskSeverity>("all");
  const [mobileTab, setMobileTab] = useState<"doc" | "risks">("risks");
  const [leverage, setLeverage] = useState<LeverageLevel>("balanced");
  const [playbookTabById, setPlaybookTabById] = useState<Record<string, CardPlaybookTab>>({});
  const [scriptToneOverrideById, setScriptToneOverrideById] = useState<Record<string, "soft" | "firm">>({});
  const [expandedCasesById, setExpandedCasesById] = useState<Record<string, boolean>>({});
  const [resolvedIds, setResolvedIds] = useState<Set<string>>(new Set());
  const [showIdeaBox, setShowIdeaBox] = useState(false);

  // Per-clause live follow-up state (supports multiple follow-ups per clause)
  const [openFollowupId, setOpenFollowupId] = useState<string | null>(null);
  const [followupDraftById, setFollowupDraftById] = useState<Record<string, string>>({});
  const [followupLoadingId, setFollowupLoadingId] = useState<string | null>(null);
  const [followupHistoryById, setFollowupHistoryById] = useState<Record<string, FollowupResponse[]>>({});
  const [followupErrorById, setFollowupErrorById] = useState<Record<string, string>>({});

  // PNG export & floating toast
  const exportCardRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exportPreviewUrl, setExportPreviewUrl] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  function showToast(msg: string) {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!exportPreviewUrl) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportPreviewUrl(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [exportPreviewUrl]);

  const visibleFindings =
    severityFilter === "all" ? report.findings : report.findings.filter((f) => f.severity === severityFilter);

  const unresolvedHigh = report.findings.filter((f) => f.severity === "high" && !resolvedIds.has(f.id)).length;
  const unresolvedMedium = report.findings.filter((f) => f.severity === "medium" && !resolvedIds.has(f.id)).length;
  const resolvedCount = resolvedIds.size;
  const totalCount = report.findings.length;

  // Dynamic Verdict + Expressive Single Liu Kanshan Guardian
  const liveVerdict =
    totalCount === 0
      ? {
          tone: "bg-[#ECFDF5] border-[#A7F3D0]",
          badge: "bg-[#059669] text-white",
          stamp: "合规绿灯",
          title: report.verdictTitle,
          summary: report.verdictSummary,
          kanshanGif: "/assets/kanshan/wave.gif",
          kanshanLine: "这份条款整体比较透明，没发现明显暗坑，核对基础留痕就能放心签。",
        }
      : resolvedCount === totalCount
        ? {
            tone: "bg-[#ECFDF5] border-[#A7F3D0]",
            badge: "bg-[#059669] text-white",
            stamp: "已全部核实",
            title: `全部 ${totalCount} 处条款已处理完毕，可以安心落笔`,
            summary: "你已逐条核销了所有风险点，别忘了把聊天/邮件确认记录和最终盖章版一并保存。",
            kanshanGif: "/assets/kanshan/dribble.gif",
            kanshanLine: "太稳了！所有红线都谈清楚留好底了，落笔前记得核对最终盖章页。",
          }
        : unresolvedHigh >= 2
          ? {
              tone: "bg-[#FFF5F5] border-[#FECACA]",
              badge: "bg-[#DC2626] text-white",
              stamp: "先别急着签",
              title: `发现 ${unresolvedHigh} 处高危暗坑待处理`,
              summary: report.verdictSummary,
              kanshanGif: "/assets/kanshan/sway.gif",
              kanshanLine: `还有 ${unresolvedHigh} 处高危条款没谈妥，先点右侧「改条款 Diff」或复制话术探口风。`,
            }
          : unresolvedHigh === 1 || unresolvedMedium >= 2
            ? {
                tone: "bg-[#FFFBEB] border-[#FDE68A]",
                badge: "bg-[#D97706] text-white",
                stamp: "谨慎落笔",
                title: `建议先核实修改剩余 ${totalCount - resolvedCount} 处条款`,
                summary: report.verdictSummary,
                kanshanGif: "/assets/kanshan/idle.gif",
                kanshanLine: "大框架还能接受，但有关键扣费或模糊措辞，务必把口头答复落成文字。",
              }
            : {
                tone: "bg-[#F0F7FF] border-[#BFDBFE]",
                badge: "bg-[#1772F6] text-white",
                stamp: "整体较稳",
                title: report.verdictTitle,
                summary: report.verdictSummary,
                kanshanGif: "/assets/kanshan/wave.gif",
                kanshanLine: "没有极端霸王条款，把剩下的小细节微信确认一下即可。",
              };

  function getScriptTone(findingId: string): "soft" | "firm" {
    const override = scriptToneOverrideById[findingId];
    if (override) return override;
    return leverage === "strong" ? "firm" : "soft";
  }

  function handleSelectFromDoc(id: string) {
    setActiveId(id);
    setSeverityFilter("all");
    setMobileTab("risks");
    window.setTimeout(() => {
      document.getElementById(`finding-card-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  }

  function handleJumpToDoc(id: string) {
    setActiveId(id);
    setMobileTab("doc");
    window.setTimeout(() => {
      document.getElementById(`doc-mark-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  }

  function toggleResolved(id: string) {
    setResolvedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function copyWithToast(text: string, okMsg: string) {
    const ok = await copyTextSafe(text);
    showToast(ok ? okMsg : "浏览器限制自动复制，请手动选中复制");
  }

  async function handleCopyWechatPack() {
    const pending = report.findings.filter((f) => !resolvedIds.has(f.id));
    const list = pending.length > 0 ? pending : report.findings;
    const lines = [
      `你好，我仔细看了《${report.docTitle}》，签字前有 ${list.length} 个细节想先书面确认一下：`,
      ...list.map((f, i) => {
        const tone = getScriptTone(f.id);
        return `${i + 1}. 【${f.category}】${tone === "firm" ? f.firmScript : f.softScript}`;
      }),
      ...report.missingClauses.slice(0, 2).map((m, idx) => `${list.length + idx + 1}. 【补充确认】${m.suggestedAddition}`),
    ];
    await copyWithToast(lines.join("\n"), "已复制全部微信沟通清单，可直接发给对方");
  }

  async function handleCopyFormalEmail() {
    const text = buildFormalEmailText(report, resolvedIds, leverage);
    await copyWithToast(text, "已复制正式书面确认邮件（含原文与建议改写）");
  }

  async function handleCopyIdea() {
    setShowIdeaBox(true);
    await copyWithToast(report.zhihuIdeaDraft, "已复制知乎想法文案，并展开可编辑预览");
  }

  function handleExportIcs() {
    downloadKeyDatesIcs(report.docTitle, report.keyDates);
    showToast(`已生成 ${report.keyDates.length} 条关键节点日历提醒（.ics）`);
  }

  async function handleExportPng() {
    if (!exportCardRef.current || exporting) return;
    setExporting(true);
    try {
      const dataUrl = await toPng(exportCardRef.current, {
        cacheBust: true,
        pixelRatio: 2,
        skipFonts: true,
        backgroundColor: "#ffffff",
        filter: (node) => !(node instanceof HTMLElement && node.classList.contains("no-export")),
      });
      const safeName = report.docTitle.replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 20);
      try {
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = `先别签-${safeName}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        showToast("排雷摘要长图已生成并触发下载");
      } catch {
        showToast("已生成长图预览，请右键或长按图片保存");
      }
      setExportPreviewUrl(dataUrl);
    } catch {
      showToast("当前环境限制长图导出，可直接点「复制谈判清单」或截屏保存");
    } finally {
      setExporting(false);
    }
  }

  async function handleAskFollowup(finding: RiskFinding, customQ?: string) {
    const q = (customQ ?? followupDraftById[finding.id] ?? "").trim();
    if (q.length < 3 || followupLoadingId) return;
    setFollowupDraftById((prev) => ({ ...prev, [finding.id]: "" }));
    setFollowupLoadingId(finding.id);
    setFollowupErrorById((prev) => ({ ...prev, [finding.id]: "" }));
    try {
      const res = await apiClauseFollowup({
        auditId: report.auditId,
        findingId: finding.id,
        question: q,
        findingContext: {
          docTitle: report.docTitle,
          category: finding.category,
          title: finding.title,
          quote: finding.quote,
          lawQuery: finding.lawQuery,
          softScript: finding.softScript,
        },
      });
      setFollowupHistoryById((prev) => ({
        ...prev,
        [finding.id]: [...(prev[finding.id] || []), res],
      }));
    } catch (err) {
      setFollowupErrorById((prev) => ({
        ...prev,
        [finding.id]: err instanceof Error ? err.message : "追问失败，请稍后重试",
      }));
    } finally {
      setFollowupLoadingId(null);
    }
  }

  return (
    <main className="mx-auto max-w-[1180px] px-2.5 pb-20 pt-3 sm:px-4 sm:pt-4">
      {/* Top Action Strip */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E5EB] bg-white px-3.5 py-1.5 text-[13px] font-medium text-[#191B1F] transition hover:border-[#1772F6] hover:text-[#1772F6]"
        >
          <ArrowLeft className="size-3.5" />
          重新贴条款
        </button>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={handleCopyWechatPack}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#1772F6] px-3.5 py-1.5 text-[13px] font-medium text-white transition hover:bg-[#0E5FD8]"
          >
            <Copy className="size-3.5" />
            一键复制谈判清单
          </button>
          <button
            type="button"
            onClick={handleCopyFormalEmail}
            className="inline-flex items-center gap-1 rounded-full border border-[#E2E5EB] bg-white px-3 py-1.5 text-[12.5px] text-[#191B1F] transition hover:border-[#1772F6] hover:text-[#1772F6]"
          >
            <Mail className="size-3.5" />
            确认邮件
          </button>
          {report.keyDates.length > 0 && (
            <button
              type="button"
              onClick={handleExportIcs}
              className="inline-flex items-center gap-1 rounded-full border border-[#E2E5EB] bg-white px-3 py-1.5 text-[12.5px] text-[#191B1F] transition hover:border-[#1772F6] hover:text-[#1772F6]"
            >
              <CalendarPlus className="size-3.5" />
              日历提醒
            </button>
          )}
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportPng}
            className="inline-flex items-center gap-1 rounded-full border border-[#E2E5EB] bg-white px-3 py-1.5 text-[12.5px] text-[#191B1F] transition hover:border-[#1772F6] hover:text-[#1772F6] disabled:opacity-60"
          >
            <Download className="size-3.5" />
            {exporting ? "生成中…" : "长图"}
          </button>
          <button
            type="button"
            onClick={handleCopyIdea}
            className="inline-flex items-center gap-1 rounded-full border border-[#E2E5EB] bg-white px-3 py-1.5 text-[12.5px] text-[#191B1F] transition hover:border-[#1772F6] hover:text-[#1772F6]"
          >
            <Share2 className="size-3.5" />
            发想法
          </button>
        </div>
      </div>

      {report.wasTruncated && (
        <div className="mb-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2 text-[12.5px] text-[#92400E]">
          原文件超过 8,000 字，当前已自动截取前 8,000 字完成审阅；如需排查后半段可单独粘贴对应章节。
        </div>
      )}

      {/* Verdict + Liu Kanshan Guardian + Fairness Gauge + Leverage Switcher */}
      <section className={`zh-card mb-3 border px-4 py-4 sm:px-6 ${liveVerdict.tone}`}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <img
              src={liveVerdict.kanshanGif}
              alt="刘看山把关"
              className="hidden size-12 shrink-0 object-contain sm:block"
            />
            <div className="min-w-0 flex-1">
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <span className={`rounded px-2 py-0.5 text-[12px] font-bold ${liveVerdict.badge}`}>
                  {liveVerdict.stamp}
                </span>
                <span className="rounded bg-white/85 px-2 py-0.5 text-[12px] font-medium text-[#444A54]">
                  {report.sceneLabel}
                </span>
                {report.isCrossBorder && (
                  <span className="inline-flex items-center gap-1 rounded bg-[#F3E8FF] px-2 py-0.5 text-[12px] font-medium text-[#6D28D9]">
                    <Globe className="size-3" />
                    深港 / 湾区双城对照
                  </span>
                )}
              </div>
              <h1 className="text-[18px] font-bold leading-snug text-[#191B1F] sm:text-[20px]">
                {report.docTitle}
              </h1>
              <p className="mt-1 text-[13.5px] font-medium text-[#191B1F]">{liveVerdict.title}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-[#444A54]">刘看山：{liveVerdict.kanshanLine}</p>
            </div>
          </div>

          <div className="flex shrink-0 flex-row items-center justify-between gap-2 sm:flex-col sm:items-end sm:gap-1.5">
            {totalCount > 0 && (
              <span className="rounded-full bg-white/95 px-3 py-1 text-[12.5px] font-semibold tabular-nums text-[#191B1F] ring-1 ring-black/5">
                已核实处理 {resolvedCount} / {totalCount} 处
              </span>
            )}
            <span className="text-[11.5px] text-[#646A73]">{report.modeNotice}</span>
          </div>
        </div>

        {/* TermScout-style Fairness Gauge + Leverage Switcher */}
        <div className="mt-3.5 grid grid-cols-1 gap-3 border-t border-black/5 pt-3 md:grid-cols-2">
          <div>
            <div className="mb-1 flex items-center justify-between text-[12px]">
              <span className="font-medium text-[#444A54]">条款权益偏向度</span>
              <span className="font-semibold text-[#191B1F]">{report.fairnessLabel}</span>
            </div>
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-white/80 ring-1 ring-black/5">
              <div
                className={`h-full rounded-full transition-all ${
                  report.fairnessScore >= 75
                    ? "bg-[#059669]"
                    : report.fairnessScore >= 50
                      ? "bg-[#D97706]"
                      : "bg-[#DC2626]"
                }`}
                style={{ width: `${report.fairnessScore}%` }}
              />
            </div>
            <div className="mt-0.5 flex justify-between text-[11px] text-[#767E8C]">
              <span>严苛偏甲方</span>
              <span>市场常规</span>
              <span>对等公平</span>
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-[12px]">
              <span className="font-medium text-[#444A54]">我的谈判筹码（联动调整话术强硬度）</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {LEVERAGE_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setLeverage(opt.key);
                    setScriptToneOverrideById({});
                  }}
                  className={`rounded-full px-2.5 py-1 text-[12px] transition ${
                    leverage === opt.key
                      ? "bg-[#191B1F] font-medium text-white"
                      : "bg-white/85 text-[#444A54] ring-1 ring-black/10 hover:bg-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11.5px] text-[#646A73]">
              {LEVERAGE_OPTIONS.find((o) => o.key === leverage)?.hint}
            </p>
          </div>
        </div>

        {/* Severity Filter Pills */}
        {totalCount > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-black/5 pt-3">
            {(
              [
                { key: "all", label: `全部风险 (${totalCount})` },
                { key: "high", label: `高危必改 (${report.counts.high})` },
                { key: "medium", label: `易踩套路 (${report.counts.medium})` },
                { key: "low", label: `留意核实 (${report.counts.low})` },
              ] as const
            ).map((f) => {
              const active = severityFilter === f.key;
              return (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setSeverityFilter(f.key)}
                  className={`rounded-full px-3 py-1 text-[12.5px] transition ${
                    active
                      ? "bg-[#191B1F] font-medium text-white"
                      : "bg-white/85 text-[#444A54] ring-1 ring-black/10 hover:bg-white"
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Shenzhen / Mainland <-> Hong Kong Dual-Column Rule Comparison (Track 03) */}
      {report.isCrossBorder && report.crossBorderDiff && report.crossBorderDiff.length > 0 && (
        <section className="zh-card mb-3 overflow-hidden border-[#DDD6FE] bg-[#FAF8FF]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E9E2FF] px-4 py-2.5 sm:px-5">
            <div className="flex items-center gap-1.5 text-[13.5px] font-bold text-[#5B21B6]">
              <Globe className="size-4" />
              <span>深港 / 湾区双城制度对照（防两地经验套错）</span>
            </div>
            <span className="text-[11.5px] text-[#7C3AED]">基于 2025–2026 两地现行规则核验</span>
          </div>
          <div className="divide-y divide-[#EFEAFF]">
            {report.crossBorderDiff.map((row) => (
              <div key={row.topic} className="grid grid-cols-1 gap-2 px-4 py-2.5 sm:grid-cols-12 sm:px-5">
                <div className="text-[12.5px] font-bold text-[#4C1D95] sm:col-span-2">{row.topic}</div>
                <div className="rounded bg-white/80 px-2.5 py-1.5 text-[12.5px] leading-relaxed text-[#262A30] sm:col-span-5">
                  <span className="mr-1.5 rounded bg-[#EBF5FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#1772F6]">
                    深圳 / 内地
                  </span>
                  {row.mainlandRule}
                </div>
                <div className="rounded bg-white/80 px-2.5 py-1.5 text-[12.5px] leading-relaxed text-[#262A30] sm:col-span-5">
                  <span className="mr-1.5 rounded bg-[#F3E8FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#6D28D9]">
                    香港 / 跨境
                  </span>
                  {row.hkRule}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Mobile Tab Switcher */}
      <div className="mb-3 flex gap-2 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab("risks")}
          className={`flex-1 rounded-lg py-2 text-[14px] font-semibold transition ${
            mobileTab === "risks" ? "bg-[#1772F6] text-white" : "bg-white text-[#646A73] ring-1 ring-[#EBEBEB]"
          }`}
        >
          {totalCount === 0 ? "审阅结论" : `逐条看实证 (${totalCount})`}
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("doc")}
          className={`flex-1 rounded-lg py-2 text-[14px] font-semibold transition ${
            mobileTab === "doc" ? "bg-[#1772F6] text-white" : "bg-white text-[#646A73] ring-1 ring-[#EBEBEB]"
          }`}
        >
          原文划红线
        </button>
      </div>

      {/* Main Split-Screen Redline Workbench */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* Left Pane: ONLY Document Paper is Sticky so MissingClauses NEVER clips off-screen */}
        <div className={`space-y-3 lg:col-span-5 ${mobileTab === "doc" ? "block" : "hidden lg:block"}`}>
          <div className="lg:sticky lg:top-[66px]">
            <RedlineDocumentPaper
              rawText={report.rawText}
              findings={report.findings}
              activeFindingId={activeId}
              resolvedIds={resolvedIds}
              onSelectFinding={handleSelectFromDoc}
            />
          </div>
          <div className="lg:hidden">
            <MissingClausesCard missingClauses={report.missingClauses} onNotify={showToast} />
          </div>
        </div>

        {/* Right Pane: Honest Green Light OR Risk Inspector Cards */}
        <div className={`space-y-3 lg:col-span-7 ${mobileTab === "risks" ? "block" : "hidden lg:block"}`}>
          {/* Honest Green Light Mode when 0 findings */}
          {totalCount === 0 && (
            <section className="zh-card border-l-[3.5px] border-l-[#059669] px-5 py-5">
              <div className="flex items-center gap-2 text-[16px] font-bold text-[#065F46]">
                <CheckCircle2 className="size-5 text-[#059669]" />
                <span>这份合同/条款整体较公平，没有硬挑刺</span>
              </div>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#444A54]">
                先别签不会为了制造焦虑把常规条款强行标红。以下是这份文本中对你有保护的亮点：
              </p>
              {report.fairHighlights.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {report.fairHighlights.map((h) => (
                    <li
                      key={h}
                      className="flex items-start gap-2 rounded-lg bg-[#ECFDF5] px-3 py-2 text-[13px] text-[#065F46]"
                    >
                      <Check className="mt-0.5 size-4 shrink-0 text-[#059669]" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {totalCount > 0 && visibleFindings.length === 0 && (
            <div className="zh-card px-5 py-8 text-center text-[14px] text-[#767E8C]">
              当前筛选下没有对应风险条款，可以切回「全部风险」查看。
            </div>
          )}

          {visibleFindings.map((finding) => {
            const meta = SEVERITY_META[finding.severity];
            const negMeta = NEGOTIABILITY_META[finding.negotiability];
            const isActive = activeId === finding.id;
            const isResolved = resolvedIds.has(finding.id);
            const activeTab = playbookTabById[finding.id] || "script";
            const tone = getScriptTone(finding.id);
            const currentScript = tone === "firm" ? finding.firmScript : finding.softScript;
            const showAllCases = Boolean(expandedCasesById[finding.id]);
            const displayedCases = showAllCases ? finding.zhihuCases : finding.zhihuCases.slice(0, 1);
            const fOpen = openFollowupId === finding.id;
            const fHistory = followupHistoryById[finding.id] || [];
            const fLoading = followupLoadingId === finding.id;
            const fErr = followupErrorById[finding.id];

            return (
              <article
                key={finding.id}
                id={`finding-card-${finding.id}`}
                className={`zh-card overflow-hidden border-l-[3.5px] transition ${
                  isResolved ? "border-l-[#059669] opacity-90" : meta.border
                } ${isActive ? "ring-2 ring-[#1772F6]/25" : ""}`}
              >
                <div className="px-4 py-4 sm:px-5">
                  {/* Card Top Row */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11.5px] font-bold text-white ${
                          isResolved ? "bg-[#059669]" : meta.dot
                        }`}
                      >
                        {isResolved ? "✓" : finding.index}
                      </span>
                      <span className={`rounded border px-2 py-0.5 text-[11.5px] font-semibold ${meta.pill}`}>
                        {meta.label}
                      </span>
                      <span className="rounded bg-[#F6F6F6] px-2 py-0.5 text-[11.5px] text-[#646A73]">
                        {finding.category}
                      </span>
                      <span className={`rounded px-2 py-0.5 text-[11.5px] font-medium ${negMeta.cls}`}>
                        {negMeta.label}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {finding.startOffset >= 0 && (
                        <button
                          type="button"
                          onClick={() => handleJumpToDoc(finding.id)}
                          className="inline-flex items-center gap-0.5 rounded-full bg-[#F6F6F6] px-2.5 py-1 text-[11.5px] text-[#646A73] hover:bg-[#EBF5FF] hover:text-[#1772F6]"
                        >
                          <MapPin className="size-3" />
                          看原文
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleResolved(finding.id)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
                          isResolved
                            ? "bg-[#ECFDF5] text-[#059669]"
                            : "bg-[#F6F6F6] text-[#646A73] hover:bg-[#EBEBEB]"
                        }`}
                      >
                        {isResolved ? <CheckSquare className="size-3.5" /> : <Square className="size-3.5" />}
                        {isResolved ? "已处理" : "标记已处理"}
                      </button>
                    </div>
                  </div>

                  {/* Title + Wallet Impact + Plain Reason */}
                  <h2 className="mt-2.5 text-[16.5px] font-bold leading-snug text-[#191B1F]">{finding.title}</h2>
                  {finding.lossEstimate && (
                    <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-[#FFF5F5] px-2.5 py-1 text-[12.5px] font-medium text-[#B91C1C]">
                      <Coins className="size-3.5 shrink-0" />
                      <span>钱包影响：{finding.lossEstimate}</span>
                    </div>
                  )}
                  <p className="mt-2 text-[14px] leading-relaxed text-[#262A30]">{finding.whyRisky}</p>

                  {/* Law / 2025-2026 Verified Statutory Anchor (Clean, Zero Flickering GIF) */}
                  {finding.lawCheck && (
                    <div
                      className={`mt-3 rounded-lg px-3.5 py-2.5 text-[13px] leading-relaxed ${
                        finding.lawCheck.kind === "gba_crossborder"
                          ? "bg-[#F5F3FF] text-[#4C1D95]"
                          : "bg-[#F0F7FF] text-[#1E3A8A]"
                      }`}
                    >
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                          <Scale className="size-3.5 shrink-0" />
                          <span>{finding.lawCheck.label}</span>
                          {finding.lawCheck.statutoryRef && (
                            <span className="rounded bg-white/80 px-1.5 py-0.5 text-[11px] font-medium">
                              {finding.lawCheck.statutoryRef}
                            </span>
                          )}
                        </div>
                        <a
                          href={safeHref(finding.lawCheck.sourceUrl)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-0.5 text-[12px] underline-offset-2 hover:underline"
                        >
                          来源
                          <ExternalLink className="size-3" />
                        </a>
                      </div>
                      <p>{finding.lawCheck.summary}</p>
                    </div>
                  )}

                  {/* Real Zhihu Veteran Pitfall Evidence (Decluttered: 1st expanded, 2nd expandable) */}
                  <div className="mt-3 border-t border-[#F0F1F4] pt-3">
                    <div className="mb-2 flex items-center justify-between text-[12.5px] font-semibold text-[#191B1F]">
                      <div className="flex items-center gap-1.5">
                        <span>知乎过来人踩坑实证</span>
                        <span className="rounded bg-[#F6F6F6] px-1.5 py-0.5 text-[10.5px] font-normal text-[#767E8C]">
                          已降权机构软广
                        </span>
                      </div>
                      <a
                        href={`https://www.zhihu.com/search?type=content&q=${encodeURIComponent(finding.zhihuQuery)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-normal text-[#1772F6] hover:underline"
                      >
                        搜更多原答 ↗
                      </a>
                    </div>

                    <div className="space-y-2">
                      {displayedCases.map((c) => (
                        <div key={c.id} className="rounded-lg bg-[#FAFAFA] px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <AuthorAvatar name={c.authorName} src={c.authorAvatar} sizeClass="size-5" />
                              <span className="truncate text-[13px] font-medium text-[#191B1F]">{c.authorName}</span>
                              {c.authorBadgeText && (
                                <span className="hidden max-w-[130px] truncate rounded bg-[#EBF5FF] px-1.5 py-0.5 text-[10.5px] text-[#1772F6] sm:inline">
                                  {c.authorBadgeText}
                                </span>
                              )}
                              {!c.metricsUnavailable && c.voteUpCount > 0 && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] text-[#767E8C]">
                                  <ThumbsUp className="size-3" />
                                  {c.voteUpCount.toLocaleString("zh-CN")}
                                </span>
                              )}
                              {c.editYear && (
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10.5px] ${
                                    c.isOutdated ? "bg-[#FFFBEB] text-[#B45309]" : "text-[#8590A6]"
                                  }`}
                                >
                                  {c.editYear}年{c.isOutdated ? " · 留意新规" : ""}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => onOpenSource(c, finding.title)}
                              className="shrink-0 text-[12px] font-medium text-[#1772F6] hover:underline"
                            >
                              看原答
                            </button>
                          </div>
                          <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-[#444A54]">{c.excerpt}</p>
                          {c.topComment && (
                            <div className="mt-1.5 flex items-start gap-1.5 rounded bg-white px-2.5 py-1 text-[12px] text-[#646A73]">
                              <MessageCircle className="mt-0.5 size-3 shrink-0" />
                              <span className="line-clamp-2">评论区：{c.topComment}</span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {finding.zhihuCases.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCasesById((prev) => ({ ...prev, [finding.id]: !prev[finding.id] }))
                        }
                        className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-[#767E8C] hover:text-[#1772F6]"
                      >
                        {showAllCases ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                        {showAllCases ? "收起第 2 篇知乎案例" : `再看 1 篇同款踩坑原答`}
                      </button>
                    )}
                  </div>

                  {/* 3-Tab Action Playbook: Talk Script | Redline Diff | If Refused */}
                  <div className="mt-3 rounded-lg bg-[#F7FAFF] p-3 ring-1 ring-[#DCEBFF]">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1 rounded-full bg-white p-0.5 ring-1 ring-[#E2E5EB]">
                        {(
                          [
                            { key: "script", label: "发对方话术" },
                            { key: "diff", label: "改条款 Diff" },
                            { key: "refused", label: "对方拒改怎么办" },
                          ] as const
                        ).map((t) => (
                          <button
                            key={t.key}
                            type="button"
                            onClick={() => setPlaybookTabById((prev) => ({ ...prev, [finding.id]: t.key }))}
                            className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium transition ${
                              activeTab === t.key
                                ? "bg-[#1772F6] text-white"
                                : "text-[#646A73] hover:text-[#191B1F]"
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>

                      {activeTab === "script" && (
                        <div className="flex items-center gap-1 text-[11.5px]">
                          <button
                            type="button"
                            onClick={() => setScriptToneOverrideById((p) => ({ ...p, [finding.id]: "soft" }))}
                            className={`rounded px-2 py-0.5 ${
                              tone === "soft" ? "bg-[#EBF5FF] font-semibold text-[#1772F6]" : "text-[#767E8C]"
                            }`}
                          >
                            温和试探
                          </button>
                          <button
                            type="button"
                            onClick={() => setScriptToneOverrideById((p) => ({ ...p, [finding.id]: "firm" }))}
                            className={`rounded px-2 py-0.5 ${
                              tone === "firm" ? "bg-[#191B1F] font-semibold text-white" : "text-[#767E8C]"
                            }`}
                          >
                            底线书面版
                          </button>
                        </div>
                      )}
                    </div>

                    {activeTab === "script" && (
                      <div>
                        <p className="text-[13.5px] leading-relaxed text-[#191B1F]">{currentScript}</p>
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setOpenFollowupId(fOpen ? null : finding.id)}
                            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#646A73] hover:text-[#1772F6]"
                          >
                            <MessageSquarePlus className="size-3.5" />
                            {fOpen ? "收起追问" : "针对这条追问"}
                          </button>
                          <button
                            type="button"
                            onClick={() => copyWithToast(currentScript, "已复制沟通话术")}
                            className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[12px] font-medium text-[#1772F6] ring-1 ring-[#BFDBFE] hover:bg-[#EBF5FF]"
                          >
                            <Copy className="size-3.5" />
                            复制话术
                          </button>
                        </div>
                      </div>
                    )}

                    {activeTab === "diff" && (
                      <div className="space-y-2 text-[13px] leading-relaxed">
                        <div className="rounded bg-[#FFF1F2] px-2.5 py-1.5 text-[#991B1B]">
                          <span className="mr-1.5 inline-flex items-center gap-0.5 text-[11px] font-bold">
                            <FileDiff className="size-3" />删去原文
                          </span>
                          <span className="line-through decoration-[#DC2626]/60">{finding.quote}</span>
                        </div>
                        <div className="rounded bg-[#ECFDF5] px-2.5 py-1.5 text-[#065F46]">
                          <span className="mr-1.5 text-[11px] font-bold">+ 建议改为</span>
                          <span>{finding.revisedClause}</span>
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => copyWithToast(finding.revisedClause, "已复制建议改写条款")}
                            className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[12px] font-medium text-[#059669] ring-1 ring-[#A7F3D0] hover:bg-[#ECFDF5]"
                          >
                            <Copy className="size-3.5" />
                            复制改写条款
                          </button>
                        </div>
                      </div>
                    )}

                    {activeTab === "refused" && (
                      <div className="space-y-2 text-[13px] leading-relaxed text-[#262A30]">
                        <p className="flex items-center gap-1 text-[12px] font-semibold text-[#B45309]">
                          <ShieldAlert className="size-3.5" />
                          如果对方回复「统一模板改不了」，务必做这两步防身：
                        </p>
                        <ol className="list-decimal space-y-1.5 pl-4">
                          {finding.ifRefusedSteps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </div>

                  {/* Per-clause Live Follow-up Panel (renders Zhihu cases & supports multi-turn) */}
                  {fOpen && (
                    <div className="mt-2.5 rounded-lg border border-[#EBEBEB] bg-white p-3">
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {QUICK_FOLLOWUPS.map((q) => (
                          <button
                            key={q}
                            type="button"
                            disabled={fLoading}
                            onClick={() => handleAskFollowup(finding, q)}
                            className="rounded-full border border-[#EBEBEB] bg-[#FAFAFA] px-2.5 py-1 text-[12px] text-[#646A73] hover:border-[#1772F6] hover:text-[#1772F6]"
                          >
                            {q}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          aria-label="输入条款谈判追问"
                          value={followupDraftById[finding.id] || ""}
                          maxLength={120}
                          onChange={(e) =>
                            setFollowupDraftById((prev) => ({ ...prev, [finding.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleAskFollowup(finding);
                          }}
                          placeholder="输入你想问的谈判实操问题（联网查知乎+法规）…"
                          className="min-w-0 flex-1 rounded-full bg-[#F6F6F6] px-3.5 py-1.5 text-[13px] text-[#191B1F] placeholder:text-[#8590A6] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#1772F6]"
                        />
                        <button
                          type="button"
                          disabled={fLoading || (followupDraftById[finding.id] || "").trim().length < 3}
                          onClick={() => handleAskFollowup(finding)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#1772F6] px-3.5 py-1.5 text-[12.5px] font-medium text-white disabled:bg-[#B7D5FF]"
                        >
                          <Send className="size-3" />
                          {fLoading ? "查证中" : "追问"}
                        </button>
                      </div>

                      {fErr && <p className="mt-2 text-[12px] text-[#DC2626]">{fErr}</p>}

                      {fHistory.length > 0 && (
                        <div className="mt-2.5 space-y-2.5">
                          {fHistory.map((item, idx) => (
                            <div key={idx} className="rounded-lg bg-[#F7FAFF] p-3 text-[13px] leading-relaxed text-[#191B1F]">
                              <p className="font-medium text-[#1772F6]">针对「{item.question}」的查证建议：</p>
                              <p className="mt-1">{item.answer}</p>
                              <p className="mt-1.5 rounded bg-white px-2.5 py-1.5 text-[12.5px] text-[#059669] ring-1 ring-[#D1FAE5]">
                                下一步：{item.actionTip}
                              </p>
                              {item.zhihuCases.length > 0 && (
                                <div className="mt-2 space-y-1 border-t border-[#DCEBFF] pt-2">
                                  {item.zhihuCases.slice(0, 2).map((zc) => (
                                    <div key={zc.id} className="flex items-center justify-between gap-2 text-[12px]">
                                      <span className="min-w-0 truncate text-[#444A54]">
                                        知乎参考：{zc.authorName} · {zc.title}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => onOpenSource(zc, item.question)}
                                        className="shrink-0 font-medium text-[#1772F6] hover:underline"
                                      >
                                        看原答
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                              {item.webReference && (
                                <a
                                  href={safeHref(item.webReference.url)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-[#646A73] hover:text-[#1772F6]"
                                >
                                  公开参考：{item.webReference.title}
                                  <ExternalLink className="size-3" />
                                </a>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}

          {/* Desktop Missing Clauses Card in Normal Right Flow (never trapped off-screen) */}
          <div className="hidden lg:block">
            <MissingClausesCard missingClauses={report.missingClauses} onNotify={showToast} />
          </div>

          {/* Key Dates Calendar Reminder Card (.ics export) */}
          {report.keyDates.length > 0 && (
            <section className="zh-card px-4 py-3.5 sm:px-5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[14px] font-bold text-[#191B1F]">
                  <CalendarPlus className="size-4 text-[#1772F6]" />
                  <span>签约后别忘这 {report.keyDates.length} 个关键时间点</span>
                </div>
                <button
                  type="button"
                  onClick={handleExportIcs}
                  className="inline-flex items-center gap-1 rounded-full bg-[#EBF5FF] px-3 py-1 text-[12px] font-medium text-[#1772F6] hover:bg-[#DCEBFF]"
                >
                  <CalendarPlus className="size-3.5" />
                  一键导入手机日历 (.ics)
                </button>
              </div>
              <ul className="space-y-2">
                {report.keyDates.map((d) => (
                  <li key={d.id} className="rounded-lg bg-[#FAFAFA] px-3 py-2 text-[13px]">
                    <p className="font-semibold text-[#191B1F]">
                      签约后第 {d.offsetDays} 天 · {d.title}
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-[#646A73]">{d.advice}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Exportable Summary Poster + Community Reading Return Loop */}
          <section ref={exportCardRef} className="zh-card overflow-hidden">
            <div className="bg-gradient-to-r from-[#191B1F] to-[#2D3340] px-5 py-4 text-white">
              <div className="flex items-center justify-between text-[12px] text-white/75">
                <span>先别签 · 签前排雷摘要卡</span>
                <span>{report.generatedAt}</span>
              </div>
              <h3 className="mt-1 text-[17px] font-bold">{report.docTitle}</h3>
              <p className="mt-1 text-[12.5px] text-white/85">
                {totalCount === 0
                  ? `合规绿灯（权益对等分 ${report.fairnessScore}/100）`
                  : `共划出 ${totalCount} 处风险（高危 ${report.counts.high} · 易踩套路 ${report.counts.medium} · 留意 ${report.counts.low}），已处理 ${resolvedCount} 处`}
              </p>
            </div>

            <div className="space-y-4 px-5 py-4">
              {totalCount > 0 ? (
                <div>
                  <p className="mb-2 text-[13px] font-bold text-[#191B1F]">落笔前必改 / 必问清单</p>
                  <ol className="space-y-1.5 text-[13px] leading-relaxed text-[#262A30]">
                    {report.findings.map((f) => (
                      <li key={`sum-${f.id}`} className="flex items-start gap-2">
                        <span
                          className={`mt-1.5 inline-block size-2 shrink-0 rounded-full ${
                            resolvedIds.has(f.id) ? "bg-[#059669]" : SEVERITY_META[f.severity].dot
                          }`}
                        />
                        <span className={resolvedIds.has(f.id) ? "text-[#767E8C] line-through" : ""}>
                          <strong>{f.title}</strong>：{f.whyRisky}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <p className="text-[13px] leading-relaxed text-[#065F46]">
                  未检出高危霸王条款，建议留存书面沟通与盖章副本即可。
                </p>
              )}

              {report.recommendedReads.length > 0 && (
                <div className="border-t border-[#F0F1F4] pt-3.5">
                  <p className="mb-2 text-[13px] font-bold text-[#191B1F]">建议读完的知乎过来人长答</p>
                  <ul className="space-y-2">
                    {report.recommendedReads.map((item) => (
                      <li key={`rec-${item.id}`} className="flex items-start justify-between gap-3">
                        <a href={safeHref(item.url)} target="_blank" rel="noreferrer" className="group min-w-0 flex-1">
                          <p className="text-[13.5px] font-medium text-[#191B1F] group-hover:text-[#1772F6]">
                            {item.title}
                          </p>
                          <p className="text-[12px] text-[#767E8C]">
                            {item.authorName}
                            {item.voteUpCount > 0 ? ` · ${item.voteUpCount.toLocaleString("zh-CN")} 赞同` : ""}
                          </p>
                        </a>
                        <ExternalLink className="mt-1 size-3.5 shrink-0 text-[#8590A6]" />
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex items-center justify-between border-t border-[#F0F1F4] pt-3 text-[11.5px] text-[#8590A6]">
                <span>先别签 · 基于知乎真实踩坑经验与 2025–2026 公开法规核验</span>
                <span>知乎黑客松 2026</span>
              </div>
            </div>
          </section>

          {showIdeaBox && (
            <section className="zh-card px-4 py-3.5 sm:px-5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[13px] font-semibold text-[#191B1F]">知乎想法分享文案（可直接复制发布）</span>
                <button
                  type="button"
                  aria-label="关闭想法文案"
                  onClick={() => setShowIdeaBox(false)}
                  className="text-[#8590A6] hover:text-[#191B1F]"
                >
                  <X className="size-4" />
                </button>
              </div>
              <textarea
                readOnly
                aria-label="知乎想法分享文案"
                rows={4}
                value={report.zhihuIdeaDraft}
                className="w-full rounded-lg bg-[#F6F6F6] p-3 text-[13px] leading-relaxed text-[#191B1F] focus:outline-none"
              />
            </section>
          )}

          {report.relatedQuestions.length > 0 && (
            <section className="zh-card px-4 py-3.5 sm:px-5">
              <p className="mb-2 text-[13.5px] font-bold text-[#191B1F]">去知乎看更多相关避坑讨论</p>
              <ul className="divide-y divide-[#F6F6F6]">
                {report.relatedQuestions.map((q) => (
                  <li key={q.url} className="py-2">
                    <a
                      href={safeHref(q.url)}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-2 text-[13.5px] text-[#191B1F] hover:text-[#1772F6]"
                    >
                      <span className="min-w-0 truncate">{q.title}</span>
                      <ExternalLink className="size-3.5 shrink-0 text-[#8590A6]" />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      {/* Floating Viewport Feedback Toast (never buried below the fold) */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[#191B1F] px-4 py-2 text-[13px] font-medium text-white shadow-xl"
        >
          {toast}
        </div>
      )}

      {/* Inline PNG Preview Modal */}
      {exportPreviewUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setExportPreviewUrl(null)}
          role="dialog"
          aria-modal="true"
          aria-label="排雷长图预览"
        >
          <div
            className="max-h-[88vh] w-full max-w-[540px] overflow-y-auto rounded-xl bg-white p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[14px] font-bold text-[#191B1F]">排雷长图预览（右键或长按可保存）</span>
              <button
                type="button"
                aria-label="关闭预览"
                onClick={() => setExportPreviewUrl(null)}
                className="rounded-full p-1 text-[#646A73] hover:bg-[#F6F6F6]"
              >
                <X className="size-4" />
              </button>
            </div>
            <img src={exportPreviewUrl} alt="先别签排雷长图" className="w-full rounded-lg border border-[#EBEBEB]" />
          </div>
        </div>
      )}
    </main>
  );
}
