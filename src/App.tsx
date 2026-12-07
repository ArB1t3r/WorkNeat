import { useEffect, useMemo, useRef, useState } from "react";
import { Button, toast } from "@heroui/react";
import { MonitorOff } from "lucide-react";
import type {
  AppConfig,
  AppRule,
  AppSource,
  RelativeFrame,
  RuntimeSnapshot,
  ThemeMode,
  WorkspaceProfile,
} from "./types/layout";
import { DisplayCanvas } from "./components/DisplayCanvas";
import { Inspector } from "./components/Inspector";
import { MoveWarningDialog } from "./components/MoveWarningDialog";
import { PermissionGate } from "./components/PermissionGate";
import { SettingsSheet } from "./components/SettingsSheet";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import {
  applyWorkspaceProfile,
  exportConfigToFile,
  getRuntimeSnapshot,
  importConfigFromFile,
  isLaunchAtLoginEnabled,
  loadAppConfig,
  listWindowSources,
  minimizeMainWindow,
  openAccessibilitySettings,
  registerProfileShortcuts,
  revealCurrentAppInFinder,
  requestAccessibilityPermission,
  saveAppConfig,
  setPermissionOverlay,
  setLaunchAtLogin as setLaunchAtLoginItem,
  watchWindowFocus,
} from "./lib/tauri";
import {
  createAppConfig,
  loadLocalConfig,
  saveLocalConfig,
} from "./lib/storage";
import {
  applyThemeMode,
  loadThemeMode,
  watchSystemAppearance,
} from "./lib/theme";
import { checkForUpdate } from "./lib/updater";
import { mockRuntime } from "./lib/mockData";
import {
  ensureUniqueProfileHotkeys,
  isHotkeyAvailable,
  nextAvailableHotkey,
  normalizeHotkeyBinding,
} from "./lib/hotkeys";
import type { AppIconId } from "./types/layout";
import type { DisplayDescriptor } from "./types/layout";

const APP_VERSION = "0.2.0";

function makeId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function configFingerprint(profiles: WorkspaceProfile[]) {
  // Track only the meaningful layout (apps, windows, names, hotkeys) for the
  // unsaved-changes indicator. App preferences persist immediately, and captured
  // display geometry / timestamps are incidental — neither may mark it dirty.
  return JSON.stringify(
    profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      hotkey: profile.hotkey,
      hotkeyBinding: profile.hotkeyBinding,
      displaySetSignature: profile.displaySetSignature,
      appRules: profile.appRules,
    })),
  );
}

function uniqueLayoutName(profiles: WorkspaceProfile[]) {
  const names = new Set(profiles.map(profile => profile.name));
  let index = 1;
  while (names.has(`Layout ${index}`)) index++;
  return `Layout ${index}`;
}

function createProfile(
  runtime: RuntimeSnapshot,
  profiles: WorkspaceProfile[],
  sources: AppSource[],
): WorkspaceProfile {
  const hotkey = nextAvailableHotkey(profiles);

  return {
    id: makeId("profile"),
    name: uniqueLayoutName(profiles),
    hotkey: hotkey.hotkey,
    hotkeyBinding: hotkey.hotkeyBinding,
    displaySetSignature: runtime.displaySetSignature,
    // Snapshot whatever monitors are connected now so this layout owns — and stays
    // editable against — its own display arrangement.
    displays: cloneDisplays(runtime.displays),
    updatedAt: new Date().toISOString(),
    appRules: sources.flatMap((source): AppRule[] => {
      const id = makeId("app");
      const placements = source.windows
        .filter(win => runtime.displays.some(d => d.identity.id === win.displayId))
        .map((win, orderIndex) => ({
          id: makeId("window"), appRuleId: id, orderIndex,
          title: win.title, displayId: win.displayId, relativeFrame: win.relativeFrame,
        }));
      return placements.length ? [{
        id, appName: source.appName, bundleIdentifier: source.bundleIdentifier,
        launchBehavior: "skip", windowOrderPolicy: "front-to-back",
        stackPolicy: { mode: "none", offsetPercent: 0 }, placements,
      }] : [];
    }),
  };
}

function updatePlacementFrame(
  profile: WorkspaceProfile,
  placementId: string,
  frame: RelativeFrame,
  displayId?: string,
): WorkspaceProfile {
  return {
    ...profile,
    updatedAt: new Date().toISOString(),
    appRules: profile.appRules.map((rule) => ({
      ...rule,
      placements: rule.placements.map((placement) =>
        placement.id === placementId
          ? { ...placement, displayId: displayId ?? placement.displayId, relativeFrame: frame }
          : placement,
      ),
    })),
  };
}

function updateRule(
  profile: WorkspaceProfile,
  nextRule: AppRule,
): WorkspaceProfile {
  return {
    ...profile,
    updatedAt: new Date().toISOString(),
    appRules: profile.appRules.map((rule) =>
      rule.id === nextRule.id ? nextRule : rule,
    ),
  };
}

function appRuleKey(value: string) {
  return value.trim().toLowerCase();
}

function sourceMatchesRule(source: AppSource, rule: AppRule) {
  return (
    appRuleKey(source.bundleIdentifier) === appRuleKey(rule.bundleIdentifier) ||
    appRuleKey(source.appName) === appRuleKey(rule.appName)
  );
}

function reorderAppRule(
  profile: WorkspaceProfile,
  draggedRuleId: string,
  targetRuleId: string,
  position: "before" | "after",
): WorkspaceProfile {
  if (draggedRuleId === targetRuleId) return profile;

  const draggedRule = profile.appRules.find(
    (rule) => rule.id === draggedRuleId,
  );
  if (!draggedRule) return profile;

  const remainingRules = profile.appRules.filter(
    (rule) => rule.id !== draggedRuleId,
  );
  const targetIndex = remainingRules.findIndex(
    (rule) => rule.id === targetRuleId,
  );
  if (targetIndex === -1) return profile;

  const insertIndex = position === "after" ? targetIndex + 1 : targetIndex;
  const appRules = [...remainingRules];
  appRules.splice(insertIndex, 0, draggedRule);

  return {
    ...profile,
    updatedAt: new Date().toISOString(),
    appRules,
  };
}

