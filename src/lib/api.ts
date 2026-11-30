import type {
  CoreEnvelope,
  CoreSnapshotPayload,
  CleanPayload,
  RebuildRegistryPayload,
  AutoSwitchConfigPayload,
  ApiProxyMode,
  ApiModePayload,
  ApiProxyDetectPayload,
  ApiProxyTestPayload,
  TerminalProxyStatus,
  AutostartStatus,
  MemoryArea,
  MemoryOptimizeOutcome,
  MemoryStatus,
  ProcessUsage,
  TerminalProxyProbe,
  UpdateInstallabilityPayload,
  DiagnosePayload,
  McpApp,
  McpLibraryView,
  McpServerEntry,
  PastedMcpServer,
  SkillApp,
  SkillImport,
  SkillLibraryView,
  CustomInstructionPreviewPayload,
  CustomInstructionStatePayload,
  CodexAccountListPayload,
  UsagePayload,
  UsageRange,
} from "@/types";
import { claudeDesktopApi } from "@/lib/claude-desktop";
import { isTauriRuntime } from "@/lib/tauri-runtime";
import { errorMessage } from "@/lib/invoke-error";
import type { TargetId, ClientStatus, ClientFiles, ClientConfigRequest, ClientConfigPreview, ClientConfigApplied, ClaudeOfficialPreview, ClientLaunch, HarnessReasoning } from "@/types/clients";
import type { AccountSourceKind, AccountSourceListPayload } from "@/types/account-sources";
import type { RemoteClients, RemoteCodexPreview, RemoteCodexRequest, RemoteConnectionTest, RemoteHost, RemoteHostInput, RemoteProbe, RouterModel, SearchProvider, SearchTest, WebSearchRequest, RemoteClientId, RemoteManagedClient } from "@/types/remote";
import type { GatewayProfile, GatewayState, ModelSources } from "@/types/gateway";
import type { CursorCommitLocale, CursorStatus } from "@/types/cursor";
import type { CodexAccessMode, ModelProtocol, NewApiState, NewApiStateChange, NewApiImportResult, NewApiProvider, NewApiProviderInput, NewApiModel, RouterPortBlock } from "@/types/newapi";

export interface ImageGenerationRequest {
  providerId: string | null;
  baseUrl: string;
  apiKey: string;
  model: string;
  prompt: string;
  size: string;
  quality: string;
  /** GPT-Image-2.6's planning depth (low, medium, high); null for other models. */
  complexity?: string | null;
  /** A transparent PNG of marks drawn over the first image (GPT-Image-2.5 / 2.6 edits). */
  markup?: string | null;
  count: number;
  /** Image-to-image references in the order the prompt names them (图1, 图2…); empty for text-to-image. */
  images: string[];
}

export interface ImageGenerationResponse {
  images: string[];
  model: string;
  revisedPrompts: string[];
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauriRuntime()) {
    const { invoke: tauriInvoke } = await import("@tauri-apps/api/core");
    return tauriInvoke<T>(cmd, args);
  }
  throw new Error(`Command "${cmd}" is only available in Tauri runtime`);
}

export type { TargetId } from "@/types/clients";

/** Requests that got no response (`TransportFailure` in the backend): worth one retry. */
const TRANSPORT_ERRORS = new Set([
  "newapi.errors.network",
  "newapi.errors.timeout",
  "newapi.errors.dns",
  "newapi.errors.proxyConnect",
  "newapi.errors.tls",
  "newapi.errors.refused",
  "newapi.errors.reset",
]);

