import type { DiagnosticEntry, DiagnosticFilter } from '../../shared/diagnostic-log';
import { extensionDb } from '../db/extension-db.ts';

const maxEntries = 3000;
const retentionMs = 7 * 24 * 60 * 60 * 1000;

/** 原子追加并清理旧记录，日志空间有固定上限。 */
export async function appendDiagnosticEntry(entry: DiagnosticEntry) {
  const table = extensionDb.diagnosticLogs;
  await extensionDb.transaction('rw', table, async () => {
    await table.add(entry);
    await table.where('timestamp').below(Date.now() - retentionMs).delete();
    const excess = await table.count() - maxEntries;
    if (excess > 0) await table.bulkDelete(await table.orderBy('id').limit(excess).primaryKeys());
  });
}

export async function listDiagnosticEntries(filter: DiagnosticFilter = {}) {
  const search = typeof filter.search === 'string' ? filter.search.trim().slice(0, 200).toLowerCase() : '';
  const since = Math.max(Number(filter.since) || 0, Date.now() - retentionMs);
  return extensionDb.diagnosticLogs.where('timestamp').aboveOrEqual(since).reverse().filter(entry =>
    (!filter.level || entry.level === filter.level) &&
    (!filter.domain || entry.domain === filter.domain) &&
    (!search || [entry.component, entry.message, ...Object.values(entry.metadata)]
      .some(value => String(value).toLowerCase().includes(search))),
  ).toArray();
}
