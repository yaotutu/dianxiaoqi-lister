export interface UserModelConfiguration {
  baseURL: string;
  model: string;
  updatedAt: number;
}

export type UserModelInput = Pick<UserModelConfiguration, 'baseURL' | 'model'> & { apiKey: string };
