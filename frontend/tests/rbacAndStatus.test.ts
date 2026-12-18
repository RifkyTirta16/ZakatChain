import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_ROLES, canAccessPath, itemsForRole, rolesForPath, toRole, type Role } from '../src/components/layout/navConfig';
import { ON_CHAIN_NOTE, proofBadge, statusBadge } from '../src/components/ui/badgeStatus';

test('toRole validates known roles and rejects legacy or unknown role strings', () => {
  for (const role of ALL_ROLES) {
    assert.equal(toRole(role), role);
  }
  assert.equal(toRole('DONOR'), null);
  assert.equal(toRole('SUPERADMIN'), null);
  assert.equal(toRole(''), null);
  assert.equal(toRole(undefined), null);
});

test('itemsForRole enforces strict boundary between Muzakki (USER) and Staff/Auditor/Admin', () => {
  assert.deepEqual(itemsForRole(null), []);

  const userPaths = new Set(itemsForRole('USER').map((i) => i.path));
  assert.ok(userPaths.has('/dashboard'));
  assert.ok(userPaths.has('/calculator'));
  assert.ok(userPaths.has('/donate'));
  assert.ok(userPaths.has('/my-donations'));
  assert.ok(userPaths.has('/transparency'));
  assert.ok(userPaths.has('/campaigns'));
  assert.ok(userPaths.has('/verify'));
  assert.ok(userPaths.has('/profile'));
  assert.equal(userPaths.has('/new-record'), false);
  assert.equal(userPaths.has('/mapping'), false);
  assert.equal(userPaths.has('/mustahik'), false);
  assert.equal(userPaths.has('/explorer'), false);
  assert.equal(userPaths.has('/anomalies'), false);
  assert.equal(userPaths.has('/proofs'), false);
  assert.equal(userPaths.has('/audit'), false);
  assert.equal(userPaths.has('/roles'), false);

  for (const staffRole of ['AMIL', 'AUDITOR', 'ADMIN'] as const) {
    const staffPaths = new Set(itemsForRole(staffRole).map((i) => i.path));
    assert.equal(staffPaths.has('/calculator'), false, `${staffRole} should not see muzakki calculator nav`);
    assert.equal(staffPaths.has('/donate'), false, `${staffRole} should not see muzakki donate nav`);
    assert.equal(staffPaths.has('/my-donations'), false, `${staffRole} should not see muzakki donations nav`);
    assert.ok(staffPaths.has('/mustahik'), `${staffRole} should see mustahik nav`);
    assert.ok(staffPaths.has('/explorer'), `${staffRole} should see explorer nav`);
  }

  const amilPaths = new Set(itemsForRole('AMIL').map((i) => i.path));
  assert.ok(amilPaths.has('/new-record'));
  assert.equal(amilPaths.has('/proofs'), false);
  assert.equal(amilPaths.has('/reconciliation'), false);
  assert.equal(amilPaths.has('/roles'), false);

  const auditorPaths = new Set(itemsForRole('AUDITOR').map((i) => i.path));
  assert.equal(auditorPaths.has('/new-record'), false);
  assert.ok(auditorPaths.has('/proofs'));
  assert.ok(auditorPaths.has('/anomalies'));
  assert.ok(auditorPaths.has('/reconciliation'));
  assert.ok(auditorPaths.has('/audit'));
  assert.ok(auditorPaths.has('/export'));
  assert.equal(auditorPaths.has('/network'), false);
  assert.equal(auditorPaths.has('/roles'), false);

  const adminPaths = new Set(itemsForRole('ADMIN').map((i) => i.path));
  assert.ok(adminPaths.has('/new-record'));
  assert.ok(adminPaths.has('/proofs'));
  assert.ok(adminPaths.has('/network'));
  assert.ok(adminPaths.has('/roles'));
});