function applyStack(rule: AppRule): AppRule {
  if (rule.stackPolicy.mode === "none" || rule.placements.length < 2) {
    return rule;
  }

  const [base, ...rest] = rule.placements;
  const offset = rule.stackPolicy.offsetPercent / 100;

  return {
    ...rule,
    placements: [
      base,
      ...rest.map((placement, index) => {
        const multiplier = index + 1;
        const dx =
          rule.stackPolicy.mode === "horizontal" ||
          rule.stackPolicy.mode === "diagonal"
            ? base.relativeFrame.width * offset * multiplier
            : 0;
        const dy =
          rule.stackPolicy.mode === "vertical" ||
          rule.stackPolicy.mode === "diagonal"
            ? base.relativeFrame.height * offset * multiplier
            : 0;

        return {
          ...placement,
          displayId: base.displayId,
          relativeFrame: {
            ...base.relativeFrame,
            x: Math.min(
              base.relativeFrame.x + dx,
              1 - base.relativeFrame.width,
            ),
            y: Math.min(
              base.relativeFrame.y + dy,
              1 - base.relativeFrame.height,
            ),
          },
        };
      }),
    ],
  };
}

function mirrorTrackedApps(
  profile: WorkspaceProfile,
  sources: AppSource[],
  displaySetSignature: string,
  activeDisplayId?: string | null,
): {
  profile: WorkspaceProfile;
  mirroredApps: number;
  mirroredWindows: number;
} {
  let mirroredApps = 0;
  let mirroredWindows = 0;

  const mirroredRules = new Map<string, AppRule>();
  const visibleRuleIds: string[] = [];

  for (const source of sources) {
    const rule = profile.appRules.find(
      (item) =>
        !visibleRuleIds.includes(item.id) && sourceMatchesRule(source, item),
    );
    const sourceWindows = activeDisplayId
      ? source.windows.filter((window) => window.displayId === activeDisplayId)
      : source.windows;

    if (!rule || sourceWindows.length === 0) continue;

    mirroredApps += 1;
    mirroredWindows += sourceWindows.length;

    visibleRuleIds.push(rule.id);
    const existingDisplayPlacements = activeDisplayId
      ? rule.placements.filter(
          (placement) => placement.displayId === activeDisplayId,
        )
      : rule.placements;
    const retainedPlacements = activeDisplayId
      ? rule.placements.filter(
          (placement) => placement.displayId !== activeDisplayId,
        )
      : [];
    const mirroredPlacements = sourceWindows.map((window, index) => ({
      id: existingDisplayPlacements[index]?.id ?? makeId("window"),
      appRuleId: rule.id,
      displayId: window.displayId,
      orderIndex: retainedPlacements.length + index,
      title: window.title || `${rule.appName} Window ${index + 1}`,
      relativeFrame: window.relativeFrame,
    }));

    mirroredRules.set(rule.id, {
      ...rule,
      placements: [...retainedPlacements, ...mirroredPlacements].map(
        (placement, index) => ({
          ...placement,
          orderIndex: index,
        }),
      ),
    });
  }

  const visibleRules = visibleRuleIds
    .map((ruleId) => mirroredRules.get(ruleId))
    .filter((rule): rule is AppRule => Boolean(rule));
  const remainingRules = profile.appRules.filter(
    (rule) => !visibleRuleIds.includes(rule.id),
  );
  const appRules = [...visibleRules, ...remainingRules];

  return {
    mirroredApps,
    mirroredWindows,
    profile: {
      ...profile,
      displaySetSignature,
      updatedAt: new Date().toISOString(),
      appRules,
    },
  };
}

function cloneDisplays(displays: DisplayDescriptor[]): DisplayDescriptor[] {
  return displays.map((display) => ({
    identity: { ...display.identity },
    frame: { ...display.frame },
    nativeFrame: { ...display.nativeFrame },
    scaleFactor: display.scaleFactor,
  }));
}

function distinctPlacementDisplayIds(profile: WorkspaceProfile): string[] {
  const ids: string[] = [];
  for (const rule of profile.appRules) {
    for (const placement of rule.placements) {
      if (placement.displayId && !ids.includes(placement.displayId))
        ids.push(placement.displayId);
    }
  }
  return ids;
}

function displayNameFromId(displayId: string, index: number): string {
  const token = displayId.toLowerCase();
  if (
    token.includes("builtin") ||
    token.includes("built-in") ||
    token.includes("retina")
  ) {
    return "Built-in Display";
  }
  if (token.includes("left")) return "Display (Left)";
  if (token.includes("right")) return "Display (Right)";
  if (token.includes("top")) return "Display (Top)";
  if (token.includes("bottom")) return "Display (Bottom)";
  return `Display ${index + 1}`;
}

const PLACEHOLDER_DISPLAY = { width: 1512, height: 982 };

/**
 * Reconstructs a display arrangement for a legacy layout that predates per-profile
 * displays. When the referenced monitors are all connected their real geometry is
 * captured; otherwise an editable side-by-side placeholder set is built so the
 * layout can still be arranged while its monitors are unplugged.
 */
function synthesizeProfileDisplays(
  profile: WorkspaceProfile,
  runtime: RuntimeSnapshot,
): DisplayDescriptor[] {
  const ids = distinctPlacementDisplayIds(profile);
  if (ids.length === 0) return cloneDisplays(runtime.displays);

  const liveById = new Map(
    runtime.displays.map((display) => [display.identity.id, display]),
  );
  if (ids.every((id) => liveById.has(id))) {
    return ids.map((id) => cloneDisplays([liveById.get(id)!])[0]);
  }

  const { width, height } = PLACEHOLDER_DISPLAY;
  return ids.map((id, index) => {
    const live = liveById.get(id);
    return {
      identity: {
        id,
        name: live?.identity.name ?? displayNameFromId(id, index),
        vendorId: live?.identity.vendorId,
        productId: live?.identity.productId,
        isBuiltIn: live?.identity.isBuiltIn ?? index === 0,
      },
      frame: { x: index * width, y: 0, width, height },
      nativeFrame: {
        x: index * width * 2,
        y: 0,
        width: width * 2,
        height: height * 2,
      },
      scaleFactor: live?.scaleFactor ?? 2,
    };
  });
}

/**
 * Ensures a loaded profile carries its own display arrangement: seeds empty/legacy
 * profiles from a reconstructed set, and heals stored geometry for displays that
 * are connected right now. Offline displays keep their last-captured geometry so
 * the layout stays editable. Never rewrites placement display ids.
 */
