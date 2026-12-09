export type CollectionIssue = 'images' | 'sku' | 'description' | 'other';

export interface CollectionReportInput {
  id: string;
  productId: string;
  collectedAt: number;
  category: CollectionIssue;
  description: string;
}
