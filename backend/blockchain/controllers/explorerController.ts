import { donationMatch, timeBucket } from '../models/sqlDialect.js';
import { Request, Response } from 'express';
import {
  getContractAddress,
  getBlockchainProvider,
  getZakatContract,
  resolveNetworkName,
  withTimeout,
} from '../utils/web3.js';
import { checkRecord, matchesRecord, loadAllocations, type Integrity } from '../utils/recordIntegrity.js';
import { ethers } from 'ethers';

const normalizeHash = (value: string): string | null => {
  const stripped = value.startsWith('0x') || value.startsWith('0X') ? value.slice(2) : value;
  if (!/^[a-f0-9]{64}$/i.test(stripped)) return null;
  return stripped.toLowerCase();
};

const findTxByAnyHash = async (db: any, bareLowerHash: string) => {
  const withPrefix = `0x${bareLowerHash}`;
  return db.get(
    `SELECT * FROM transactions
     WHERE LOWER(REPLACE(COALESCE(audit_hash, ''), '0x', '')) = ?
        OR LOWER(COALESCE(tx_hash, '')) = ?
        OR LOWER(COALESCE(revoke_tx_hash, '')) = ?
     ORDER BY id DESC
     LIMIT 1`,
    [bareLowerHash, withPrefix, withPrefix]
  );
};

type State = 'completed' | 'pending' | 'danger' | 'warning';
type Checks = {
  integrity: Integrity | null;
  proofStatus: string | null;
  exists: boolean;
  revoked: boolean;
  chainUnavailable: boolean;
};

function evaluate(checks: Checks) {
  const { integrity, proofStatus, exists, revoked, chainUnavailable } = checks;
  const result = (status: string, tone: string, label: string, summary: string) =>
    ({ status, verdict: { tone, label, summary } });
  if (revoked) return result('REVOKED', 'danger', 'Catatan Dicabut', 'Hash laporan telah dicabut.');
  if (integrity === 'MISMATCH') return result('INTEGRITY_MISMATCH', 'danger', 'Integritas Tidak Sesuai',
    'Isi laporan atau berkas bukti tidak sesuai dengan hash yang tersimpan. Hubungi auditor.');
  if (integrity === 'UNAVAILABLE') return result('INTEGRITY_UNAVAILABLE', 'warning', 'Pemeriksaan Belum Lengkap',
    'Hash atau berkas bukti belum dapat diperiksa. Integritas laporan belum dapat dikonfirmasi.');
  if (proofStatus === 'REJECTED') return result('PROOF_REJECTED', 'danger', 'Bukti Ditolak Auditor',
    'Laporan ini tidak dihitung sebagai penyaluran yang disetujui.');
  if (chainUnavailable) return result('CHAIN_UNAVAILABLE', 'warning', 'Jaringan Tidak Terjangkau',
    'Pencatatan hash di Ethereum belum dapat diperiksa. Coba lagi nanti.');
  if (!exists) return result('NOT_FOUND_ON_CHAIN', 'info', 'Hash Belum Ditemukan',
    'Hash ini belum ditemukan pada smart contract yang diperiksa.');
  if (integrity === null) return result('HASH_ONLY', 'info', 'Hash Tercatat',
    'Tidak ada laporan lokal untuk memeriksa isi dan persetujuan bukti.');
  if (proofStatus !== 'APPROVED') return result('PROOF_PENDING', 'info', 'Menunggu Review Bukti',
    'Hash tercatat di Ethereum. Bukti masih menunggu persetujuan auditor.');
  return result('VERIFIED', 'success', 'Hash Laporan Cocok',
    'Hash yang dihitung ulang cocok dengan hash tercatat di Ethereum dan bukti telah disetujui auditor.');
}

function buildTimeline(checks: Checks, recordedAt: string | null, chainTime: bigint) {
  const { integrity, proofStatus, exists, chainUnavailable, revoked } = checks;
  const step = (step: string, state: State, detail: string, timestamp: string | null = null) =>
    ({ step, state, detail, timestamp });
  const matched = integrity && matchesRecord(integrity);
  return [
    step('Laporan Penyaluran', integrity ? 'completed' : 'pending',
      integrity ? 'Arsip laporan ditemukan.' : 'Arsip lokal tidak ditemukan.', recordedAt),
    step('Verifikasi Bukti', proofStatus === 'APPROVED' ? 'completed' : proofStatus === 'REJECTED' ? 'danger' : 'pending',
      proofStatus === 'APPROVED' ? 'Bukti disetujui auditor.' : proofStatus === 'REJECTED' ? 'Bukti ditolak auditor.' : 'Belum disetujui.'),
    step('Hitung Ulang Hash', matched ? 'completed' : integrity === 'MISMATCH' ? 'danger' : 'warning',
      matched ? 'Data yang dicakup hash cocok.' : 'Kecocokan data belum dapat dikonfirmasi.'),
    step('Pencatatan di Ethereum', revoked ? 'danger' : chainUnavailable ? 'warning' : exists ? 'completed' : 'pending',
      revoked ? 'Hash dicabut.' : chainUnavailable ? 'Jaringan tidak terjangkau.' : exists ? 'Hash tercatat.' : 'Hash belum ditemukan.',
      chainTime > 0n ? new Date(Number(chainTime) * 1000).toISOString() : null),
  ];
}

