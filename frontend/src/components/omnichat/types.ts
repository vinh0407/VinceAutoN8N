export type OmniTabId =
  | 'inbox'
  | 'crm'
  | 'care'
  | 'docs'
  | 'ai'
  | 'channels'
  | 'staff'
  | 'reports';

export interface OmniTag {
  id: string;
  ten: string;
  mau: string;
  tu?: string;
}

export interface OmniCannedReply {
  tat: string;
  chu: string;
}

export interface OmniQuickFaq {
  khi: string;
  tra: string;
}

export interface OmniStaff {
  id: string;
  ma: string;
  ten: string;
  boPhan: string;
  createdAt?: number;
}

export interface OmniFbPage {
  id: string;
  ten: string;
  token: string;
  commentToDm?: boolean;
  commentKeywords?: string;
  commentReplyTemplates?: string;
  commentDmTemplate?: string;
  hideComment?: boolean;
}

export interface OmniCareStep {
  id: string;
  gio: number;
  the?: string;
  chu: string;
  bat: boolean;
}

export interface OmniConfig {
  bat: boolean;
  coSo: string;
  khoa: string;
  model: string;
  modelDuPhong: string;
  hanGiay: number;
  toiDaRa: number;
  vaiTro: string;
  gio: string;
  ngoaiGio: string;
  khiLoi: string;
  hoiNhanh: OmniQuickFaq[];
  the: OmniTag[];
  mau: OmniCannedReply[];
  chuyenChu: boolean;
  cauCho: string;
  tuChiaKhach: boolean;
  botImKhiGiao: boolean;
  boQua: string[];
  maChu: string;
  baoChu?: { kenh: string; ma: string; ten: string; luc: number };
  zalo: { traLoiNhom: boolean; tenGoi: string; daHieuRuiRo?: boolean };
  zaloOA: {
    appId?: string;
    secretKey?: string;
    oaSecretKey?: string;
    accessToken?: string;
    refreshToken?: string;
    xacThucTen?: string;
    xacThucNoiDung?: string;
    hetHan?: number;
    loi?: string;
  };
  facebook: {
    maXacMinh: string;
    appSecret?: string;
    trang: OmniFbPage[];
  };
  telegram: {
    token: string;
    traLoiNhom: boolean;
    tenGoi: string;
  };
  web: {
    ten: string;
    mau: string;
    chao: string;
  };
  chamSoc: {
    bat: boolean;
    buoc: OmniCareStep[];
  };
  baoCao: {
    bat: boolean;
    gioSang: string;
    gioToi: string;
    gioNhacHan: string;
  };
  nhanVien: OmniStaff[];
}

export interface OmniConversation {
  khoa: string;
  kenh: string;
  ma: string;
  ten: string;
  loai: 'rieng' | 'nhom';
  chuaDoc: number;
  tinCuoi: string;
  luc: number;
  tiepQuanDen: number;
  tiepQuan?: boolean;
  vaiCuoi?: string | null;
  giao: string | null;
  the: string[];
  xong: boolean;
}

export interface OmniMessage {
  id: number;
  khoa: string;
  vai: 'khach' | 'bot' | 'nhan_vien' | 'loi' | 'ghi_chu';
  chu: string;
  luc: number;
  token?: number;
  nguon?: string;
}

export interface OmniCustomer {
  khoa: string;
  kenh: string;
  ma: string;
  ten: string;
  nho: Record<string, string>;
  the: string[];
  giao: string | null;
  luc: number;
  coChat: boolean;
  loai: 'rieng' | 'nhom' | null;
}

export interface OmniDoc {
  ten: string;
  chu: string;
  luc: number;
  chunks: string[];
}

export interface OmniLearnedItem {
  id: number;
  hoi: string;
  tra: string;
  trang: 'cho' | 'duyet' | 'thieu';
  khoa?: string;
  luc: number;
}

export interface OmniTask {
  id: string;
  ten: string;
  moTa: string;
  nguoiId: string;
  han: string;
  tt: 'can-lam' | 'xong';
  tao: number;
  xong?: number;
}

export interface OmniLog {
  luc: string;
  kenh: string;
  cuoc?: string;
  vao?: string;
  ra?: string;
  loi?: string;
}

export interface OmniBroadcastState {
  chay: boolean;
  dung: boolean;
  tong: number;
  xong: number;
  loi: number;
  batDau: number;
  ketThuc: number;
  chiTiet: Array<{ ten: string; kenh: string; loi: string }>;
}

export const CHANNEL_LABELS: Record<string, string> = {
  'zalo-oa': 'Zalo OA',
  zalo: 'Zalo CN',
  fb: 'Facebook',
  telegram: 'Telegram',
  web: 'Website',
  thu: 'Thử bot',
};

export function formatTimeShort(ts?: number | string): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}

export function extractApiError(err: unknown, fallback = 'Thao tác thất bại'): string {
  const e = err as { response?: { data?: { error?: string; loi?: string } }; message?: string };
  return e?.response?.data?.error || e?.response?.data?.loi || e?.message || fallback;
}
