import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isRemoteProof } from '../utils/proofStorage.js';

const user = z.object({ id: z.uuid(), email: z.email(), user_metadata: z.unknown() });
const userList = z.object({ users: z.array(user) });
const bucketList = z.array(z.object({ id: z.string(), public: z.boolean() }));
const objectList = z.array(z.object({ name: z.string() }));
const usersPath = '/auth/v1/admin/users';
const bucketsPath = '/storage/v1/bucket';
const metadata = { full_name: 'Contoh Sintetis', contact_phone: '+12025550123', role: 'ADMIN' };
const profile = z.object({ full_name: z.string(), contact_phone: z.string(), role: z.string() });

function identity() {
  return { email: 'db08-' + randomUUID() + '@example.com', password: randomBytes(24).toString('hex') + 'Aa1!' };
}

export type Identity = ReturnType<typeof identity> & { id: string };
export type Fixtures = { donor: Identity; staff: Identity; bucket: string; url: string; publishable: string };

// Construct only after validating the pinned DB-06 hostname in postgresStagingHttp.
export function stagingFixtures(url: string, publishable: string, key: string, recovery = false) {
  assert.ok(/^sb_publishable_[\w.-]+$/.test(publishable) && /^sb_secret_[\w.-]+$/.test(key), 'Invalid staging keys');
  const bucket = (recovery ? 'zc-db11-' : 'zc-db08-') + randomUUID();
  const managed = new Set<string>();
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

  async function createAccount(credentials: ReturnType<typeof identity>, original?: z.infer<typeof user>) {
    const result = user.parse(await admin(usersPath, 'POST', {
      ...credentials, id: original?.id, email_confirm: true,
      user_metadata: original ? profile.parse(original.user_metadata) : metadata,
    }));
    assert.ok(result.email === credentials.email, 'Unexpected synthetic account');
    if (original) assert.ok(result.id === original.id, 'Auth UUID changed');
    return { ...credentials, id: result.id };
  }

  async function createBucket(bucket: string) {
    managed.add(bucket);
    await admin(bucketsPath, 'POST', {
      id: bucket, name: bucket, public: false, allowed_mime_types: ['image/png'], file_size_limit: 5242880,
    });
    assert.ok((await buckets()).some(item => item.id === bucket && !item.public), 'Expected private bucket');
  }

  async function provision() {
    await createBucket(bucket);
    const donor = await createAccount(accounts[0]);
    const staff = await createAccount(accounts[1]);
    return { donor, staff, bucket, url, publishable };
  }

  // Re-discover only this run's random names in case a create response was lost.
  async function removeBucket(bucket: string) {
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

  async function recover(source: Fixtures) {
    assert.ok(recovery && managed.size === 1 && managed.has(source.bucket));
    const records = await users();
    assert.equal(records.length, 2);
    const saved = [source.donor, source.staff].map(account => {
      const record = records.find(item => item.id === account.id && item.email === account.email);
      assert.ok(record);
      assert.deepEqual(profile.parse(record.user_metadata), metadata);
      return record;
    });
    const target = 'zc-db11-' + randomUUID();
    await createBucket(target);
    await removeAccounts();
    assert.equal((await users()).length, 0);
    assert.ok(saved[0] && saved[1]);
    const donor = await createAccount({ email: saved[0].email, password: identity().password }, saved[0]);
    const staff = await createAccount({ email: saved[1].email, password: identity().password }, saved[1]);
    assert.ok(donor.password !== source.donor.password && staff.password !== source.staff.password);
    process.env.SUPABASE_PROOF_BUCKET = target;
    async function upload(name: string, bytes: Buffer) {
      assert.ok(isRemoteProof('/uploads/' + name) && name.endsWith('.png'));
      const result = await fetch(url + '/storage/v1/object/' + target + '/' + name, {
        method: 'POST', body: new Uint8Array(bytes), redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { apikey: key, 'Content-Type': 'image/png', 'x-upsert': 'false' },
      });
      await result.body?.cancel();
      assert.ok(result.ok, 'Restore upload failed');
    }
    return { donor, staff, url, publishable, bucket: target, upload };
  }

  return async (run: (fixtures: Fixtures, restore: () => ReturnType<typeof recover>) => Promise<void>) => {
    await checkEmpty();
    try {
      const source = await provision();
      await run(source, () => recover(source));
    } finally {
      const results = await Promise.allSettled([removeAccounts(), ...Array.from(managed, removeBucket)]);
      assert.ok(results.every(result => result.status === 'fulfilled'), 'Check staging cleanup');
      await checkEmpty();
      console.log('DB-08 verified empty Auth and Storage');
    }
  };
}