const providersApi = {
  loadState: () => invoke<NewApiState>("load_newapi_state"),
  portOwner: () => invoke<RouterPortBlock | null>("load_router_port_owner"),
  endPortOwner: (pid: number) => invoke<void>("end_router_port_owner", { pid }),
  /** Moves the router and every client routed through it to `port`. */
  setPort: (port: number) => invoke<void>("set_router_port", { port }),
  revealApiKey: (id: string) => invoke<string>("reveal_newapi_provider_api_key", { id }),
  save: (provider: NewApiProviderInput) => invoke<NewApiStateChange>("save_newapi_provider", { provider }),
  delete: (id: string) => invoke<NewApiStateChange>("delete_newapi_provider", { id }),
  setEnabled: (id: string, enabled: boolean) => invoke<NewApiStateChange>("set_newapi_provider_enabled", { id, enabled }),
  setNetwork: (id: string, mode: "proxy" | "direct") =>
    invoke<NewApiStateChange>("set_newapi_provider_network", { id, mode }),
  test: async (id: string, model: string, onProgress?: (event: import("@/types/newapi").ProviderProbeEvent) => void) => {
    const { Channel } = await import("@tauri-apps/api/core");
    const onEvent = new Channel<import("@/types/newapi").ProviderProbeEvent>();
    onEvent.onmessage = event => onProgress?.(event);
    return invoke<NewApiProvider>("test_newapi_provider", { id, model, onEvent });
  },
  probeSearch: (id: string, model: string) =>
    invoke<import("@/types/newapi").SearchProbeReport>("probe_newapi_provider_search", { id, model }),
  saveBalanceScript: (id: string, expectedBaseUrl: string, script: string) =>
    invoke<NewApiProvider>("set_newapi_balance_script", { id, expectedBaseUrl, script }),
  setBalanceSharing: (id: string, expectedBaseUrl: string, shared: boolean) =>
    invoke<NewApiProvider>("set_newapi_balance_sharing", { id, expectedBaseUrl, shared }),
  setBalanceRefreshInterval: (id: string, expectedBaseUrl: string, intervalMinutes: number) =>
    invoke<NewApiProvider>("set_newapi_balance_refresh_interval", { id, expectedBaseUrl, intervalMinutes }),
  onBalanceUpdated: async (callback: () => void): Promise<() => void> => {
    const { listen } = await import("@tauri-apps/api/event");
    return listen("provider-balances-updated", callback);
  },
  fetchModels: (providerId: string | null, baseUrl: string, apiKey: string, protocol: ModelProtocol) =>
    invoke<NewApiModel[]>("fetch_newapi_models", { providerId, baseUrl, apiKey, protocol }),
  previewModelResolutions: (draft: import("@/types/newapi").ProviderModelResolutionDraft) =>
    invoke<import("@/types/newapi").ProviderModelResolutions>("preview_newapi_model_resolutions", { draft }),
  queryBalance: async (id: string): Promise<NewApiProvider> => {
    try {
      return await invoke<NewApiProvider>("query_newapi_provider_balance", { id });
    } catch (error) {
      // Retry transport failures once; auth, malformed data and unsupported sites are final.
      if (!TRANSPORT_ERRORS.has(errorMessage(error))) throw error;
      return invoke<NewApiProvider>("query_newapi_provider_balance", { id });
    }
  },
  saveBalanceCredentials: (id: string, expectedBaseUrl: string, userId: number | null, accessToken: string) =>
    invoke<NewApiProvider>("set_newapi_balance_credentials", { id, expectedBaseUrl, userId, accessToken }),
  import: (path: string) => invoke<NewApiImportResult>("import_newapi_providers", { path }),
  export: (path: string) => invoke<void>("export_newapi_providers", { path }),
};

const routingApi = {
  capabilities: () => invoke<import("@/types/newapi").ModelCapabilities>("load_model_capabilities"),
  previewCapabilityClear: (providerId: string, modelId: string, field: import("@/types/newapi").ClearCapabilityField) =>
    invoke<import("@/types/newapi").ClearCapabilityPreview>("preview_newapi_capability_clear", { providerId, modelId, field }),
  applyCapabilityClear: (preview: import("@/types/newapi").ClearCapabilityPreview) =>
    invoke<import("@/types/newapi").ClearCapabilityApplyResult>("apply_newapi_capability_clear", {
      providerId: preview.before.providerId, modelId: preview.before.upstreamModel,
      field: preview.field, configRevision: preview.configRevision,
      catalogRevision: preview.catalogRevision, officialRevision: preview.officialRevision,
    }),
  diagnostics: () => invoke<import("@/types/newapi").RouteDiagnostic[]>("load_route_diagnostics"),
  clearDiagnostics: () => invoke<number>("clear_route_diagnostics"),
  catalogStatus: () => invoke<import("@/types/newapi").ModelsDevCatalogStatus>("load_models_dev_status"),
  refreshCatalog: () =>
    invoke<import("@/types/newapi").ModelsDevCatalogStatus>("refresh_models_dev_catalog"),
  setWebSearchProvider: (providerId: string | null, modelId: string | null = null) =>
    invoke<NewApiStateChange>("set_router_web_search_provider", { providerId, modelId }),
  setCompression: (policy: import("@/types/newapi").CompressionPolicy) =>
    invoke<NewApiStateChange>("set_newapi_compression", { policy }),
  setModelPrice: (
    providerId: string,
    modelId: string,
    price: import("@/types/newapi").ModelPriceOverrides | null,
  ) => invoke<NewApiStateChange>("set_newapi_model_price", { providerId, modelId, price }),
  setEnabled: (enabled: boolean) => invoke<NewApiStateChange>("set_newapi_smart_routing", { enabled }),
  setAccessMode: (mode: CodexAccessMode) => invoke<NewApiStateChange>("set_newapi_access_mode", { mode }),
  subagents: () => invoke<import("@/types/newapi").CodexSubagentView>("load_codex_subagents"),
  saveSubagents: (settings: import("@/types/newapi").CodexSubagentSettings | null) =>
    invoke<NewApiStateChange>("save_codex_subagents", { settings }),
  setAccountless: (enabled: boolean) => invoke<NewApiStateChange>("set_newapi_accountless", { enabled }),
};

