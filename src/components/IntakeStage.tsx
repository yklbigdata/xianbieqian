import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Clock, FileUp, Flame, ShieldCheck, Trash2 } from "lucide-react";
import type { AuditScene, HistoryRecord, HotPitfallItem, SampleDocumentMeta } from "../types";
import { countSensitiveItems, maskSensitiveText } from "../privacyMask";
import { extractTextFromFile } from "../fileExtractor";

interface IntakeStageProps {
  samples: SampleDocumentMeta[];
  hotPitfalls: HotPitfallItem[];
  history: HistoryRecord[];
  loading: boolean;
  loadingLabel: string;
  initialText: string;
  initialScene: AuditScene;
  onAnalyze: (payload: { text?: string; sampleId?: string; scene?: AuditScene }) => void;
  onClearHistory: () => void;
}

const SCENE_TABS: Array<{ key: AuditScene; label: string }> = [
  { key: "auto", label: "自动识别" },
  { key: "offer", label: "职场 Offer" },
  { key: "rent", label: "深港租房" },
  { key: "study", label: "港硕留学" },
  { key: "consume", label: "购车 / 消费" },
];

export function IntakeStage({
  samples,
  hotPitfalls,
  history,
  loading,
  loadingLabel,
  initialText,
  initialScene,
  onAnalyze,
  onClearHistory,
}: IntakeStageProps) {
  const [text, setText] = useState(initialText);
  const [scene, setScene] = useState<AuditScene>(initialScene);
  const [dragOver, setDragOver] = useState(false);
  const [statusNote, setStatusNote] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialText && initialText !== text) setText(initialText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialText]);

  useEffect(() => {
    setScene(initialScene);
  }, [initialScene]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const sensitiveCount = useMemo(() => countSensitiveItems(text), [text]);

  function flashNote(kind: "ok" | "warn", msg: string) {
    setStatusNote({ kind, text: msg });
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setStatusNote(null), 4000);
  }

  function handleMaskLocal() {
    if (!text.trim()) return;
    const { masked, count } = maskSensitiveText(text);
    setText(masked);
    flashNote(
      "ok",
      count > 0
        ? `已在浏览器本地脱敏 ${count} 处隐私（电话/证件/邮箱/姓名/房号）`
        : "未检测到明文手机号、香港电话、证件号、邮箱或姓名"
    );
  }

  async function processFile(file: File) {
    try {
      const { text: extracted, truncated } = await extractTextFromFile(file);
      setText(extracted);
      flashNote(
        truncated ? "warn" : "ok",
        truncated
          ? `已导入「${file.name}」（内容超过 8000 字，已保留前 8000 字），建议先点一键本地脱敏`
          : `已导入「${file.name}」，可先点一键本地脱敏再划红线`
      );
    } catch (err) {
      flashNote("warn", err instanceof Error ? err.message : "文件读取失败，请直接复制文本粘贴");
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void processFile(file);
    e.target.value = "";
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  }

  function triggerAnalyze(payload: { text?: string; sampleId?: string; scene?: AuditScene }) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    onAnalyze(payload);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading || text.trim().length < 8) return;
    triggerAnalyze({ text: text.trim(), scene });
  }

  return (
    <main className="mx-auto max-w-[760px] px-2.5 pb-16 pt-3 sm:px-4 sm:pt-6">
      {/* Main Document Paste / Drop Workbench */}
      <section className="zh-card px-4 py-5 sm:px-6 sm:py-6">
        <div className="mb-4 flex items-center gap-3">
          <img src="/assets/kanshan/wave.gif" alt="刘看山" className="size-11 shrink-0 object-contain" />
          <div className="min-w-0">
            <h1 className="text-[19px] font-bold leading-snug text-[#191B1F] sm:text-[22px]">
              落笔前，先让知乎过来人帮你划红线
            </h1>
            <p className="mt-0.5 text-[13px] text-[#767E8C]">
              粘贴条款或拖入 Word（.docx）/ TXT，逐句对照知乎真实踩坑史与 2025–2026 现行法规，不存服务器。
            </p>
          </div>
        </div>

        {/* Scene selector pills */}
        <div className="no-scrollbar mb-3 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {SCENE_TABS.map((tab) => {
            const active = scene === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setScene(tab.key)}
                className={`shrink-0 rounded-full px-3 py-1 text-[13px] transition ${
                  active
                    ? "bg-[#191B1F] font-medium text-white"
                    : "bg-[#F6F6F6] text-[#646A73] hover:bg-[#EBEBEB]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSubmit}>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            className={`relative rounded-lg border transition ${
              dragOver
                ? "border-[#1772F6] bg-[#F0F7FF] ring-2 ring-[#1772F6]/20"
                : "border-[#E2E5EB] bg-[#FAFAFA] focus-within:border-[#1772F6] focus-within:bg-white"
            }`}
          >
            <textarea
              id="contract-input"
              aria-label="合同或协议条款输入框"
              rows={6}
              maxLength={8000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="把准备签字的 Offer 条款、租房合同、留学中介保录协议粘在这里，或直接把 .docx / .txt 文件拖进框里…"
              className="w-full resize-y rounded-t-lg bg-transparent px-3.5 pt-3 pb-2 text-[14.5px] leading-relaxed text-[#191B1F] placeholder:text-[#8590A6] focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F0F1F4] px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".docx,.txt,.md,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[12px] text-[#646A73] transition hover:bg-[#F0F2F5] hover:text-[#191B1F]"
                >
                  <FileUp className="size-3.5" />
                  导入 DOCX / TXT
                </button>
                <button
                  type="button"
                  onClick={handleMaskLocal}
                  disabled={!text.trim()}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[12px] font-medium text-[#059669] transition hover:bg-[#ECFDF5] disabled:opacity-45"
                >
                  <ShieldCheck className="size-3.5" />
                  一键本地脱敏
                </button>
                {text.trim() && (
                  <button
                    type="button"
                    onClick={() => setText("")}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[12px] text-[#8590A6] hover:bg-[#F0F2F5] hover:text-[#191B1F]"
                  >
                    清空
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <span className="text-[12px] tabular-nums text-[#8590A6]">{text.length}/8000</span>
                <button
                  type="submit"
                  disabled={loading || text.trim().length < 8}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1772F6] px-5 py-1.5 text-[14px] font-medium text-white transition hover:bg-[#0E5FD8] disabled:bg-[#B7D5FF]"
                >
                  {loading ? "排雷中…" : "开始划红线"}
                  {!loading && <ArrowRight className="size-4" />}
                </button>
              </div>
            </div>
          </div>
        </form>

        {/* Live Pre-flight PII Warning */}
        {sensitiveCount > 0 && !loading && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[12.5px] text-[#92400E]">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="size-3.5 shrink-0 text-[#D97706]" />
              检测到 {sensitiveCount} 处明文隐私（电话/证件/邮箱/姓名），建议先本地脱敏再发送
            </span>
            <button
              type="button"
              onClick={handleMaskLocal}
              className="rounded-full bg-[#059669] px-2.5 py-0.5 text-[12px] font-medium text-white hover:bg-[#047857]"
            >
              立即本地打码
            </button>
          </div>
        )}

        {statusNote && (
          <div
            className={`mt-2.5 flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] ${
              statusNote.kind === "ok" ? "bg-[#ECFDF5] text-[#047857]" : "bg-[#FFFBEB] text-[#92400E]"
            }`}
          >
            <ShieldCheck className="size-3.5 shrink-0" />
            <span>{statusNote.text}</span>
          </div>
        )}

        {loading && (
          <div className="mt-3 flex items-center gap-3 rounded-lg border border-[#EBF5FF] bg-[#F7FAFF] px-3.5 py-3">
            <img src="/assets/kanshan/laptop.gif" alt="分析中" className="size-10 shrink-0 object-contain" />
            <div className="min-w-0">
              <p className="text-[13.5px] font-medium text-[#191B1F]">
                {loadingLabel || "正在逐句划红线、核验知乎踩坑实录与 2025–2026 现行法规…"}
              </p>
              <p className="mt-0.5 text-[12px] text-[#767E8C]">
                同步生成原文红线 Diff、潜在损失估算与三档沟通锦囊（一般 5–12 秒）
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Local recent history (always stored masked) */}
      {history.length > 0 && (
        <section className="zh-card mt-3 px-4 py-3.5 sm:px-6">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#191B1F]">
              <Clock className="size-3.5 text-[#767E8C]" />
              <span>最近审过（本地脱敏留存）</span>
            </div>
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1 text-[12px] text-[#8590A6] hover:text-[#DC2626]"
            >
              <Trash2 className="size-3" />
              清空
            </button>
          </div>
          <ul className="divide-y divide-[#F6F6F6]">
            {history.slice(0, 4).map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => triggerAnalyze({ text: item.maskedText, scene: item.scene })}
                  className="flex w-full items-center justify-between gap-3 py-2 text-left transition hover:text-[#1772F6] disabled:opacity-60"
                >
                  <span className="min-w-0 truncate text-[14px] text-[#191B1F]">{item.docTitle}</span>
                  <span
                    className={`shrink-0 rounded px-2 py-0.5 text-[12px] font-medium ${
                      item.totalCount === 0
                        ? "bg-[#ECFDF5] text-[#059669]"
                        : "bg-[#FFF1F2] text-[#DC2626]"
                    }`}
                  >
                    {item.totalCount === 0 ? "合规绿灯" : `高危 ${item.highCount} / 共 ${item.totalCount} 处`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 4 High-frequency real de-identified samples */}
      <section className="zh-card mt-3 px-4 py-4 sm:px-6 sm:py-5">
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <h2 className="text-[15px] font-bold text-[#191B1F]">手头没合同？直接点一份真实脱敏样本体验</h2>
          <span className="hidden text-[12px] text-[#8590A6] sm:inline">实时调用知乎踩坑实证与法规核验</span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {samples.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={loading}
              onClick={() => triggerAnalyze({ sampleId: s.id })}
              className="group flex flex-col justify-between rounded-lg border border-[#EBEBEB] bg-white p-3.5 text-left transition hover:border-[#1772F6] hover:bg-[#FAFCFF] disabled:opacity-60"
            >
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="rounded bg-[#EBF5FF] px-2 py-0.5 text-[11.5px] font-medium text-[#1772F6]">
                    {s.badge}
                  </span>
                  <span className="text-[11.5px] text-[#DC2626]">{s.tag}</span>
                </div>
                <h3 className="text-[14.5px] font-semibold leading-snug text-[#191B1F] group-hover:text-[#1772F6]">
                  {s.title}
                </h3>
                <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-[#646A73]">{s.subtitle}</p>
              </div>
              <div className="mt-2.5 flex items-center justify-end text-[12.5px] font-medium text-[#1772F6]">
                <span>立即划红线</span>
                <ArrowRight className="ml-0.5 size-3.5 transition group-hover:translate-x-0.5" />
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Hot pitfalls single-clause quick check */}
      {hotPitfalls.length > 0 && (
        <section className="zh-card mt-3 px-4 py-4 sm:px-6">
          <div className="mb-2.5 flex items-baseline justify-between">
            <h2 className="flex items-center gap-1.5 text-[15px] font-bold text-[#191B1F]">
              <Flame className="size-4 text-[#DC2626]" />
              <span>单句高频踩坑速查</span>
            </h2>
            <span className="text-[12px] text-[#8590A6]">只贴一句话也能查知乎案例与法规</span>
          </div>
          <ol className="divide-y divide-[#F6F6F6]">
            {hotPitfalls.map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => triggerAnalyze({ text: item.queryText, scene: "auto" })}
                  className="flex w-full items-start gap-2.5 py-2.5 text-left transition hover:text-[#1772F6] disabled:opacity-60"
                >
                  <span
                    className={`mt-0.5 w-4 shrink-0 text-[14px] font-bold tabular-nums ${
                      idx === 0 ? "text-[#DC2626]" : idx === 1 ? "text-[#EA580C]" : "text-[#D97706]"
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <span className="min-w-0 flex-1 text-[14px] leading-snug text-[#191B1F]">{item.title}</span>
                  <span className="shrink-0 rounded bg-[#F6F6F6] px-2 py-0.5 text-[11.5px] text-[#767E8C]">
                    {item.tag}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </main>
  );
}
