export const themeCodeTargets = {
  ".store-theme-block": {
    "border-radius": "radius",
    "padding": "padding",
  },
  ".store-theme-block p": {
    "line-height": "lineHeight",
    "letter-spacing": "letterSpacing",
  },
  ".store-theme-block blockquote": {
    "border-inline-start-width": "quoteWidth",
  },
} as const;
export type ThemeCodeOptions = {
  css: string;
  behavior: string;
};
type ThemeCodeValue = "radius" | "padding" | "lineHeight" | "letterSpacing" | "quoteWidth";
export type ThemeCodePlan = {
  values: Partial<Record<ThemeCodeValue, string>>;
  reveal: "default" | "none";
  images: "contain" | "cover";
};
const valuePatterns: Record<ThemeCodeValue, RegExp> = {
  radius: /^(?:0|[1-9]|[1-3][0-9]|4[0-8])px$/,
  padding: /^(?:0|[1-9]|[1-5][0-9]|6[0-4])px$/,
  lineHeight: /^1\.[4-9][0-9]?$/,
  letterSpacing: /^0\.0[0-6]em$/,
  quoteWidth: /^(?:[1-6])px$/,
};

export function parseThemeCode(input: ThemeCodeOptions): ThemeCodePlan | null {
  if (typeof input.css !== "string" || typeof input.behavior !== "string" || input.css.length > 3000 || input.behavior.length > 200) return null;
  const plan: ThemeCodePlan = { values: {}, reveal: "default", images: "contain" };
  const source = input.css.trim();
  const rule = /\s*([^{}]+)\{([^{}]*)\}\s*/y;
  let cursor = 0;
  while (cursor < source.length) {
    rule.lastIndex = cursor;
    const match = rule.exec(source), selector = match?.[1]?.trim() as keyof typeof themeCodeTargets;
    if (!match || !Object.hasOwn(themeCodeTargets, selector)) return null;
    const allowed = themeCodeTargets[selector] as Record<string, ThemeCodeValue>;
    for (const line of match[2]!.split(";")) {
      if (!line.trim()) continue;
      const declaration = /^\s*([a-z-]+)\s*:\s*([0-9.]+(?:px|em)?)\s*$/.exec(line);
      const name = declaration?.[1] || "", field = allowed[name], value = declaration?.[2];
      if (!Object.hasOwn(allowed, name) || !field || !value || plan.values[field] || !valuePatterns[field].test(value)) return null;
      plan.values[field] = value;
    }
    cursor = rule.lastIndex;
  }
  if (input.behavior.trim()) {
    try {
      const data: unknown = JSON.parse(input.behavior);
      if (!data || typeof data !== "object" || Array.isArray(data)) return null;
      for (const [key, value] of Object.entries(data)) {
        if (key === "reveal" && (value === "default" || value === "none")) plan.reveal = value;
        else if (key === "images" && (value === "contain" || value === "cover")) plan.images = value;
        else return null;
      }
    } catch { return null; }
  }
  return plan;
}
