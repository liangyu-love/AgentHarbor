import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import i18n from "@/lib/i18n";
import { toast } from "@/hooks/use-toast";
import { storageKeys } from "@/lib/storage-keys";
import { formatInvokeError } from "@/lib/invoke-error";
import { useThemeValue } from "@/hooks/use-theme";
import { darkScrimFloor, measureBrightness } from "@/lib/wallpaper-contrast";

export interface WallpaperPreset {
  id: string;
  name: string;
  gradient: string;
  previewClass?: string;
}

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  {
    id: "aurora",
    name: "极光微风",
    gradient:
      "radial-gradient(at 15% 20%, rgba(59, 130, 246, 0.55) 0px, transparent 55%), radial-gradient(at 85% 15%, rgba(139, 92, 246, 0.5) 0px, transparent 50%), radial-gradient(at 50% 85%, rgba(16, 185, 129, 0.45) 0px, transparent 55%), radial-gradient(at 80% 80%, rgba(6, 182, 212, 0.4) 0px, transparent 50%), #0d131f",
  },
  {
    id: "cyber",
    name: "霓虹幻夜",
    gradient:
      "radial-gradient(at 0% 100%, rgba(236, 72, 153, 0.5) 0px, transparent 50%), radial-gradient(at 100% 0%, rgba(59, 130, 246, 0.55) 0px, transparent 50%), radial-gradient(at 50% 50%, rgba(99, 102, 241, 0.45) 0px, transparent 55%), radial-gradient(at 10% 20%, rgba(168, 85, 247, 0.4) 0px, transparent 50%), #0a0e1a",
  },
  {
    id: "sunset",
    name: "暮光晚霞",
    gradient:
      "radial-gradient(at 20% 80%, rgba(249, 115, 22, 0.5) 0px, transparent 50%), radial-gradient(at 80% 20%, rgba(168, 85, 247, 0.5) 0px, transparent 50%), radial-gradient(at 50% 10%, rgba(236, 72, 153, 0.4) 0px, transparent 50%), #160c22",
  },
  {
    id: "ocean",
    name: "深邃蔚蓝",
    gradient:
      "radial-gradient(at 20% 30%, rgba(14, 165, 233, 0.55) 0px, transparent 50%), radial-gradient(at 80% 70%, rgba(59, 130, 246, 0.45) 0px, transparent 50%), radial-gradient(at 50% 90%, rgba(99, 102, 241, 0.4) 0px, transparent 55%), #081120",
  },
  {
    id: "slate",
    name: "素雅岩灰",
    gradient:
      "radial-gradient(at 30% 30%, rgba(148, 163, 184, 0.3) 0px, transparent 60%), radial-gradient(at 70% 70%, rgba(71, 85, 105, 0.35) 0px, transparent 60%), #0f172a",
  },
];

const STORAGE_SETTINGS_KEY = storageKeys.wallpaperSettings;
const DB_NAME = "agentharbor_wallpaper_db";
const STORE_NAME = "assets";
const ACTIVE_WALLPAPER_KEY = "active_custom_wallpaper";

interface StoredSettings {
  enabled: boolean;
  opacity: number;
  blur: number;
  overlayDim: number;
  presetId: string | null;
  hasCustomUpload: boolean;
}

const DEFAULT_SETTINGS: StoredSettings = {
  enabled: false,
  opacity: 0.45,
  blur: 8,
  overlayDim: 0.2,
  presetId: "aurora",
  hasCustomUpload: false,
};

function getStoredSettings(): StoredSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveCustomBlob(blob: Blob): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(blob, ACTIVE_WALLPAPER_KEY);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function loadCustomBlob(): Promise<Blob | null> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(ACTIVE_WALLPAPER_KEY);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function deleteCustomBlob(): Promise<void> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(ACTIVE_WALLPAPER_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore
  }
}

