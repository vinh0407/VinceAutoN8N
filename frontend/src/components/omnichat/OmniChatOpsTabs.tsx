import React, { useEffect, useState } from 'react';
import axios from 'axios';
import {
  Download,
  Send,
  Square,
  Plus,
  Trash2,
  Save,
  CheckCircle2,
  Play,
  RefreshCw,
  AlertCircle,
  Clock,
  FileText,
} from 'lucide-react';
import {
  CHANNEL_LABELS,
  OmniBroadcastState,
  OmniCareStep,
  OmniConfig,
  OmniCustomer,
  OmniLog,
  OmniTask,
  extractApiError,
  formatTimeShort,
} from './types';

interface CrmTabProps {
  config: OmniConfig;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
}

export function CrmBroadcastTab({ config, notify }: CrmTabProps) {
  const [customers, setCustomers] = useState<OmniCustomer[]>([]);
  const [loading, setLoading] = useState(false);
  const [tim, setTim] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [onlyPhone, setOnlyPhone] = useState(false);

  const [msg, setMsg] = useState('Chào {ten}, shop gửi bạn ưu đãi mới nhất tuần này!');
  const [gapSec, setGapSec] = useState(5);
  const [preview, setPreview] = useState<{ soGui: number; bo: Record<string, number>; mau: string } | null>(null);
  const [broadcast, setBroadcast] = useState<OmniBroadcastState | null>(null);

  const loadCustomers = async () => {
    setLoading(true);
    try {
      const res = await axios.get('/api/omnichat/customers', {
        params: { tim, the: tagFilter, sdt: onlyPhone ? '1' : '0' },
      });
      setCustomers(res.data?.customers || []);
    } catch (e) {
      notify(extractApiError(e), 'err');
    } finally {
      setLoading(false);
    }
  };

  const loadBroadcast = async () => {
    try {
      const res = await axios.get('/api/omnichat/broadcast');
      setBroadcast(res.data);
    } catch {
      // silent poll
    }
  };

  useEffect(() => {
    void loadCustomers();
    void loadBroadcast();
  }, [tagFilter, onlyPhone]);

  useEffect(() => {
    if (!broadcast?.chay) return;
    const t = setInterval(() => void loadBroadcast(), 2000);
    return () => clearInterval(t);
  }, [broadcast?.chay]);

  const handleExportCsv = async () => {
    try {
      const res = await axios.get('/api/omnichat/customers/csv', {
        params: { tim, the: tagFilter, sdt: onlyPhone ? '1' : '0' },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'omnichat-customers.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify('Đã tải xuống CSV khách hàng');
    } catch (e) {
      notify(extractApiError(e), 'err');
    }
  };

  const runBroadcastAction = async (dryRun: boolean) => {
    try {
      const res = await axios.post('/api/omnichat/broadcast', {
        tim,
        the: tagFilter,
        sdt: onlyPhone,
        chu: msg,
        cach: gapSec,
        thu: dryRun,
      });
      setPreview({ soGui: res.data.soGui, bo: res.data.bo || {}, mau: res.data.mau || '' });
      if (!dryRun) {
        notify(`Đã bắt đầu gửi loạt tới ${res.data.soGui} khách`);
        void loadBroadcast();
      }
    } catch (e) {
      notify(extractApiError(e), 'err');
    }
  };

  const stopBroadcast = async () => {
    try {
      await axios.post('/api/omnichat/broadcast/stop');
      notify('Đã gửi yêu cầu dừng gửi loạt');
      void loadBroadcast();
    } catch (e) {
      notify(extractApiError(e), 'err');
    }
  };

  const tagMap = new Map(config.the.map((t) => [t.id, t]));
  const progress = broadcast?.tong ? Math.round(((broadcast.xong + broadcast.loi) / broadcast.tong) * 100) : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-full overflow-y-auto p-4">
      <div className="lg:col-span-7 flex flex-col gap-3 min-h-0">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={tim}
            onChange={(e) => setTim(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void loadCustomers()}
            placeholder="Tìm tên, SĐT, email, mã khách..."
            className="flex-1 min-w-[180px] rounded-md bg-[#1c1c22] border border-[#2c2c34] px-3 py-1.5 text-sm text-zinc-100 outline-none focus:border-emerald-500"
          />
          <select
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            className="rounded-md bg-[#1c1c22] border border-[#2c2c34] px-2.5 py-1.5 text-sm text-zinc-200 outline-none"
          >
            <option value="">Tất cả thẻ</option>
            {config.the.map((t) => (
              <option key={t.id} value={t.id}>{t.ten}</option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer select-none px-2">
            <input
              type="checkbox"
              checked={onlyPhone}
              onChange={(e) => setOnlyPhone(e.target.checked)}
              className="accent-emerald-500"
            />
            Chỉ có SĐT
          </label>
          <button
            onClick={() => void loadCustomers()}
            className="px-2.5 py-1.5 rounded-md bg-[#23232b] hover:bg-[#2d2d37] text-xs text-zinc-200 flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Lọc
          </button>
          <button
            onClick={() => void handleExportCsv()}
            className="px-2.5 py-1.5 rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs text-emerald-300 flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" />
            CSV ({customers.length})
          </button>
        </div>

        <div className="border border-[#2c2c34] rounded-lg overflow-hidden bg-[#18181d]">
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#202028] text-zinc-400 border-b border-[#2c2c34]">
                <tr>
                  <th className="py-2 px-3">Khách</th>
                  <th className="py-2 px-2">Kênh</th>
                  <th className="py-2 px-2">SĐT / Ghi nhớ</th>
                  <th className="py-2 px-2">Thẻ</th>
                  <th className="py-2 px-2 text-right">Cập nhật</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#25252d]">
                {customers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-zinc-500">
                      Chưa có khách hàng khớp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  customers.map((c) => (
                    <tr key={c.khoa} className="hover:bg-[#202026]">
                      <td className="py-2 px-3">
                        <div className="font-medium text-zinc-100">{c.ten || c.ma}</div>
                        <div className="text-[11px] text-zinc-500 truncate max-w-[160px]">{c.ma}</div>
                      </td>
                      <td className="py-2 px-2 text-zinc-300">{CHANNEL_LABELS[c.kenh] || c.kenh}</td>
                      <td className="py-2 px-2 text-zinc-300">
                        {c.nho?.['SĐT'] && <div className="text-emerald-300 font-mono">{c.nho['SĐT']}</div>}
                        {c.nho?.['Email'] && <div className="text-zinc-400">{c.nho['Email']}</div>}
                        {c.nho?.['Địa chỉ'] && <div className="text-zinc-500 truncate max-w-[160px]">{c.nho['Địa chỉ']}</div>}
                      </td>
                      <td className="py-2 px-2">
                        <div className="flex flex-wrap gap-1">
                          {(c.the || []).map((tid) => {
                            const tag = tagMap.get(tid);
                            return (
                              <span
                                key={tid}
                                className="px-1.5 py-0.5 rounded text-[10px] border border-white/10 text-zinc-100"
                                style={{ backgroundColor: `${tag?.mau || '#3f3f46'}33` }}
                              >
                                {tag?.ten || tid}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right text-zinc-500 whitespace-nowrap">{formatTimeShort(c.luc)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="lg:col-span-5 flex flex-col gap-3">
        <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 flex flex-col gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Gửi tin hàng loạt (theo bộ lọc trái)</h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Hỗ trợ <code className="text-emerald-300">{'{ten}'}</code> và <code className="text-emerald-300">{'{ten_day_du}'}</code>. Tự động bỏ qua khách quá cửa sổ 24h FB / 7 ngày Zalo OA.
            </p>
          </div>
          <textarea
            value={msg}
            onChange={(e) => setMsg(e.target.value)}
            rows={4}
            className="w-full rounded-md bg-[#121216] border border-[#2c2c34] p-2.5 text-sm text-zinc-100 outline-none focus:border-emerald-500"
            placeholder="Nội dung tin nhắn..."
          />
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-300">
            <label className="flex items-center gap-2">
              Giãn cách (giây):
              <input
                type="number"
                min={3}
                max={60}
                value={gapSec}
                onChange={(e) => setGapSec(Number(e.target.value) || 5)}
                className="w-16 rounded bg-[#121216] border border-[#2c2c34] px-2 py-1 text-zinc-100"
              />
            </label>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void runBroadcastAction(true)}
                className="px-3 py-1.5 rounded-md bg-[#23232b] hover:bg-[#2d2d37] text-zinc-200 text-xs"
              >
                Xem ai sẽ nhận
              </button>
              {broadcast?.chay ? (
                <button
                  onClick={() => void stopBroadcast()}
                  className="px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs flex items-center gap-1"
                >
                  <Square className="w-3 h-3" />
                  Dừng
                </button>
              ) : (
                <button
                  onClick={() => void runBroadcastAction(false)}
                  className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs flex items-center gap-1"
                >
                  <Send className="w-3.5 h-3.5" />
                  Gửi loạt
                </button>
              )}
            </div>
          </div>

          {preview && (
            <div className="rounded-md bg-[#121216] border border-[#2c2c34] p-3 text-xs space-y-1.5">
              <div className="text-zinc-200">
                Đủ điều kiện gửi: <strong className="text-emerald-400">{preview.soGui}</strong> khách
              </div>
              {Object.entries(preview.bo).map(([reason, count]) => (
                <div key={reason} className="text-amber-300/90 flex justify-between gap-2">
                  <span>Bỏ qua: {reason}</span>
                  <span>{count}</span>
                </div>
              ))}
              {preview.mau && (
                <div className="pt-1.5 border-t border-[#26262e] text-zinc-400">
                  Mẫu: <span className="text-zinc-200">{preview.mau}</span>
                </div>
              )}
            </div>
          )}

          {broadcast && (broadcast.chay || broadcast.tong > 0) && (
            <div className="rounded-md bg-[#121216] border border-[#2c2c34] p-3 space-y-2 text-xs">
              <div className="flex justify-between text-zinc-300">
                <span>{broadcast.chay ? 'Đang gửi...' : broadcast.dung ? 'Đã dừng' : 'Hoàn tất'}</span>
                <span>
                  OK {broadcast.xong} · Lỗi {broadcast.loi} / {broadcast.tong} ({progress}%)
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[#26262e] overflow-hidden">
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${progress}%` }} />
              </div>
              {broadcast.chiTiet.length > 0 && (
                <div className="max-h-24 overflow-auto space-y-1 text-[11px] text-rose-300">
                  {broadcast.chiTiet.map((x, i) => (
                    <div key={i}>• {x.ten} ({x.kenh}): {x.loi}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface CareTabProps {
  config: OmniConfig;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
}

export function CareSequencesTab({ config, notify }: CareTabProps) {
  const [enabled, setEnabled] = useState(config.chamSoc?.bat ?? false);
  const [steps, setSteps] = useState<OmniCareStep[]>(config.chamSoc?.buoc || []);
  const [stats, setStats] = useState<Record<string, { gui: number; loi: number }>>({});
  const [saving, setSaving] = useState(false);

  const loadCare = async () => {
    try {
      const res = await axios.get('/api/omnichat/care');
      setEnabled(Boolean(res.data?.chamSoc?.bat));
      setSteps(res.data?.chamSoc?.buoc || []);
      setStats(res.data?.thongKe || {});
    } catch (e) {
      notify(extractApiError(e), 'err');
    }
  };

  useEffect(() => {
    void loadCare();
  }, []);

  const addStep = () => {
    if (steps.length >= 10) return notify('Tối đa 10 bước chăm sóc tự động', 'err');
    setSteps([
      ...steps,
      { id: `cs-${Date.now().toString(36)}`, gio: 24, the: '', chu: 'Chào {ten}, bạn còn quan tâm sản phẩm bên shop không ạ?', bat: true },
    ]);
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await axios.post('/api/omnichat/care', { bat: enabled, buoc: steps });
      setSteps(res.data?.chamSoc?.buoc || steps);
      notify('Đã lưu kịch bản chăm sóc tự động');
    } catch (e) {
      notify(extractApiError(e), 'err');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 h-full overflow-y-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">Chăm sóc khách im lặng (Follow-up)</h3>
          <p className="text-xs text-zinc-400 mt-0.5">Quét mỗi 10 phút. Chỉ gửi cho hội thoại chưa đánh dấu xong, chưa tiếp quản và còn trong cửa sổ kênh.</p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="accent-emerald-500" />
            Bật tự động
          </label>
          <button onClick={addStep} className="px-3 py-1.5 rounded-md bg-[#23232b] hover:bg-[#2d2d37] text-xs text-zinc-200 flex items-center gap-1">
            <Plus className="w-3.5 h-3.5" /> Thêm bước
          </button>
          <button onClick={() => void save()} disabled={saving} className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-xs text-white flex items-center gap-1 disabled:opacity-60">
            <Save className="w-3.5 h-3.5" /> {saving ? 'Đang lưu...' : 'Lưu'}
          </button>
        </div>
      </div>

      <div className="space-y-3">
        {steps.length === 0 ? (
          <div className="text-center py-10 text-sm text-zinc-500 border border-dashed border-[#2c2c34] rounded-lg">
            Chưa có bước chăm sóc nào. Bấm "Thêm bước" để tạo.
          </div>
        ) : (
          steps.map((s, idx) => {
            const st = stats[s.id];
            return (
              <div key={s.id} className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-semibold text-zinc-200">Bước {idx + 1}</span>
                  <label className="flex items-center gap-1.5 text-zinc-300">
                    Sau
                    <input
                      type="number"
                      min={1}
                      max={168}
                      value={s.gio}
                      onChange={(e) => setSteps(steps.map((x) => (x.id === s.id ? { ...x, gio: Math.max(1, Number(e.target.value) || 1) } : x)))}
                      className="w-16 rounded bg-[#121216] border border-[#2c2c34] px-2 py-1 text-zinc-100"
                    />
                    giờ im lặng
                  </label>
                  <select
                    value={s.the || ''}
                    onChange={(e) => setSteps(steps.map((x) => (x.id === s.id ? { ...x, the: e.target.value } : x)))}
                    className="rounded bg-[#121216] border border-[#2c2c34] px-2 py-1 text-zinc-200"
                  >
                    <option value="">Mọi khách</option>
                    {config.the.map((t) => (
                      <option key={t.id} value={t.id}>Chỉ thẻ: {t.ten}</option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1.5 text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={s.bat}
                      onChange={(e) => setSteps(steps.map((x) => (x.id === s.id ? { ...x, bat: e.target.checked } : x)))}
                      className="accent-emerald-500"
                    />
                    Hoạt động
                  </label>
                  {st && (
                    <span className="text-zinc-400">
                      7 ngày: <span className="text-emerald-400">{st.gui} gửi</span> · <span className="text-rose-400">{st.loi} lỗi</span>
                    </span>
                  )}
                  <button
                    onClick={() => setSteps(steps.filter((x) => x.id !== s.id))}
                    className="ml-auto p-1 text-zinc-500 hover:text-rose-400"
                    title="Xóa bước"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <textarea
                  value={s.chu}
                  onChange={(e) => setSteps(steps.map((x) => (x.id === s.id ? { ...x, chu: e.target.value } : x)))}
                  rows={2}
                  className="w-full rounded-md bg-[#121216] border border-[#2c2c34] p-2 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                  placeholder="Nội dung tin nhắn chăm sóc ({ten}, {ten_day_du})..."
                />
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

interface ReportsTabProps {
  config: OmniConfig;
  onConfigChange: (cfg: OmniConfig) => void;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
}

export function TasksReportsTab({ config, onConfigChange, notify }: ReportsTabProps) {
  const [tasks, setTasks] = useState<OmniTask[]>([]);
  const [command, setCommand] = useState('');
  const [commandReply, setCommandReply] = useState('');
  const [stats, setStats] = useState<any>(null);
  const [logs, setLogs] = useState<OmniLog[]>([]);
  const [reportPreview, setReportPreview] = useState('');
  const [baoCao, setBaoCao] = useState(config.baoCao);

  const loadAll = async () => {
    try {
      const [tRes, sRes, lRes] = await Promise.all([
        axios.get('/api/omnichat/tasks'),
        axios.get('/api/omnichat/stats', { params: { ngay: 7 } }),
        axios.get('/api/omnichat/logs'),
      ]);
      setTasks(tRes.data?.tasks || []);
      setStats(sRes.data?.stats || null);
      setLogs(lRes.data?.logs || []);
    } catch (e) {
      notify(extractApiError(e), 'err');
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const runCmd = async () => {
    if (!command.trim()) return;
    try {
      const res = await axios.post('/api/omnichat/tasks/command', { lenh: command.trim() });
      setCommandReply(res.data?.reply || 'Đã thực thi');
      setTasks(res.data?.tasks || []);
      setCommand('');
    } catch (e) {
      notify(extractApiError(e), 'err');
    }
  };

  const markDone = async (id: string) => {
    try {
      const res = await axios.post('/api/omnichat/tasks/done', { id });
      setTasks(res.data?.tasks || []);
      notify('Đã đánh dấu hoàn thành việc');
    } catch (e) {
      notify(extractApiError(e), 'err');
    }
  };

  const saveReportConfig = async () => {
    try {
      const res = await axios.post('/api/omnichat/config', { baoCao });
      onConfigChange(res.data.config);
      notify('Đã lưu lịch báo cáo chủ shop');
    } catch (e) {
      notify(extractApiError(e), 'err');
    }
  };

  const previewReport = async (buoi: 'sang' | 'toi') => {
    try {
      const res = await axios.get('/api/omnichat/report-preview', { params: { buoi } });
      setReportPreview(res.data?.text || '');
    } catch (e) {
      notify(extractApiError(e), 'err');
    }
  };

  return (
    <div className="p-4 h-full overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-6 space-y-4">
        <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-100">Giao việc nhanh (#viec / #ds / #xong)</h3>
            <button onClick={() => void loadAll()} className="text-xs text-zinc-400 hover:text-zinc-200 flex items-center gap-1">
              <RefreshCw className="w-3.5 h-3.5" /> Làm mới
            </button>
          </div>
          <div className="flex gap-2">
            <input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void runCmd()}
              placeholder="#viec Gọi lại khách VIP @Lan 30/12"
              className="flex-1 rounded-md bg-[#121216] border border-[#2c2c34] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-emerald-500"
            />
            <button onClick={() => void runCmd()} className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-xs text-white flex items-center gap-1">
              <Play className="w-3 h-3" /> Chạy
            </button>
          </div>
          {commandReply && (
            <pre className="whitespace-pre-wrap rounded bg-[#121216] border border-[#26262e] p-2.5 text-xs text-emerald-300 font-mono">
              {commandReply}
            </pre>
          )}
          <div className="space-y-1.5 max-h-56 overflow-auto">
            {tasks.length === 0 ? (
              <div className="text-xs text-zinc-500 py-4 text-center">Chưa có công việc nào.</div>
            ) : (
              tasks.map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-2 rounded bg-[#121216] border border-[#26262e] px-3 py-2 text-xs">
                  <div>
                    <div className={t.tt === 'xong' ? 'line-through text-zinc-500' : 'text-zinc-100 font-medium'}>
                      {t.ten}
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      Mã: {t.id} {t.han ? `· Hạn: ${t.han}` : ''}
                    </div>
                  </div>
                  {t.tt !== 'xong' ? (
                    <button onClick={() => void markDone(t.id)} className="px-2 py-1 rounded bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Xong
                    </button>
                  ) : (
                    <span className="text-emerald-500 text-[11px]">Đã xong</span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-indigo-400" /> Báo cáo tự động cho chủ
            </h3>
            <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={baoCao.bat}
                onChange={(e) => setBaoCao({ ...baoCao, bat: e.target.checked })}
                className="accent-emerald-500"
              />
              Bật
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <label className="space-y-1 text-zinc-400">
              <span>Giờ sáng</span>
              <input value={baoCao.gioSang} onChange={(e) => setBaoCao({ ...baoCao, gioSang: e.target.value })} className="w-full rounded bg-[#121216] border border-[#2c2c34] px-2 py-1 text-zinc-100" />
            </label>
            <label className="space-y-1 text-zinc-400">
              <span>Giờ tối</span>
              <input value={baoCao.gioToi} onChange={(e) => setBaoCao({ ...baoCao, gioToi: e.target.value })} className="w-full rounded bg-[#121216] border border-[#2c2c34] px-2 py-1 text-zinc-100" />
            </label>
            <label className="space-y-1 text-zinc-400">
              <span>Nhắc hạn</span>
              <input value={baoCao.gioNhacHan} onChange={(e) => setBaoCao({ ...baoCao, gioNhacHan: e.target.value })} className="w-full rounded bg-[#121216] border border-[#2c2c34] px-2 py-1 text-zinc-100" />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => void saveReportConfig()} className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-xs text-white flex items-center gap-1">
              <Save className="w-3.5 h-3.5" /> Lưu lịch
            </button>
            <button onClick={() => void previewReport('sang')} className="px-3 py-1.5 rounded bg-[#23232b] hover:bg-[#2d2d37] text-xs text-zinc-200">
              Xem báo cáo sáng
            </button>
            <button onClick={() => void previewReport('toi')} className="px-3 py-1.5 rounded bg-[#23232b] hover:bg-[#2d2d37] text-xs text-zinc-200">
              Xem báo cáo tối
            </button>
          </div>
          {reportPreview && (
            <pre className="whitespace-pre-wrap rounded bg-[#121216] border border-[#26262e] p-3 text-xs text-zinc-200 max-h-48 overflow-auto">
              {reportPreview}
            </pre>
          )}
        </div>
      </div>

      <div className="lg:col-span-6 space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[
            { label: 'Cuộc chat', val: stats?.tongCuoc ?? 0, icon: FileText },
            { label: 'Khách hàng', val: stats?.tongKhach ?? 0, icon: CheckCircle2 },
            { label: 'Chờ trả lời', val: stats?.chuaTraLoi ?? 0, icon: AlertCircle },
            { label: 'Tài liệu RAG', val: stats?.tongTaiLieu ?? 0, icon: FileText },
          ].map((k) => (
            <div key={k.label} className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-3">
              <div className="text-[11px] text-zinc-400">{k.label}</div>
              <div className="text-xl font-bold text-zinc-100 mt-0.5">{k.val}</div>
            </div>
          ))}
        </div>

        <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
          <h3 className="text-sm font-semibold text-zinc-100 mb-2">Hiệu suất trả lời (7 ngày)</h3>
          {(stats?.nguoi || []).length === 0 ? (
            <div className="text-xs text-zinc-500 py-3">Chưa có dữ liệu nhân viên trả lời trong 7 ngày.</div>
          ) : (
            <div className="space-y-1.5 text-xs">
              {stats.nguoi.map((n: any) => (
                <div key={n.ten} className="flex items-center justify-between rounded bg-[#121216] px-3 py-2">
                  <span className="text-zinc-200 font-medium">{n.ten}</span>
                  <span className="text-zinc-400">
                    {n.tin} tin · {n.cuoc} cuộc · TB {n.traLoiTb != null ? `${n.traLoiTb}s` : '—'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4">
          <h3 className="text-sm font-semibold text-zinc-100 mb-2">Nhật ký gần đây</h3>
          <div className="max-h-64 overflow-auto space-y-1.5 text-[11px] font-mono">
            {logs.length === 0 ? (
              <div className="text-zinc-500 py-4 text-center font-sans text-xs">Chưa có log hoạt động.</div>
            ) : (
              logs.map((l, i) => (
                <div key={i} className={`rounded px-2.5 py-1.5 border ${l.loi ? 'bg-rose-950/30 border-rose-500/30 text-rose-200' : 'bg-[#121216] border-[#26262e] text-zinc-300'}`}>
                  <div className="flex justify-between text-[10px] text-zinc-500 mb-0.5">
                    <span>[{l.kenh}] {l.cuoc || ''}</span>
                    <span>{formatTimeShort(l.luc)}</span>
                  </div>
                  {l.vao && <div>Vào: {l.vao}</div>}
                  {l.ra && <div className="text-emerald-300">Ra: {l.ra}</div>}
                  {l.loi && <div className="text-rose-300">Lỗi: {l.loi}</div>}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