const aggregationApi = {
  state: () => invoke<import("@/types/aggregation").AggregationState>("load_aggregation_state"),
  live: () => invoke<import("@/types/aggregation").AggregateLive[]>("load_aggregation_live"),
  save: (model: import("@/types/aggregation").AggregateModel) => invoke<import("@/types/aggregation").AggregationState>("save_aggregate_model", { model }),
  delete: (id: string) => invoke<import("@/types/aggregation").AggregationState>("delete_aggregate_model", { id }),
  selectCodex: (aggregateId: string | null) => invoke<NewApiStateChange>("select_codex_aggregate", { aggregateId }),
  setCodexSources: (sources: ModelSources) => invoke<NewApiStateChange>("set_codex_sources", { sources }),
};

const cursorApi = {
  status: () => invoke<CursorStatus>("load_cursor_status"),
  setIde: (enabled: boolean) => invoke<CursorStatus>("set_cursor_ide", { enabled }),
  setCli: (enabled: boolean) => invoke<CursorStatus>("set_cursor_cli", { enabled }),
  setSources: (sources: ModelSources) => invoke<CursorStatus>("set_cursor_sources", { sources }),
  setTabModel: (model: string | null) => invoke<CursorStatus>("set_cursor_tab_model", { model }),
  setCommitModel: (model: string | null, locale: CursorCommitLocale) =>
    invoke<CursorStatus>("set_cursor_commit_model", { model, locale }),
  trustCertificate: () => invoke<CursorStatus>("trust_cursor_certificate"),
  distrustCertificate: () => invoke<CursorStatus>("distrust_cursor_certificate"),
  restartIde: () => invoke<void>("restart_cursor_ide"),
  openTerminal: () => invoke<void>("open_cursor_terminal"),
};

const gatewayApi = {
  state: () => invoke<GatewayState>("load_gateway_state"),
  createKey: (name: string) => invoke<GatewayState>("create_gateway_key", { name }),
  renameKey: (id: string, name: string) => invoke<GatewayState>("rename_gateway_key", { id, name }),
  regenerateKey: (id: string) => invoke<GatewayState>("regenerate_gateway_key", { id }),
  deleteKey: (id: string) => invoke<GatewayState>("delete_gateway_key", { id }),
  revealKey: (id: string) => invoke<string>("reveal_gateway_key", { id }),
  setKeepRunning: (enabled: boolean) => invoke<GatewayState>("set_gateway_keep_running", { enabled }),
  setAggregatePrefix: (prefix: string) => invoke<GatewayState>("set_gateway_aggregate_prefix", { prefix }),
  setSources: (sources: ModelSources) => invoke<GatewayState>("set_gateway_sources", { sources }),
  exportConnection: (request: { ingressProtocol: ModelProtocol; selectedModelId: string | null; consumerProfile: GatewayProfile;
    keyId: string; revealCredential: boolean }) =>
    invoke<import("@/types/aggregation").ConnectionExportResult>("export_gateway_connection", request),
};

export interface SavedImagesPayload {
  directory: string;
  files: string[];
}

/** How a gallery image was made, from the record saved beside it. */
export interface GalleryMeta {
  prompt: string;
  /** The prompt as the image API rewrote it, when it did. */
  revisedPrompt?: string | null;
  model: string;
  size: string;
  quality: string;
}

/** What a generation saves with its images; revisedPrompts follows the image order. */
export interface GenerationMeta {
  prompt: string;
  model: string;
  size: string;
  quality: string;
  revisedPrompts: string[];
}

export interface GalleryItem {
  name: string;
  path: string;
  size: number;
  modifiedAt: number;
  /** Absent for images saved before records were kept. */
  meta?: GalleryMeta | null;
  /** Pixel size from the file header; absent when it could not be read. */
  width?: number | null;
  height?: number | null;
}

export interface GalleryListPayload {
  directory: string;
  items: GalleryItem[];
  hasMore: boolean;
}

export interface PromptTemplate {
  id: string;
  title: string;
  note: string;
  prompt: string;
  pinned: boolean;
}

/** Array order is display order; pinned templates lead their group. */
export interface PromptGroup {
  id: string;
  name: string;
  templates: PromptTemplate[];
}

export interface PromptLibrary {
  groups: PromptGroup[];
}

/** The 画谱's two books: whole prompts, and the materials (outfits, poses, angles) polishing draws on. */
export type PromptLibraryKind = "prompts" | "materials";

export interface PromptAssistModel {
  /** The gateway id the router resolves, `<short name>/<model>` or an aggregate. */
  id: string;
  label: string;
  sourceName: string;
  kind: "relay" | "account" | "aggregate";
}

