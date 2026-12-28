declare namespace chrome {
  namespace runtime {
    interface MessageSender {
      tab?: tabs.Tab;
      frameId?: number;
      documentId?: string;
      url?: string;
    }

    interface Manifest {
      version: string;
    }

    const id: string;
    function getURL(path: string): string;
    function getManifest(): Manifest;
    function getPlatformInfo(): Promise<{ os: string; arch: string; nacl_arch: string }>;
    function sendMessage(message: unknown): Promise<unknown>;

    namespace onMessage {
      function addListener(
        callback: (message: any, sender: MessageSender, sendResponse: (response?: any) => void) => boolean | void,
      ): void;
      function removeListener(callback: (message: any, sender: MessageSender, sendResponse: (response?: any) => void) => boolean | void): void;
    }
  }

  namespace storage {
    const session: {
      get(keys: string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    namespace local {
      function get(keys?: string[] | Record<string, unknown> | string | null): Promise<Record<string, any>>;
      function set(items: Record<string, unknown>): Promise<void>;
    }
  }

  namespace alarms {
    interface Alarm {
      name: string;
      scheduledTime: number;
      periodInMinutes?: number;
    }

    interface AlarmCreateInfo {
      when?: number;
      delayInMinutes?: number;
      periodInMinutes?: number;
    }

    function create(name: string, alarmInfo: AlarmCreateInfo): Promise<void>;
    function clear(name: string): Promise<boolean>;
    function getAll(): Promise<Alarm[]>;

    namespace onAlarm {
      function addListener(callback: (alarm: Alarm) => void): void;
    }
  }

  // Chrome 的标签页组 API，用于给扩展工作页添加浏览器原生标记。
  namespace tabGroups {
    const TAB_GROUP_ID_NONE: -1;
    function query(queryInfo: { title?: string; color?: 'blue' }): Promise<Array<{ id: number }>>;
    function update(groupId: number, properties: {
      title?: string;
      color?: 'grey' | 'blue' | 'red' | 'yellow' | 'green' | 'pink' | 'purple' | 'cyan' | 'orange';
    }): Promise<unknown>;
  }

  namespace scripting {
    function executeScript<Args extends unknown[], Result>(options: {
      target: { tabId: number };
      func: (...args: Args) => Promise<Result>;
      args: Args;
    }): Promise<Array<{ result?: Result }>>;
  }

  namespace tabs {
    interface Tab {
      id?: number;
      windowId?: number;
      groupId?: number;
      url?: string;
    }

    interface TabChangeInfo {
      url?: string;
      status?: string;
    }

    function group(options: { tabIds: number | number[] }): Promise<number>;
    function get(tabId: number): Promise<Tab>;
    function query(queryInfo: { url?: string; active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function update(tabId: number, updateProperties: { active?: boolean; url?: string }): Promise<Tab>;
    function create(createProperties: { url: string; active?: boolean }): Promise<Tab>;

    namespace onRemoved {
      function addListener(callback: (tabId: number) => void): void;
    }

    namespace onUpdated {
      function addListener(callback: (tabId: number, changeInfo: TabChangeInfo, tab: Tab) => void): void;
    }
  }

  namespace windows {
    function update(windowId: number, updateInfo: { focused?: boolean }): Promise<unknown>;
  }

  namespace action {
    namespace onClicked {
      function addListener(callback: (tab: tabs.Tab) => void): void;
    }
  }

  namespace permissions {
    function contains(permissions: { origins?: string[]; permissions?: string[] }): Promise<boolean>;
    function request(permissions: { origins?: string[]; permissions?: string[] }): Promise<boolean>;
  }
}

declare const chrome: any;
declare const __DIANXIAOQI_BUILD_TIME__: string;