interface CustomBackgroundContextType {
  enabled: boolean;
  opacity: number;
  blur: number;
  overlayDim: number;
  /** The scrim actually drawn: the user's value, raised in dark mode until a bright wallpaper is readable. */
  effectiveOverlayDim: number;
  /** Dark mode raised the scrim above the user's value. */
  autoDimmed: boolean;
  presetId: string | null;
  hasCustomUpload: boolean;
  customImageUrl: string | null;
  activeBackgroundStyle: React.CSSProperties | null;
  setEnabled: (enabled: boolean) => void;
  setOpacity: (opacity: number) => void;
  setBlur: (blur: number) => void;
  setOverlayDim: (dim: number) => void;
  selectPreset: (presetId: string) => void;
  uploadCustomImage: (file: File) => Promise<void>;
  clearCustomImage: () => Promise<void>;
  resetToDefault: () => Promise<void>;
}

const CustomBackgroundContext = createContext<CustomBackgroundContextType | null>(null);

export function CustomBackgroundProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<StoredSettings>(getStoredSettings);
  const [customImageUrl, setCustomImageUrl] = useState<string | null>(null);

  // Synchronize settings to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore
    }
  }, [settings]);

  // Load custom image from IndexedDB on initial mount
  useEffect(() => {
    let active = true;
    let urlToRevoke: string | null = null;

    loadCustomBlob()
      .then((blob) => {
        if (!active || !blob) return;
        const objectUrl = URL.createObjectURL(blob);
        urlToRevoke = objectUrl;
        setCustomImageUrl(objectUrl);
      })
      .catch(() => {
        // ignore
      });

    return () => {
      active = false;
      if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
    };
  }, []);

  // Dark mode keeps light text readable: a bright wallpaper raises the scrim
  // to the floor its measured brightness needs, never below the user's value.
  const theme = useThemeValue();
  const [imageBrightness, setImageBrightness] = useState<number | null>(null);
  useEffect(() => {
    if (!customImageUrl) {
      setImageBrightness(null);
      return;
    }
    let active = true;
    measureBrightness(customImageUrl).then(
      (value) => { if (active) setImageBrightness(value); },
      () => { if (active) setImageBrightness(null); },
    );
    return () => { active = false; };
  }, [customImageUrl]);
  const autoFloor = theme === "dark" && imageBrightness !== null
    ? darkScrimFloor(imageBrightness, settings.opacity) : 0;
  const effectiveOverlayDim = Math.max(settings.overlayDim, autoFloor);
  const autoDimmed = autoFloor - settings.overlayDim > 0.005;

  // Compute active background CSS style
  const activeBackgroundStyle = useMemo<React.CSSProperties | null>(() => {
    if (!settings.enabled) return null;

    if (settings.hasCustomUpload && customImageUrl) {
      return {
        backgroundImage: `url(${customImageUrl})`,
        backgroundSize: "cover",
        backgroundPosition: "center center",
        backgroundRepeat: "no-repeat",
      };
    }

    return null;
  }, [settings.enabled, settings.hasCustomUpload, customImageUrl]);

  const hasActiveBackground = Boolean(settings.enabled && activeBackgroundStyle);

  // Set global HTML data attribute for adaptive glassmorphism
  useEffect(() => {
    if (hasActiveBackground) {
      document.documentElement.dataset.hasCustomBg = "true";
    } else {
      delete document.documentElement.dataset.hasCustomBg;
    }
  }, [hasActiveBackground]);

  const setEnabled = useCallback((enabled: boolean) => {
    setSettings((prev) => ({ ...prev, enabled }));
  }, []);

  const setOpacity = useCallback((opacity: number) => {
    setSettings((prev) => ({ ...prev, opacity }));
  }, []);

  const setBlur = useCallback((blur: number) => {
    setSettings((prev) => ({ ...prev, blur }));
  }, []);

  const setOverlayDim = useCallback((overlayDim: number) => {
    setSettings((prev) => ({ ...prev, overlayDim }));
  }, []);

  const selectPreset = useCallback((presetId: string) => {
    setSettings((prev) => ({
      ...prev,
      presetId,
      hasCustomUpload: false,
      enabled: true,
    }));
  }, []);

  const uploadCustomImage = useCallback(
    async (file: File) => {
      if (!file.type.startsWith("image/")) {
        toast({
          title: i18n.t("wallpaper.unsupportedFormat"),
          description: i18n.t("wallpaper.unsupportedFormatDesc"),
          variant: "destructive",
        });
        return;
      }

      try {
        await saveCustomBlob(file);
        if (customImageUrl) {
          URL.revokeObjectURL(customImageUrl);
        }
        const newUrl = URL.createObjectURL(file);
        setCustomImageUrl(newUrl);
        setSettings((prev) => ({
          ...prev,
          hasCustomUpload: true,
          presetId: null,
          enabled: true,
        }));
        toast({
          title: i18n.t("wallpaper.updated"),
          description: i18n.t("wallpaper.updatedDesc"),
          variant: "success",
        });
      } catch (err) {
        toast({
          title: i18n.t("wallpaper.saveFailed"),
          description: formatInvokeError(err),
          variant: "destructive",
        });
      }
    },
    [customImageUrl],
  );

  const clearCustomImage = useCallback(async () => {
    try {
      await deleteCustomBlob();
      if (customImageUrl) {
        URL.revokeObjectURL(customImageUrl);
      }
      setCustomImageUrl(null);
      setSettings((prev) => ({
        ...prev,
        hasCustomUpload: false,
        presetId: "aurora",
        enabled: false,
      }));
      toast({
        title: i18n.t("wallpaper.cleared"),
        description: i18n.t("wallpaper.clearedDesc"),
        variant: "default",
      });
    } catch {
      // ignore
    }
  }, [customImageUrl]);

  const resetToDefault = useCallback(async () => {
    try {
      await deleteCustomBlob();
      if (customImageUrl) {
        URL.revokeObjectURL(customImageUrl);
      }
      setCustomImageUrl(null);
      setSettings(DEFAULT_SETTINGS);
      toast({
        title: i18n.t("wallpaper.resetDone"),
        variant: "default",
      });
    } catch {
      // ignore
    }
  }, [customImageUrl]);

  return (
    <CustomBackgroundContext.Provider
      value={{
        enabled: settings.enabled,
        opacity: settings.opacity,
        blur: settings.blur,
        overlayDim: settings.overlayDim,
        effectiveOverlayDim,
        autoDimmed,
        presetId: settings.presetId,
        hasCustomUpload: settings.hasCustomUpload,
        customImageUrl,
        activeBackgroundStyle,
        setEnabled,
        setOpacity,
        setBlur,
        setOverlayDim,
        selectPreset,
        uploadCustomImage,
        clearCustomImage,
        resetToDefault,
      }}
    >
      {children}
    </CustomBackgroundContext.Provider>
  );
}