export interface PromptAssistSettings {
  model: string;
  /** "" means the built-in instruction. */
  instruction: string;
  /** The user unticked sending the image-to-image references along. */
  skipReference: boolean;
  /** What the user ticked to go along to polishing: whole material categories, or single materials in one. */
  materials: string[];
}

/** A reference image as the polishing model sees it, named when it came from the image materials. */
export interface AssistReference {
  data: string;
  name?: string;
  note?: string;
}

export interface ImageMaterial {
  id: string;
  name: string;
  note: string;
  /** The picture's file in the materials folder; the backend's to set. */
  file: string;
}

export interface ImageMaterialGroup {
  id: string;
  name: string;
  items: ImageMaterial[];
}

export interface ImageMaterialLibrary {
  groups: ImageMaterialGroup[];
  /** Where the pictures are kept. */
  directory: string;
}

/** What importing a folder of pictures added and left out. */
export interface ImageMaterialFolderImport {
  library: ImageMaterialLibrary;
  added: number;
  /** Groups made for subfolders without a same-named group. */
  groupsCreated: number;
  /** Pictures whose name their group already has. */
  duplicates: number;
  /** Unreadable, too large, not a picture, or past the limits. */
  skipped: number;
}

export interface PromptAssistState {
  settings: PromptAssistSettings;
  defaultInstruction: string;
  models: PromptAssistModel[];
}

export interface PromptImportResult {
  library: PromptLibrary;
  groups: number;
  templates: number;
  skipped: number;
}

const imageApi = {
  generate: (request: ImageGenerationRequest, jobId?: string) =>
    invoke<ImageGenerationResponse>("generate_images", { request, jobId }),
  cancelGeneration: (jobId: string) => invoke<boolean>("cancel_image_generation", { jobId }),
  keyStatus: (baseUrl: string) => invoke<boolean>("image_key_status", { baseUrl }),
  saveKey: (baseUrl: string, apiKey: string) => invoke<void>("save_image_key", { baseUrl, apiKey }),
  keySites: () => invoke<string[]>("list_image_key_sites"),
  deleteKey: (baseUrl: string) => invoke<void>("delete_image_key", { baseUrl }),
  saveFile: (path: string, dataUrl: string) => invoke<void>("save_image_file", { path, dataUrl }),
  saveToGallery: (dataUrls: string[], meta?: GenerationMeta) =>
    invoke<SavedImagesPayload>("save_images_to_gallery", { dataUrls, meta: meta ?? null }),
  /** Refused with `image.errors.galleryShared` for the image materials' folder unless `allowShared`. */
  setGalleryDirectory: (directory: string, allowShared = false) =>
    invoke<string>("set_gallery_directory", { directory, allowShared }),
  listGallery: () => invoke<GalleryListPayload>("list_gallery_images"),
  loadGalleryImage: (path: string) => invoke<string>("load_gallery_image", { path }),
  /** A downscaled copy no wider or taller than `edge` (640 when omitted). */
  loadGalleryThumbnail: (path: string, edge?: number) => invoke<string>("load_gallery_thumbnail", { path, edge }),
  deleteGalleryImage: (path: string) => invoke<void>("delete_gallery_image", { path }),
  loadPromptLibrary: (kind: PromptLibraryKind = "prompts") =>
    invoke<PromptLibrary>("load_image_prompt_library", { kind }),
  savePromptLibrary: (library: PromptLibrary, kind: PromptLibraryKind = "prompts") =>
    invoke<PromptLibrary>("save_image_prompt_library", { library, kind }),
  importPromptLibrary: (path: string, kind: PromptLibraryKind = "prompts") =>
    invoke<PromptImportResult>("import_image_prompt_library", { path, kind }),
  exportPromptLibrary: (path: string, kind: PromptLibraryKind = "prompts") =>
    invoke<void>("export_image_prompt_library", { path, kind }),
  /** Merge what AgentHarbor ships for the book into it, skipping what is already there. */
  addPromptPresets: (kind: PromptLibraryKind) =>
    invoke<PromptImportResult>("add_image_prompt_presets", { kind }),
  loadPromptAssist: () => invoke<PromptAssistState>("load_prompt_assist"),
  savePromptAssistSettings: (settings: PromptAssistSettings) =>
    invoke<PromptAssistSettings>("save_prompt_assist_settings", { settings }),
  /** `materials` are the ticked category and material ids; `references` are the images the model sees, in order. */
  optimizePrompt: (model: string, prompt: string, request: string, materials: string[], references: AssistReference[]) =>
    invoke<string>("optimize_image_prompt", { model, prompt, request, materials, references }),
  loadImageMaterials: () => invoke<ImageMaterialLibrary>("load_image_materials"),
  /** Names, notes, order and groups; pictures left out are deleted. */
  saveImageMaterials: (library: ImageMaterialLibrary) =>
    invoke<ImageMaterialLibrary>("save_image_materials", { library }),
  addImageMaterials: (groupId: string, images: { name: string; dataUrl: string }[]) =>
    invoke<ImageMaterialLibrary>("add_image_materials", { groupId, images }),
  /** Top-level pictures go into `groupId`, each subfolder's into the group of its name. */
  importImageMaterialsFolder: (groupId: string, directory: string) =>
    invoke<ImageMaterialFolderImport>("import_image_materials_folder", { groupId, directory }),
  /**
   * Keep the materials in another folder; they move there unless it already holds a library.
   * Refused with `image.errors.imageMaterialsShared` for the gallery's folder unless `allowShared`.
   */
  setImageMaterialsDirectory: (directory: string, allowShared = false) =>
    invoke<ImageMaterialLibrary>("set_image_materials_directory", { directory, allowShared }),
  /** The original picture, or a copy no larger than `edge` for the grid. */
  loadImageMaterial: (id: string, edge?: number) =>
    invoke<string>("load_image_material", { id, edge: edge ?? null }),
};

