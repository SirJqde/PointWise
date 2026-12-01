export const guidanceLanguages = { en: "English", hi: "Hindi", kn: "Kannada", ta: "Tamil" } as const;

export type GuidanceLanguage = keyof typeof guidanceLanguages;

export type GuidanceIntent =
  | { kind: "lost" }
  | { kind: "language"; language: GuidanceLanguage }
  | { kind: "goal"; goal: string };
