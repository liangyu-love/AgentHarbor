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

/** The size's name as the form shows it ("1:1 方幅"), or the value itself. */
export const sizeLabel = (value: string) => SIZES.find(item => item.value === value)?.label ?? value;

export function qualitiesForModel(model: string) {
  const extended = /^gpt-image-2\.5-(sunburst|flare)(?:-\d{4}-\d{2}-\d{2})?$/.test(model.trim());
  return QUALITIES.filter(item => extended || !["xhigh", "max"].includes(item.value));
}

export type SavedImageConfig = {
  baseUrl: string;
  model: string;
  size: string;
  quality: string;
  /** The relay last chosen; "" when manual setup was chosen, absent when never chosen. */
  providerId?: string;
  legacyApiKey?: string;
};

/** GPT Image edits take up to 16 input images; mirrors MAX_REFERENCE_IMAGES in image.rs. */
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
};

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
  const defaults = { baseUrl: "", model: "gpt-image-2", size: "1024x1024", quality: "auto" };
  try {
    const saved = localStorage.getItem(storageKeys.imageWorkbenchConfig);
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<SavedImageConfig> & { apiKey?: string };
      const config = {
        baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : defaults.baseUrl,
        model: typeof parsed.model === "string" ? parsed.model : defaults.model,
        size: typeof parsed.size === "string" ? parsed.size : defaults.size,
        quality: typeof parsed.quality === "string" ? parsed.quality : defaults.quality,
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