export function useCustomBackground() {
  const context = useContext(CustomBackgroundContext);
  if (!context) {
    throw new Error("useCustomBackground must be used within CustomBackgroundProvider");
  }
  return context;
}

export function CustomBackgroundLayer() {
  const {
    enabled,
    activeBackgroundStyle,
    opacity,
    blur,
    effectiveOverlayDim,
    customImageUrl,
  } = useCustomBackground();

  if (!enabled || !activeBackgroundStyle) return null;

  // The theme's solid base sits under the image and in the scrim, so opacity
  // and dimming blend towards the theme instead of a translucent surface.
  return (
    <div
      aria-hidden="true"
      data-wallpaper-layer
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
      style={{ backgroundColor: "hsl(var(--background))" }}
    >
      {/* Stretch & center across the entire window, like a desktop wallpaper. */}
      {customImageUrl ? (
        <img
          src={customImageUrl}
          alt=""
          className="absolute inset-0 h-full w-full transition-opacity duration-300"
          style={{
            objectFit: "cover",
            objectPosition: "center",
            opacity,
            filter: blur > 0 ? `blur(${blur}px)` : undefined,
          }}
          draggable={false}
        />
      ) : (
        <div
          className="absolute inset-0 transition-all duration-300 ease-out"
          style={{
            ...activeBackgroundStyle,
            backgroundSize: "cover",
            backgroundPosition: "center center",
            backgroundRepeat: "no-repeat",
            opacity,
            filter: blur > 0 ? `blur(${blur}px)` : undefined,
          }}
        />
      )}
      <div
        data-wallpaper-scrim
        className="absolute inset-0 transition-opacity duration-300"
        style={{ backgroundColor: "hsl(var(--background))", opacity: effectiveOverlayDim }}
      />
    </div>
  );
}
