import i18n from "@/lib/i18n";
import type { ImageGenerationRequest, ImageGenerationResponse } from "@/lib/api";
import { storageKeys } from "@/lib/storage-keys";

export const GALLERY_THUMBNAIL_CACHE_LIMIT = 48;

type AspectRatioOption = {
  label: string;
  name: string;
  value: string;
  desc: string;
};

export const SIZES: AspectRatioOption[] = [
  { get label() { return i18n.t("image.studio.sizes.1024x1024.label"); }, name: "1024x1024", value: "1024x1024", get desc() { return i18n.t("image.studio.sizes.1024x1024.desc"); } },
  { get label() { return i18n.t("image.studio.sizes.1536x1024.label"); }, name: "1536x1024", value: "1536x1024", get desc() { return i18n.t("image.studio.sizes.1536x1024.desc"); } },
  { get label() { return i18n.t("image.studio.sizes.1024x1536.label"); }, name: "1024x1536", value: "1024x1536", get desc() { return i18n.t("image.studio.sizes.1024x1536.desc"); } },
  { get label() { return i18n.t("image.studio.sizes.1536x864.label"); }, name: "1536x864", value: "1536x864", get desc() { return i18n.t("image.studio.sizes.1536x864.desc"); } },
  { get label() { return i18n.t("image.studio.sizes.864x1536.label"); }, name: "864x1536", value: "864x1536", get desc() { return i18n.t("image.studio.sizes.864x1536.desc"); } },
  { get label() { return i18n.t("image.studio.sizes.1792x1024.label"); }, name: "1792x1024", value: "1792x1024", get desc() { return i18n.t("image.studio.sizes.1792x1024.desc"); } },
  { get label() { return i18n.t("image.studio.sizes.1024x1792.label"); }, name: "1024x1792", value: "1024x1792", get desc() { return i18n.t("image.studio.sizes.1024x1792.desc"); } },
  { get label() { return i18n.t("image.studio.sizes.auto.label"); }, name: "auto", value: "auto", get desc() { return i18n.t("image.studio.sizes.auto.desc"); } },
];

const QUALITIES = [
  { value: "auto", get label() { return i18n.t("image.studio.quality.auto.label"); }, get tip() { return i18n.t("image.studio.quality.auto.tip"); } },
  { value: "max", get label() { return i18n.t("image.studio.quality.max.label"); }, get tip() { return i18n.t("image.studio.quality.max.tip"); } },
  { value: "xhigh", get label() { return i18n.t("image.studio.quality.xhigh.label"); }, get tip() { return i18n.t("image.studio.quality.xhigh.tip"); } },
  { value: "high", get label() { return i18n.t("image.studio.quality.high.label"); }, get tip() { return i18n.t("image.studio.quality.high.tip"); } },
  { value: "medium", get label() { return i18n.t("image.studio.quality.medium.label"); }, get tip() { return i18n.t("image.studio.quality.medium.tip"); } },
  { value: "low", get label() { return i18n.t("image.studio.quality.low.label"); }, get tip() { return i18n.t("image.studio.quality.low.tip"); } },
];

/** The quality's name as the form shows it, or the value itself. */
export const qualityLabel = (value: string) => QUALITIES.find(item => item.value === value)?.label ?? value;

/** The size's name as the form shows it ("1:1 方幅", or "16:9 · 2K" for Gemini), or the value itself. */
export function sizeLabel(value: string) {
  if (value.includes("@")) {
    const { ratio, resolution } = geminiSizeParts(value);
    const auto = i18n.t("image.studio.gemini.auto");
    return `${ratio === "auto" ? auto : ratio} · ${resolution === "auto" ? auto : resolution}`;
  }
  return SIZES.find(item => item.value === value)?.label ?? value;
}

/** Gemini's image models ("Nano Banana"), by the names Google and relays give them; mirrors image_gemini.rs. */
export function isGeminiImageModel(model: string) {
  const name = model.trim().toLowerCase().split("/").pop() ?? "";
  return name.startsWith("gemini") || name.includes("nano-banana");
}

/** GPT-Image-2.5 and 2.6 (Sunburst, Flare) render up to xhigh and max. */
const EXTENDED_QUALITY = /^gpt-image-2\.[56]-(sunburst|flare)(?:-\d{4}-\d{2}-\d{2})?$/;

export function qualitiesForModel(model: string) {
  // Gemini has no quality setting: its resolution plays that part.
  if (isGeminiImageModel(model)) return QUALITIES.filter(item => item.value === "auto");
  const extended = EXTENDED_QUALITY.test(model.trim());
  return QUALITIES.filter(item => extended || !["xhigh", "max"].includes(item.value));
}

/** GPT-Image-2.6 plans before drawing; complexity sets how much (high when unset). */
export function supportsComplexity(model: string) {
  return /^gpt-image-2\.6-(sunburst|flare)(?:-\d{4}-\d{2}-\d{2})?$/.test(model.trim());
}

