/** QQ 使用服务端保存的扫码授权，Bark 使用地址和设备密钥。 */
export type ReturnNotificationChannelInput =
  | { provider: 'qq' }
  | { provider: 'bark'; baseUrl: string; key?: string };

export type ReturnNotificationProvider =
  | { id: 'qq'; label: string }
  | { id: 'bark'; label: string; keyLabel: string; defaultBaseUrl: string; baseUrlPlaceholder: string };

export type ReturnNotificationInput = {
  enabled: boolean;
  allShops: boolean;
  shopIds: string[];
  events: string[];
  channels: ReturnNotificationChannelInput[];
};

export interface ReturnNotificationEventOption {
  id: string;
  label: string;
}

export interface QQNotificationBindingSession {
  sessionId: string;
  state: 'pending' | 'bound' | 'expired' | 'failed';
  qrUrl?: string;
  message?: string;
}

export interface ReturnNotificationShop {
  appId: string;
  name: string;
  lastCheckedAt: number | null;
  issue: string | null;
  deliveries: Array<{
    provider: string;
    state: 'pending' | 'sent' | 'failed';
    deliveredAt: number | null;
    issue: string | null;
  }>;
}

/** 授权和推送密钥只保存在服务端，页面只读取渠道、地址和绑定结果。 */
export interface ReturnNotificationOverview {
  providers: ReturnNotificationProvider[];
  events: ReturnNotificationEventOption[];
  qqBound: boolean;
  settings: {
    enabled: boolean;
    allShops: boolean;
    shopIds: string[];
    events: string[];
    channels: Array<{ provider: string; baseUrl: string | null; hasKey: boolean }>;
  } | null;
  shops: ReturnNotificationShop[];
}
