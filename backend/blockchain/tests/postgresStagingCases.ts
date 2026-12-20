import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import type { PostgresDatabase } from '../models/postgresAdapter.js';
import { recordHash, type AuditRecord } from '../utils/recordIntegrity.js';

// Offline SQL generator. No connection string, credentials or automatic remote execution.
// Apply once to an explicitly approved empty staging project via apply_migration.
export function stagingBootstrap() {
  const schema = readFileSync(new URL('../models/postgresSchema.sql', import.meta.url), 'utf8');
  return `
DO $guard$
BEGIN
  IF to_regnamespace('zakatchain') IS NOT NULL OR to_regrole('zc_backend') IS NOT NULL
    OR EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p'))
  THEN RAISE EXCEPTION 'Expected an empty DB-06 staging project'; END IF;
END $guard$;
CREATE ROLE zc_backend NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE;
GRANT zc_backend TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
${schema}
REVOKE ALL ON SCHEMA zakatchain FROM anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA zakatchain FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA zakatchain FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA zakatchain FROM PUBLIC, anon, authenticated, service_role;
`;
}

// Explicit synthetic IDs keep sequence counters untouched even on rollback.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const fixture: AuditRecord = {
  id: 606, amount: 125000, donor_name: null, recipient_name: 'DB06 Sintetis', category: 'Konsumsi',
  region: 'Multi-Wilayah (2 daerah)', timestamp: '2025-12-31 17:00:00', proof_url: '/uploads/db06.png',
  file_hash: createHash('sha256').update(png).digest('hex'), audit_hash: null,
  audit_salt: 'v2:db06-synthetic', campaign_id: 606, mustahik_id: null,
};
const allocations = [
  { region: 'Bali', amount: 75000, notes: null },
  { region: 'Aceh', amount: 50000, notes: 'DB06' },
];
const expectedHash = recordHash(fixture, allocations);

const checkPermissions = `
  IF (SELECT count(*) FROM pg_class WHERE relnamespace='zakatchain'::regnamespace
      AND relkind='r' AND relrowsecurity) <> 16 OR
     (SELECT count(*) FROM pg_policies WHERE schemaname='zakatchain' AND policyname='api_only'
      AND roles=ARRAY['zc_backend']::name[]) <> 16 OR
     (SELECT count(*) FROM pg_constraint WHERE connamespace='zakatchain'::regnamespace
      AND contype='f' AND convalidated) <> 12 OR
     (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON t.tgrelid=c.oid
      WHERE c.relnamespace='zakatchain'::regnamespace AND NOT t.tgisinternal AND t.tgenabled IN ('O','A')) <> 6
  THEN RAISE EXCEPTION 'Schema protections missing'; END IF;

  FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF has_schema_privilege(api_role,'zakatchain','USAGE,CREATE') OR
       pg_has_role(api_role,'zc_backend','MEMBER') OR EXISTS (
         SELECT FROM pg_class c WHERE c.relnamespace='zakatchain'::regnamespace AND c.relkind IN ('r','v')
           AND has_table_privilege(api_role,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
    THEN RAISE EXCEPTION 'Unexpected API role access'; END IF;
    EXECUTE format('SET LOCAL ROLE %I',api_role);
    BEGIN
      EXECUTE 'SELECT 1 FROM zakatchain.transactions LIMIT 1';
      RAISE EXCEPTION 'API role could read reports';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    RESET ROLE;
  END LOOP;

  SET LOCAL ROLE zc_backend;
  SET LOCAL search_path = zakatchain;
  IF current_user <> 'zc_backend' OR current_schema() IS DISTINCT FROM 'zakatchain'
     OR EXISTS (SELECT FROM pg_roles WHERE rolname=current_user AND
       (rolsuper OR rolbypassrls OR rolcanlogin OR rolcreaterole OR rolcreatedb))
     OR has_schema_privilege('zakatchain','CREATE')
     OR has_table_privilege('transactions','DELETE,TRUNCATE')
     OR has_table_privilege('audit_logs','UPDATE,DELETE,TRUNCATE')
  THEN RAISE EXCEPTION 'Unexpected staging privileges'; END IF;`;

const checkSettlement = `
    INSERT INTO campaigns(id,title,target_amount) VALUES(606,'DB06',500000);
    INSERT INTO payments(id,payment_session_id,amount,status) VALUES(606,'db06-session',125000,'CONFIRMED');
    INSERT INTO donations(id,campaign_id,amount,payment_reference,status)
      VALUES(606,606,125000,'db06-session','CONFIRMED');
    INSERT INTO payment_events(id,donation_id,provider_tx_id,event_type)
      VALUES(606,606,'db06-event','SUCCESS');
    UPDATE campaigns SET current_amount=current_amount+125000 WHERE id=606;
    BEGIN
      UPDATE campaigns SET current_amount=current_amount+125000 WHERE id=606;
      INSERT INTO payment_events(id,donation_id,provider_tx_id,event_type)
        VALUES(607,606,'db06-event','SUCCESS');
      RAISE EXCEPTION 'Duplicate provider event accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    IF (SELECT current_amount FROM campaigns WHERE id=606) IS DISTINCT FROM 125000
       OR (SELECT count(*) FROM payment_events WHERE donation_id=606) <> 1
    THEN RAISE EXCEPTION 'Duplicate credit'; END IF;`;