test('rolesForPath matches every guarded route in MainApp against the API RBAC matrix', () => {
  const expectedGuardedRoles: Record<string, Role[]> = {
    '/dashboard': ['USER', 'AMIL', 'AUDITOR', 'ADMIN'],
    '/donate': ['USER'],
    '/my-donations': ['USER'],
    '/new-record': ['AMIL', 'ADMIN'],
    '/mustahik': ['AMIL', 'AUDITOR', 'ADMIN'],
    '/mapping': ['AMIL', 'AUDITOR', 'ADMIN'],
    '/analytics': ['AMIL', 'AUDITOR', 'ADMIN'],
    '/explorer': ['AMIL', 'AUDITOR', 'ADMIN'],
    '/graph': ['AMIL', 'AUDITOR', 'ADMIN'],
    '/anomalies': ['AUDITOR', 'ADMIN'],
    '/proofs': ['AUDITOR', 'ADMIN'],
    '/reconciliation': ['AUDITOR', 'ADMIN'],
    '/audit': ['AUDITOR', 'ADMIN'],
    '/export': ['AUDITOR', 'ADMIN'],
    '/network': ['ADMIN'],
    '/roles': ['ADMIN'],
    '/profile': ['USER', 'AMIL', 'AUDITOR', 'ADMIN'],
  };

  for (const [path, expected] of Object.entries(expectedGuardedRoles)) {
    const actual = rolesForPath(path);
    assert.ok(actual.length > 0, `guarded path ${path} must declare explicit roles`);
    assert.deepEqual(actual, expected, `unexpected roles for ${path}`);
  }
});

test('canAccessPath enforces anonymous, role-specific, public, and safe deep-link boundaries', () => {
  // Public routes remain accessible to anonymous visitors and every authenticated role
  const publicTargets = ['/', '/transparency', '/transparency?page=2', '/programs', '/campaigns', '/campaigns/42', '/calculator', '/verify?query=abc'];
  for (const target of publicTargets) {
    assert.equal(canAccessPath(null, target), true, `anonymous should access public route ${target}`);
    for (const role of ALL_ROLES) {
      assert.equal(canAccessPath(role, target), true, `${role} should access public route ${target}`);
    }
  }

  // Anonymous users are blocked from every private workspace route
  for (const privatePath of ['/dashboard', '/donate', '/my-donations', '/new-record', '/mustahik', '/mapping', '/proofs', '/reconciliation', '/audit', '/export', '/network', '/roles', '/profile']) {
    assert.equal(canAccessPath(null, privatePath), false, `anonymous must not access ${privatePath}`);
  }

  // Per-role allowed and forbidden deep links
  assert.equal(canAccessPath('USER', '/donate?amount=50000'), true);
  assert.equal(canAccessPath('USER', '/my-donations'), true);
  assert.equal(canAccessPath('USER', '/new-record'), false);
  assert.equal(canAccessPath('USER', '/mapping'), false);
  assert.equal(canAccessPath('USER', '/proofs'), false);
  assert.equal(canAccessPath('USER', '/roles'), false);

  assert.equal(canAccessPath('AMIL', '/new-record?draft=7'), true);
  assert.equal(canAccessPath('AMIL', '/mustahik'), true);
  assert.equal(canAccessPath('AMIL', '/donate'), false);
  assert.equal(canAccessPath('AMIL', '/proofs'), false);
  assert.equal(canAccessPath('AMIL', '/roles'), false);

  assert.equal(canAccessPath('AUDITOR', '/proofs'), true);
  assert.equal(canAccessPath('AUDITOR', '/reconciliation'), true);
  assert.equal(canAccessPath('AUDITOR', '/audit'), true);
  assert.equal(canAccessPath('AUDITOR', '/new-record'), false);
  assert.equal(canAccessPath('AUDITOR', '/donate'), false);
  assert.equal(canAccessPath('AUDITOR', '/network'), false);
  assert.equal(canAccessPath('AUDITOR', '/roles'), false);

  assert.equal(canAccessPath('ADMIN', '/roles'), true);
  assert.equal(canAccessPath('ADMIN', '/network'), true);
  assert.equal(canAccessPath('ADMIN', '/new-record'), true);
  assert.equal(canAccessPath('ADMIN', '/reconciliation'), true);
  assert.equal(canAccessPath('ADMIN', '/donate'), false);
  assert.equal(canAccessPath('ADMIN', '/my-donations'), false);

  // Auth routes, unknown paths, open redirects, and traversal targets are rejected
  for (const invalidTarget of [
    '/login',
    '/register',
    '/forgot-password',
    '/reset-password',
    '/campaigns/',
    '/campaigns/1/edit',
    '/campaigns/../roles',
    '/unknown-route',
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '',
    null,
    undefined,
  ]) {
    assert.equal(canAccessPath('ADMIN', invalidTarget), false, `must reject redirect target ${String(invalidTarget)}`);
    assert.equal(canAccessPath('USER', invalidTarget), false, `must reject redirect target ${String(invalidTarget)}`);
  }
});