/** Markup-guided editing came with GPT-Image-2.5 and 2.6; relays may prefix the name. */
export function supportsMarkup(model: string) {
  return /gpt-image-2\.[56]-/i.test(model.trim());
}

export const COMPLEXITIES = ["low", "medium", "high"] as const;
export type Complexity = typeof COMPLEXITIES[number];

const WIDE_RATIOS = ["1:1", "1:4", "1:8", "2:3", "3:2", "3:4", "4:1", "4:3", "4:5", "5:4", "8:1", "9:16", "16:9", "21:9"];
const CLASSIC_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];

/** What a Gemini image model takes, per Google's image generation guide. */
export function geminiOptions(model: string) {
  const name = model.trim().toLowerCase();
  if (name.includes("2.5-flash-image")) return { ratios: CLASSIC_RATIOS, resolutions: [] as string[] };
  if (name.includes("pro")) return { ratios: CLASSIC_RATIOS, resolutions: ["1K", "2K", "4K"] };
  if (name.includes("nano-banana")) return { ratios: WIDE_RATIOS, resolutions: ["1K", "2K", "4K"] };
  return { ratios: WIDE_RATIOS, resolutions: ["512", "1K", "2K", "4K"] };
}

export const DEFAULT_GEMINI_SIZE = "1:1@1K";

/** `16:9@2K` → its two halves; anything else reads as automatic. */
export function geminiSizeParts(size: string) {
  const [ratio = "auto", resolution = "auto"] = size.includes("@") ? size.split("@") : [];
  return { ratio, resolution };
}

/** The size kept when the model changes: the same picture shape where the new model allows it. */
export function sizeForModel(model: string, size: string) {
  if (!isGeminiImageModel(model)) return size.includes("@") ? "1024x1024" : size;
  if (!size.includes("@")) return DEFAULT_GEMINI_SIZE;
  const { ratios, resolutions } = geminiOptions(model);
  const { ratio, resolution } = geminiSizeParts(size);
  const keptRatio = ratio === "auto" || ratios.includes(ratio) ? ratio : "1:1";
  const keptResolution = resolution === "auto" || resolutions.includes(resolution) ? resolution : (resolutions.includes("1K") ? "1K" : "auto");
  return `${keptRatio}@${keptResolution}`;
}

export type SavedImageConfig = {
  baseUrl: string;
  model: string;
  size: string;
  quality: string;
  /** GPT-Image-2.6's planning depth; ignored by other models. */
  complexity: Complexity;
  /** The relay last chosen; "" when manual setup was chosen, absent when never chosen. */
  providerId?: string;
  legacyApiKey?: string;
};

/** GPT Image edits take up to 16 input images (Gemini 14); mirrors MAX_REFERENCE_IMAGES in image.rs. */
export const MAX_REFERENCES = 16;

/** One image-to-image reference; the order of the list is 图1, 图2… */
export type ReferenceImage = {
  /** Tells apart two loads of the same picture. */
  key: string;
  src: string;
  /** Set when it came from the image materials; the polishing model reads them. */
  materialId?: string;
  name?: string;
  note?: string;
  /** Circles and notes drawn over it; only 图1's go with an edit. */
  markup?: Markup;
};

export type MarkupTool = "pen" | "ellipse" | "rect" | "arrow" | "eraser";

/** One mark, in the picture's own pixels. */
export type MarkupStroke = { tool: MarkupTool; color: string; width: number; points: Array<[number, number]> };

/** The strokes, kept for more editing, and the transparent PNG they make at the picture's size. */
export type Markup = { strokes: MarkupStroke[]; src: string };

export type GenerationJob = {
  id: string;
  prompt: string;
  model: string;
  size: string;
  quality: string;
  /** The request exactly as sent, so the canvas can be generated again. */
  request: ImageGenerationRequest;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  result?: ImageGenerationResponse;
  error?: string;
  galleryStatus?: "saving" | "saved" | "failed";
};

export function loadSavedConfig(): SavedImageConfig {
  const defaults = { baseUrl: "", model: "gpt-image-2", size: "1024x1024", quality: "auto", complexity: "high" as Complexity };
  try {
    const saved = localStorage.getItem(storageKeys.imageWorkbenchConfig);
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<SavedImageConfig> & { apiKey?: string };
      const config = {
        baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : defaults.baseUrl,
        model: typeof parsed.model === "string" ? parsed.model : defaults.model,
        size: typeof parsed.size === "string" ? parsed.size : defaults.size,
        quality: typeof parsed.quality === "string" ? parsed.quality : defaults.quality,
        complexity: COMPLEXITIES.includes(parsed.complexity as Complexity) ? parsed.complexity as Complexity : defaults.complexity,
        providerId: typeof parsed.providerId === "string" ? parsed.providerId : undefined,
      };
      return { ...config, legacyApiKey: parsed.apiKey };
    }
  } catch {
    try { localStorage.removeItem(storageKeys.imageWorkbenchConfig); } catch { /* unavailable storage */ }
  }
  return defaults;
}

export function fileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("image.errors.input"));
    reader.readAsDataURL(file);
  });
}
