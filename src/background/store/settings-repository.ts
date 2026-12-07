import type { WishopClientDependencies } from '../services/wishop-category-client.ts';
import type { AppSettings, AppSettingsPatch } from '../../shared/settings.ts';
import { normalizeAppSettings } from '../../shared/settings.ts';
import { normalizeWishopServerBaseUrl } from '../../shared/wishop-server.ts';
import { ensureAccountWorkspace, updateAccountWorkspace } from './workspace-repository.ts';

const APP_SETTINGS_WORKSPACE_ID = '__app_settings__';

export async function getAppSettings(): Promise<AppSettings> {
  return normalizeAppSettings((await ensureAccountWorkspace(APP_SETTINGS_WORKSPACE_ID)).appSettings);
}

export async function updateAppSettings(patch: AppSettingsPatch, connectionDeps?: WishopClientDependencies): Promise<AppSettings> {
  // 整组验证后才写入，避免把新地址、新 ID 或 Token 与旧配置拼接。
  const server = patch.wishopServer;
  const wishopServer = server && {
    baseUrl: normalizeWishopServerBaseUrl(server.baseUrl),
    userId: typeof server.userId === 'string' ? server.userId.trim() : '',
    token: typeof server.token === 'string' ? server.token.trim() : '',
  };
  if (wishopServer) {
    if ((wishopServer.userId || wishopServer.token) && (!wishopServer.userId || !wishopServer.token)) {
      throw new Error('请同时填写用户 ID 和访问令牌');
    }
    if (wishopServer.userId && wishopServer.token) {
      const { testWishopServerConnection } = await import('../services/wishop-category-client.ts');
      await testWishopServerConnection(wishopServer, connectionDeps);
    }
  }

  const updated = await updateAccountWorkspace(APP_SETTINGS_WORKSPACE_ID, workspace => {
    const current = workspace.appSettings;
    workspace.appSettings = normalizeAppSettings({
      ...current,
      ...patch,
      shipmentCheck: { ...current.shipmentCheck, ...patch.shipmentCheck },
      purchaseLink: { ...current.purchaseLink, ...patch.purchaseLink },
      aiService: { ...current.aiService, ...patch.aiService },
      wishopServer: wishopServer ?? current.wishopServer,
      publishingTemplates: patch.publishingTemplates ?? current.publishingTemplates,
    });
  });
  return updated.appSettings;
}
