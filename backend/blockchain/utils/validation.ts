
import { z } from 'zod';

/**
 * Shared helpers. Field names and accepted values deliberately match the
 * existing frontend payloads (NewDistributionRecord.tsx, App.tsx) so this
 * stays backward compatible.
 */

const MAX_TEXT = 200;

/** Trims input and rejects empty strings produced by whitespace-only values. */
const trimmedString = (max = MAX_TEXT) =>
  z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length > 0, { message: 'Wajib diisi' })
    .refine((value) => value.length <= max, { message: `Maksimal ${max} karakter` });

/**
 * Amounts arrive as multipart form strings ("500000") and as JSON numbers.
 * Rejecting non-finite and negative values here prevents NaN reaching SQLite.
 */
export const RupiahSchema = z.preprocess(
  value => typeof value === 'string' && /^\d+(?:\.0+)?$/.test(value.trim()) ? Number(value) : value,
  z
    .number({ message: 'Nominal harus berupa angka' })
    .int('Nominal harus berupa rupiah bulat')
    .positive('Nominal harus lebih besar dari 0')
    .max(1_000_000_000_000, 'Nominal melebihi batas yang diizinkan')
);

export const CATEGORIES = ['Konsumsi', 'Kesehatan', 'Pendidikan', 'Modal Usaha'] as const;
export const ASNAF_CATEGORIES = [
  'Fakir',
  'Miskin',
  'Amil',
  'Muallaf',
  'Riqab',
  'Gharimin',
  'Fisabilillah',
  'Ibnu Sabil',
] as const;

const optionalPositiveInt = z.preprocess(
  (val) => (val === '' || val === null || val === undefined ? undefined : typeof val === 'string' ? Number(val) : val),
  z.number({ message: 'ID harus berupa angka' }).int().positive().optional()
);

const allocationItemSchema = z.object({
  region: trimmedString(MAX_TEXT).refine((value) => value.length >= 2, {
    message: 'Wilayah alokasi harus diisi',
  }),
  amount: RupiahSchema,
  notes: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length <= 200, { message: 'Catatan maksimal 200 karakter' })
    .optional(),
});

const draftId = z.string().regex(/^\d{0,15}$/);
const draftLocation = z.object({
  province: z.string().max(MAX_TEXT),
  city: z.string().max(MAX_TEXT),
  amountDigits: draftId,
}).strict();

export const DraftFieldsSchema = draftLocation.extend({
  donorName: z.string().max(MAX_TEXT),
  recipientName: z.string().max(MAX_TEXT),
  category: z.enum(CATEGORIES),
  campaignId: draftId,
  mustahikId: draftId,
  multiRegion: z.boolean(),
  allocations: z.array(draftLocation).min(2).max(20),
}).strict().refine(fields => Boolean(fields.amountDigits || fields.recipientName.trim() ||
  fields.donorName.trim() || fields.province || fields.campaignId || fields.mustahikId ||
  fields.allocations.some(row => row.province || row.amountDigits)), 'Isi setidaknya satu data penyaluran.');

export const DraftSaveSchema = z.object({
  fields: DraftFieldsSchema,
  current: z.object({ id: z.number().int().positive(), version: z.number().int().positive() }).optional(),
}).strict();

