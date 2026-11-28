import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { storageKeys } from "@/lib/storage-keys";

// Each locale is ~200 KB of JSON. Only the active one is loaded before the first
// render; the other is fetched when the user switches (or at idle as fallback),
// keeping both out of the entry chunk.
const loaders = {
  zh: () => import("@/locales/zh.json"),
  en: () => import("@/locales/en.json"),
} as const;

export type AppLanguage = keyof typeof loaders;
const FALLBACK: AppLanguage = "en";

export function normalizeLanguage(value: string | null | undefined): AppLanguage {
  return value?.toLowerCase().startsWith("en") ? "en" : "zh";
}

export async function ensureLocale(language: AppLanguage): Promise<void> {
  if (i18n.hasResourceBundle(language, "translation")) return;
  const module = await loaders[language]();
  i18n.addResourceBundle(language, "translation", module.default, true, true);
}

let stored: string | null = null;
try { stored = localStorage.getItem(storageKeys.language); } catch { /* storage unavailable */ }
const initialLanguage = normalizeLanguage(stored);

i18n.use(initReactI18next).init({
  resources: {},
  partialBundledLanguages: true,
  lng: initialLanguage,
  fallbackLng: FALLBACK,
  interpolation: { escapeValue: false },
});

/** Resolves once the active locale is registered; render after it. */
export const i18nReady: Promise<void> = ensureLocale(initialLanguage).catch((error) => {
  console.error("Failed to load locale", initialLanguage, error);
});

if (initialLanguage !== FALLBACK) {
  void i18nReady.then(() => {
    const load = () => { void ensureLocale(FALLBACK).catch(() => undefined); };
    if ("requestIdleCallback" in window) window.requestIdleCallback(load, { timeout: 5000 });
    else setTimeout(load, 2000);
  });
}

/** Switch language, loading its bundle first so the UI never flashes raw keys. */
export async function changeAppLanguage(language: string): Promise<AppLanguage> {
  const next = normalizeLanguage(language);
  await ensureLocale(next);
  await i18n.changeLanguage(next);
  return next;
}

export default i18n;