const checkReport = `
    INSERT INTO transactions(id,amount,recipient_name,category,region,timestamp,proof_url,
      file_hash,audit_salt,campaign_id,blockchain_status)
      VALUES(606,125000,'DB06 Sintetis','Konsumsi','Multi-Wilayah (2 daerah)','2025-12-31 17:00:00',
        '/uploads/db06.png','${fixture.file_hash}','v2:db06-synthetic',606,'PENDING_BLOCKCHAIN');
    INSERT INTO transaction_allocations(id,transaction_id,region,amount,notes)
      VALUES (608,606,'Aceh',50000,'DB06'),(607,606,'Bali',75000,NULL);
    UPDATE transactions SET audit_hash='${expectedHash}' WHERE id=606;
    BEGIN
      UPDATE transactions SET amount=1 WHERE id=606;
      RAISE EXCEPTION 'Report edit accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
      UPDATE transaction_allocations SET amount=1 WHERE id=607;
      RAISE EXCEPTION 'Allocation edit accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      INSERT INTO transaction_allocations(id,transaction_id,region,amount) VALUES(609,606,'Bali',1);
      RAISE EXCEPTION 'Late allocation accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
      UPDATE transactions SET blockchain_status='CONFIRMED' WHERE id=606;
      INSERT INTO audit_logs(id,actor_id,action,entity_type) VALUES(606,-606,'DB06','TRANSACTION');
      RAISE EXCEPTION 'Missing audit actor accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    IF (SELECT blockchain_status FROM transactions WHERE id=606) IS DISTINCT FROM 'PENDING_BLOCKCHAIN'
    THEN RAISE EXCEPTION 'Audit failure left partial confirmation'; END IF;
    UPDATE transactions SET blockchain_status='CONFIRMED' WHERE id=606;
    UPDATE transactions SET blockchain_status='REVOKED',proof_status='REJECTED' WHERE id=606;
    BEGIN
      UPDATE transactions SET blockchain_status='CONFIRMED' WHERE id=606;
      RAISE EXCEPTION 'Revoked report reactivated';
    EXCEPTION WHEN check_violation THEN NULL;
    END;`;

// A PL/pgSQL exception rolls back the fixture subtransaction even if the SQL API
// auto-commits the outer statement. Only the synthetic snapshot survives in memory.
const stagingProbe = `
DO $probe$
DECLARE api_role text; snapshot jsonb; relation regclass; occupied boolean;
BEGIN
  ${checkPermissions}
  FOR relation IN SELECT oid FROM pg_class WHERE relnamespace='zakatchain'::regnamespace AND relkind='r' LOOP
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM %s)',relation) INTO occupied;
    IF occupied THEN RAISE EXCEPTION 'DB-06 requires empty staging tables'; END IF;
  END LOOP;
  BEGIN
    ${checkSettlement}
    ${checkReport}
    SELECT jsonb_build_object('report',to_jsonb(t),'allocations',(
      SELECT jsonb_agg(jsonb_build_object('region',region,'amount',amount,'notes',notes) ORDER BY id)
      FROM transaction_allocations WHERE transaction_id=t.id)) INTO STRICT snapshot
    FROM transactions t WHERE t.id=606;
    RAISE SQLSTATE 'ZC006';
  EXCEPTION WHEN SQLSTATE 'ZC006' THEN NULL;
  END;
  IF snapshot IS NULL OR EXISTS(SELECT FROM transactions) OR EXISTS(SELECT FROM transaction_allocations)
    OR EXISTS(SELECT FROM campaigns) OR EXISTS(SELECT FROM donations) OR EXISTS(SELECT FROM payments)
    OR EXISTS(SELECT FROM payment_events) OR EXISTS(SELECT FROM audit_logs)
  THEN RAISE EXCEPTION 'Synthetic rollback failed'; END IF;
  RESET ROLE;
  PERFORM set_config('zc.db06_result',snapshot::text,true);
END $probe$;`;

const stagingReadout = "SELECT current_setting('zc.db06_result', true)::jsonb AS db06";
const savepoint = 'SAVEPOINT db06_fixture';
const discard = 'ROLLBACK TO SAVEPOINT db06_fixture';

// The hosted SQL runner receives the whole transaction in one request.
// Keep the inner rollback as a second guard if a client strips transaction control.
export const stagingTransaction = `BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
${savepoint};
${stagingProbe}
${stagingReadout};
${discard};
ROLLBACK;`;

type Snapshot = {
  report: AuditRecord & { blockchain_status: string };
  allocations: typeof allocations;
};

export function verifyStaging(snapshot: Snapshot) {
  assert.equal(snapshot.report.blockchain_status, 'REVOKED');
  assert.equal(snapshot.report.proof_status, 'REJECTED');
  assert.deepEqual(snapshot.allocations, allocations);
  const actual = recordHash(snapshot.report, snapshot.allocations);
  assert.equal(snapshot.report.audit_hash, actual);
  assert.equal(actual, expectedHash);
  assert.equal(ethers.id(actual), ethers.id(expectedHash));
}

export async function rehearseStaging(admin: PostgresDatabase) {
  const rollback = new Error('Discard local DB-06 rehearsal');
  await assert.rejects(admin.transaction(async () => {
    await admin.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;');
    await admin.exec(stagingBootstrap());
    await admin.exec(savepoint);
    await admin.exec(stagingProbe);
    const result = await admin.get<{ db06: Snapshot }>(stagingReadout);
    await admin.exec(discard);
    assert.ok(result?.db06);
    verifyStaging(result.db06);
    throw rollback;
  }), error => error === rollback);
  assert.deepEqual(await admin.get(`SELECT to_regnamespace('zakatchain') IS NULL
    AND to_regrole('zc_backend') IS NULL AS empty`), { empty: true });
}