export const TransactionSchema = z.object({
  amount: RupiahSchema,
  donor_name: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length <= MAX_TEXT, { message: `Maksimal ${MAX_TEXT} karakter` })
    .optional(),
  recipient_name: z
    .string({ message: 'Nama penerima wajib diisi' })
    .transform((value) => value.trim())
    .refine((value) => value.length >= 3, { message: 'Nama penerima minimal 3 karakter' })
    .refine((value) => value.length <= MAX_TEXT, { message: `Maksimal ${MAX_TEXT} karakter` }),
  category: z.enum(CATEGORIES, { message: 'Kategori tidak valid' }),
  region: trimmedString(MAX_TEXT).refine((value) => value.length >= 2, {
    message: 'Wilayah harus diisi',
  }),
  campaign_id: optionalPositiveInt,
  mustahik_id: optionalPositiveInt,
  allocations: z.preprocess(
    (val) => {
      if (val === undefined || val === null || val === '') return undefined;
      if (typeof val === 'string') {
        try {
          return JSON.parse(val);
        } catch {
          return val;
        }
      }
      return val;
    },
    z.array(allocationItemSchema).min(1).max(20).optional()
  ),
  // Accepted for compatibility, but the server always derives proof_url from the
  // uploaded file; a client-supplied value is never persisted.
  proof_url: z.string().max(500).optional(),
  // Multer puts real files in req.file. A body field indicates a lost or malformed upload.
  proof_file: z.never({ message: 'Berkas bukti tidak diterima. Pilih ulang berkas dan coba lagi.' }).optional(),
  proof_expected: z.literal('1').optional(),
  draft_id: optionalPositiveInt,
  draft_version: optionalPositiveInt,
}).refine(row => (row.draft_id === undefined) === (row.draft_version === undefined), {
  path: ['draft_id'], message: 'ID dan versi draf harus disertakan bersama.',
});

export type TransactionInput = z.infer<typeof TransactionSchema>;

export const ProofStatusSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED'], { message: 'Status harus APPROVED atau REJECTED' }),
  reason: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length <= 500, { message: 'Alasan maksimal 500 karakter' })
    .optional(),
});

export const AnomalyResolutionSchema = z.object({
  status: z.enum(['OPEN', 'RESOLVED', 'CLOSED'], { message: 'Status anomali tidak valid' }),
  follow_up: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length <= 500, { message: 'Tindak lanjut maksimal 500 karakter' })
    .optional(),
});

export const CampaignSchema = z.object({
  title: trimmedString(MAX_TEXT),
  description: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length <= 2000, { message: 'Deskripsi maksimal 2000 karakter' })
    .optional(),
  target_amount: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() !== '' ? Number(val) : val),
    z
      .number({ message: 'Target harus berupa angka' })
      .finite('Target harus berupa angka yang valid')
      .positive('Target harus lebih besar dari 0')
  ),
  deadline: z.preprocess(
    (val) => (val === null || val === undefined || (typeof val === 'string' && val.trim() === '') ? undefined : val),
    z
      .string()
      .refine((value) => !Number.isNaN(Date.parse(value)), { message: 'Tanggal tenggat tidak valid' })
      .optional()
  ),
});

export const CampaignUpdateSchema = z
  .object({
    title: trimmedString(MAX_TEXT).optional(),
    description: z
      .string()
      .transform((value) => value.trim())
      .refine((value) => value.length <= 2000, { message: 'Deskripsi maksimal 2000 karakter' })
      .optional(),
    target_amount: z
      .preprocess(
        (val) => (typeof val === 'string' && val.trim() !== '' ? Number(val) : val),
        z
          .number({ message: 'Target harus berupa angka' })
          .finite('Target harus berupa angka yang valid')
          .positive('Target harus lebih besar dari 0')
      )
      .optional(),
    deadline: z.preprocess(
      (val) => (val === '' ? null : val),
      z
        .union([
          z.null(),
          z.string().refine((value) => !Number.isNaN(Date.parse(value)), { message: 'Tanggal tenggat tidak valid' }),
        ])
        .optional()
    ),
    status: z.enum(['ACTIVE', 'CLOSED', 'COMPLETED'], { message: 'Status kampanye tidak valid' }).optional(),
  })
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: 'Minimal satu field harus diperbarui',
  });

const sessionReference = z.string().trim().min(1).max(120);
export const WebhookSchema = z.object({
  donation_id: z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)]).pipe(z.number().int().positive()).optional(),
  session_id: sessionReference.optional(),
  payment_session_id: sessionReference.optional(),
  provider_tx_id: z.string().trim().min(1).max(200),
  status: z.enum(['SUCCESS', 'FAILED']),
  amount: RupiahSchema.optional(),
}).refine(data => data.donation_id || data.session_id || data.payment_session_id)
  .refine(data => !data.session_id || !data.payment_session_id || data.session_id === data.payment_session_id)
  .refine(data => data.status !== 'SUCCESS' || data.amount !== undefined);