const targetsApi = {
  restart: (targetId: TargetId) => invoke<void>("restart_target", { targetId }),
  launchPlan: (targetId: TargetId, harnessProfile?: string | null) =>
    invoke<ClientLaunch>("load_client_launch", { targetId, harnessProfile: harnessProfile ?? null }),
  launch: (targetId: TargetId, harnessProfile?: string | null, folder?: string | null) =>
    invoke<void>("launch_client", { targetId, harnessProfile: harnessProfile ?? null, folder: folder ?? null }),
  configs: () => invoke<ClientStatus[]>("list_client_configs"),
  files: () => invoke<ClientFiles[]>("list_client_files"),
  previewConfig: (request: ClientConfigRequest, replaceConflicts = false) => invoke<ClientConfigPreview>("preview_client_config", { request, replaceConflicts }),
  harnessReasoning: (request: ClientConfigRequest) => invoke<HarnessReasoning>("harness_reasoning_levels", { request }),
  applyConfig: (request: ClientConfigRequest, revision: string, replaceConflicts = false) => invoke<ClientConfigApplied>("apply_client_config", { request, revision, replaceConflicts }),
  restoreConfig: (targetId: TargetId, replaceConflicts = false) => invoke<ClientConfigApplied>("restore_client_config", { targetId, replaceConflicts }),
  previewClaudeOfficial: () => invoke<ClaudeOfficialPreview>("preview_claude_code_official_config"),
  switchClaudeOfficial: (revision: string) => invoke<ClientConfigApplied>("switch_claude_code_official_config", { revision }),
  releaseConfig: (targetId: TargetId) => invoke<void>("release_client_config", { targetId }),
  discardResume: (targetId: TargetId) => invoke<void>("discard_client_resume", { targetId }),
  reapplyConfig: (targetId: TargetId, rebaseline: boolean) =>
    invoke<ClientConfigApplied>("reapply_client_config", { targetId, rebaseline }),
};

/** Remote hosts over SSH and the Codex, Claude Code, OpenCode and Pi configured on them, direct or through the router. */
const remoteApi = {
  hosts: () => invoke<RemoteHost[]>("list_remote_hosts"),
  sshAliases: () => invoke<string[]>("ssh_config_aliases"),
  save: (input: RemoteHostInput) => invoke<RemoteHost>("save_remote_host", { input }),
  remove: (id: string) => invoke<void>("delete_remote_host", { id }),
  /** `trust` is the host key fingerprint the user confirmed. */
  test: (id: string, trust?: string | null) => invoke<RemoteConnectionTest>("test_remote_host", { id, trust: trust ?? null }),
  clients: (id: string) => invoke<RemoteClients>("remote_client_status", { id }),
  /** The router's Codex menu for a routed remote Codex. */
  routerModels: () => invoke<RouterModel[]>("remote_codex_router_models"),
  /** One small request through `client` on the host, as it is configured. */
  probe: (id: string, client: RemoteClientId) => invoke<RemoteProbe>("probe_remote_client", { id, client }),
  /** Web search on a host: an MCP server backed by a relay's own search service. */
  searchProviders: () => invoke<SearchProvider[]>("remote_search_providers"),
  deploySearch: (id: string, request: WebSearchRequest) => invoke<void>("deploy_remote_search", { id, request }),
  removeSearch: (id: string) => invoke<void>("remove_remote_search", { id }),
  testSearch: (id: string, query: string) => invoke<SearchTest>("test_remote_search", { id, query }),
  previewCodex: (id: string, request: RemoteCodexRequest, replaceConflicts = false) =>
    invoke<RemoteCodexPreview>("preview_remote_codex", { id, request, replaceConflicts }),
  applyCodex: (id: string, request: RemoteCodexRequest, revision: string, replaceConflicts = false) =>
    invoke<{ path: string }>("apply_remote_codex", { id, request, revision, replaceConflicts }),
  restoreCodex: (id: string, replaceConflicts = false) => invoke<{ path: string }>("restore_remote_codex", { id, replaceConflicts }),
  releaseCodex: (id: string) => invoke<void>("release_remote_codex", { id }),
  /** Claude Code, OpenCode and Pi, through the shared configuration engine; the request names the client. */
  previewClient: (id: string, request: ClientConfigRequest, replaceConflicts = false) =>
    invoke<ClientConfigPreview>("preview_remote_client", { id, request, replaceConflicts }),
  applyClient: (id: string, request: ClientConfigRequest, revision: string, replaceConflicts = false) =>
    invoke<ClientConfigApplied>("apply_remote_client", { id, request, revision, replaceConflicts }),
  restoreClient: (id: string, target: RemoteManagedClient, replaceConflicts = false) =>
    invoke<ClientConfigApplied>("restore_remote_client", { id, target, replaceConflicts }),
  releaseClient: (id: string, target: RemoteManagedClient) => invoke<void>("release_remote_client", { id, target }),
};

