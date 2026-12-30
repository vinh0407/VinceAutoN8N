export type OmniChannel = 'zalo' | 'zalo2' | 'zalo3' | 'zalo-oa' | 'fb' | 'telegram' | 'web' | 'thu';
export type MessageRole = 'khach' | 'bot' | 'nhan_vien' | 'loi' | 'ghi_chu';
export type LearnedStatus = 'cho' | 'duyet' | 'thieu';
export type DepartmentId = 'banHang' | 'kho' | 'keToan' | 'marketing' | 'nhanSu';

export interface OmniTag {
  id: string;
  ten: string;
  mau: string;
  tu?: string; // comma-separated auto-tag keywords
}

export interface OmniCannedReply {
  tat: string; // slash shortcut
  chu: string;
}

export interface OmniQuickFaq {
  khi: string; // pipe-separated trigger phrases
  tra: string;
}

export interface OmniStaffMember {
  id: string;
  ma: string; // e.g. NV01
  ten: string;
  boPhan: DepartmentId | '';
  mkHash: string; // scrypt salt:hash
  createdAt: number;
}

export interface OmniFacebookPage {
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
  gio: number; // hours of customer silence
  the?: string; // optional tag id filter
  chu: string;
  bat: boolean;
}

export interface OmniConfig {
  bat: boolean;
  coSo: string; // AI base URL (RevidAPI compatible or OpenAI-compatible)
  khoa: string; // API key (never returned unmasked)
  model: string;
  modelDuPhong: string;
  hanGiay: number;
  toiDaRa: number;
  vaiTro: string;
  gio: string; // "08:00-22:00" VN time, empty = 24/7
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
  baoChu?: { kenh: OmniChannel; ma: string; ten: string; luc: number };
  nvKenh: Record<string, { kenh: OmniChannel; ma: string; luc: number }>;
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
    trang: OmniFacebookPage[];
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
    gioSang: string; // "07:30"
    gioToi: string; // "21:00"
    gioNhacHan: string; // "09:00"
  };
  nhanVien: OmniStaffMember[];
}

export interface OmniDoc {
  ten: string;
  chu: string;
  luc: number;
  chunks: string[];
}

export interface OmniConversation {
  khoa: string; // `${kenh}:${ma}`
  kenh: OmniChannel;
  ma: string;
  ten: string;
  loai: 'rieng' | 'nhom';
  chuaDoc: number;
  tinCuoi: string;
  luc: number;
  tiepQuanDen: number;
  giao: string | null; // staff id
  the: string[]; // tag ids
  xong: boolean;
}

export interface OmniMessage {
  id: number;
  khoa: string;
  vai: MessageRole;
  chu: string;
  luc: number;
  token?: number;
  nguon?: string;
  anh?: string[];
}

export interface OmniCustomerMemory {
  nguoi: string; // `${kenh}:${maNguoi}`
  ghiNho: Record<string, string>;
  luc: number;
}

export interface OmniLearnedQA {
  id: number;
  hoi: string;
  tra: string;
  trang: LearnedStatus;
  khoa?: string;
  luc: number;
}

export interface OmniTicket {
  so: string;
  khoa: string;
  hoi: string;
  ten: string;
  luc: number;
  xong?: boolean;
}

export interface OmniCareLog {
  khoa: string;
  buoc: string;
  moc: number;
  luc: number;
  loi?: string;
}

export interface OmniTaskItem {
  id: string;
  ten: string;
  moTa: string;
  nguoiId: string;
  han: string; // YYYY-MM-DD
  tt: 'can-lam' | 'xong';
  tao: number;
  xong?: number;
}

export interface OmniLogEntry {
  luc: string;
  kenh: string;
  cuoc?: string;
  vao?: string;
  ra?: string;
  loi?: string;
}

export interface OmniDbData {
  config: OmniConfig;
  docs: OmniDoc[];
  conversations: OmniConversation[];
  messages: OmniMessage[];
  memories: OmniCustomerMemory[];
  learned: OmniLearnedQA[];
  tickets: { nextNo: number; items: Record<string, OmniTicket> };
  careLogs: OmniCareLog[];
  tasks: OmniTaskItem[];
  logs: OmniLogEntry[];
  nextMessageId: number;
  nextLearnedId: number;
}
