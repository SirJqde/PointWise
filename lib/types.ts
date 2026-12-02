// ============================================================
// PointFlow — Shared Types across Sidepanel, Content, SW & SLM
// ============================================================

import type { GuidanceLanguage } from "./contracts.js";

export type SensitivityClass = "normal" | "captcha" | "otp" | "payment" | "legal";

export interface Step {
  targetSelector: string;
  fallbackLabel?: string;
  action: "click" | "focus" | "scroll" | "file-upload" | "pause";
  hint: string;
  errorRecovery?: string;
  sensitivityClass: SensitivityClass;
}

export interface Plan {
  taskGoal: string;
  steps: Step[];
  confidence?: "high" | "medium" | "low";
  reason?: string;
  plannerSource?: "local" | "gemini-fallback" | "proxy";
}

export interface SnapshotElement {
  selector: string;
  role: string;
  label: string;
  context?: string;
  tagName: string;
  inputType?: string;
  rect: { x: number; y: number; width: number; height: number };
  visible: boolean;
  inViewport?: boolean;
  disabled: boolean;
  hasFileInput?: boolean;
}

export interface VerificationSignal {
  name: string;
  passed: boolean;
  detail: string;
}

export interface DomainVerificationResult {
  canonical: string;
  trustScore: number;
  warnings: string[];
  signals?: VerificationSignal[];
  label?: string;
}

export interface SearchResultItem {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  matchedKeywords: string[];
  keywordScore: number;
  validityScore: number;
  signals: VerificationSignal[];
  warnings: string[];
  trustVerdict?:
    | "VERIFIED_OFFICIAL"
    | "ESTABLISHED"
    | "UNVERIFIED"
    | "CAUTION_NEW_DOMAIN"
    | "BLOCKED";
  trustBadge?: string;
}

export interface WebSearchResponse {
  query: string;
  keywords: string[];
  results: SearchResultItem[];
  warnings: string[];
}

export interface PointFlowElementDescriptor {
  index?: number;
  tag?: string;
  type?: string;
  text?: string;
  ariaLabel?: string;
  ariaRole?: string;
  title?: string;
  href?: string;
  placeholder?: string;
  inputType?: string;
  name?: string;
  id?: string;
  className?: string;
  isVisible?: boolean;
  isEnabled?: boolean;
  rect?: { x: number; y: number; width: number; height: number };
  contextText?: string;
  headingContext?: string;
  formContext?: string;
  sectionContext?: string;
  isInViewport?: boolean;
  semanticScore?: number;
}

export interface PointFlowPageContext {
  title?: string;
  url?: string;
  description?: string;
  h1?: string;
  h2s?: string[];
  language?: string;
}

export interface PointFlowChoice {
  elementIndex: number;
  title: string;
  description?: string;
  confidence?: number;
}

export interface PointFlowSingleResult {
  elementIndex: number;
  instruction: string;
  reason?: string;
  confidence: number;
  autoClick?: boolean;
}

export interface PointFlowMultipleResult {
  choices: PointFlowChoice[];
  instruction?: string;
  message?: string;
}

export interface PointFlowMessageResult {
  message: string;
  reason?: string;
}

export type PointFlowAnalysisResult =
  | {
      type: "single";
      result: PointFlowSingleResult;
      plannerSource?: "local" | "proxy";
    }
  | {
      type: "multiple";
      result: PointFlowMultipleResult;
      plannerSource?: "local" | "proxy";
    }
  | {
      type: "completed";
      result: PointFlowMessageResult;
      plannerSource?: "local" | "proxy";
    }
  | {
      type: "none";
      result: PointFlowMessageResult;
      plannerSource?: "local" | "proxy";
    };

export type EngineMode = "hybrid" | "local" | "proxy";

export interface ModelSettingsPayload {
  engineMode: EngineMode;
  geminiModel: string;
  aiProxyUrl: string;
}

export type ExtMessage =
  | { type: "RANK_ELEMENTS"; taskGoal: string; elements: SnapshotElement[] }
  | { type: "EMBED_TEXTS"; texts: string[] }
  | { type: "GET_OFFSCREEN_DIAGNOSTICS" }
  | { type: "GET_DIAGNOSTICS" }
  | { type: "RESET_DIAGNOSTICS" }
  | { type: "GET_MODEL_SETTINGS" }
  | { type: "SAVE_MODEL_SETTINGS"; settings: Partial<ModelSettingsPayload> }
  | { type: "RECOMMEND_SITES"; goal: string; locale?: GuidanceLanguage; forceWebSearch?: boolean }
  | { type: "OPEN_SITE_FOR_GUIDANCE"; url: string; goal?: string };
