import React, { useEffect, useState, useRef } from 'react';
import axios from 'axios';
import {
  X,
  Inbox,
  Users,
  Clock,
  BookOpen,
  Bot,
  Share2,
  UserCheck,
  BarChart3,
  Search,
  Send,
  Plus,
  Trash2,
  Save,
  Play,
  RefreshCw,
  Copy,
  Check,
} from 'lucide-react';
import {
  CHANNEL_LABELS,
  OmniConfig,
  OmniConversation,
  OmniCustomer,
  OmniDoc,
  OmniLearnedItem,
  OmniMessage,
  OmniStaff,
  OmniTabId,
  extractApiError,
  formatTimeShort,
} from './types';
import { CrmBroadcastTab, CareSequencesTab, TasksReportsTab } from './OmniChatOpsTabs';

interface OmniChatHubModalProps {
  onClose: () => void;
}

export function OmniChatHubModal({ onClose }: OmniChatHubModalProps) {
  const [activeTab, setActiveTab] = useState<OmniTabId>('inbox');
  const [statusData, setStatusData] = useState<any>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [toast, setToast] = useState<{ msg: string; kind?: 'ok' | 'err' } | null>(null);

  // Config state
  const [config, setConfig] = useState<OmniConfig | null>(null);

  // Inbox state
  const [conversations, setConversations] = useState<OmniConversation[]>([]);
  const [selectedKhoa, setSelectedKhoa] = useState<string | null>(null);
  const [messages, setMessages] = useState<OmniMessage[]>([]);
  const [convMemory, setConvMemory] = useState<Record<string, string>>({});
  const [inboxSearch, setInboxSearch] = useState('');
  const [replyText, setReplyText] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Docs state
  const [docs, setDocs] = useState<OmniDoc[]>([]);
  const [newDocName, setNewDocName] = useState('');
  const [newDocContent, setNewDocContent] = useState('');
  const [newDocUrl, setNewDocUrl] = useState('');

  // Sandbox state
  const [sandboxQuestion, setSandboxQuestion] = useState('');
  const [sandboxReply, setSandboxReply] = useState<any>(null);
  const [sandboxLoading, setSandboxLoading] = useState(false);

  // Learned Q&A state
  const [learnedTab, setLearnedTab] = useState<'cho' | 'duyet' | 'thieu'>('cho');
  const [learnedItems, setLearnedItems] = useState<OmniLearnedItem[]>([]);

  // Staff state
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffDep, setNewStaffDep] = useState('banHang');
  const [createdStaffPass, setCreatedStaffPass] = useState<string | null>(null);

  // Tags & Canned state
  const [tagsEdit, setTagsEdit] = useState<Array<{ id: string; ten: string; mau: string; tu?: string }>>([]);
  const [cannedEdit, setCannedEdit] = useState<Array<{ tat: string; chu: string }>>([]);

  // Channels state
  const [zaloOAForm, setZaloOAForm] = useState<any>({});
  const [fbForm, setFbForm] = useState<any>({ maXacMinh: '', appSecret: '', trang: [] });
  const [teleToken, setTeleToken] = useState('');
  const [webWidgetCfg, setWebWidgetCfg] = useState<any>({ ten: '', mau: '', chao: '' });
  const [copiedScript, setCopiedScript] = useState(false);

  const showToast = (msg: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ msg, kind });
    setTimeout(() => setToast(null), 3500);
  };

  const loadStatus = async () => {
    try {
      const res = await axios.get('/api/omnichat/status');
      setStatusData(res.data);
      if (res.data?.config) {
        setConfig(res.data.config);
        setTagsEdit(res.data.config.the || []);
        setCannedEdit(res.data.config.mau || []);
        setZaloOAForm(res.data.config.zaloOA || {});
        setFbForm(res.data.config.facebook || { maXacMinh: '', appSecret: '', trang: [] });
        setTeleToken(res.data.config.telegram?.token || '');
        setWebWidgetCfg(res.data.config.web || { ten: '', mau: '', chao: '' });
      }
    } catch (e) {
      showToast(extractApiError(e), 'err');
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  // Inbox polling
  const loadInbox = async () => {
    try {
      const res = await axios.get('/api/omnichat/inbox', { params: { tim: inboxSearch } });
      setConversations(res.data?.conversations || []);
    } catch {
      // silent
    }
  };

  useEffect(() => {
    if (activeTab !== 'inbox') return;
    void loadInbox();
    const t = setInterval(() => void loadInbox(), 3000);
    return () => clearInterval(t);
  }, [activeTab, inboxSearch]);

  const loadMessages = async (khoa: string) => {
    try {
      const res = await axios.get('/api/omnichat/inbox/messages', { params: { khoa } });
      setMessages(res.data?.messages || []);
      setConvMemory(res.data?.memory || {});
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  useEffect(() => {
    if (!selectedKhoa) return;
    void loadMessages(selectedKhoa);
    const t = setInterval(() => void loadMessages(selectedKhoa), 2500);
    return () => clearInterval(t);
  }, [selectedKhoa]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendInboxMessage = async () => {
    if (!selectedKhoa || !replyText.trim()) return;
    setSendingReply(true);
    try {
      await axios.post('/api/omnichat/inbox/send', {
        khoa: selectedKhoa,
        chu: replyText.trim(),
        laGhiChu: isInternalNote,
      });
      setReplyText('');
      setIsInternalNote(false);
      void loadMessages(selectedKhoa);
      void loadInbox();
    } catch (e) {
      showToast(extractApiError(e), 'err');
    } finally {
      setSendingReply(false);
    }
  };

  const takeoverAction = async (hanhDong: 'nhan' | 'tra' | 'xong' | 'mo') => {
    if (!selectedKhoa) return;
    try {
      await axios.post('/api/omnichat/inbox/takeover', { khoa: selectedKhoa, hanhDong });
      showToast(hanhDong === 'xong' ? 'Đã đóng cuộc chat' : hanhDong === 'tra' ? 'Đã trả lại bot' : 'Đã tiếp quản hội thoại');
      void loadMessages(selectedKhoa);
      void loadInbox();
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  // Docs loading
  const loadDocs = async () => {
    try {
      const res = await axios.get('/api/omnichat/docs');
      setDocs(res.data?.docs || []);
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  useEffect(() => {
    if (activeTab === 'docs') void loadDocs();
  }, [activeTab]);

  const saveDoc = async () => {
    if (!newDocContent.trim()) return showToast('Nhập nội dung tài liệu', 'err');
    try {
      await axios.post('/api/omnichat/docs', { ten: newDocName.trim() || 'tai-lieu.txt', chu: newDocContent });
      showToast('Đã lưu tài liệu RAG');
      setNewDocName('');
      setNewDocContent('');
      void loadDocs();
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  const importUrl = async () => {
    if (!newDocUrl.trim()) return showToast('Nhập URL hợp lệ', 'err');
    try {
      await axios.post('/api/omnichat/docs/url', { url: newDocUrl.trim() });
      showToast('Đã cào và lưu tài liệu từ URL');
      setNewDocUrl('');
      void loadDocs();
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  const deleteDoc = async (ten: string) => {
    try {
      await axios.post('/api/omnichat/docs/delete', { ten });
      showToast('Đã xóa tài liệu');
      void loadDocs();
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  // Sandbox
  const runSandbox = async () => {
    if (!sandboxQuestion.trim()) return;
    setSandboxLoading(true);
    try {
      const res = await axios.post('/api/omnichat/test', { cau: sandboxQuestion.trim() });
      setSandboxReply(res.data);
    } catch (e) {
      showToast(extractApiError(e), 'err');
    } finally {
      setSandboxLoading(false);
    }
  };

  // Learned
  const loadLearned = async () => {
    try {
      const res = await axios.get('/api/omnichat/learned', { params: { trang: learnedTab } });
      setLearnedItems(res.data?.items || []);
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  useEffect(() => {
    if (activeTab === 'ai') void loadLearned();
  }, [activeTab, learnedTab]);

  const updateLearnedItem = async (id: number, trang: string) => {
    try {
      await axios.post('/api/omnichat/learned/update', { id, trang });
      showToast('Đã cập nhật câu hỏi');
      void loadLearned();
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  // Staff
  const addStaff = async () => {
    if (!newStaffName.trim()) return showToast('Nhập tên nhân viên', 'err');
    try {
      const res = await axios.post('/api/omnichat/staff', {
        hanhDong: 'them',
        ten: newStaffName.trim(),
        boPhan: newStaffDep,
      });
      setCreatedStaffPass(res.data?.matKhauMoi || null);
      setNewStaffName('');
      showToast('Đã thêm nhân viên mới');
      void loadStatus();
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  const deleteStaff = async (id: string) => {
    try {
      await axios.post('/api/omnichat/staff', { hanhDong: 'xoa', id });
      showToast('Đã xóa nhân viên');
      void loadStatus();
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  // Save Config Patch
  const saveConfig = async (patch: Partial<OmniConfig>) => {
    try {
      const res = await axios.post('/api/omnichat/config', patch);
      setConfig(res.data?.config);
      showToast('Đã lưu cấu hình thành công');
      void loadStatus();
    } catch (e) {
      showToast(extractApiError(e), 'err');
    }
  };

  const selectedConv = conversations.find((c) => c.khoa === selectedKhoa);
  const activeUnread = statusData?.unread || 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-2 sm:p-4">
      <div className="flex flex-col w-full max-w-7xl h-[92vh] bg-[#141418] border border-[#2c2c34] rounded-xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 bg-[#18181d] border-b border-[#2c2c34]">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <Share2 className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                OmniChat & Kênh Chat Đa Nền Tảng
                {statusData?.modelWarning && (
                  <span className="text-[10px] bg-amber-500/20 text-amber-300 px-2 py-0.5 rounded border border-amber-500/30">
                    {statusData.modelWarning}
                  </span>
                )}
              </div>
              <div className="text-xs text-zinc-400">
                Tích hợp Zalo OA, Facebook Fanpage, Telegram, Website Widget & AI RAG Bot
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {toast && (
              <div
                className={`text-xs px-3 py-1 rounded border ${
                  toast.kind === 'err'
                    ? 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                    : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                }`}
              >
                {toast.msg}
              </div>
            )}
            <button
              onClick={() => void loadStatus()}
              className="p-2 rounded-lg bg-[#202028] hover:bg-[#282832] text-zinc-300"
              title="Làm mới trạng thái"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-lg bg-[#202028] hover:bg-rose-600/30 hover:text-rose-300 text-zinc-400 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Navbar Tabs */}
        <div className="flex items-center gap-1 px-4 py-2 bg-[#16161b] border-b border-[#2c2c34] overflow-x-auto text-xs">
          {[
            { id: 'inbox', label: `Hộp thư (${activeUnread})`, icon: Inbox },
            { id: 'crm', label: 'Khách hàng & Gửi loạt', icon: Users },
            { id: 'care', label: 'Chăm sóc tự động', icon: Clock },
            { id: 'docs', label: 'Tài liệu & Bot học', icon: BookOpen },
            { id: 'ai', label: 'Cách trả lời & Thử bot', icon: Bot },
            { id: 'channels', label: 'Kết nối kênh & Widget', icon: Share2 },
            { id: 'staff', label: 'Nhân viên & Thẻ/Mẫu', icon: UserCheck },
            { id: 'reports', label: 'Việc, Báo cáo & Thống kê', icon: BarChart3 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as OmniTabId)}
                className={`flex items-center gap-1.5 px-3 py-2 rounded-lg font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white shadow-md'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#202028]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Tab Contents */}
        <div className="flex-1 overflow-hidden bg-[#121216]">
          {/* TAB 1: INBOX */}
          {activeTab === 'inbox' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 h-full">
              {/* Left Conversations List */}
              <div className="lg:col-span-4 border-r border-[#2c2c34] flex flex-col h-full bg-[#15151a]">
                <div className="p-3 border-b border-[#2c2c34]">
                  <div className="relative">
                    <Search className="absolute left-3 top-2.5 w-4 h-4 text-zinc-500" />
                    <input
                      value={inboxSearch}
                      onChange={(e) => setInboxSearch(e.target.value)}
                      placeholder="Tìm tên khách, nội dung tin..."
                      className="w-full rounded-lg bg-[#1c1c22] border border-[#2c2c34] pl-9 pr-3 py-2 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-[#23232b]">
                  {conversations.length === 0 ? (
                    <div className="text-center py-12 text-xs text-zinc-500">Chưa có hội thoại nào.</div>
                  ) : (
                    conversations.map((c) => {
                      const active = c.khoa === selectedKhoa;
                      return (
                        <div
                          key={c.khoa}
                          onClick={() => setSelectedKhoa(c.khoa)}
                          className={`p-3 cursor-pointer transition-colors ${
                            active ? 'bg-[#22222d]' : 'hover:bg-[#1a1a21]'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-semibold text-xs text-zinc-100 truncate max-w-[160px]">
                              {c.ten || c.ma}
                            </span>
                            <span className="text-[10px] text-zinc-500 whitespace-nowrap">
                              {formatTimeShort(c.luc)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-zinc-400 truncate max-w-[180px]">{c.tinCuoi || '...'}</span>
                            <div className="flex items-center gap-1.5">
                              {c.chuaDoc > 0 && (
                                <span className="px-1.5 py-0.2 rounded-full bg-emerald-500 text-white font-bold text-[10px]">
                                  {c.chuaDoc}
                                </span>
                              )}
                              <span className="px-1.5 py-0.5 rounded bg-[#23232b] text-zinc-300 text-[10px]">
                                {CHANNEL_LABELS[c.kenh] || c.kenh}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Message Thread & Customer Panel */}
              <div className="lg:col-span-8 flex flex-col h-full bg-[#121216]">
                {selectedConv ? (
                  <>
                    {/* Header */}
                    <div className="flex items-center justify-between px-4 py-3 bg-[#18181d] border-b border-[#2c2c34]">
                      <div>
                        <div className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                          {selectedConv.ten || selectedConv.ma}
                          <span className="px-2 py-0.5 rounded bg-[#23232b] text-zinc-300 text-xs font-normal">
                            {CHANNEL_LABELS[selectedConv.kenh] || selectedConv.kenh}
                          </span>
                          {selectedConv.tiepQuan && (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-xs border border-emerald-500/30">
                              Nhân viên tiếp quản
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          ID: {selectedConv.ma} {selectedConv.xong ? '· (Đã xong)' : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {selectedConv.tiepQuan ? (
                          <button
                            onClick={() => void takeoverAction('tra')}
                            className="px-3 py-1.5 rounded-lg bg-[#23232b] hover:bg-[#2d2d37] text-xs text-zinc-200"
                          >
                            Trả lại Bot
                          </button>
                        ) : (
                          <button
                            onClick={() => void takeoverAction('nhan')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-xs text-emerald-300"
                          >
                            Tôi trả lời (Tiếp quản)
                          </button>
                        )}
                        {selectedConv.xong ? (
                          <button
                            onClick={() => void takeoverAction('mo')}
                            className="px-3 py-1.5 rounded-lg bg-[#23232b] hover:bg-[#2d2d37] text-xs text-zinc-200"
                          >
                            Mở lại
                          </button>
                        ) : (
                          <button
                            onClick={() => void takeoverAction('xong')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs text-white"
                          >
                            Xong
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Messages list */}
                    <div className="flex-1 overflow-y-auto p-4 space-y-3">
                      {messages.map((m) => {
                        const isKhach = m.vai === 'khach';
                        const isNote = m.vai === 'ghi_chu';
                        const isLoi = m.vai === 'loi';
                        return (
                          <div
                            key={m.id}
                            className={`flex flex-col ${isKhach ? 'items-start' : isNote ? 'items-center' : 'items-end'}`}
                          >
                            {isNote ? (
                              <div className="max-w-md w-full bg-amber-950/30 border border-amber-500/30 rounded-lg p-2.5 text-xs text-amber-200">
                                <div className="font-semibold text-[10px] text-amber-400 mb-0.5">
                                  Ghi chú nội bộ ({m.nguon || 'Chủ shop'}):
                                </div>
                                {m.chu}
                              </div>
                            ) : isLoi ? (
                              <div className="max-w-md w-full bg-rose-950/30 border border-rose-500/30 rounded-lg p-2.5 text-xs text-rose-200">
                                <div className="font-semibold text-[10px] text-rose-400 mb-0.5">Lỗi hệ thống:</div>
                                {m.chu}
                              </div>
                            ) : (
                              <div
                                className={`max-w-md rounded-lg p-3 text-xs ${
                                  isKhach
                                    ? 'bg-[#1c1c22] border border-[#2c2c34] text-zinc-100'
                                    : 'bg-emerald-600 text-white'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-4 text-[10px] opacity-80 mb-1">
                                  <span>{isKhach ? 'Khách hàng' : m.nguon || 'Bot / Nhân viên'}</span>
                                  <span>{formatTimeShort(m.luc)}</span>
                                </div>
                                <div className="whitespace-pre-wrap">{m.chu}</div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      <div ref={messagesEndRef} />
                    </div>

                    {/* Reply input */}
                    <div className="p-3 bg-[#18181d] border-t border-[#2c2c34] space-y-2">
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={isInternalNote}
                            onChange={(e) => setIsInternalNote(e.target.checked)}
                            className="accent-amber-500"
                          />
                          Ghi chú nội bộ (Khách không thấy)
                        </label>
                      </div>
                      <div className="flex gap-2">
                        <textarea
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              void sendInboxMessage();
                            }
                          }}
                          placeholder={isInternalNote ? 'Viết ghi chú nội bộ...' : 'Nhập tin nhắn trả lời khách (Enter để gửi)...'}
                          rows={2}
                          className="flex-1 rounded-lg bg-[#121216] border border-[#2c2c34] p-2.5 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                        />
                        <button
                          onClick={() => void sendInboxMessage()}
                          disabled={sendingReply || !replyText.trim()}
                          className="px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center disabled:opacity-50 transition-colors"
                        >
                          <Send className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-zinc-500 text-xs">
                    <Inbox className="w-12 h-12 mb-2 stroke-1" />
                    Chọn một hội thoại bên trái để xem tin nhắn.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: CRM & BROADCAST */}
          {activeTab === 'crm' && config && <CrmBroadcastTab config={config} notify={showToast} />}

          {/* TAB 3: CARE SEQUENCES */}
          {activeTab === 'care' && config && <CareSequencesTab config={config} notify={showToast} />}

          {/* TAB 4: DOCS & RAG */}
          {activeTab === 'docs' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 h-full overflow-y-auto">
              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-100">Thêm tài liệu RAG cho Bot</h3>
                  <input
                    value={newDocName}
                    onChange={(e) => setNewDocName(e.target.value)}
                    placeholder="Tên file (vd: san-pham.txt, chinh-sach.md)"
                    className="w-full rounded-md bg-[#121216] border border-[#2c2c34] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                  />
                  <textarea
                    value={newDocContent}
                    onChange={(e) => setNewDocContent(e.target.value)}
                    placeholder="Nội dung kiến thức, bảng giá, chính sách..."
                    rows={6}
                    className="w-full rounded-md bg-[#121216] border border-[#2c2c34] p-3 text-xs text-zinc-100 outline-none focus:border-emerald-500 font-mono"
                  />
                  <button
                    onClick={() => void saveDoc()}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs text-white font-medium flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" /> Lưu tài liệu
                  </button>
                </div>

                <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-100">Nhập kiến thức từ URL website</h3>
                  <div className="flex gap-2">
                    <input
                      value={newDocUrl}
                      onChange={(e) => setNewDocUrl(e.target.value)}
                      placeholder="https://example.com/chinh-sach"
                      className="flex-1 rounded-md bg-[#121216] border border-[#2c2c34] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                    />
                    <button
                      onClick={() => void importUrl()}
                      className="px-4 py-2 rounded-lg bg-[#23232b] hover:bg-[#2d2d37] text-xs text-zinc-200 font-medium whitespace-nowrap"
                    >
                      Cào URL
                    </button>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 space-y-3">
                <h3 className="text-sm font-semibold text-zinc-100">Danh sách tài liệu RAG ({docs.length})</h3>
                <div className="space-y-2 max-h-[500px] overflow-auto">
                  {docs.length === 0 ? (
                    <div className="text-xs text-zinc-500 py-12 text-center border border-dashed border-[#2c2c34] rounded-lg">
                      Chưa có tài liệu RAG nào.
                    </div>
                  ) : (
                    docs.map((d) => (
                      <div key={d.ten} className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-3.5 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-xs text-zinc-100">{d.ten}</span>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-zinc-500">{d.chunks?.length || 0} đoạn</span>
                            <button
                              onClick={() => void deleteDoc(d.ten)}
                              className="p-1 rounded text-zinc-500 hover:text-rose-400"
                              title="Xóa tài liệu"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="text-[11px] text-zinc-400 line-clamp-3 font-mono bg-[#121216] p-2 rounded border border-[#26262e]">
                          {d.chu}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: AI SETTINGS & SANDBOX */}
          {activeTab === 'ai' && config && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 h-full overflow-y-auto">
              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-zinc-100">Cấu hình AI & Prompt Trả Lời</h3>
                    <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.bat}
                        onChange={(e) => void saveConfig({ bat: e.target.checked })}
                        className="accent-emerald-500"
                      />
                      Bật Bot tự trả lời
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label className="space-y-1 text-zinc-400">
                      <span>Base URL API</span>
                      <input
                        value={config.coSo}
                        onChange={(e) => setConfig({ ...config, coSo: e.target.value })}
                        className="w-full rounded bg-[#121216] border border-[#2c2c34] px-2 py-1.5 text-zinc-100"
                      />
                    </label>
                    <label className="space-y-1 text-zinc-400">
                      <span>API Key (giữ nguyên nếu không đổi)</span>
                      <input
                        type="password"
                        value={config.khoa}
                        onChange={(e) => setConfig({ ...config, khoa: e.target.value })}
                        className="w-full rounded bg-[#121216] border border-[#2c2c34] px-2 py-1.5 text-zinc-100"
                      />
                    </label>
                    <label className="space-y-1 text-zinc-400">
                      <span>Model chính</span>
                      <input
                        value={config.model}
                        onChange={(e) => setConfig({ ...config, model: e.target.value })}
                        className="w-full rounded bg-[#121216] border border-[#2c2c34] px-2 py-1.5 text-zinc-100"
                      />
                    </label>
                    <label className="space-y-1 text-zinc-400">
                      <span>Model dự phòng</span>
                      <input
                        value={config.modelDuPhong}
                        onChange={(e) => setConfig({ ...config, modelDuPhong: e.target.value })}
                        className="w-full rounded bg-[#121216] border border-[#2c2c34] px-2 py-1.5 text-zinc-100"
                      />
                    </label>
                  </div>
                  <label className="block space-y-1 text-xs text-zinc-400">
                    <span>Vai trò / System Prompt của Bot</span>
                    <textarea
                      value={config.vaiTro}
                      onChange={(e) => setConfig({ ...config, vaiTro: e.target.value })}
                      rows={5}
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] p-2 text-xs text-zinc-100 outline-none focus:border-emerald-500 font-mono"
                    />
                  </label>
                  <button
                    onClick={() => void saveConfig(config)}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs text-white font-medium flex items-center gap-1.5"
                  >
                    <Save className="w-4 h-4" /> Lưu cấu hình AI
                  </button>
                </div>

                <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-100">Hàng đợi Bot tự học (Chủ duyệt)</h3>
                  <div className="flex gap-2 text-xs">
                    {(['cho', 'duyet', 'thieu'] as const).map((st) => (
                      <button
                        key={st}
                        onClick={() => setLearnedTab(st)}
                        className={`px-3 py-1.5 rounded-md font-medium ${
                          learnedTab === st ? 'bg-emerald-600 text-white' : 'bg-[#23232b] text-zinc-300'
                        }`}
                      >
                        {st === 'cho' ? 'Chờ duyệt' : st === 'duyet' ? 'Đã duyệt' : 'Thiếu trả lời'}
                      </button>
                    ))}
                  </div>
                  <div className="space-y-2 max-h-56 overflow-auto">
                    {learnedItems.length === 0 ? (
                      <div className="text-xs text-zinc-500 py-4 text-center">Không có mục nào trong danh sách này.</div>
                    ) : (
                      learnedItems.map((it) => (
                        <div key={it.id} className="rounded bg-[#121216] border border-[#26262e] p-2.5 text-xs space-y-1.5">
                          <div className="font-semibold text-zinc-200">Q: {it.hoi}</div>
                          <div className="text-emerald-300">A: {it.tra}</div>
                          <div className="flex items-center justify-between pt-1">
                            <span className="text-[10px] text-zinc-500">{formatTimeShort(it.luc)}</span>
                            <div className="flex gap-1.5">
                              {learnedTab !== 'duyet' && (
                                <button
                                  onClick={() => void updateLearnedItem(it.id, 'duyet')}
                                  className="px-2 py-0.5 rounded bg-emerald-600/20 text-emerald-300 text-[10px]"
                                >
                                  Duyệt vào RAG
                                </button>
                              )}
                              <button
                                onClick={() => void updateLearnedItem(it.id, 'xoa')}
                                className="px-2 py-0.5 rounded bg-rose-600/20 text-rose-300 text-[10px]"
                              >
                                Xóa
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-100">Thử nghiệm Bot (Sandbox)</h3>
                  <div className="flex gap-2">
                    <input
                      value={sandboxQuestion}
                      onChange={(e) => setSandboxQuestion(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && void runSandbox()}
                      placeholder="Nhập câu hỏi thử bot..."
                      className="flex-1 rounded-md bg-[#121216] border border-[#2c2c34] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-emerald-500"
                    />
                    <button
                      onClick={() => void runSandbox()}
                      disabled={sandboxLoading || !sandboxQuestion.trim()}
                      className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs text-white font-medium flex items-center gap-1 disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" /> Gửi thử
                    </button>
                  </div>
                  {sandboxReply && (
                    <div className="space-y-2 pt-2 border-t border-[#26262e]">
                      <div className="text-xs text-zinc-400">Phản hồi của Bot:</div>
                      <pre className="whitespace-pre-wrap rounded bg-[#121216] border border-[#26262e] p-3 text-xs text-emerald-300 font-mono max-h-48 overflow-auto">
                        {sandboxReply.reply}
                      </pre>
                      {(sandboxReply.chunks || []).length > 0 && (
                        <div className="text-[11px] text-zinc-500">
                          Đã dùng {sandboxReply.chunks.length} đoạn RAG kiến thức.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: CHANNELS & WIDGET */}
          {activeTab === 'channels' && config && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 h-full overflow-y-auto">
              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-100">Zalo OA Cấu Hình</h3>
                  <div className="space-y-2 text-xs">
                    <input
                      value={zaloOAForm.appId || ''}
                      onChange={(e) => setZaloOAForm({ ...zaloOAForm, appId: e.target.value })}
                      placeholder="Zalo OA App ID"
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] px-3 py-2 text-zinc-100"
                    />
                    <input
                      type="password"
                      value={zaloOAForm.secretKey || ''}
                      onChange={(e) => setZaloOAForm({ ...zaloOAForm, secretKey: e.target.value })}
                      placeholder="Zalo OA Secret Key"
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] px-3 py-2 text-zinc-100"
                    />
                    <input
                      type="password"
                      value={zaloOAForm.oaSecretKey || ''}
                      onChange={(e) => setZaloOAForm({ ...zaloOAForm, oaSecretKey: e.target.value })}
                      placeholder="Webhook OA Secret Key (Verify HMAC)"
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] px-3 py-2 text-zinc-100"
                    />
                    <input
                      type="password"
                      value={zaloOAForm.refreshToken || ''}
                      onChange={(e) => setZaloOAForm({ ...zaloOAForm, refreshToken: e.target.value })}
                      placeholder="Zalo Refresh Token"
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] px-3 py-2 text-zinc-100"
                    />
                    <button
                      onClick={() => void saveConfig({ zaloOA: zaloOAForm })}
                      className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
                    >
                      Lưu Zalo OA
                    </button>
                  </div>
                </div>

                <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-100">Telegram Bot</h3>
                  <div className="space-y-2 text-xs">
                    <input
                      type="password"
                      value={teleToken}
                      onChange={(e) => setTeleToken(e.target.value)}
                      placeholder="Telegram Bot Token (từ @BotFather)"
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] px-3 py-2 text-zinc-100"
                    />
                    <button
                      onClick={() => void saveConfig({ telegram: { ...config.telegram, token: teleToken } })}
                      className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
                    >
                      Lưu Telegram Bot
                    </button>
                    <div className="text-[11px] text-zinc-500">
                      Webhook URL: <code className="text-emerald-300">https://vinceauto-backend.onrender.com/webhook/omnichat/telegram</code>
                    </div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-100">Website Floating Chat Widget</h3>
                  <div className="space-y-2 text-xs">
                    <input
                      value={webWidgetCfg.ten || ''}
                      onChange={(e) => setWebWidgetCfg({ ...webWidgetCfg, ten: e.target.value })}
                      placeholder="Tên shop hiển thị trên widget"
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] px-3 py-2 text-zinc-100"
                    />
                    <input
                      value={webWidgetCfg.mau || ''}
                      onChange={(e) => setWebWidgetCfg({ ...webWidgetCfg, mau: e.target.value })}
                      placeholder="Mã màu chủ đạo (vd: #10b981)"
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] px-3 py-2 text-zinc-100"
                    />
                    <input
                      value={webWidgetCfg.chao || ''}
                      onChange={(e) => setWebWidgetCfg({ ...webWidgetCfg, chao: e.target.value })}
                      placeholder="Câu chào mở đầu widget..."
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] px-3 py-2 text-zinc-100"
                    />
                    <button
                      onClick={() => void saveConfig({ web: webWidgetCfg })}
                      className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
                    >
                      Lưu Widget
                    </button>
                    <div className="pt-2 border-t border-[#26262e] space-y-1.5">
                      <div className="text-zinc-400">Mã nhúng nhúng vào website (Copy & Paste trước thẻ &lt;/body&gt;):</div>
                      <div className="flex items-center gap-2">
                        <input
                          readOnly
                          value={`<script src="${window.location.origin}/web/widget.js" async></script>`}
                          className="flex-1 rounded bg-[#121216] border border-[#2c2c34] px-2.5 py-1.5 font-mono text-[11px] text-emerald-300"
                        />
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(`<script src="${window.location.origin}/web/widget.js" async></script>`);
                            setCopiedScript(true);
                            setTimeout(() => setCopiedScript(false), 2000);
                          }}
                          className="px-3 py-1.5 rounded bg-[#23232b] hover:bg-[#2d2d37] text-xs text-zinc-200 flex items-center gap-1"
                        >
                          {copiedScript ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                          {copiedScript ? 'Đã chép' : 'Chép'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 7: STAFF & TAGS */}
          {activeTab === 'staff' && config && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 h-full overflow-y-auto">
              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-100">Thêm nhân viên mới (RBAC Phân quyền)</h3>
                  <div className="space-y-2 text-xs">
                    <input
                      value={newStaffName}
                      onChange={(e) => setNewStaffName(e.target.value)}
                      placeholder="Tên nhân viên..."
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] px-3 py-2 text-zinc-100"
                    />
                    <select
                      value={newStaffDep}
                      onChange={(e) => setNewStaffDep(e.target.value)}
                      className="w-full rounded bg-[#121216] border border-[#2c2c34] px-3 py-2 text-zinc-100"
                    >
                      <option value="banHang">Bán hàng (Sales)</option>
                      <option value="kho">Kho (Inventory)</option>
                      <option value="keToan">Kế toán (Accounting)</option>
                      <option value="marketing">Marketing</option>
                      <option value="nhanSu">Nhân sự (HR)</option>
                    </select>
                    <button
                      onClick={() => void addStaff()}
                      className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" /> Tạo nhân viên
                    </button>
                  </div>
                  {createdStaffPass && (
                    <div className="rounded bg-emerald-950/40 border border-emerald-500/40 p-3 text-xs space-y-1">
                      <div className="text-emerald-300 font-semibold">Tạo nhân viên thành công! Mật khẩu một lần:</div>
                      <div className="font-mono text-emerald-400 bg-black/40 p-1.5 rounded">{createdStaffPass}</div>
                      <div className="text-[10px] text-zinc-400">Hãy copy mật khẩu này gửi nhân viên, hệ thống không lưu lại dạng cleartext.</div>
                    </div>
                  )}
                  <div className="space-y-2 pt-3 border-t border-[#26262e]">
                    <div className="text-xs font-semibold text-zinc-300">Danh sách nhân viên ({config.nhanVien.length})</div>
                    {config.nhanVien.map((nv) => (
                      <div key={nv.id} className="flex items-center justify-between rounded bg-[#121216] p-2.5 text-xs">
                        <div>
                          <div className="font-medium text-zinc-100">{nv.ten} ({nv.ma})</div>
                          <div className="text-[10px] text-zinc-500">Bộ phận: {nv.boPhan}</div>
                        </div>
                        <button
                          onClick={() => void deleteStaff(nv.id)}
                          className="p-1 text-zinc-500 hover:text-rose-400"
                          title="Xóa nhân viên"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 space-y-4">
                <div className="rounded-lg border border-[#2c2c34] bg-[#18181d] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-zinc-100">Thẻ khách hàng & Từ khóa auto-tag</h3>
                    <button
                      onClick={() => setTagsEdit([...tagsEdit, { id: `tag-${Date.now()}`, ten: 'Khách VIP', mau: '#10b981', tu: 'vip,đắt' }])}
                      className="px-2 py-1 rounded bg-[#23232b] text-xs text-zinc-200"
                    >
                      + Thêm thẻ
                    </button>
                  </div>
                  <div className="space-y-2 max-h-48 overflow-auto">
                    {tagsEdit.map((t, i) => (
                      <div key={t.id} className="flex gap-2 items-center text-xs">
                        <input
                          value={t.ten}
                          onChange={(e) => {
                            const next = [...tagsEdit];
                            next[i].ten = e.target.value;
                            setTagsEdit(next);
                          }}
                          placeholder="Tên thẻ"
                          className="w-28 rounded bg-[#121216] border border-[#2c2c34] px-2 py-1 text-zinc-100"
                        />
                        <input
                          value={t.tu || ''}
                          onChange={(e) => {
                            const next = [...tagsEdit];
                            next[i].tu = e.target.value;
                            setTagsEdit(next);
                          }}
                          placeholder="Từ khóa (phân tách dấu phẩy)"
                          className="flex-1 rounded bg-[#121216] border border-[#2c2c34] px-2 py-1 text-zinc-100"
                        />
                        <input
                          type="color"
                          value={t.mau || '#10b981'}
                          onChange={(e) => {
                            const next = [...tagsEdit];
                            next[i].mau = e.target.value;
                            setTagsEdit(next);
                          }}
                          className="w-8 h-7 rounded bg-transparent cursor-pointer"
                        />
                        <button
                          onClick={() => setTagsEdit(tagsEdit.filter((_, idx) => idx !== i))}
                          className="p-1 text-zinc-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    onClick={() => void saveConfig({ the: tagsEdit, mau: cannedEdit })}
                    className="px-4 py-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs"
                  >
                    Lưu thẻ & mẫu
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 8: TASKS, REPORTS & STATS */}
          {activeTab === 'reports' && config && <TasksReportsTab config={config} onConfigChange={setConfig} notify={showToast} />}
        </div>
      </div>
    </div>
  );
}
