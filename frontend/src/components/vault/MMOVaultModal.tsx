import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { X, TrendingUp, Link2, Plus, RefreshCw, ExternalLink, CheckCircle2, Coins } from 'lucide-react';

interface MMOVaultModalProps {
  onClose: () => void;
}

export const MMOVaultModal: React.FC<MMOVaultModalProps> = ({ onClose }) => {
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<any>(null);
  const [vault, setVault] = useState<any>(null);

  // Quick Add Revenue
  const [amount, setAmount] = useState('');
  const [source, setSource] = useState('Shopee Affiliate');
  const [note, setNote] = useState('');

  // Quick Add Shopee/Video Link
  const [newUrl, setNewUrl] = useState('');
  const [urlNote, setUrlNote] = useState('');
  const [feedback, setFeedback] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadVault = async () => {
    setLoading(true);
    try {
      const res = await axios.get('/api/mmo-vault');
      if (res.data?.success) {
        setVault(res.data.vault);
        setSummary(res.data.summary);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadVault();
  }, []);

  const fmt = (n: number) => `${Math.round(n || 0).toLocaleString('vi-VN')} đ`;

  const handleAddRevenue = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount.replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(num) || num <= 0) return;
    setSubmitting(true);
    setFeedback('');
    try {
      const res = await axios.post('/api/mmo-vault/revenue', { amount: num, source, note });
      if (res.data?.success) {
        setAmount('');
        setNote('');
        setFeedback(
          `✅ Đã ghi +${fmt(num)} (${source})${res.data.item?.syncedToSheet ? ' • Đã đồng bộ Google Sheet!' : ''}`
        );
        await loadVault();
      }
    } catch {
      setFeedback('Không thể ghi doanh thu.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUrl.trim().startsWith('http')) return;
    setSubmitting(true);
    setFeedback('');
    try {
      const res = await axios.post('/api/mmo-vault/link', { url: newUrl.trim(), note: urlNote.trim() });
      if (res.data?.success) {
        setNewUrl('');
        setUrlNote('');
        setFeedback(
          `🔗 Đã lưu link & tạo Affiliate Link${res.data.item?.syncedToSheet ? ' • Đã đẩy lên Google Sheet!' : ''}`
        );
        await loadVault();
      }
    } catch {
      setFeedback('Không thể lưu link.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-[960px] max-w-[96vw] h-[85vh] bg-[#151519] border border-[#2c2c34] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#25252c] bg-[#121216] shrink-0">
          <div className="flex items-center space-x-3">
            <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Kho Link Shopee Affiliate &amp; Doanh Thu MMO ({vault?.ownerEmail || 'thu.dvc75@gmail.com'})
              </h2>
              <p className="text-[11px] text-zinc-400">
                Đồng bộ 2 chiều với Telegram (`/doanhthu`, `/ghidoanhthu`, gửi link Shopee) và 5 Google Sheets tách biệt
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-2">
            <button
              onClick={loadVault}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#24242b] cursor-pointer"
              title="Làm mới"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#24242b] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-[#1b1b22] border border-[#2c2c36]">
              <div className="text-[11px] text-zinc-400">Doanh thu Hôm nay</div>
              <div className="text-lg font-bold text-emerald-400 mt-1">{fmt(summary?.totalToday)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#1b1b22] border border-[#2c2c36]">
              <div className="text-[11px] text-zinc-400">Doanh thu Tháng này</div>
              <div className="text-lg font-bold text-sky-400 mt-1">{fmt(summary?.totalMonth)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#1b1b22] border border-[#2c2c36]">
              <div className="text-[11px] text-zinc-400">Tổng Tích Lũy ({summary?.orderCount || 0} đơn)</div>
              <div className="text-lg font-bold text-orange-400 mt-1">{fmt(summary?.totalAll)}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#1b1b22] border border-[#2c2c36]">
              <div className="text-[11px] text-zinc-400">Kho Link Affiliate &amp; Video</div>
              <div className="text-lg font-bold text-white mt-1">
                {summary?.totalLinks || 0}{' '}
                <span className="text-xs font-normal text-zinc-400">
                  (Shopee: {summary?.shopeeLinksCount || 0})
                </span>
              </div>
            </div>
          </div>

          {feedback && (
            <div className="px-3.5 py-2 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300 flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{feedback}</span>
            </div>
          )}

          {/* Quick Actions: Add Revenue & Add Shopee Link */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <form onSubmit={handleAddRevenue} className="p-4 rounded-xl bg-[#1a1a20] border border-[#2b2b34] space-y-2.5">
              <div className="flex items-center space-x-2 text-xs font-bold text-emerald-300">
                <Coins className="w-4 h-4" />
                <span>+ Ghi Nhận Doanh Thu / Hoa Hồng</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="Số tiền VND (VD: 350000)"
                  className="bg-[#121216] border border-[#2d2d37] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
                />
                <select
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  className="bg-[#121216] border border-[#2d2d37] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
                >
                  <option>Shopee Affiliate</option>
                  <option>TikTok Shop KOC</option>
                  <option>Sản Phẩm Số</option>
                  <option>Freelance / AI Service</option>
                  <option>SEO / Google AdSense</option>
                </select>
              </div>
              <div className="flex space-x-2">
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Ghi chú đơn hàng..."
                  className="flex-1 bg-[#121216] border border-[#2d2d37] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Lưu
                </button>
              </div>
            </form>

            <form onSubmit={handleAddLink} className="p-4 rounded-xl bg-[#1a1a20] border border-[#2b2b34] space-y-2.5">
              <div className="flex items-center space-x-2 text-xs font-bold text-orange-300">
                <Link2 className="w-4 h-4" />
                <span>+ Thêm Link Shopee / YouTube / TikTok Vào Kho</span>
              </div>
              <input
                type="text"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="Dán link shopee.vn / youtube.com / tiktok.com..."
                className="w-full bg-[#121216] border border-[#2d2d37] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-orange-400"
              />
              <div className="flex space-x-2">
                <input
                  type="text"
                  value={urlNote}
                  onChange={(e) => setUrlNote(e.target.value)}
                  placeholder="Tên sản phẩm / ghi chú..."
                  className="flex-1 bg-[#121216] border border-[#2d2d37] rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-orange-400"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-white text-xs font-semibold flex items-center space-x-1 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tạo Affiliate</span>
                </button>
              </div>
            </form>
          </div>

          {/* Recent Links Table */}
          <div className="rounded-xl bg-[#1a1a20] border border-[#2b2b34] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#25252e] flex items-center justify-between">
              <span className="text-xs font-bold text-white">📦 Kho Link Gần Nhất ({vault?.links?.length || 0})</span>
              <span className="text-[11px] text-zinc-400">
                Google Sheet Sync: {summary?.hasSheetWebhook ? '🟢 Đang hoạt động' : '⚪ Chưa dán Web App URL'}
              </span>
            </div>
            <div className="divide-y divide-[#25252e] max-h-[240px] overflow-y-auto">
              {(vault?.links || []).length === 0 ? (
                <div className="p-4 text-xs text-zinc-400 text-center">
                  Chưa có link nào. Gửi link Shopee vào Telegram Bot hoặc thêm ở khung trên!
                </div>
              ) : (
                (vault?.links || []).slice(0, 20).map((l: any) => (
                  <div key={l.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center space-x-2">
                        <span className="px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-300 text-[10px] font-bold uppercase">
                          {l.platform}
                        </span>
                        <span className="text-white font-medium truncate">{l.note}</span>
                        <span className="text-[10px] text-zinc-500">{l.syncedToSheet ? '🟢 Sheet' : '💾 Kho'}</span>
                      </div>
                      <div className="text-[11px] text-sky-400 truncate mt-0.5">{l.affiliateUrl || l.originalUrl}</div>
                    </div>
                    <a
                      href={l.affiliateUrl || l.originalUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 rounded-lg bg-[#25252f] text-zinc-300 hover:text-white shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
