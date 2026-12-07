import { useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  apiAnalyzeDocument,
  apiGetAuthStatus,
  apiGetHotPitfalls,
  apiGetSamples,
  apiLogout,
} from "./api";
import type {
  AuditReport,
  AuditScene,
  AuthStatus,
  HistoryRecord,
  HotPitfallItem,
  SampleDocumentMeta,
  ZhihuCaseItem,
} from "./types";
import { maskSensitiveText } from "./privacyMask";
import { HeaderBar } from "./components/HeaderBar";
import { IntakeStage } from "./components/IntakeStage";
import { AuditWorkbench } from "./components/AuditWorkbench";
import { SourceDrawer } from "./components/SourceDrawer";
import { RulesModal } from "./components/RulesModal";

const HISTORY_KEY = "xbq_history_v2";

function loadHistory(): HistoryRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HistoryRecord[];
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x.maskedText === "string").slice(0, 6) : [];
  } catch {
    return [];
  }
}

function saveHistory(list: HistoryRecord[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 6)));
  } catch {
    // ignore storage errors
  }
}

export default function App() {
  const [samples, setSamples] = useState<SampleDocumentMeta[]>([]);
  const [hotPitfalls, setHotPitfalls] = useState<HotPitfallItem[]>([]);
  const [auth, setAuth] = useState<AuthStatus>({ enabled: false, loggedIn: false });
  const [history, setHistory] = useState<HistoryRecord[]>(() => loadHistory());

  const [report, setReport] = useState<AuditReport | null>(null);
  const [draftText, setDraftText] = useState("");
  const [draftScene, setDraftScene] = useState<AuditScene>("auto");
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [rulesOpen, setRulesOpen] = useState(false);
  const [drawerSource, setDrawerSource] = useState<{ source: ZhihuCaseItem; title: string } | null>(null);

  useEffect(() => {
    void apiGetSamples()
      .then((res) => setSamples(res.items || []))
      .catch(() => {});
    void apiGetHotPitfalls()
      .then((res) => setHotPitfalls(res.items || []))
      .catch(() => {});
    void apiGetAuthStatus()
      .then((res) => setAuth(res))
      .catch(() => {});

    const params = new URLSearchParams(window.location.search);
    const authErr = params.get("auth_error");
    if (authErr) {
      setErrorMsg("知乎登录授权未完成，不影响继续使用全部排雷功能。");
      window.history.replaceState({}, "", window.location.pathname);
    }
    const sampleId = params.get("sample");
    const q = params.get("q");
    if (sampleId) {
      void handleAnalyze({ sampleId });
    } else if (q && q.trim().length >= 8) {
      setDraftText(q.trim());
      void handleAnalyze({ text: q.trim(), scene: "auto" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function recordHistory(rep: AuditReport) {
    // Always store locally masked copy so raw PII never persists in browser storage
    const { masked } = maskSensitiveText(rep.rawText);
    setHistory((prev) => {
      const next: HistoryRecord[] = [
        {
          id: rep.auditId,
          docTitle: rep.docTitle,
          sceneLabel: rep.sceneLabel,
          highCount: rep.counts.high,
          totalCount: rep.findings.length,
          maskedText: masked,
          scene: rep.scene,
          savedAt: rep.generatedAt,
        },
        ...prev.filter((x) => x.docTitle !== rep.docTitle),
      ].slice(0, 6);
      saveHistory(next);
      return next;
    });
  }

  async function handleAnalyze(payload: { text?: string; sampleId?: string; scene?: AuditScene }) {
    setErrorMsg(null);
    setLoading(true);
    setLoadingLabel(
      payload.sampleId
        ? "正在加载脱敏样本、检索知乎真实踩坑回答与 2025–2026 现行法规…"
        : "正在逐句划红线、核验知乎过来人实证与 2025–2026 现行法规…"
    );
    try {
      const res = await apiAnalyzeDocument(payload);
      setReport(res);
      setDraftText(res.rawText);
      setDraftScene(res.scene);
      recordHistory(res);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "条款排雷失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    await apiLogout().catch(() => {});
    setAuth((prev) => ({ ...prev, loggedIn: false, user: undefined }));
  }

  function handleClearHistory() {
    setHistory([]);
    saveHistory([]);
  }

  return (
    <div className="min-h-screen bg-[#F6F6F6] text-[#191B1F]">
      <HeaderBar
        auth={auth}
        onGoHome={() => setReport(null)}
        onOpenRules={() => setRulesOpen(true)}
        onLogout={handleLogout}
      />

      {!report ? (
        <IntakeStage
          samples={samples}
          hotPitfalls={hotPitfalls}
          history={history}
          loading={loading}
          loadingLabel={loadingLabel}
          initialText={draftText}
          initialScene={draftScene}
          onAnalyze={handleAnalyze}
          onClearHistory={handleClearHistory}
        />
      ) : (
        <AuditWorkbench
          key={report.auditId}
          report={report}
          onReset={() => setReport(null)}
          onOpenSource={(source, title) => setDrawerSource({ source, title })}
        />
      )}

      {errorMsg && (
        <div
          role="alert"
          className="fixed inset-x-4 bottom-5 z-50 mx-auto flex max-w-[560px] items-center justify-between gap-3 rounded-lg bg-[#191B1F] px-4 py-3 text-[13.5px] text-white shadow-xl"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setErrorMsg(null)}
            className="shrink-0 text-white/75 hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      <SourceDrawer
        source={drawerSource?.source || null}
        clauseTitle={drawerSource?.title}
        onClose={() => setDrawerSource(null)}
      />

      <RulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} />
    </div>
  );
}