export const verifyReportProof = async (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id : undefined;
  const hash = typeof req.params.hash === 'string' ? req.params.hash : undefined;
  const rawQuery = typeof req.params.query === 'string' ? req.params.query.trim() : undefined;
  const { db } = req;

  try {
    let targetHash: string | null = null;
    let dbInfo: any = null;
    let resolvedVia: 'tx_id' | 'audit_hash' | 'tx_hash' | 'bsz' = 'audit_hash';
    let donationRef: string | null = null;

    if (rawQuery !== undefined) {
      if (!rawQuery || rawQuery.length > 128) {
        return res.status(400).json({ error: 'Nomor laporan, BSZ, atau hash tidak valid' });
      }
      const bszMatch = rawQuery.match(/^BSZ-(\d{4})-(\d+)$/i);
      const txIdMatch = rawQuery.match(/^(?:#|ZC-TX-)?(\d+)$/i);
      const maybeHex = normalizeHash(rawQuery);

      if (bszMatch) {
        resolvedVia = 'bsz';
        const donationId = Number(bszMatch[2]);
        if (!Number.isSafeInteger(donationId) || donationId < 1) {
          return res.status(400).json({ error: 'Nomor BSZ tidak valid' });
        }
        const donation = await db.get(
          `SELECT id, campaign_id, status, timestamp FROM donations
           WHERE id = ? AND ${timeBucket(db, 'timestamp', 'year', true)} = ?`,
          [donationId, bszMatch[1]]
        );
        if (!donation) {
          return res.status(404).json({ error: 'Nomor BSZ tidak ditemukan di sistem' });
        }
        donationRef = `BSZ-${bszMatch[1]}-${String(donation.id).padStart(5, '0')}`;
        if (donation.status === 'CONFIRMED') {
          // A pooled campaign has no direct donation-to-report foreign key.
          dbInfo = await db.get(
            `SELECT * FROM transactions WHERE proof_status = 'APPROVED'
               AND COALESCE(blockchain_status, '') != 'REVOKED'
               AND ${donationMatch(db)}
             ORDER BY timestamp DESC, id DESC LIMIT 1`,
            [donation.campaign_id, donation.timestamp]
          );
        }
        if (!dbInfo) {
          return res.json({
            verified: false,
            verified_as: 'audit_hash_present_on_chain',
            resolved_via: 'bsz',
            donation_reference: donationRef,
            network: { chainId: null, networkName: 'Menunggu Penyaluran', contractAddress: getContractAddress() },
            blockchain: { exists: false, timestamp: '0', revoked: false, formattedHash: null, unavailable: false },
            database: null,
            data: null,
            match: false,
            status: donation.status === 'CONFIRMED' ? 'AWAITING_REPORT' : 'DONATION_UNCONFIRMED',
            verdict: {
              label: donation.status === 'CONFIRMED' ? 'Dana Terhimpun, Menunggu Penyaluran' : 'Donasi Belum Terkonfirmasi',
              tone: 'info',
              summary:
                donation.status === 'CONFIRMED'
                  ? 'Donasi terkonfirmasi. Belum ada laporan program yang disetujui sejak waktu donasi.'
                  : 'Pembayaran donasi untuk nomor BSZ ini belum terkonfirmasi.',
            },
            timeline: [],
          });
        }
        targetHash = normalizeHash(String(dbInfo.audit_hash ?? '')) ?? String(dbInfo.audit_hash ?? '');
      } else if (txIdMatch) {
        resolvedVia = 'tx_id';
        const numericId = Number(txIdMatch[1]);
        dbInfo = await (db as any).get('SELECT * FROM transactions WHERE id = ?', [numericId]);
        if (!dbInfo) {
          return res.status(404).json({ error: 'Report not found in database' });
        }
        targetHash = normalizeHash(String(dbInfo.audit_hash ?? '')) ?? String(dbInfo.audit_hash ?? '');
      } else if (maybeHex) {
        dbInfo = await findTxByAnyHash(db, maybeHex);
        if (dbInfo) {
          const bareAudit = normalizeHash(String(dbInfo.audit_hash ?? ''));
          resolvedVia = bareAudit === maybeHex ? 'audit_hash' : 'tx_hash';
          targetHash = bareAudit ?? maybeHex;
        } else {
          targetHash = maybeHex;
        }
      } else {
        return res.status(400).json({
          error: 'Masukkan ID laporan (mis. 1), nomor BSZ (BSZ-2026-1), atau hash SHA-256 / tx hash yang valid.',
        });
      }
    } else if (hash) {
      const normalized = normalizeHash(hash);
      if (!normalized) {
        return res.status(400).json({ error: 'Audit hash must be a 32-byte hexadecimal value' });
      }
      dbInfo = await findTxByAnyHash(db, normalized);
      if (dbInfo) {
        const bareAudit = normalizeHash(String(dbInfo.audit_hash ?? ''));
        resolvedVia = bareAudit === normalized ? 'audit_hash' : 'tx_hash';
        targetHash = bareAudit ?? normalized;
      } else {
        targetHash = normalized;
      }
    } else {
      resolvedVia = 'tx_id';
      if (!id || !/^\d+$/.test(id) || Number(id) < 1) {
        return res.status(400).json({ error: 'A valid transaction ID or audit hash is required' });
      }
      dbInfo = await (db as any).get('SELECT * FROM transactions WHERE id = ?', [Number(id)]);
      if (!dbInfo) {
        return res.status(404).json({ error: 'Report not found in database' });
      }
      targetHash = normalizeHash(String(dbInfo.audit_hash ?? '')) ?? String(dbInfo.audit_hash ?? '');
    }

    if (typeof targetHash !== 'string' || targetHash.length === 0) {
      return res.status(400).json({ error: 'Report has no usable audit hash' });
    }

    const formattedHash = ethers.id(targetHash);

    let exists = false;
    let timestamp = 0n;
    let revoked = false;
    let chainUnavailable = false;
    let chainId: number | null = null;
    let provider: ReturnType<typeof getBlockchainProvider> | null = null;

    try {
      provider = getBlockchainProvider();
      const contract = getZakatContract(provider);
      const [reportInfo, network] = await withTimeout(
        Promise.all([contract.verifyReport(formattedHash), provider.getNetwork()]),
        5000,
        'explorer verifyReport'
      );
      exists = reportInfo[0];
      timestamp = reportInfo[1];
      revoked = reportInfo[2];
      chainId = Number(network.chainId);
    } catch (chainError: any) {
      console.error(`[EXPLORER CHAIN ERROR] ${chainError?.message}`);
      chainUnavailable = true;
    } finally {
      provider?.destroy();
    }

    // An auditor may have rejected the proof while the RPC was pending.
    if (dbInfo) {
      const current = await db.get('SELECT * FROM transactions WHERE id = ?', [dbInfo.id]);
      if (!current || current.audit_hash !== dbInfo.audit_hash) {
        return res.status(409).json({ error: 'Laporan berubah saat diperiksa. Silakan coba lagi.' });
      }
      dbInfo = current;
    }
    const allocations = dbInfo ? await loadAllocations(db, dbInfo.id) : [];
    const integrity = dbInfo ? await checkRecord(db, dbInfo, allocations) : null;
    const checks: Checks = {
      integrity, proofStatus: dbInfo?.proof_status ?? null, exists, chainUnavailable,
      revoked: revoked || dbInfo?.blockchain_status === 'REVOKED',
    };
    const { status, verdict } = evaluate(checks);
    const timeline = buildTimeline(checks, dbInfo?.timestamp ?? null, timestamp);
    const database = dbInfo
      ? {
          id: dbInfo.id,
          amount: dbInfo.amount,
          category: dbInfo.category,
          region: dbInfo.region,
          timestamp: dbInfo.timestamp,
          status: dbInfo.blockchain_status,
          blockchain_status: dbInfo.blockchain_status,
          auditHash: dbInfo.audit_hash,
          audit_hash: dbInfo.audit_hash,
          tx_hash: dbInfo.tx_hash,
          block_number: dbInfo.block_number ?? null,
          proof_status: dbInfo.proof_status ?? null,
          revoke_tx_hash: dbInfo.revoke_tx_hash ?? null,
          allocations: allocations.map(({ region, amount }) => ({ region, amount })),
        }
      : null;

    return res.json({
      verified: status === 'VERIFIED',
      integrity,
      verified_as: 'audit_hash_present_on_chain',
      resolved_via: resolvedVia,
      ...(donationRef ? { donation_reference: donationRef, report_scope: 'CAMPAIGN_POOL' } : {}),
      network: {
        chainId,
        networkName: resolveNetworkName(chainId),
        contractAddress: getContractAddress(),
      },
      blockchain: {
        exists,
        timestamp: timestamp.toString(),
        revoked,
        formattedHash,
        unavailable: chainUnavailable,
      },
      database,
      data: database,
      match: !checks.revoked && exists && integrity !== null && matchesRecord(integrity),
      status,
      verdict,
      timeline,
    });
  } catch (error: any) {
    console.error(`[EXPLORER ERROR] ${error?.message}`);
    res.status(500).json({ error: 'Blockchain verification failed' });
  }
};
