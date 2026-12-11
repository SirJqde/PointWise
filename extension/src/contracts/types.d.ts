export interface ClarifyingQuestion {
  id: string;
  prompt: string;
  options?: string[];
}

export interface OfficialSiteMatch {
  id: string;
  name: string;
  url: string;
  domain: string;
  scope: string;
  state: string;
  category: string;
  description: string;
  verificationSource: "curated_db" | "official_directory" | "domain_verified";
  verifiedLive: boolean;
  relevanceScore: number;
  reason?: string;
}

export interface PlanStep {
  stepNumber: number;
  title: string;
  description: string;
}

export interface ActionPlan {
  title: string;
  summary: string;
  steps: PlanStep[];
}

export interface FilteredDomElement {
  id: string;
  tag: string;
  type?: string;
  role?: string;
  label: string;
  context?: string;
  href?: string;
  options?: string[];
  sensitivity?: "captcha" | "otp" | "payment" | "legal" | "sensitive";
  state?: {
    disabled?: boolean;
    checked?: boolean;
    selected?: boolean;
    expanded?: boolean;
    required?: boolean;
    hasValue?: boolean;
    inViewport?: boolean;
  };
}

export interface FilteredDomSnapshot {
  url: string;
  title: string;
  headings: string[];
  breadcrumbs: string[];
  activeModal?: string;
  blockingCover?: { closeTargetId: string; label: string };
  elements: FilteredDomElement[];
}

export interface NavigationDecision {
  status: "guide" | "recover" | "complete" | "uncertain";
  targetId: string | null;
  actionType: "click" | "input" | "select" | "navigate_back" | "read";
  instruction: string;
  stepIndex?: number;
  reasoning?: string;
}

export interface ModelProvider {
  readonly id: string;
  readonly kind: "remote" | "local";
  init(config: Record<string, unknown>): Promise<void>;
  assessQuery(input: {
    query: string;
    mode: string;
    currentSite?: { url: string; title: string; hostname: string };
    context: Record<string, string>;
    candidateSites?: OfficialSiteMatch[];
  }): Promise<{
    sufficient: boolean;
    clarifiedContext: Record<string, string>;
    questions: ClarifyingQuestion[];
    siteQueryHint?: string;
  }>;
  rankOfficialSites(input: {
    query: string;
    context: Record<string, string>;
    candidates: OfficialSiteMatch[];
  }): Promise<Array<{ id: string; relevanceScore: number; reason: string }>>;
  createActionPlan(input: {
    query: string;
    context: Record<string, string>;
    site: { name: string; url: string; description?: string };
    pageSummary?: Partial<FilteredDomSnapshot>;
  }): Promise<ActionPlan>;
  decideNextAction(input: {
    query: string;
    context: Record<string, string>;
    plan: ActionPlan;
    currentStepIndex: number;
    filteredDom: FilteredDomSnapshot;
    history: Array<{ stepIndex: number; instruction: string; targetLabel?: string; outcome: string }>;
    recoveryContext?: { offTrackReason: string; lastValidUrl: string; lastValidTitle: string };
  }): Promise<NavigationDecision>;
  dispose?(): Promise<void>;
}