const conversationsApi = {
  details: (targetId: TargetId, key: string, threadId: string) =>
    invoke<CoreEnvelope<import("@/types/threads").ThreadDetails>>("get_conversation_details", { targetId, key, threadId }),
  messages: (targetId: TargetId, key: string, threadId: string, snapshotBytes: number, offset: number, snapshotId?: string) =>
    invoke<CoreEnvelope<import("@/types/threads").ThreadMessagePage>>("get_conversation_messages", { targetId, key, threadId, snapshotBytes, offset, snapshotId }),
  list: (targetId: TargetId) =>
    invoke<CoreEnvelope<import("@/types/threads").ThreadListPayload>>("list_conversations", { targetId }),
  export: (targetId: TargetId, keys: string[], targetDir: string, format: "markdown" | "jsonl") =>
    invoke<CoreEnvelope<import("@/types/threads").ThreadExportPayload>>("export_conversations", {
      targetId,
      keys,
      targetDir,
      format,
      }),
  delete: (targetId: TargetId, keys: string[]) =>
    invoke<CoreEnvelope<import("@/types/threads").ThreadDeleteResult>>("delete_conversations", {
      targetId,
      keys,
    }),
  cancelPendingDeletions: (targetId: TargetId) =>
    invoke<CoreEnvelope<number>>("cancel_pending_conversation_deletions", { targetId }),
  previewRecovery: (threadId: string) =>
    invoke<CoreEnvelope<import("@/types/threads").ThreadRecoveryPreview>>(
      "preview_codex_thread_recovery",
      { threadId },
    ),
  applyRecovery: (threadId: string, expectedRevision: string) =>
    invoke<CoreEnvelope<import("@/types/threads").ThreadRecoveryResult>>(
      "apply_codex_thread_recovery",
      { threadId, expectedRevision },
    ),
  adoptRouter: (threadId: string, expectedRevision: string) =>
    invoke<CoreEnvelope<import("@/types/threads").ThreadRecoveryResult>>(
      "adopt_codex_thread_router",
      { threadId, expectedRevision },
    ),
  };

const usageApi = {
  overview: (range: UsageRange) => invoke<UsagePayload>("get_token_usage", { range }),
};

const accountsApi = {
  list: () => invoke<CodexAccountListPayload>("list_codex_accounts"),
  refresh: () => invoke<CodexAccountListPayload>("refresh_codex_accounts"),
  login: (attemptId: string) => invoke<CodexAccountListPayload>("login_codex_account", { attemptId }),
  cancelLogin: (attemptId: string) => invoke<boolean>("cancel_codex_account_login", { attemptId }),
  switch: (accountKey: string) =>
    invoke<CodexAccountListPayload>("switch_codex_account", { accountKey }),
  delete: (accountKey: string) =>
    invoke<CodexAccountListPayload>("delete_codex_account", { accountKey }),
};