export const DokuNotificationSchema = z.object({
  order: z.object({ invoice_number: sessionReference, amount: RupiahSchema.optional() }),
  transaction: z.object({
    status: z.string().toUpperCase().pipe(z.enum(['SUCCESS', 'PAID', 'FAILED', 'EXPIRED', 'PENDING'])),
    original_request_id: z.string().trim().min(1).max(180).optional(),
  }),
});

export const PaymentIntentSchema = z.object({
  campaign_id: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() !== '' ? Number(val) : val),
    z.number({ message: 'ID kampanye tidak valid' }).int().positive().optional()
  ).optional(),
  amount: RupiahSchema,
  donor_name: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length <= MAX_TEXT, { message: `Maksimal ${MAX_TEXT} karakter` })
    .optional(),
  // `program_id` is accepted for backward compatibility with older clients.
  program_id: z.string().max(120).optional(),
});

const nullableMetric = z.number().finite().nullable().optional();

const indicatorMetricGroup = z.record(z.string(), nullableMetric).optional();

export const PovertyImportSchema = z.object({
  data: z
    .array(
      z
        .object({
          region_code: trimmedString(32),
          region_name: trimmedString(MAX_TEXT),
          province_code: z.string().trim().max(32).optional(),
          province_name: z.string().transform((value) => value.trim()).optional(),
          level: z.string().trim().max(64).optional(),
          poverty_rate: z.preprocess(
            (val) => (typeof val === 'string' && val.trim() !== '' ? Number(val) : val),
            z.number({ message: 'Angka kemiskinan harus berupa angka' }).finite().min(0).max(100)
          ).optional(),
          poor_population: z.coerce.number().int().min(0).optional(),
          poverty_line: z.coerce.number().min(0).optional(),
          reference_year: z.coerce.number().int().min(1900).max(2100).optional(),
          source_name: z.string().max(MAX_TEXT).optional(),
          source_url: z.string().max(500).optional(),
          poverty: z
            .object({
              poor_population_thousand: z.number().finite().nonnegative().nullable().optional(),
              poverty_rate_percent: z.number().finite().min(0).max(100).optional(),
              poverty_depth_index_p1: nullableMetric,
              poverty_severity_index_p2: nullableMetric,
              poverty_line_rp_per_capita_month: z.number().finite().min(0).optional(),
            })
            .optional(),
          education_poor_age15plus_percent: indicatorMetricGroup,
          school_participation_poor_percent: indicatorMetricGroup,
          employment_status_poor_age15plus_percent: indicatorMetricGroup,
          employment_sector_poor_age15plus_percent: indicatorMetricGroup,
          food_expenditure_share_percent: indicatorMetricGroup,
          housing_poor_households_percent: indicatorMetricGroup,
        })
        .superRefine((row, ctx) => {
          const rate = row.poverty_rate ?? row.poverty?.poverty_rate_percent;
          if (rate === undefined) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['poverty_rate'],
              message: 'Angka kemiskinan harus berupa angka',
            });
          }
        })
        .transform((row) => {
          const povertyRate = row.poverty_rate ?? row.poverty?.poverty_rate_percent ?? 0;
          const poorPopulation =
            row.poor_population !== undefined
              ? row.poor_population
              : row.poverty?.poor_population_thousand != null
                ? Math.round(row.poverty.poor_population_thousand * 1000)
                : undefined;
          const povertyLine =
            row.poverty_line !== undefined
              ? row.poverty_line
              : row.poverty?.poverty_line_rp_per_capita_month;

          const indicatorsPayload = {
            ...(row.poverty?.poverty_depth_index_p1 !== undefined ||
            row.poverty?.poverty_severity_index_p2 !== undefined ||
            row.poverty?.poor_population_thousand !== undefined
              ? {
                  poverty_depth_index_p1: row.poverty?.poverty_depth_index_p1 ?? null,
                  poverty_severity_index_p2: row.poverty?.poverty_severity_index_p2 ?? null,
                  poor_population_thousand: row.poverty?.poor_population_thousand ?? null,
                }
              : {}),
            ...(row.education_poor_age15plus_percent
              ? { education_poor_age15plus_percent: row.education_poor_age15plus_percent }
              : {}),
            ...(row.school_participation_poor_percent
              ? { school_participation_poor_percent: row.school_participation_poor_percent }
              : {}),
            ...(row.employment_status_poor_age15plus_percent
              ? { employment_status_poor_age15plus_percent: row.employment_status_poor_age15plus_percent }
              : {}),
            ...(row.employment_sector_poor_age15plus_percent
              ? { employment_sector_poor_age15plus_percent: row.employment_sector_poor_age15plus_percent }
              : {}),
            ...(row.food_expenditure_share_percent
              ? { food_expenditure_share_percent: row.food_expenditure_share_percent }
              : {}),
            ...(row.housing_poor_households_percent
              ? { housing_poor_households_percent: row.housing_poor_households_percent }
              : {}),
          };

          const indicatorsJson =
            Object.keys(indicatorsPayload).length > 0 ? JSON.stringify(indicatorsPayload) : null;

          return {
            region_code: row.region_code,
            region_name: row.region_name,
            province_name: row.province_name ?? row.region_name,
            level: row.level ?? 'Provinsi',
            poverty_rate: povertyRate,
            poor_population: poorPopulation,
            poverty_line: povertyLine,
            reference_year: row.reference_year,
            source_name: row.source_name,
            source_url: row.source_url,
            indicators_json: indicatorsJson,
          };
        })
    )
    .min(1, 'Minimal satu baris data diperlukan')
    .max(5000, 'Maksimal 5000 baris per impor')
    .refine(rows => new Set(rows.map(row => row.region_code)).size === rows.length,
      'Kode wilayah tidak boleh berulang'),
});

