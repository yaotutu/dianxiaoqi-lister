export interface ShopScope {
  baseUrl: string;
  userId: string;
}

export interface ShopSyncStatus {
  userId?: string;
  syncedAt?: number;
  error?: string;
}

export interface LocalShopImportResult {
  imported: number;
  existing: number;
  failures: { name: string; reason: string }[];
}
