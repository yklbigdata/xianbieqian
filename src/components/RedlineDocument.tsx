import { useState } from "react";
import { AlertCircle, Check, Copy, ExternalLink, FileText } from "lucide-react";
import type { MissingClauseItem, RiskFinding, RiskSeverity } from "../types";
import { copyTextSafe } from "../clipboard";

interface RedlineDocumentPaperProps {
  rawText: string;
  findings: RiskFinding[];
  activeFindingId: string | null;
  resolvedIds: Set<string>;
  onSelectFinding: (id: string) => void;
}

const MARK_STYLES: Record<RiskSeverity, { base: string; active: string; badge: string }> = {
  high: {
    base: "bg-[#FFF1F2] border-b-2 border-[#DC2626] text-[#191B1F] hover:bg-[#FFE4E6]",
    active: "bg-[#FFE4E6] ring-2 ring-[#DC2626]/35",
    badge: "bg-[#DC2626] text-white",
  },
  medium: {
    base: "bg-[#FFFBEB] border-b-2 border-[#D97706] text-[#191B1F] hover:bg-[#FEF3C7]",
    active: "bg-[#FEF3C7] ring-2 ring-[#D97706]/35",
    badge: "bg-[#D97706] text-white",
  },
  low: {
    base: "bg-[#EBF5FF] border-b-2 border-[#1772F6] text-[#191B1F] hover:bg-[#DCEBFF]",
    active: "bg-[#DCEBFF] ring-2 ring-[#1772F6]/35",
    badge: "bg-[#1772F6] text-white",
  },
};

export function RedlineDocumentPaper({
  rawText,
  findings,
  activeFindingId,
  resolvedIds,
  onSelectFinding,
}: RedlineDocumentPaperProps) {
  const anchored = findings
    .filter((f) => f.startOffset >= 0 && f.endOffset > f.startOffset && f.endOffset <= rawText.length)
    .sort((a, b) => a.startOffset - b.startOffset);

  const segments: Array<{ kind: "text"; text: string } | { kind: "mark"; text: string; finding: RiskFinding }> = [];
  let cursor = 0;
  for (const f of anchored) {
    if (f.startOffset < cursor) continue;
    if (f.startOffset > cursor) {
      segments.push({ kind: "text", text: rawText.slice(cursor, f.startOffset) });
    }
    segments.push({ kind: "mark", text: rawText.slice(f.startOffset, f.endOffset), finding: f });
    cursor = f.endOffset;
  }
  if (cursor < rawText.length) {
    segments.push({ kind: "text", text: rawText.slice(cursor) });
  }

  return (
    <section className="zh-card overflow-hidden">
      <div className="flex items-center justify-between border-b border-[#F0F1F4] bg-[#FAFAFA] px-4 py-2.5">
        <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[#191B1F]">
          <FileText className="size-4 text-[#DC2626]" />
          <span>原文红线批注</span>
        </div>
        <span className="text-[12px] text-[#767E8C]">支持选字复制 · 点编号定位实证</span>
      </div>

      <div className="max-h-[60vh] overflow-y-auto px-4 py-4 text-[14.5px] leading-[1.95] text-[#262A30] sm:px-5 lg:max-h-[70vh]">
        <div className="whitespace-pre-wrap break-words">
          {segments.map((seg, idx) => {
            if (seg.kind === "text") {
              return <span key={`t-${idx}`}>{seg.text}</span>;
            }
            const f = seg.finding;
            const isResolved = resolvedIds.has(f.id);
            const isActive = activeFindingId === f.id;
            const st = MARK_STYLES[f.severity];
            return (
              <mark
                key={f.id}
                id={`doc-mark-${f.id}`}
                onClick={() => onSelectFinding(f.id)}
                className={`mx-0.5 cursor-pointer rounded px-1 py-0.5 [-webkit-box-decoration-break:clone] [box-decoration-break:clone] transition ${
                  isResolved
                    ? `border-b border-[#10B981] bg-[#ECFDF5] text-[#065F46] line-through decoration-[#10B981]/60 ${
                        isActive ? "ring-2 ring-[#10B981]/35" : ""
                      }`
                    : `${st.base} ${isActive ? st.active : ""}`
                }`}
              >
                <button
                  type="button"
                  aria-label={`跳转到第 ${f.index} 条风险：${f.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectFinding(f.id);
                  }}
                  className={`mr-1 inline-flex size-4 -translate-y-[1px] select-none items-center justify-center rounded-full text-[10.5px] font-bold ${
                    isResolved ? "bg-[#059669] text-white" : st.badge
                  }`}
                >
                  {isResolved ? "✓" : f.index}
                </button>
                {seg.text}
              </mark>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-[#F0F1F4] bg-[#FAFAFA] px-4 py-2 text-[11.5px] text-[#767E8C]">
        <span className="inline-flex items-center gap-1">
          <span className="inline-block size-2 rounded-full bg-[#DC2626]" />
          高危必改
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block size-2 rounded-full bg-[#D97706]" />
          易踩套路
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block size-2 rounded-full bg-[#1772F6]" />
          留意核实
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block size-2 rounded-full bg-[#059669]" />
          已核实处理
        </span>
      </div>
    </section>
  );
}

interface MissingClausesCardProps {
  missingClauses: MissingClauseItem[];
  onNotify?: (msg: string) => void;
}

export function MissingClausesCard({ missingClauses, onNotify }: MissingClausesCardProps) {
  const [copiedMissId, setCopiedMissId] = useState<string | null>(null);
  if (missingClauses.length === 0) return null;

  async function handleCopyMissing(item: MissingClauseItem) {
    const ok = await copyTextSafe(item.suggestedAddition);
    if (ok) {
      setCopiedMissId(item.id);
      window.setTimeout(() => setCopiedMissId(null), 2000);
      onNotify?.("已复制补充条款建议");
    } else {
      onNotify?.("复制受限，请长按手动选择文本复制");
    }
  }

  return (
    <section className="zh-card px-4 py-3.5 sm:px-5">
      <div className="mb-2.5 flex items-center gap-1.5 text-[14px] font-bold text-[#191B1F]">
        <AlertCircle className="size-4 text-[#D97706]" />
        <span>原文没写、但过来人吃过亏的遗漏项</span>
      </div>
      <div className="space-y-2.5">
        {missingClauses.map((m) => (
          <div key={m.id} className="rounded-lg border border-[#F3E8D2] bg-[#FFFDF7] px-3.5 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[13.5px] font-semibold text-[#191B1F]">{m.title}</p>
              <a
                href={`https://www.zhihu.com/search?type=content&q=${encodeURIComponent(m.zhihuSearchQuery)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-0.5 text-[12px] text-[#1772F6] hover:underline"
              >
                查证
                <ExternalLink className="size-3" />
              </a>
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-[#646A73]">{m.whyImportant}</p>
            <div className="mt-2 flex items-start justify-between gap-2 rounded bg-white px-2.5 py-1.5 text-[12.5px] text-[#191B1F] ring-1 ring-[#EFECE4]">
              <span className="min-w-0 flex-1 leading-relaxed">
                建议补充：{m.suggestedAddition.replace(/^补充[：:]\s*/, "")}
              </span>
              <button
                type="button"
                onClick={() => handleCopyMissing(m)}
                className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11.5px] font-medium text-[#1772F6] hover:bg-[#EBF5FF]"
              >
                {copiedMissId === m.id ? <Check className="size-3" /> : <Copy className="size-3" />}
                {copiedMissId === m.id ? "已复制" : "复制"}
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