export type NormalizedPovertyRow = z.infer<typeof PovertyImportSchema>['data'][number];

const COMMON_WEAK_PASSWORDS = new Set([
  'password123',
  'password1234',
  'qwerty1234',
  'qwerty12345',
  '1234567890',
  'admin12345',
  'zakatchain123',
]);

const strongPassword = (label: string) =>
  z
    .string({ message: `${label} wajib diisi` })
    .min(10, `${label} minimal 10 karakter`)
    .max(128, `${label} maksimal 128 karakter`)
    .refine(
      (val) => /[a-z]/.test(val) && /[A-Z]/.test(val) && /\d/.test(val),
      { message: `${label} harus memuat huruf besar, huruf kecil, dan angka` }
    )
    .refine(
      (val) => !COMMON_WEAK_PASSWORDS.has(val.trim().toLowerCase()),
      { message: `${label} terlalu umum, gunakan kombinasi lebih unik` }
    );

export const RegisterSchema = z.object({
  username: z
    .string({ message: 'Username wajib diisi' })
    .transform((value) => value.trim())
    .refine((value) => value.length >= 3, { message: 'Username minimal 3 karakter' })
    .refine((value) => value.length <= 64, { message: 'Username maksimal 64 karakter' })
    .refine((value) => /^[A-Za-z0-9._-]+$/.test(value), {
      message: 'Username hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung',
    }),
  password: strongPassword('Password'),
});

export const LoginSchema = z.object({
  username: z.string({ message: 'Username wajib diisi' }).min(1, 'Username wajib diisi').max(64),
  password: z.string({ message: 'Password wajib diisi' }).min(1, 'Password wajib diisi').max(128),
});