test('status badges map lifecycle, rejection, revocation, and server verification states and uphold blockchain truth invariant', () => {
  assert.equal(statusBadge, proofBadge);
  assert.match(ON_CHAIN_NOTE, /bukan kebenaran penerima/i);

  // Blockchain & on-chain lifecycle states
  assert.deepEqual(proofBadge('CONFIRMED'), { tone: 'primary', label: 'Tercatat On-Chain' });
  assert.deepEqual(proofBadge('PENDING_BLOCKCHAIN'), { tone: 'sky', label: 'Menunggu Pencatatan On-Chain' });
  assert.deepEqual(proofBadge('REVOKED'), { tone: 'danger', label: 'Dicabut On-Chain' });

  // Proof review & draft states
  assert.deepEqual(proofBadge('DRAFT'), { tone: 'neutral', label: 'Draf' });
  assert.deepEqual(proofBadge('PENDING'), { tone: 'warning', label: 'Menunggu' });
  assert.deepEqual(proofBadge('APPROVED'), { tone: 'gold', label: 'Bukti Disetujui' });
  assert.deepEqual(proofBadge('REJECTED'), { tone: 'danger', label: 'Ditolak' });

  // Explorer server verification verdicts (backend explorerController.evaluate)
  assert.deepEqual(statusBadge('VERIFIED'), { tone: 'success', label: 'Terverifikasi' });
  assert.deepEqual(statusBadge('PROOF_REJECTED'), { tone: 'danger', label: 'Bukti Ditolak' });
  assert.deepEqual(statusBadge('PROOF_PENDING'), { tone: 'warning', label: 'Menunggu Review Bukti' });
  assert.deepEqual(statusBadge('INTEGRITY_MISMATCH'), { tone: 'danger', label: 'Integritas Tidak Sesuai' });
  assert.deepEqual(statusBadge('INTEGRITY_UNAVAILABLE'), { tone: 'warning', label: 'Pemeriksaan Belum Lengkap' });
  assert.deepEqual(statusBadge('CHAIN_UNAVAILABLE'), { tone: 'warning', label: 'Sinkronisasi Node' });
  assert.deepEqual(statusBadge('NOT_FOUND_ON_CHAIN'), { tone: 'neutral', label: 'Belum On-Chain' });
  assert.deepEqual(statusBadge('HASH_ONLY'), { tone: 'primary', label: 'Hash Tercatat' });

  // Case normalization and unknown fallback
  assert.deepEqual(proofBadge(' revoked '), { tone: 'danger', label: 'Dicabut On-Chain' });
  assert.deepEqual(proofBadge('UNKNOWN_CUSTOM_STATE'), { tone: 'sky', label: 'Diproses' });
  assert.deepEqual(proofBadge(null), { tone: 'sky', label: 'Diproses' });
});