function hydrateProfileDisplays(
  profile: WorkspaceProfile,
  runtime: RuntimeSnapshot,
): WorkspaceProfile {
  if (!profile.displays || profile.displays.length === 0) {
    return {
      ...profile,
      displays: synthesizeProfileDisplays(profile, runtime),
    };
  }

  const liveById = new Map(
    runtime.displays.map((display) => [display.identity.id, display]),
  );
  const displays = profile.displays.map((display) => {
    const live = liveById.get(display.identity.id);
    return live ? cloneDisplays([live])[0] : display;
  });

  return { ...profile, displays };
}

export default function App() {
  const initialConfig = useMemo(() => loadLocalConfig(), []);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [runtime, setRuntime] = useState<RuntimeSnapshot>(mockRuntime);
  const [profiles, setProfiles] = useState<WorkspaceProfile[]>(
    () => initialConfig.profiles,
  );
  const [appIconId, setAppIconId] = useState<AppIconId>(
    initialConfig.appIconId,
  );
  const [hideDockWhenMinimized, setHideDockWhenMinimized] = useState(
    initialConfig.hideDockWhenMinimized,
  );
  const [snapToGrid, setSnapToGrid] = useState(initialConfig.snapToGrid);
  const [theme, setTheme] = useState<ThemeMode>(() => loadThemeMode());
  const [launchAtLogin, setLaunchAtLogin] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [gridColumns, setGridColumns] = useState(initialConfig.gridColumns);
  const [gridRows, setGridRows] = useState(initialConfig.gridRows);
  const [suppressMoveWarnings, setSuppressMoveWarnings] = useState(
    initialConfig.suppressMoveWarnings,
  );
  const [icloudSync, setIcloudSync] = useState(initialConfig.icloudSync);
  const [moveWarningApps, setMoveWarningApps] = useState<string[] | null>(null);
  const [savedConfigFingerprint, setSavedConfigFingerprint] = useState(() =>
    configFingerprint(initialConfig.profiles),
  );
  const [shortcutFailures, setShortcutFailures] = useState<string[]>([]);
  const [activeProfileId, setActiveProfileId] = useState(
    initialConfig.profiles[0]?.id ?? "",
  );
  const [appSources, setAppSources] = useState<AppSource[]>([]);
  const [permissionFlowActive, setPermissionFlowActive] = useState(false);
  const notify = (message: string) => toast(message);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  // The last layout that was actually persisted, plus a guard so preference
  // writes never run before the on-disk/iCloud config has loaded.
  const savedProfilesRef = useRef(initialConfig.profiles);
  const configLoadedRef = useRef(false);
  const [selectedPlacementId, setSelectedPlacementId] = useState<string | null>(
    profiles[0]?.appRules[0]?.placements[0]?.id ?? null,
  );
  const [activeDisplayId, setActiveDisplayId] = useState(
    profiles[0]?.appRules[0]?.placements[0]?.displayId ??
      mockRuntime.displays[0]?.identity.id ??
      "",
  );

  const activeProfile = useMemo(
    () =>
      profiles.find((profile) => profile.id === activeProfileId) ?? profiles[0],
    [activeProfileId, profiles],
  );
  const currentConfigFingerprint = useMemo(
    () => configFingerprint(profiles),
    [profiles],
  );
  const hasUnsavedChanges = currentConfigFingerprint !== savedConfigFingerprint;
  // The editor renders the *layout's own* display arrangement (falling back to the
  // live set for a layout that has none yet), so a layout stays editable even when
  // its monitors are unplugged.
  const editorDisplays = useMemo(
    () =>
      activeProfile?.displays?.length && activeProfile.displaySetSignature !== runtime.displaySetSignature
        ? activeProfile.displays
        : runtime.displays,
    [activeProfile, runtime],
  );
  const connectedDisplayIds = useMemo(
    () => new Set(runtime.displays.map((display) => display.identity.id)),
    [runtime.displays],
  );
  const offlineDisplayCount = useMemo(
    () =>
      editorDisplays.filter(
        (display) => !connectedDisplayIds.has(display.identity.id),
      ).length,
    [editorDisplays, connectedDisplayIds],
  );
  const connectedNotInProfileCount = useMemo(
    () =>
      runtime.displays.filter(
        (display) =>
          !editorDisplays.some(
            (item) => item.identity.id === display.identity.id,
          ),
      ).length,
    [runtime.displays, editorDisplays],
  );
  const displaySetupMatchesConnected =
    offlineDisplayCount === 0 && connectedNotInProfileCount === 0;
  const activeDisplay = editorDisplays.find(
    (display) => display.identity.id === activeDisplayId,
  );
  const activeDisplayName = activeDisplay?.identity.name ?? "display";

  useEffect(() => {
    let cancelled = false;

    (async () => {
      // Fetch everything up front so each loaded layout can be hydrated against
      // the *current* display snapshot — not a stale closure — before it is stored:
      // legacy layouts get their own display set seeded, and connected monitors'
      // geometry is healed, without ever rewriting placement display ids.
      const [snapshot, sources, launchEnabled, diskConfig] = await Promise.all([
        getRuntimeSnapshot(),
        listWindowSources(),
        isLaunchAtLoginEnabled(),
        loadAppConfig(),
      ]);
      if (cancelled) return;

      setRuntime(snapshot);
      setAppSources(sources);
      setLaunchAtLogin(launchEnabled);
      configLoadedRef.current = true;
      setLoaded(true);
      const config = diskConfig ?? initialConfig;

      const hydratedConfig = createAppConfig({
        profiles: config.profiles,
        appIconId: config.appIconId,
        hideDockWhenMinimized: config.hideDockWhenMinimized,
        snapToGrid: config.snapToGrid,
      });
      // Give every layout its own display arrangement (seeding legacy layouts and
      // healing geometry for connected monitors) without rewriting placements.
      const nextProfiles = hydratedConfig.profiles.map((profile) =>
        hydrateProfileDisplays(profile, snapshot),
      );
      savedProfilesRef.current = nextProfiles;
      setAppIconId(hydratedConfig.appIconId);
      setHideDockWhenMinimized(hydratedConfig.hideDockWhenMinimized);
      setSnapToGrid(hydratedConfig.snapToGrid);
      setGridColumns(config.gridColumns);
      setGridRows(config.gridRows);
      setSuppressMoveWarnings(config.suppressMoveWarnings);
      setIcloudSync(config.icloudSync);
      setSavedConfigFingerprint(configFingerprint(nextProfiles));
      const match = nextProfiles.find(profile =>
        profile.displaySetSignature === snapshot.displaySetSignature,
      );
      const firstProfile = match ?? (snapshot.accessibility === "missing"
        ? nextProfiles[0] : createProfile(snapshot, nextProfiles, sources));
      setProfiles(!match && firstProfile && snapshot.accessibility !== "missing"
        ? [firstProfile, ...nextProfiles] : nextProfiles);
      setActiveProfileId(firstProfile?.id ?? "");
      const nextPlacement = firstProfile?.appRules[0]?.placements[0] ?? null;
      setSelectedPlacementId(nextPlacement?.id ?? null);
      setActiveDisplayId(
        nextPlacement?.displayId ??
          firstProfile?.displays[0]?.identity.id ??
          snapshot.displays[0]?.identity.id ??
          "",
      );
    })().catch(() => {
      if (!cancelled) setLoadError(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Keep the document appearance in sync with the chosen theme; the watcher
  // re-applies live when the OS appearance changes while in "system" mode.
  useEffect(() => {
    applyThemeMode({ mode: theme });
  }, [theme]);

  useEffect(
    () => watchSystemAppearance({ getMode: () => themeRef.current }),
    [],
  );

  // ⌘, opens the unified Settings sheet, matching the macOS convention.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key === ",") {
        event.preventDefault();
        setIsSettingsOpen(true);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Re-read the live display set whenever WorkNeat regains focus, so the "displays
  // connected" status, offline badges, and new-layout capture stay accurate after
  // the user plugs or unplugs a monitor while the app was in the background. This
  // refreshes the runtime snapshot only — it never rewrites a layout's own displays.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    watchWindowFocus(() => {
      void refreshRuntime();
    }).then((dispose) => {
      if (cancelled) {
        dispose();
        return;
      }
      unlisten = dispose;
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    // Hand the profiles to the Rust backend, which both registers the OS-level
    // global shortcuts and applies the matching layout directly when triggered.
    // Keeping the trigger path in Rust avoids a webview IPC round-trip, so the
    // window repositioning starts with noticeably lower latency.
    if (!loaded) return;
    registerProfileShortcuts(ensureUniqueProfileHotkeys(profiles)).then(
      (failures) => {
        setShortcutFailures(failures);
        if (failures.length > 0) {
          notify(`Shortcut unavailable: ${failures.join(", ")}`);
        }
      },
    );
  }, [profiles, loaded]);

  function replaceActiveProfile(nextProfile: WorkspaceProfile) {
    setProfiles((current) =>
      current.map((profile) =>
        profile.id === nextProfile.id ? nextProfile : profile,
      ),
    );
  }

  async function refreshRuntime() {
    try {
      const nextRuntime = await getRuntimeSnapshot();
      setRuntime(nextRuntime);
      return nextRuntime;
    } catch (error) {
      toast.danger(errorMessage(error));
      return runtime;
    }
  }

  // Permission may be granted after the initial read. Capture once at that
  // transition, never on ordinary focus changes or while editing a draft.
  const previousPermission = useRef(runtime.accessibility);
  useEffect(() => {
    const granted = previousPermission.current === "missing" && runtime.accessibility === "granted";
    previousPermission.current = runtime.accessibility;
    if (!loaded || !granted) return;
    const match = profiles.find(p => p.displaySetSignature === runtime.displaySetSignature);
    if (!match) void handleCreateProfile();
    else void listWindowSources().then(setAppSources);
  }, [loaded, runtime.accessibility]);

  const capturing = useRef(false);
  async function handleCreateProfile() {
    if (capturing.current) return;
    capturing.current = true;
    try {
      const snapshot = await getRuntimeSnapshot();
      setRuntime(snapshot);
      if (snapshot.accessibility === "missing") return;
      const sources = await listWindowSources();
      setAppSources(sources);
      const nextProfile = createProfile(snapshot, profiles, sources);
      const first = nextProfile.appRules[0]?.placements[0];
      setProfiles(current => [nextProfile, ...current]);
      setActiveProfileId(nextProfile.id);
      setSelectedPlacementId(first?.id ?? null);
      setActiveDisplayId(first?.displayId ?? snapshot.displays[0]?.identity.id ?? "");
      if (!first) notify("No visible windows found. Open an app and try again.");
    } catch (error) {
      toast.danger(errorMessage(error));
    } finally {
      capturing.current = false;
    }
  }

  /**
   * Opens System Settings › Accessibility and raises the always-on-top overlay so
   * the user can drag WorkNeat straight into the list. Polling (below) watches for
   * the grant and tears the overlay down automatically.
   */
  async function handleDragToGrant() {
    await openAccessibilitySettings();
    await setPermissionOverlay(true);
    setPermissionFlowActive(true);
  }

  // While the drag-to-grant overlay is up the main window isn't focused, so the
  // focus watcher can't detect the grant — poll instead, then dismiss the overlay
  // the moment macOS reports Accessibility as granted.
  useEffect(() => {
    if (!permissionFlowActive) return;

    let cancelled = false;
    const interval = setInterval(async () => {
      const snapshot = await refreshRuntime();
      if (cancelled) return;
      if (snapshot.accessibility === "granted") {
        setPermissionFlowActive(false);
        void setPermissionOverlay(false);
      }
    }, 1200);

    return () => {
      cancelled = true;
      clearInterval(interval);
      void setPermissionOverlay(false);
    };
  }, [permissionFlowActive]);

  function handleUpdatePlacement(placementId: string, frame: RelativeFrame, displayId?: string) {
    if (displayId) setActiveDisplayId(displayId);
    replaceActiveProfile(
      updatePlacementFrame(activeProfile, placementId, frame, displayId),
    );
  }

  function handleSelectPlacement(placementId: string) {
    setSelectedPlacementId(placementId);
    const placement = activeProfile.appRules
      .flatMap((rule) => rule.placements)
      .find((item) => item.id === placementId);
    if (placement) setActiveDisplayId(placement.displayId);
  }

  function handleUpdateRule(rule: AppRule) {
    replaceActiveProfile(updateRule(activeProfile, applyStack(rule)));
  }

  // Persist preferences + the current layout to disk and the backend right
  // away. saveAppConfig also syncs the backend's menu-bar state, so toggling
  // "Run from the menu bar" takes effect on the very next window close.
  async function persistConfig(
    overrides: Partial<{
      appIconId: AppIconId;
      hideDockWhenMinimized: boolean;
      snapToGrid: boolean;
      theme: ThemeMode;
      launchAtLogin: boolean;
      gridColumns: number;
      gridRows: number;
      suppressMoveWarnings: boolean;
      icloudSync: boolean;
    }> = {},
  ) {
    // Skip until the initial load finished (avoids overwriting newer disk/iCloud
    // data during the mount race), and persist the LAST SAVED layout — never the
    // possibly half-edited in-memory profiles — so a settings toggle can't
    // silently commit a draft layout.
    if (!configLoadedRef.current) return;

    const config = createAppConfig({
      profiles: savedProfilesRef.current,
      appIconId: overrides.appIconId ?? appIconId,
      hideDockWhenMinimized:
        overrides.hideDockWhenMinimized ?? hideDockWhenMinimized,
      snapToGrid: overrides.snapToGrid ?? snapToGrid,
      theme: overrides.theme ?? theme,
      launchAtLogin: overrides.launchAtLogin ?? launchAtLogin,
      gridColumns: overrides.gridColumns ?? gridColumns,
      gridRows: overrides.gridRows ?? gridRows,
      suppressMoveWarnings:
        overrides.suppressMoveWarnings ?? suppressMoveWarnings,
      icloudSync: overrides.icloudSync ?? icloudSync,
    });
    saveLocalConfig(config);
    await saveAppConfig(config);
  }

  /** Replaces all in-memory layout + preference state from a loaded config. */
  function adoptConfig(config: AppConfig) {
    const nextProfiles = config.profiles.map((profile) =>
      hydrateProfileDisplays(profile, runtime),
    );
    if (!nextProfiles.length) return;
    setProfiles(nextProfiles);
    setAppIconId(config.appIconId);
    setHideDockWhenMinimized(config.hideDockWhenMinimized);
    setSnapToGrid(config.snapToGrid);
    setGridColumns(config.gridColumns);
    setGridRows(config.gridRows);
    setSuppressMoveWarnings(config.suppressMoveWarnings);
    applyThemeMode({ mode: config.theme });
    setTheme(config.theme);
    savedProfilesRef.current = nextProfiles;
    setSavedConfigFingerprint(configFingerprint(nextProfiles));

    const firstProfile = nextProfiles.find(p => p.displaySetSignature === runtime.displaySetSignature) ?? nextProfiles[0];
    const firstPlacement = firstProfile?.appRules[0]?.placements[0] ?? null;
    setActiveProfileId(firstProfile?.id ?? "");
    setSelectedPlacementId(firstPlacement?.id ?? null);
    setActiveDisplayId(
      firstPlacement?.displayId ??
        firstProfile?.displays[0]?.identity.id ??
        runtime.displays[0]?.identity.id ??
        "",
    );
  }

  function handleAppIconChange(nextIconId: AppIconId) {
    setAppIconId(nextIconId);
    void persistConfig({ appIconId: nextIconId });
  }

  function handleSnapToGridChange(nextEnabled: boolean) {
    setSnapToGrid(nextEnabled);
    void persistConfig({ snapToGrid: nextEnabled });
  }

  function handleHideDockChange(nextEnabled: boolean) {
    setHideDockWhenMinimized(nextEnabled);
    void persistConfig({ hideDockWhenMinimized: nextEnabled });
  }

  function handleThemeChange(nextTheme: ThemeMode) {
    applyThemeMode({ mode: nextTheme });
    setTheme(nextTheme);
    void persistConfig({ theme: nextTheme });
  }

  async function handleLaunchAtLoginChange(nextEnabled: boolean) {
    try {
      await setLaunchAtLoginItem(nextEnabled);
      setLaunchAtLogin(nextEnabled);
      void persistConfig({ launchAtLogin: nextEnabled });
      notify(
        nextEnabled
          ? "WorkNeat will launch at login."
          : "Removed WorkNeat from login items.",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.danger(`Could not update login item: ${message}`);
    }
  }

  function handleDeleteProfile(profileId: string) {
    if (profiles.length <= 1) {
      notify("Keep at least one layout.");
      return;
    }

    const remaining = profiles.filter((profile) => profile.id !== profileId);
    setProfiles(remaining);

    // Deletion is destructive and structural — commit it to disk right away so
    // the layout can't reappear on the next launch. persistConfig writes the LAST
    // SAVED set, so drop the profile from that reference (not the possibly
    // half-edited in-memory profiles) to avoid silently committing pending draft
    // edits to other layouts alongside the deletion.
    const nextSaved = savedProfilesRef.current.filter(
      (profile) => profile.id !== profileId,
    );
    savedProfilesRef.current = nextSaved;
    setSavedConfigFingerprint(configFingerprint(nextSaved));

    if (activeProfileId === profileId) {
      const nextProfile = remaining[0];
      const nextPlacement = nextProfile?.appRules[0]?.placements[0] ?? null;
      setActiveProfileId(nextProfile?.id ?? "");
      setSelectedPlacementId(nextPlacement?.id ?? null);
      setActiveDisplayId(
        nextPlacement?.displayId ??
          nextProfile?.displays[0]?.identity.id ??
          runtime.displays[0]?.identity.id ??
          "",
      );
    }

    void persistConfig();
    notify("Layout deleted.");
  }

  function handleGridChange({
    columns,
    rows,
  }: {
    columns: number;
    rows: number;
  }) {
    setGridColumns(columns);
    setGridRows(rows);
    void persistConfig({ gridColumns: columns, gridRows: rows });
  }

  function handleSuppressMoveWarningsChange(nextValue: boolean) {
    setSuppressMoveWarnings(nextValue);
    void persistConfig({ suppressMoveWarnings: nextValue });
  }

  async function handleIcloudSyncChange(nextValue: boolean) {
    setIcloudSync(nextValue);
    try {
      await persistConfig({ icloudSync: nextValue });
      if (nextValue) {
        // Pull in iCloud's copy when it is newer than this Mac's, instead of
        // letting the local layout silently win. The backend write above already
        // refuses to clobber a newer iCloud copy.
        const reconciled = await loadAppConfig();
        if (reconciled) adoptConfig(reconciled);
      }
      notify(nextValue ? "iCloud sync enabled." : "iCloud sync disabled.");
    } catch (error) {
      toast.danger(`Could not update iCloud sync: ${errorMessage(error)}`);
    }
  }

  function handleMoveWarningDismiss(suppressFuture: boolean) {
    setMoveWarningApps(null);
    if (suppressFuture) {
      setSuppressMoveWarnings(true);
      void persistConfig({ suppressMoveWarnings: true });
    }
  }

  async function handleExportLayouts() {
    try {
      const config = createAppConfig({
        profiles,
        appIconId,
        hideDockWhenMinimized,
        snapToGrid,
        theme,
        launchAtLogin,
        gridColumns,
        gridRows,
        suppressMoveWarnings,
        icloudSync,
      });
      const exported = await exportConfigToFile(
        JSON.stringify(config, null, 2),
      );
      if (exported) notify("Layouts exported.");
    } catch (error) {
      toast.danger(`Export failed: ${errorMessage(error)}`);
    }
  }

  async function handleImportLayouts() {
    try {
      const raw = await importConfigFromFile();
      if (!raw) return;

      const parsed = JSON.parse(raw) as Partial<AppConfig>;
      if (!parsed.profiles?.length) throw new Error("No layouts found.");
      // Keep machine-specific prefs (login item, iCloud) local; import the rest.
      const imported = createAppConfig({
        profiles: parsed.profiles ?? [],
        appIconId: parsed.appIconId,
        hideDockWhenMinimized: parsed.hideDockWhenMinimized,
        snapToGrid: parsed.snapToGrid,
        theme: parsed.theme,
        launchAtLogin,
        gridColumns: parsed.gridColumns,
        gridRows: parsed.gridRows,
        suppressMoveWarnings: parsed.suppressMoveWarnings,
        icloudSync,
      });

      const importedProfiles = imported.profiles.map((profile) =>
        hydrateProfileDisplays(profile, runtime),
      );
      const hydratedImport = { ...imported, profiles: importedProfiles };
      savedProfilesRef.current = importedProfiles;
      setProfiles(importedProfiles);
      savedProfilesRef.current = importedProfiles;
      setAppIconId(imported.appIconId);
      setHideDockWhenMinimized(imported.hideDockWhenMinimized);
      setSnapToGrid(imported.snapToGrid);
      setGridColumns(imported.gridColumns);
      setGridRows(imported.gridRows);
      setSuppressMoveWarnings(imported.suppressMoveWarnings);
      applyThemeMode({ mode: imported.theme });
      setTheme(imported.theme);

      const firstProfile = importedProfiles.find(p => p.displaySetSignature === runtime.displaySetSignature) ?? importedProfiles[0];
      const firstPlacement = firstProfile?.appRules[0]?.placements[0] ?? null;
      setActiveProfileId(firstProfile?.id ?? "");
      setSelectedPlacementId(firstPlacement?.id ?? null);
      setActiveDisplayId(
        firstPlacement?.displayId ??
          firstProfile?.displays[0]?.identity.id ??
          runtime.displays[0]?.identity.id ??
          "",
      );

      saveLocalConfig(hydratedImport);
      await saveAppConfig(hydratedImport);
      setSavedConfigFingerprint(configFingerprint(importedProfiles));
      notify(`Imported ${importedProfiles.length} layouts.`);
    } catch (error) {
      toast.danger(`Import failed: ${errorMessage(error)}`);
    }
  }

  async function handleCheckForUpdates() {
    try {
      const result = await checkForUpdate();
      if (!result.available) {
        notify("You're on the latest version.");
        return;
      }

      toast(`Update ${result.version} available`, {
        description: "Download and install now?",
        timeout: 0,
        actionProps: {
          children: "Install & Restart",
          onPress: async () => {
            try {
              await result.install();
            } catch (error) {
              toast.danger(`Update install failed: ${errorMessage(error)}`);
            }
          },
        },
      });
    } catch (error) {
      toast.danger(`Update check failed: ${errorMessage(error)}`);
    }
  }

  async function handleSaveLayout() {
    savedProfilesRef.current = profiles;
    await persistConfig();
    setSavedConfigFingerprint(configFingerprint(profiles));
    notify(`Saved ${activeProfile.name} locally.`);
  }

  async function handleMinimizeApp() {
    await minimizeMainWindow(hideDockWhenMinimized);
  }

  function handleReorderAppRule(
    draggedRuleId: string,
    targetRuleId: string,
    position: "before" | "after",
  ) {
    replaceActiveProfile(
      reorderAppRule(activeProfile, draggedRuleId, targetRuleId, position),
    );
    notify("Updated front-to-back layer order.");
  }

  /**
   * Retargets the active layout to exactly the monitors connected right now:
   * captures their geometry as the layout's display set, and moves any placement
   * that referenced a now-absent display onto the primary connected display so
   * nothing is lost. Lets the user deliberately adapt a layout to a new physical
   * setup instead of it changing silently.
   */
  function handleSyncProfileDisplays() {
    if (runtime.displays.length === 0) {
      notify("No displays are connected to match.");
      return;
    }

    const nextDisplays = cloneDisplays(runtime.displays);
    const validIds = new Set(
      nextDisplays.map((display) => display.identity.id),
    );
    const primaryId = nextDisplays[0].identity.id;
    const nextProfile: WorkspaceProfile = {
      ...activeProfile,
      displaySetSignature: runtime.displaySetSignature,
      displays: nextDisplays,
      updatedAt: new Date().toISOString(),
      appRules: activeProfile.appRules.map((rule) => ({
        ...rule,
        placements: rule.placements.map((placement) =>
          validIds.has(placement.displayId)
            ? placement
            : { ...placement, displayId: primaryId },
        ),
      })),
    };

    replaceActiveProfile(nextProfile);
    setActiveDisplayId(primaryId);
    notify("Layout matched to the connected displays.");
  }

  function handleMovePlacementToDisplay(
    placementId: string,
    displayId: string,
  ) {
    const nextProfile: WorkspaceProfile = {
      ...activeProfile,
      updatedAt: new Date().toISOString(),
      appRules: activeProfile.appRules.map((rule) => ({
        ...rule,
        placements: rule.placements.map((placement) =>
          placement.id === placementId
            ? { ...placement, displayId }
            : placement,
        ),
      })),
    };

    replaceActiveProfile(nextProfile);
    setActiveDisplayId(displayId);
  }

  function handleAddAppSource(source: AppSource) {
    const fallbackDisplayId =
      activeDisplayId ||
      activeProfile.displays[0]?.identity.id ||
      runtime.displays[0]?.identity.id ||
      "";
    const existingRule = activeProfile.appRules.find(
      (rule) => rule.bundleIdentifier === source.bundleIdentifier,
    );

    if (existingRule) {
      const existingDisplayIds = new Set(
        existingRule.placements.map((placement) => placement.displayId),
      );
      const nextPlacements = source.windows
        .filter((window) => !existingDisplayIds.has(window.displayId))
        .map((window, index) => ({
          id: makeId("window"),
          appRuleId: existingRule.id,
          displayId: window.displayId,
          orderIndex: existingRule.placements.length + index,
          title: window.title,
          relativeFrame: window.relativeFrame,
        }));

      if (nextPlacements.length === 0) {
        notify(`${source.appName} is already in this display group.`);
        return;
      }

      replaceActiveProfile(
        updateRule(activeProfile, {
          ...existingRule,
          placements: [...existingRule.placements, ...nextPlacements],
        }),
      );
      setSelectedPlacementId(nextPlacements[0]?.id ?? null);
      notify(`Added ${source.appName} windows from this display.`);
      return;
    }

    const ruleId = makeId("app");
    const placements =
      source.windows.length > 0
        ? source.windows.map((window, index) => ({
            id: makeId("window"),
            appRuleId: ruleId,
            displayId: window.displayId,
            orderIndex: index,
            title: window.title,
            relativeFrame: window.relativeFrame,
          }))
        : [
            {
              id: makeId("window"),
              appRuleId: ruleId,
              displayId: fallbackDisplayId,
              orderIndex: 0,
              title: `${source.appName} Window 1`,
              relativeFrame: { x: 0.08, y: 0.08, width: 0.84, height: 0.84 },
            },
          ];

    const nextRule: AppRule = {
      id: ruleId,
      appName: source.appName,
      bundleIdentifier: source.bundleIdentifier,
      launchBehavior: "skip",
      windowOrderPolicy: "front-to-back",
      stackPolicy: { mode: "none", offsetPercent: 0 },
      placements,
    };

    replaceActiveProfile({
      ...activeProfile,
      updatedAt: new Date().toISOString(),
      appRules: [...activeProfile.appRules, nextRule],
    });
    setSelectedPlacementId(placements[0]?.id ?? null);
    notify(`Added ${source.appName}.`);
  }

  function handleAddWindow(ruleId: string) {
    const rule = activeProfile.appRules.find((item) => item.id === ruleId);
    const lastPlacement = rule?.placements[rule.placements.length - 1];
    if (!rule || !lastPlacement) return;

    const nextRule: AppRule = applyStack({
      ...rule,
      placements: [
        ...rule.placements,
        {
          ...lastPlacement,
          id: makeId("window"),
          orderIndex: rule.placements.length,
          title: `${rule.appName} Window ${rule.placements.length + 1}`,
        },
      ],
    });

    replaceActiveProfile(updateRule(activeProfile, nextRule));
  }

  function handleDeletePlacement(placementId: string) {
    const nextProfile: WorkspaceProfile = {
      ...activeProfile,
      appRules: activeProfile.appRules.map((rule) => ({
        ...rule,
        placements: rule.placements
          .filter((placement) => placement.id !== placementId)
          .map((placement, index) => ({ ...placement, orderIndex: index })),
      })),
    };

    replaceActiveProfile(nextProfile);
    setSelectedPlacementId(
      nextProfile.appRules.flatMap((rule) => rule.placements)[0]?.id ?? null,
    );
  }

  function handleDeleteAppRule(ruleId: string) {
    const nextProfile: WorkspaceProfile = {
      ...activeProfile,
      updatedAt: new Date().toISOString(),
      appRules: activeProfile.appRules.filter((rule) => rule.id !== ruleId),
    };

    replaceActiveProfile(nextProfile);
    setSelectedPlacementId(
      nextProfile.appRules.flatMap((rule) => rule.placements)[0]?.id ?? null,
    );
  }

  async function handleMirror() {
    if (runtime.accessibility === "missing") {
      notify("Grant Accessibility before mirroring current positions.");
      return;
    }

    if (!displaySetupMatchesConnected) {
      notify(
        "Connect this layout's displays to mirror their current window positions.",
      );
      return;
    }

    if (activeProfile.appRules.length === 0) {
      notify("Add apps to this layout before mirroring.");
      return;
    }

    const sources = await listWindowSources();
    setAppSources(sources);
    const mirrorDisplayId =
      activeDisplayId || runtime.displays[0]?.identity.id || null;
    const mirrorDisplayName =
      runtime.displays.find(
        (display) => display.identity.id === mirrorDisplayId,
      )?.identity.name ?? "active display";
    const mirrored = mirrorTrackedApps(
      activeProfile,
      sources,
      runtime.displaySetSignature,
      mirrorDisplayId,
    );
    replaceActiveProfile(mirrored.profile);
    setSelectedPlacementId(
      mirrored.profile.appRules
        .flatMap((rule) => rule.placements)
        .find((placement) => placement.displayId === mirrorDisplayId)?.id ??
        mirrored.profile.appRules.flatMap((rule) => rule.placements)[0]?.id ??
        null,
    );

    if (mirrored.mirroredWindows === 0) {
      notify(`No tracked app windows are visible on ${mirrorDisplayName}.`);
    } else {
      notify(
        `Mirrored ${mirrored.mirroredWindows} windows from ${mirrored.mirroredApps} tracked apps on ${mirrorDisplayName}.`,
      );
    }
  }

  async function handleApply() {
    if (runtime.accessibility === "missing") {
      notify("Grant Accessibility before applying layouts.");
      return;
    }

    try {
      const result = await applyWorkspaceProfile(activeProfile);
      if (result.movedWindows === 0) {
        notify(
          `Applied ${activeProfile.name} — couldn't confirm any window moved.`,
        );
      } else if (result.unmovedApps.length > 0 && !suppressMoveWarnings) {
        setMoveWarningApps(result.unmovedApps);
      } else {
        notify(`Applied ${activeProfile.name}.`);
      }
    } catch (error) {
      toast.danger(`Could not apply layout: ${errorMessage(error)}`);
    }
  }

  async function handleRefreshAppSources() {
    const sources = await listWindowSources();
    setAppSources(sources);
    const windowCount = sources.reduce(
      (sum, source) => sum + source.windowCount,
      0,
    );
    notify(
      `Found ${sources.length} running apps with ${windowCount} visible windows.`,
    );
  }

  if (loadError) {
    return <main className="grid h-screen place-content-center gap-4">
      Could not read the current desktop.
      <Button onPress={() => window.location.reload()}>Retry</Button>
    </main>;
  }
  if (!loaded) return null;

  if (runtime.accessibility === "missing") {
    return (
      <PermissionGate
        runtime={runtime}
        onDragToGrant={handleDragToGrant}
        onOpenSettings={openAccessibilitySettings}
        onRevealCurrentApp={revealCurrentAppInFinder}
        onRequestPermission={async () => {
          await requestAccessibilityPermission();
          await refreshRuntime();
        }}
        onRefresh={refreshRuntime}
      />
    );
  }

  if (!activeProfile) return <main className="grid h-screen place-content-center">
    <Button onPress={handleCreateProfile}>Read current desktop</Button>
  </main>;

  return (
    <div className="app-shell">
      <Sidebar
        profiles={profiles}
        activeProfileId={activeProfile.id}
        runtime={runtime}
        appIconId={appIconId}
        onSelectProfile={(profileId) => {
          const nextProfile = profiles.find(
            (profile) => profile.id === profileId,
          );
          const nextPlacement = nextProfile?.appRules[0]?.placements[0] ?? null;
          setActiveProfileId(profileId);
          setSelectedPlacementId(nextPlacement?.id ?? null);
          setActiveDisplayId(
            nextPlacement?.displayId ??
              nextProfile?.displays[0]?.identity.id ??
              runtime.displays[0]?.identity.id ??
              "",
          );
        }}
        onCreateProfile={() => void handleCreateProfile()}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onDeleteProfile={handleDeleteProfile}
      />

      <section className="workspace">
        <TopBar
          profile={activeProfile}
          onNameChange={(name) =>
            replaceActiveProfile({ ...activeProfile, name })
          }
          onHotkeyChange={(hotkey) => {
            if (!isHotkeyAvailable(profiles, hotkey, activeProfile.id)) {
              notify("That hotkey is already used by another layout.");
              return;
            }

            replaceActiveProfile({
              ...activeProfile,
              hotkey,
              hotkeyBinding: normalizeHotkeyBinding(hotkey),
            });
          }}
          onMirror={handleMirror}
          mirrorDisplayName={activeDisplayName}
          onSave={handleSaveLayout}
          onApply={handleApply}
          hasUnsavedChanges={hasUnsavedChanges}
          shortcutFailures={shortcutFailures}
          statusMessage={null}
        />

        {!displaySetupMatchesConnected ? (
          <DisplaySetupBanner
            offlineCount={offlineDisplayCount}
            extraConnected={connectedNotInProfileCount}
            canMatch={runtime.displays.length > 0}
            onMatch={handleSyncProfileDisplays}
          />
        ) : null}

        <div className="workspace-body">
          <DisplayCanvas
            key={activeProfile.id}
            profile={activeProfile}
            displays={editorDisplays}
            connectedDisplayIds={connectedDisplayIds}
            selectedPlacementId={selectedPlacementId}
            activeDisplayId={activeDisplayId}
            snapToGrid={snapToGrid}
            gridColumns={gridColumns}
            gridRows={gridRows}
            onSelectPlacement={handleSelectPlacement}
            onActivateDisplay={setActiveDisplayId}
            onUpdatePlacement={handleUpdatePlacement}
          />
          <Inspector
            profile={activeProfile}
            displays={editorDisplays}
            selectedPlacementId={selectedPlacementId}
            onUpdateAppRule={handleUpdateRule}
            onUpdatePlacement={handleUpdatePlacement}
            onSelectPlacement={handleSelectPlacement}
            onAddWindow={handleAddWindow}
            onDeletePlacement={handleDeletePlacement}
            onDeleteAppRule={handleDeleteAppRule}
            onReorderAppRule={handleReorderAppRule}
            onMovePlacementToDisplay={handleMovePlacementToDisplay}
            appSources={appSources}
            onRefreshAppSources={handleRefreshAppSources}
            onAddAppSource={handleAddAppSource}
          />
        </div>
      </section>

      <SettingsSheet
        isOpen={isSettingsOpen}
        onOpenChange={setIsSettingsOpen}
        runtime={runtime}
        appVersion={APP_VERSION}
        theme={theme}
        onThemeChange={handleThemeChange}
        appIconId={appIconId}
        onAppIconChange={handleAppIconChange}
        hideDockWhenMinimized={hideDockWhenMinimized}
        onHideDockWhenMinimizedChange={handleHideDockChange}
        snapToGrid={snapToGrid}
        onSnapToGridChange={handleSnapToGridChange}
        gridColumns={gridColumns}
        gridRows={gridRows}
        onGridChange={handleGridChange}
        suppressMoveWarnings={suppressMoveWarnings}
        onSuppressMoveWarningsChange={handleSuppressMoveWarningsChange}
        launchAtLogin={launchAtLogin}
        onLaunchAtLoginChange={handleLaunchAtLoginChange}
        icloudSync={icloudSync}
        onIcloudSyncChange={handleIcloudSyncChange}
        onImportLayouts={handleImportLayouts}
        onExportLayouts={handleExportLayouts}
        onCheckForUpdates={handleCheckForUpdates}
        onMinimizeApp={handleMinimizeApp}
        onOpenAccessibilitySettings={openAccessibilitySettings}
        onRecheckAccessibility={refreshRuntime}
      />

      {moveWarningApps ? (
        <MoveWarningDialog
          apps={moveWarningApps}
          onDismiss={handleMoveWarningDismiss}
        />
      ) : null}
    </div>
  );
}

interface DisplaySetupBannerProps {
  offlineCount: number;
  extraConnected: number;
  canMatch: boolean;
  onMatch: () => void;
}

/**
 * Surfaces when the active layout's display arrangement differs from what is
 * connected — either it targets monitors that are unplugged, or new monitors are
 * connected that the layout doesn't cover — and offers to retarget it.
 */
function DisplaySetupBanner({
  offlineCount,
  extraConnected,
  canMatch,
  onMatch,
}: DisplaySetupBannerProps) {
  const message =
    offlineCount > 0
      ? `Editing a display setup with ${offlineCount} display${
          offlineCount === 1 ? "" : "s"
        } not connected — windows map to connected displays when applied.`
      : `${extraConnected} connected display${
          extraConnected === 1 ? " isn't" : "s aren't"
        } part of this layout.`;

  return (
    <div className="mx-4 mt-3 flex items-center gap-3 rounded-xl border border-field-border bg-warning-soft px-3.5 py-2.5 text-sm text-warning">
      <MonitorOff size={16} className="shrink-0" />
      <span className="min-w-0 flex-1">{message}</span>
      <Button
        size="sm"
        variant="secondary"
        isDisabled={!canMatch}
        onPress={onMatch}
      >
        Match connected displays
      </Button>
    </div>
  );
}
