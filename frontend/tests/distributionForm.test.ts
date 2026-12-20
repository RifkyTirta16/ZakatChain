import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDistributionFormData, editedMustahikId, nameLengthError, validateDistributionInput,
} from '../src/components/distribution/distributionFormUtils';

const fields = {
  amountDigits: '1000000000000', recipientName: 'Nama Satu', donorName: '', mustahikId: '42',
  campaignId: '', category: 'Konsumsi', province: 'Jawa Barat', city: 'Bandung',
  multiRegion: false, allocations: [],
};

test('changing a recipient sends manual input without the previous link', () => {
  assert.equal(editedMustahikId('42', fields.recipientName, ' Nama Satu '), '42');
  const recipientName = 'Nama Dua';
  const mustahikId = editedMustahikId('42', fields.recipientName, recipientName);
  const data = buildDistributionFormData(
    { ...fields, recipientName, mustahikId }, { id: 1, version: 1 }, new File([], 'test.png'),
  );
  assert.equal(data.get('recipient_name'), recipientName);
  assert.equal(data.has('mustahik_id'), false);
});

test('draft name limits apply to both names', () => {
  for (const key of ['donorName', 'recipientName']) {
    assert.equal(nameLengthError({ ...fields, [key]: 'a'.repeat(200) }), undefined);
    assert.ok(nameLengthError({ ...fields, [key]: 'a'.repeat(201) }));
  }
});

test('finalization accepts the rupiah ceiling and rejects overflow', () => {
  assert.deepEqual(validateDistributionInput(fields), {});
  assert.ok(validateDistributionInput({ ...fields, amountDigits: '1000000000001' }).amount);
});