const accountSourcesApi = {
  list: () => invoke<AccountSourceListPayload>("list_account_sources"),
  signIn: (kind: AccountSourceKind, attemptId: string, method?: string, input?: string) =>
    invoke<AccountSourceListPayload>("sign_in_account_source", { kind, attemptId, method: method ?? null, input: input ?? null }),
  cancelSignIn: (attemptId: string) => invoke<boolean>("cancel_account_source_sign_in", { attemptId }),
  activate: (accountId: string) => invoke<AccountSourceListPayload>("activate_account_source", { accountId }),
  remove: (accountId: string) => invoke<AccountSourceListPayload>("remove_account_source", { accountId }),
  refreshQuota: (accountId: string) => invoke<AccountSourceListPayload>("refresh_account_source_quota", { accountId }),
  refreshModels: (kind: AccountSourceKind) => invoke<AccountSourceListPayload>("refresh_account_source_models", { kind }),
  setExposed: (kind: AccountSourceKind, exposed: boolean) =>
    invoke<AccountSourceListPayload>("set_account_source_exposed", { kind, exposed }),
  setHiddenModels: (kind: AccountSourceKind, hidden: string[]) =>
    invoke<AccountSourceListPayload>("set_account_source_hidden_models", { kind, hidden }),
  setProject: (accountId: string, project: string) =>
    invoke<AccountSourceListPayload>("set_account_source_project", { accountId, project }),
  /** Turn a source's daily auto check-in on or off. */
  setCheckin: (kind: AccountSourceKind, on: boolean) =>
    invoke<AccountSourceListPayload>("set_account_source_checkin", { kind, on }),
  /** Leave an account out of its source's check-in, or bring it back. */
  setCheckinOff: (accountId: string, off: boolean) =>
    invoke<AccountSourceListPayload>("set_account_source_checkin_off", { accountId, off }),
  /** Check a source's accounts in for today now. */
  checkIn: (kind: AccountSourceKind) => invoke<AccountSourceListPayload>("check_in_account_source", { kind }),
  /** A sign-in's page and device code, as soon as the vendor gives them. */
  onSignInPrompt: async (callback: (prompt: import("@/types/account-sources").AccountSourceSignInPrompt) => void): Promise<() => void> => {
    const { listen } = await import("@tauri-apps/api/event");
    return listen<import("@/types/account-sources").AccountSourceSignInPrompt>("account-source-sign-in-prompt", event => callback(event.payload));
  },
};

