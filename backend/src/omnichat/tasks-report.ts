import { OmniChatStore, stripDiacritics } from './store.js';
import { OmniTaskItem } from './types.js';

const dateStr = (ts = Date.now()) => {
  const vn = new Date(ts + 7 * 3600_000);
  return vn.toISOString().slice(0, 10);
};
const fmtShort = (d: string) => d.split('-').reverse().slice(0, 2).join('/');
const code4 = (id: string) => String(id).slice(-4);

export function buildOwnerReport(store: OmniChatStore, period: 'sang' | 'toi', now = Date.now()): string {
  const cfg = store.getConfig();
  const today = dateStr(now);
  const tomorrow = dateStr(now + 86400_000);
  const startOfDay = new Date(`${today}T00:00:00+07:00`).getTime();
  const staffMap = new Map(cfg.nhanVien.map((n) => [n.id, n.ten]));
  const nameOf = (id: string) => staffMap.get(id) || 'chưa giao';

  const all = store.listTasks(null);
  const open = all.filter((v) => v.tt !== 'xong');
  const overdue = open.filter((v) => v.han && v.han < today);
  const dueToday = open.filter((v) => v.han === today);
  const dueTomorrow = open.filter((v) => v.han === tomorrow);
  const doneToday = all.filter((v) => v.tt === 'xong' && (v.xong || 0) >= startOfDay);

  const fmtList = (list: OmniTaskItem[], max = 5) =>
    list
      .slice(0, max)
      .map((v) => `• ${v.ten} — ${nameOf(v.nguoiId)}${v.han ? ` (hạn ${fmtShort(v.han)})` : ''}`)
      .join('\n') + (list.length > max ? `\n• …và ${list.length - max} việc nữa` : '');

  const parts = [period === 'sang' ? `☀️ Báo cáo sáng ${fmtShort(today)}` : `🌙 Tổng kết ngày ${fmtShort(today)}`];
  const stats = store.getStats(1);
  parts.push(
    `Hôm nay: ${stats.tongKhach} khách CRM, ${stats.chuaTraLoi} cuộc đang chờ trả lời, ${store.getTotalUnread(null)} tin chưa đọc.`
  );
  if (period === 'toi') {
    parts.push(`Hôm nay xong ${doneToday.length} việc.${doneToday.length ? `\n${fmtList(doneToday)}` : ''}`);
  }
  if (overdue.length) parts.push(`⚠ ${overdue.length} việc quá hạn:\n${fmtList(overdue)}`);
  const upcoming = period === 'sang' ? dueToday : dueTomorrow;
  if (upcoming.length) {
    parts.push(`${period === 'sang' ? 'Hạn hôm nay' : 'Hạn ngày mai'} (${upcoming.length}):\n${fmtList(upcoming)}`);
  }
  if (parts.length === 2 && !overdue.length && !upcoming.length) {
    parts.push('Không có việc tồn hay hạn gấp.');
  }
  return parts.join('\n\n');
}

export function buildDeadlineReminder(
  store: OmniChatStore,
  now = Date.now(),
  reminded: Set<string>,
  onlyStaffId: string | null = null
): string | null {
  const tomorrow = dateStr(now + 86400_000);
  const staffMap = new Map(store.getConfig().nhanVien.map((n) => [n.id, n.ten]));
  const due = store
    .listTasks(onlyStaffId)
    .filter((v) => v.tt !== 'xong' && v.han === tomorrow && !reminded.has(`${v.id}:${v.han}`));
  if (!due.length) return null;
  for (const v of due) reminded.add(`${v.id}:${v.han}`);
  return (
    `⏰ ${due.length} việc tới hạn ngày mai (${fmtShort(tomorrow)}):\n` +
    due
      .slice(0, 10)
      .map((v) => `• [${code4(v.id)}] ${v.ten} — ${staffMap.get(v.nguoiId) || 'chưa giao'}`)
      .join('\n') +
    (due.length > 10 ? `\n…và ${due.length - 10} việc nữa` : '')
  );
}

