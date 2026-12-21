import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isRemoteProof } from '../utils/proofStorage.js';

const user = z.object({ id: z.uuid(), email: z.email() });
const userList = z.object({ users: z.array(user) });
const bucketList = z.array(z.object({ id: z.string(), public: z.boolean() }));
const objectList = z.array(z.object({ name: z.string() }));
const usersPath = '/auth/v1/admin/users';
const bucketsPath = '/storage/v1/bucket';
const metadata = { full_name: 'Contoh Sintetis', contact_phone: '+12025550123', role: 'ADMIN' };

function identity() {
  return { email: 'db08-' + randomUUID() + '@example.com', password: randomBytes(24).toString('hex') + 'Aa1!' };
}

export type Identity = ReturnType<typeof identity> & { id: string };
export type Fixtures = { donor: Identity; staff: Identity; bucket: string; url: string; publishable: string };

// Construct only after validating the pinned DB-06 hostname in postgresStagingHttp.
export function stagingFixtures(url: string, publishable: string, key: string) {
  assert.ok(/^sb_publishable_[\w.-]+$/.test(publishable) && /^sb_secret_[\w.-]+$/.test(key), 'Invalid staging keys');
  const bucket = 'zc-db08-' + randomUUID();
  const accounts = [identity(), identity()] as const;
  Object.assign(process.env, {
    SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: publishable, SUPABASE_STORAGE_SECRET_KEY: key,
    PROOF_STORAGE_DRIVER: 'supabase', SUPABASE_PROOF_BUCKET: bucket,
  });

  async function admin(path: string, method = 'GET', data?: object) {
    const result = await fetch(url + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { apikey: key, ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    if (!result.ok) {
      console.error('DB-08 fixture', method, path.split('/')[1], result.status);
      throw new Error('Staging fixture request failed');
    }
    if (method === 'DELETE') return result.body?.cancel();
    return result.json() as Promise<unknown>;
  }

  async function users() {
    return userList.parse(await admin(usersPath + '?page=1&per_page=10')).users;
  }

  async function buckets() {
    return bucketList.parse(await admin(bucketsPath));
  }

  async function checkEmpty() {
    assert.ok((await users()).length === 0 && (await buckets()).length === 0, 'Expected empty Auth and Storage');
  }

  async function createAccount(credentials: ReturnType<typeof identity>) {
    const result = user.parse(await admin(usersPath, 'POST', {
      ...credentials, email_confirm: true, user_metadata: metadata,
    }));
    assert.ok(result.email === credentials.email, 'Unexpected synthetic account');
    return { ...credentials, id: result.id };
  }

  async function provision() {
    await admin(bucketsPath, 'POST', {
      id: bucket, name: bucket, public: false, allowed_mime_types: ['image/png'], file_size_limit: 5242880,
    });
    assert.ok((await buckets()).some(item => item.id === bucket && !item.public), 'Expected private bucket');
    const donor = await createAccount(accounts[0]);
    const staff = await createAccount(accounts[1]);
    return { donor, staff, bucket, url, publishable };
  }

  // Re-discover only this run's random names in case a create response was lost.
  async function removeBucket() {
    if (!(await buckets()).some(item => item.id === bucket)) return;
    const objects = objectList.parse(await admin('/storage/v1/object/list/' + bucket, 'POST', { prefix: '', limit: 100 }));
    for (const { name } of objects) {
      assert.ok(isRemoteProof('/uploads/' + name) && name.endsWith('.png'), 'Unexpected object in fixture bucket');
      await admin('/storage/v1/object/' + bucket + '/' + name, 'DELETE');
    }
    await admin(bucketsPath + '/' + bucket, 'DELETE');
  }

  async function removeAccounts() {
    const owned = (await users()).filter(item => accounts.some(account => account.email === item.email));
    const results = await Promise.allSettled(owned.map(item => admin(usersPath + '/' + item.id, 'DELETE')));
    assert.ok(results.every(result => result.status === 'fulfilled'), 'Auth cleanup incomplete');
  }

  return async (run: (fixtures: Fixtures) => Promise<void>) => {
    await checkEmpty();
    try {
      await run(await provision());
    } finally {
      const results = await Promise.allSettled([removeAccounts(), removeBucket()]);
      assert.ok(results.every(result => result.status === 'fulfilled'), 'Check staging cleanup');
      await checkEmpty();
      console.log('DB-08 verified empty Auth and Storage');
    }
  };
}