const authEmail = z.string().trim().max(254).pipe(z.email({ message: 'Alamat email tidak valid' }));
export const EmailLoginSchema = z.strictObject({ email: authEmail, password: LoginSchema.shape.password });
const fullName = z.string({ message: 'Nama lengkap wajib diisi.' })
  .trim().max(100, 'Nama lengkap maksimal 100 karakter.')
  .transform(value => value.normalize('NFC').replace(/ +/g, ' '))
  .refine(value => /^\p{L}[\p{L}\p{M} .,'’ʼ-]*$/u.test(value), 'Masukkan nama lengkap tanpa angka atau simbol khusus.');

const contactPhone = z.string({ message: 'Nomor HP wajib diisi.' })
  .trim().max(32, 'Nomor HP terlalu panjang.')
  .transform(value => value.replace(/[ ()-]/g, ''))
  .transform(value => value.replace(/^(?:0|62)(?=8)/, '+62'))
  .refine(value => value.startsWith('+62')
    ? /^\+628[1-9]\d{7,10}$/.test(value)
    : /^\+[1-9]\d{7,14}$/.test(value),
  'Masukkan nomor HP yang valid dengan awalan 08 atau kode negara seperti +62.');

export const ProfileContactSchema = z.strictObject({ full_name: fullName, phone: contactPhone });
export type ProfileContact = z.infer<typeof ProfileContactSchema>;

export const EmailRegisterSchema = z.strictObject({
  email: authEmail,
  password: RegisterSchema.shape.password,
  ...ProfileContactSchema.shape,
});

// Supabase users can edit their metadata. Read only valid display fields, independently of authorization.
export const ContactMetadataSchema = z.object({
  full_name: fullName.nullable().catch(null),
  contact_phone: contactPhone.nullable().catch(null),
}).catch({ full_name: null, contact_phone: null });

export const RecoveryRequestSchema = z.strictObject({ email: authEmail });
export const RecoveryResetSchema = z.strictObject({
  code: z.string().regex(/^[a-zA-Z0-9._~-]{12,512}$/),
  password: strongPassword('Kata sandi'),
});
export const MfaCodeSchema = z.strictObject({
  code: z.string().trim().regex(/^(?:[0-9]{6}|[a-fA-F0-9]{32})$/),
});

export const ChangePasswordSchema = z
  .object({
    current_password: z
      .string({ message: 'Password saat ini wajib diisi' })
      .min(1, 'Password saat ini wajib diisi')
      .max(128),
    new_password: strongPassword('Password baru'),
  })
  .refine((data) => data.current_password !== data.new_password, {
    path: ['new_password'],
    message: 'Password baru harus berbeda dari password saat ini',
  });

export const parsePagination = (
  query: Record<string, unknown>,
  defaultLimit = 500,
  maxLimit = 1000
): { limit: number; offset: number } => {
  const rawLimit = Number(query?.limit);
  const rawOffset = Number(query?.offset);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, maxLimit) : defaultLimit;
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
  return { limit, offset };
};

export const ReconciliationSchema = z.object({
  period: z.string().max(64).optional(),
});

export const UserRoleUpdateSchema = z.object({
  role: z.enum(['USER', 'AMIL', 'AUDITOR', 'ADMIN'], { message: 'Role harus USER, AMIL, AUDITOR, atau ADMIN' }),
});

export const RevokeReportSchema = z.object({
  reason: trimmedString(500).refine((value) => value.length >= 5, {
    message: 'Alasan pencabutan minimal 5 karakter',
  }),
});

export const MustahikSchema = z.object({
  full_name: trimmedString(MAX_TEXT).refine((value) => value.length >= 3, {
    message: 'Nama lengkap minimal 3 karakter',
  }),
  category_asnaf: z.enum(ASNAF_CATEGORIES, { message: 'Kategori asnaf tidak valid' }),
  region: trimmedString(MAX_TEXT).refine((value) => value.length >= 2, {
    message: 'Wilayah wajib diisi',
  }),
  phone_masked: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length <= 32, { message: 'Kontak maksimal 32 karakter' })
    .optional(),
  verification_status: z.enum(['VERIFIED', 'PENDING', 'INACTIVE']).optional(),
  notes: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length <= 500, { message: 'Catatan maksimal 500 karakter' })
    .optional(),
});

export const MustahikStatusSchema = z.object({
  verification_status: z.enum(['VERIFIED', 'PENDING', 'INACTIVE'], {
    message: 'Status mustahik harus VERIFIED, PENDING, atau INACTIVE',
  }),
  notes: z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value.length <= 500, { message: 'Catatan maksimal 500 karakter' })
    .optional(),
});

/**
 * Formats zod issues into the `{ path, message }` shape the frontend already
 * consumes (NewDistributionRecord.tsx maps `details[].path[].message`).
 *
 * zod v4 exposes `.issues`; `.errors` was removed, so reading `.errors`
 * previously produced `details: undefined` for every validation failure.
 */
export const formatIssues = (error: z.ZodError) =>
  error.issues.map((issue) => ({
    path: issue.path.map(String),
    message: issue.message,
  }));
