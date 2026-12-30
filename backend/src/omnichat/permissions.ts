import crypto from 'crypto';
import { DepartmentId } from './types.js';

export interface DepartmentRule {
  ten: string;
  an: string[];
  doc: string[];
  ghi: string[];
}

const COMMON_DOC = [
  'vanhanh/taiLieu',
  'vanhanh/congViec',
  'vanhanh/lichHop',
  'vanhanh/duAn',
  'vanhanh/donDuyet',
];
const COMMON_WRITE = ['vanhanh/congViec', 'vanhanh/donDuyet'];

export const DEPARTMENTS: Record<DepartmentId, DepartmentRule> = {
  banHang: {
    ten: 'Bán hàng',
    an: ['giaVon'],
    doc: ['erp/sanPham', 'erp/donHang', 'crm/*', 'vanhanh/hoiThoai', ...COMMON_DOC],
    ghi: ['erp/donHang', 'erp/phieuKho', 'erp/sanPham:ton,sua', 'crm/*', 'vanhanh/hoiThoai', ...COMMON_WRITE],
  },
  kho: {
    ten: 'Kho',
    an: [],
    doc: ['erp/sanPham', 'erp/phieuKho', 'erp/donHang', ...COMMON_DOC],
    ghi: ['erp/sanPham', 'erp/phieuKho', 'erp/donHang', ...COMMON_WRITE],
  },
  keToan: {
    ten: 'Kế toán',
    an: [],
    doc: ['erp/*', 'crm/lienHe', 'nhansu/*', ...COMMON_DOC],
    ghi: ['erp/thuChi', 'erp/donHang', 'nhansu/bangLuong', ...COMMON_WRITE],
  },
  marketing: {
    ten: 'Marketing',
    an: ['giaVon'],
    doc: ['erp/sanPham', 'crm/*', 'vanhanh/hoiThoai', ...COMMON_DOC],
    ghi: ['crm/*', 'vanhanh/taiLieu', ...COMMON_WRITE],
  },
  nhanSu: {
    ten: 'Nhân sự',
    an: [],
    doc: ['nhansu/*', ...COMMON_DOC],
    ghi: ['nhansu/*', 'vanhanh/lichHop', 'vanhanh/duAn', ...COMMON_WRITE],
  },
};

const shortDb = (db: string) => String(db || '').replace(/^revidapi-/, '');

function matchRule(list: string[], db: string, store: string): string | undefined {
  const key = `${shortDb(db)}/${store}`;
  return list.find((rule) => {
    const [target] = rule.split(':');
    return target === key || target === `${shortDb(db)}/*`;
  });
}

export function getDepartmentRule(role: string, boPhan?: string): DepartmentRule | null {
  if (role !== 'nv') return null; // null = owner (full access)
  return (
    (boPhan && DEPARTMENTS[boPhan as DepartmentId]) || {
      ten: 'Chưa phân bộ phận',
      an: [],
      doc: COMMON_DOC,
      ghi: COMMON_WRITE,
    }
  );
}

export function canReadStore(rule: DepartmentRule | null, db: string, store: string): boolean {
  return !rule || Boolean(matchRule(rule.doc, db, store));
}

function stripFields(value: any, hidden: string[]): any {
  if (Array.isArray(value)) return value.map((item) => stripFields(item, hidden));
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    if (!hidden.includes(k)) out[k] = stripFields(v, hidden);
  }
  return out;
}

export function filterVisibleFields(rule: DepartmentRule | null, value: any): any {
  if (!rule || !rule.an.length || value == null) return value;
  return stripFields(value, rule.an);
}

function preserveHidden(next: any, prev: any, hidden: string[]): any {
  if (Array.isArray(next)) {
    return next.map((item, idx) =>
      preserveHidden(
        item,
        Array.isArray(prev) ? prev.find((p) => p?.spId && p.spId === item?.spId) ?? prev[idx] : undefined,
        hidden
      )
    );
  }
  if (!next || typeof next !== 'object') return next;
  const out: Record<string, any> = { ...next };
  for (const key of hidden) {
    if (!(key in out) && prev && typeof prev === 'object' && key in prev) {
      out[key] = prev[key];
    }
  }
  for (const [k, v] of Object.entries(out)) {
    if (v && typeof v === 'object') out[k] = preserveHidden(v, prev?.[k], hidden);
  }
  return out;
}

export interface WriteChange {
  db: string;
  kho: string;
  id: string;
  v: any;
}

export function filterWrites(
  rule: DepartmentRule | null,
  changes: WriteChange[],
  readExisting: (db: string, kho: string, id: string) => any
): { allowed: WriteChange[]; dropped: number } {
  if (!rule) return { allowed: changes, dropped: 0 };
  const allowed: WriteChange[] = [];
  let dropped = 0;

  for (const change of changes) {
    const matched = matchRule(rule.ghi, change.db, change.kho);
    if (!matched) {
      dropped++;
      continue;
    }
    const existing = readExisting(change.db, change.kho, change.id);
    const cols = matched.split(':')[1]?.split(',').filter(Boolean);
    if (cols && cols.length > 0) {
      if (!existing || change.v == null) {
        dropped++;
        continue;
      }
      const next = { ...existing };
      for (const c of cols) {
        if (c in change.v) next[c] = change.v[c];
      }
      allowed.push({ ...change, v: next });
      continue;
    }
    allowed.push({
      ...change,
      v: change.v == null || !rule.an.length ? change.v : preserveHidden(change.v, existing, rule.an),
    });
  }
  return { allowed, dropped };
}

export function hashStaffPassword(password: string, salt = crypto.randomBytes(12).toString('hex')): string {
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyStaffPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = String(storedHash || '').split(':');
  if (!salt || !expectedHex) return false;
  const candidateHex = crypto.scryptSync(String(password), salt, 32).toString('hex');
  const a = Buffer.from(candidateHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function maskSecret(value?: string): string {
  const s = String(value || '').trim();
  return s ? `••••${s.slice(-4)}` : '';
}

export function keepIfMasked(next: any, prev?: string): string {
  if (typeof next !== 'string') return prev || '';
  if (next.startsWith('••••')) return prev || '';
  return next.trim();
}
