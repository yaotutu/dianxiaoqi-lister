import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { extensionDb } from '../src/background/db/extension-db.ts';
import { addAccount, enrollShopBackups, removeAccount, updateAccount } from '../src/background/store/account-repository.ts';

test('shop backup queue retains the original cloud owner and replaces an upload with an unbind', async () => {
  const first = { baseUrl: 'http://example.test:12331', userId: 'usr_first' };
  const second = { ...first, userId: 'usr_second' };
  const config = { appId: 'wx0123456789abcdef', appSecret: 'fixture-secret' };
  try {
    const account = await addAccount('测试店铺', config);
    assert.equal(await extensionDb.shopBackupTasks.count(), 0);
    assert.equal(await enrollShopBackups(first), 1);
    const key: [string, string, string] = [first.baseUrl, first.userId, config.appId];
    const initial = await extensionDb.shopBackupTasks.get(key);
    assert.equal(initial?.accountId, account.id);
    assert.ok(!JSON.stringify(initial).includes(config.appSecret));
    assert.equal(await enrollShopBackups(second), 0);

    await updateAccount(account.id, { name: '改名后的店铺' });
    const changed = await extensionDb.shopBackupTasks.get(key);
    assert.equal(changed?.accountId, account.id);
    assert.notEqual(changed?.revision, initial?.revision);

    await removeAccount(account.id);
    const unbind = await extensionDb.shopBackupTasks.get(key);
    assert.ok(unbind);
    assert.equal(unbind.accountId, undefined);
    assert.notEqual(unbind.revision, changed?.revision);
    assert.equal(await extensionDb.shopBackupTasks.count(), 1);
  } finally {
    await extensionDb.delete();
  }
});
