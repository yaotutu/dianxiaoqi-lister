import { create } from 'zustand';

/** 工作台可保存的导航位置。已移除的导航入口会回退到商品采集。 */
export type DashboardModuleType = 'storeManagement' | 'settings' | 'productCollection' | 'productLibrary' | 'productPublishing' | 'productAudit' | 'draftBox' | 'diagnostics' | 'returnNotifications';

interface DashboardUiPreferences {
  activeModule: DashboardModuleType;
}

interface DashboardUiPreferencesState extends DashboardUiPreferences {
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setActiveModule: (activeModule: DashboardModuleType) => void;
}

const STORAGE_KEY = 'dashboardUiPreferences';
const DEFAULT_PREFERENCES: DashboardUiPreferences = {
  activeModule: 'productCollection',
};
const MODULES = new Set<DashboardModuleType>(['storeManagement', 'settings', 'productCollection', 'productLibrary', 'productPublishing', 'productAudit', 'draftBox', 'diagnostics', 'returnNotifications']);

function parsePreferences(value: unknown): DashboardUiPreferences {
  const saved = value as { activeModule?: DashboardModuleType | 'cloudProducts' } | undefined;
  const activeModule = saved?.activeModule === 'cloudProducts' ? 'productLibrary' : saved?.activeModule;
  return {
    activeModule: activeModule && MODULES.has(activeModule)
      ? activeModule
      : DEFAULT_PREFERENCES.activeModule,
  };
}

function persistPreferences(state: DashboardUiPreferencesState): void {
  const { activeModule } = state;
  void chrome.storage.local.set({
    [STORAGE_KEY]: { activeModule },
  }).catch(() => {});
}

export const useDashboardUiPreferencesStore = create<DashboardUiPreferencesState>((set, get) => ({
  ...DEFAULT_PREFERENCES,
  hydrated: false,
  async hydrate() {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    set({ ...parsePreferences(data[STORAGE_KEY]), hydrated: true });
  },
  setActiveModule(activeModule) {
    set({ activeModule });
    persistPreferences(get());
  },
}));