export function handleTaskCommand(
  store: OmniChatStore,
  text: string,
  now = Date.now(),
  onlyStaffId: string | null = null
): string | { reply: string; task: OmniTaskItem } | null {
  const m = /^#(viec|việc|xong|ds)\b\s*([\s\S]*)$/i.exec(text.trim());
  if (!m) return null;
  const cmd = stripDiacritics(m[1].toLowerCase());
  const rest = m[2].trim();
  const staff = store.getConfig().nhanVien;
  const nameOf = (id: string) => staff.find((n) => n.id === id)?.ten || 'chưa giao';
  const open = store.listTasks(onlyStaffId).filter((v) => v.tt !== 'xong');

  if (onlyStaffId && cmd === 'viec') {
    return 'Chỉ chủ shop mới giao việc qua chat. Anh/chị dùng #ds và #xong <mã>.';
  }
  if (cmd === 'ds') {
    if (!open.length) return 'Không có việc nào đang mở.';
    const sorted = [...open].sort((a, b) => (a.han || '9').localeCompare(b.han || '9'));
    return (
      `Việc đang mở (${open.length}):\n` +
      sorted
        .slice(0, 15)
        .map((v) => `• [${code4(v.id)}] ${v.ten} — ${nameOf(v.nguoiId)}${v.han ? ` (hạn ${fmtShort(v.han)})` : ''}`)
        .join('\n') +
      (open.length > 15 ? `\n…và ${open.length - 15} việc nữa` : '') +
      '\n\nXong việc nào gõ: #xong <mã>'
    );
  }
  if (cmd === 'xong') {
    const cleanCode = rest.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(-4);
    const hits = open.filter((v) => cleanCode && code4(v.id) === cleanCode);
    if (hits.length !== 1) {
      return hits.length
        ? `Mã ${rest} trùng ${hits.length} việc, gõ #ds để xem lại.`
        : `Không thấy việc đang mở mã "${rest}". Gõ #ds để xem mã.`;
    }
    const updated = store.markTaskDone(hits[0].id)!;
    return { reply: `Đã đánh dấu xong: ${updated.ten}.`, task: updated };
  }

  // #viec Tên việc @TênNgười 30/10
  let title = rest;
  let dueDate = '';
  let assigneeId = '';
  let assigneeName = '';

  const dateMatch = /\s(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\s*$/.exec(` ${title}`);
  if (dateMatch) {
    const year = dateMatch[3] || String(new Date(now).getFullYear());
    dueDate = `${year}-${dateMatch[2].padStart(2, '0')}-${dateMatch[1].padStart(2, '0')}`;
    if (!dateMatch[3] && dueDate < dateStr(now)) {
      dueDate = `${Number(year) + 1}${dueDate.slice(4)}`;
    }
    title = ` ${title}`.slice(0, dateMatch.index).trim();
  }

  const atMatch = /@(\S+(?:\s\S+){0,3})/.exec(title);
  if (atMatch) {
    const words = atMatch[1].split(' ');
    for (let len = words.length; len >= 1; len--) {
      const candidate = words.slice(0, len).join(' ');
      const norm = stripDiacritics(candidate.toLowerCase());
      const hits = staff.filter((n) => {
        const full = stripDiacritics(n.ten.toLowerCase());
        return full === norm || full.split(' ').pop() === norm || full.endsWith(` ${norm}`);
      });
      if (hits.length === 1) {
        assigneeId = hits[0].id;
        assigneeName = hits[0].ten;
        title = title.replace(`@${candidate}`, '').replace(/\s+/g, ' ').trim();
        break;
      }
      if (hits.length > 1) {
        return `Có ${hits.length} người tên "${candidate}": ${hits.map((n) => n.ten).join(', ')}. Gõ rõ hơn.`;
      }
    }
    if (!assigneeId) return `Không thấy nhân viên "${atMatch[1]}". Việc chưa được tạo.`;
  }

  if (!title) return 'Gõ đúng dạng: #viec Tên việc @tên người 30/10 (người và hạn có thể bỏ).';
  const task = store.addTask({ ten: title, moTa: 'Chủ giao qua chat', nguoiId: assigneeId, han: dueDate });
  return {
    task,
    reply:
      `Đã tạo việc [${code4(task.id)}]: ${task.ten}` +
      (assigneeName ? ` — giao ${assigneeName}` : ' — chưa giao ai') +
      (dueDate ? `, hạn ${fmtShort(dueDate)}` : '') +
      '.',
  };
}
