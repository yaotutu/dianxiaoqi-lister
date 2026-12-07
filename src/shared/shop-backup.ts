export interface ShopBackupDestination {
  baseUrl: string;
  userId: string;
}

export interface ShopBackupTask extends ShopBackupDestination {
  appId: string;
  revision: string;
  accountId?: string;
  nextAt: number;
  attempts: number;
}