export const api = {
  aggregation: aggregationApi,
  providers: providersApi,
  routing: routingApi,
  claudeDesktop: claudeDesktopApi,
  image: imageApi,
  targets: targetsApi,
  remote: remoteApi,
  conversations: conversationsApi,
  accounts: accountsApi,
  accountSources: accountSourcesApi,
  gateway: gatewayApi,
  cursor: cursorApi,
  usage: usageApi,

  loadSnapshot: (localOnly = false) =>
    invoke<CoreEnvelope<CoreSnapshotPayload>>("load_snapshot", { localOnly }),

  clean: () =>
    invoke<CoreEnvelope<CleanPayload>>("clean"),

  rebuildRegistry: () =>
    invoke<CoreEnvelope<RebuildRegistryPayload>>("rebuild_registry"),

  setAutoSwitch: (enabled: boolean) =>
    invoke<CoreEnvelope<AutoSwitchConfigPayload>>("set_auto_switch", { enabled }),

  configureAutoSwitch: (threshold5hPercent?: number, thresholdWeeklyPercent?: number) =>
    invoke<CoreEnvelope<AutoSwitchConfigPayload>>("configure_auto_switch", {
      threshold5hPercent,
      thresholdWeeklyPercent,
    }),

  setApiProxyConfig: (mode: ApiProxyMode, url?: string) =>
    invoke<CoreEnvelope<ApiModePayload>>("set_api_proxy_config", { mode, url }),

  getUsageRefreshInterval: () =>
    invoke<string>("get_usage_refresh_interval"),

  setUsageRefreshInterval: (interval: string) =>
    invoke<string>("set_usage_refresh_interval", { interval }),

  testApiProxyConfig: (mode: ApiProxyMode, url?: string) =>
    invoke<CoreEnvelope<ApiProxyTestPayload>>("test_api_proxy_config", { mode, url }),

  detectApiProxyConfig: () =>
    invoke<CoreEnvelope<ApiProxyDetectPayload>>("detect_api_proxy_config"),

  terminalProxy: {
    load: () => invoke<TerminalProxyStatus>("load_terminal_proxy_config"),
    set: (enabled: boolean, url: string, noProxy: string) =>
      invoke<TerminalProxyStatus>("set_terminal_proxy_config", { enabled, url, noProxy }),
    test: (url: string) => invoke<TerminalProxyProbe[]>("test_terminal_proxy_config", { url }),
    openTerminal: () => invoke<void>("open_proxy_terminal"),
  },

  autostart: {
    status: () => invoke<AutostartStatus>("get_autostart_status"),
    set: (enabled: boolean) => invoke<AutostartStatus>("set_autostart", { enabled }),
  },

  memory: {
    status: () => invoke<MemoryStatus>("get_memory_status"),
    areas: () => invoke<MemoryArea[]>("get_memory_areas"),
    setAreas: (areas: MemoryArea[]) => invoke<MemoryArea[]>("set_memory_areas", { areas }),
    optimize: (areas: MemoryArea[]) => invoke<MemoryOptimizeOutcome>("optimize_memory", { areas }),
    processes: () => invoke<ProcessUsage>("get_process_usage"),
    /** Runs the tray started; the page shows their outcome too. */
    onOptimized: async (callback: (outcome: MemoryOptimizeOutcome) => void): Promise<() => void> => {
      const { listen } = await import("@tauri-apps/api/event");
      return listen<MemoryOptimizeOutcome>("memory-optimized", event => callback(event.payload));
    },
  },

  checkUpdateInstallability: () =>
    invoke<UpdateInstallabilityPayload>("check_update_installability"),

  diagnose: () =>
    invoke<CoreEnvelope<DiagnosePayload>>("diagnose"),

  /** The MCP library and each agent's state; seeded from the agents the first time. */
  loadMcpLibrary: () => invoke<McpLibraryView>("load_mcp_library"),
  importMcpServers: () => invoke<McpLibraryView>("import_mcp_servers"),
  /** Add a server (`original` null) or change one; it is written to the agents it is on. */
  saveMcpServer: (original: string | null, server: McpServerEntry) =>
    invoke<McpLibraryView>("save_mcp_server", { original, server }),
  /** Turn servers on or off for one agent, or for every agent when `app` is null. */
  setMcpServers: (names: string[], app: McpApp | null, on: boolean) =>
    invoke<McpLibraryView>("set_mcp_servers", { names, app, on }),
  removeMcpServer: (name: string) => invoke<McpLibraryView>("remove_mcp_server", { name }),
  resyncMcpServers: () => invoke<McpLibraryView>("resync_mcp_servers"),
  parseMcpPaste: (text: string) => invoke<PastedMcpServer[]>("parse_mcp_paste", { text }),

  /** A folder the user picks; null when the dialog is dismissed. */
  pickFolder: async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const path = await open({ directory: true, multiple: false });
    return typeof path === "string" ? path : null;
  },

  /** The Skills library, each agent's switch, and the skills not yet in it. */
  loadSkillLibrary: () => invoke<SkillLibraryView>("load_skill_library"),
  /** Turn skills on or off for one agent, or for every installed agent when `app` is null. */
  setSkills: (names: string[], app: SkillApp | null, on: boolean) =>
    invoke<SkillLibraryView>("set_skills", { names, app, on }),
  addSkill: (path: string, apps: SkillApp[]) => invoke<SkillLibraryView>("add_skill", { path, apps }),
  importSkills: (items: SkillImport[]) => invoke<SkillLibraryView>("import_skills", { items }),
  uninstallSkill: (name: string) => invoke<SkillLibraryView>("uninstall_skill", { name }),
  restoreSkill: (id: string) => invoke<SkillLibraryView>("restore_skill", { id }),
  deleteSkillBackup: (id: string) => invoke<SkillLibraryView>("delete_skill_backup", { id }),

  loadCustomInstructionState: (targetId: "codex" | "claudeCode" = "codex") =>
    invoke<CoreEnvelope<CustomInstructionStatePayload>>("load_custom_instruction_state", { targetId }),

  previewCustomInstructionApply: (content: string, targetId: "codex" | "claudeCode" = "codex") =>
    invoke<CoreEnvelope<CustomInstructionPreviewPayload>>("preview_custom_instruction_apply", {
      content, targetId,
    }),

  applyCustomInstruction: (params: { content: string; templateCode?: string; templateTitle?: string; source?: string; expectedContent?: string }, targetId: "codex" | "claudeCode" = "codex") =>
    invoke<CoreEnvelope<CustomInstructionStatePayload>>("apply_custom_instruction", { ...params, targetId }),

  clearCustomInstructionBlock: (targetId: "codex" | "claudeCode" = "codex") =>
    invoke<CoreEnvelope<CustomInstructionStatePayload>>("clear_custom_instruction_block", { targetId }),

  rollbackCustomInstruction: (historyId: string, targetId: "codex" | "claudeCode" = "codex") =>
    invoke<CoreEnvelope<CustomInstructionStatePayload>>("rollback_custom_instruction", { historyId, targetId }),

  isUpdaterConfigured: () => invoke<boolean>("is_updater_configured"),
  /** The proxy update checks and downloads use: the app proxy or the system's. */
  updaterProxy: () => invoke<string | null>("updater_proxy"),

  /** The models the Codex desktop app's menu leaves out (it shows 100). */
  codexMenuOverflow: () => invoke<{ total: number; limit: number; cut: string[] }>("load_codex_menu_overflow"),

  /** Text the backend shows by itself (notifications) follows the interface language. */
  setUiLanguage: (language: string) => invoke<void>("set_ui_language", { language }),

  openPath: (path: string) =>
    invoke<void>("open_path", { path }),

  getSystemInfo: () =>
    invoke<{ os: string; osVersion: string; arch: string; hostname: string }>("get_system_info"),
};
