export type AuditScene = "auto" | "offer" | "rent" | "study" | "consume" | "crossborder";
export type RiskSeverity = "high" | "medium" | "low";
export type VerdictLevel = "stop" | "caution" | "fair";
export type NegotiabilityLevel = "easy" | "addendum" | "hard_evidence";

export interface AuthStatus {
  enabled: boolean;
  loggedIn: boolean;
  user?: {
    name: string;
    avatarUrl?: string;
    headline?: string;
  };
}

export interface ZhihuCaseItem {
  id: string;
  title: string;
  url: string;
  authorName: string;
  authorAvatar?: string;
  authorBadgeText?: string;
  authorityLevel?: string;
  voteUpCount: number;
  commentCount: number;
  editYear?: number;
  isOutdated?: boolean;
  excerpt: string;
  topComment?: string;
  metricsUnavailable?: boolean;
}

export interface LawVerification {
  kind: "law" | "gba_crossborder" | "policy";
  label: string;
  summary: string;
  statutoryRef?: string;
  sourceTitle: string;
  sourceUrl: string;
  checkedAt: string;
}

export interface RiskFinding {
  id: string;
  index: number;
  severity: RiskSeverity;
  category: string;
  title: string;
  /** Exact verbatim substring located inside rawText for inline redline highlighting */
  quote: string;
  startOffset: number;
  endOffset: number;
  whyRisky: string;
  /** Proposed fair clause rewrite for inline redline diff */
  revisedClause: string;
  /** Concrete wallet exposure estimate in plain Chinese */
  lossEstimate?: string;
  /** Realistic negotiability tier for C-end users */
  negotiability: NegotiabilityLevel;
  /** Concrete defensive checklist when counterparty refuses to edit the template */
  ifRefusedSteps: string[];
  zhihuQuery: string;
  lawQuery: string;
  zhihuCases: ZhihuCaseItem[];
  lawCheck?: LawVerification;
  softScript: string;
  firmScript: string;
}

export interface MissingClauseItem {
  id: string;
  title: string;
  whyImportant: string;
  suggestedAddition: string;
  zhihuSearchQuery: string;
}

export interface CrossBorderDiffRow {
  topic: string;
  mainlandRule: string;
  hkRule: string;
}

export interface KeyDateItem {
  id: string;
  title: string;
  offsetDays: number;
  advice: string;
}

export interface RelatedZhihuQuestion {
  title: string;
  url: string;
}

export interface SampleDocumentMeta {
  id: string;
  scene: Exclude<AuditScene, "auto">;
  badge: string;
  title: string;
  subtitle: string;
  tag: string;
  text: string;
}

export interface HotPitfallItem {
  id: string;
  title: string;
  queryText: string;
  url: string;
  tag: string;
}

export interface AuditReport {
  auditId: string;
  docTitle: string;
  scene: Exclude<AuditScene, "auto">;
  sceneLabel: string;
  rawText: string;
  wasTruncated?: boolean;
  isCrossBorder: boolean;
  jurisdictionNote?: string;
  crossBorderDiff?: CrossBorderDiffRow[];
  verdictLevel: VerdictLevel;
  verdictTitle: string;
  verdictSummary: string;
  /** 0-100 where lower means heavily biased toward counterparty and higher means balanced/fair */
  fairnessScore: number;
  fairnessLabel: string;
  fairHighlights: string[];
  counts: {
    high: number;
    medium: number;
    low: number;
  };
  findings: RiskFinding[];
  missingClauses: MissingClauseItem[];
  keyDates: KeyDateItem[];
  recommendedReads: ZhihuCaseItem[];
  relatedQuestions: RelatedZhihuQuestion[];
  zhihuIdeaDraft: string;
  mode: "live_zhihu" | "fallback_rule";
  modeNotice: string;
  generatedAt: string;
}

export interface FollowupFindingContext {
  docTitle: string;
  category: string;
  title: string;
  quote: string;
  lawQuery: string;
  softScript: string;
}

export interface FollowupResponse {
  findingId: string;
  question: string;
  answer: string;
  actionTip: string;
  zhihuCases: ZhihuCaseItem[];
  webReference?: {
    title: string;
    snippet: string;
    url: string;
  };
}
