/**
 * Inline embeddable website chat widget (Shadow DOM isolated).
 * Compiled directly into TypeScript so /web/widget.js never breaks on missing files during deploy.
 */
export function buildWebWidgetScript(cfg: { ten: string; mau: string; chao: string }): string {
  const safeCfg = JSON.stringify({
    ten: String(cfg.ten || 'Tư vấn').slice(0, 60),
    mau: /^#[0-9a-f]{3,8}$/i.test(cfg.mau || '') ? cfg.mau : '#2f9e44',
    chao: String(cfg.chao || 'Dạ em chào anh/chị, em có thể giúp gì ạ?').slice(0, 300),
  }).replace(/</g, '\\u003c');

  return `window.__VC_CHAT=${safeCfg};
(function () {
  if (window.__vcChatMounted) return;
  window.__vcChatMounted = 1;
  var C = window.__VC_CHAT || {};
  var scriptEl = document.currentScript;
  var ORIGIN = scriptEl ? new URL(scriptEl.src).origin : "";
  var COLOR = /^#[0-9a-f]{3,8}$/i.test(C.mau || "") ? C.mau : "#2f9e44";
  var sid = "";
  try { sid = localStorage.getItem("vc_chat_sid") || ""; } catch (e) {}
  if (!/^[a-z0-9]{16,40}$/.test(sid)) {
    sid = Array.from(crypto.getRandomValues(new Uint8Array(12)), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
    try { localStorage.setItem("vc_chat_sid", sid); } catch (e) {}
  }
  var afterId = 0, open = false, timer = null, chatted = false;
  try { chatted = !!localStorage.getItem("vc_chat_active"); } catch (e) {}

  var host = document.createElement("div");
  host.id = "vc-chat-root";
  var root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    '<style>' +
    ':host{all:initial}*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    '.btn{position:fixed;right:20px;bottom:20px;width:56px;height:56px;border-radius:50%;border:0;background:' + COLOR + ';color:#fff;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.28);z-index:2147483646;display:grid;place-items:center}' +
    '.btn svg{width:26px;height:26px}.btn:focus-visible,button:focus-visible{outline:3px solid #222;outline-offset:2px}' +
    '.panel{position:fixed;right:20px;bottom:88px;width:360px;max-width:calc(100vw - 24px);height:520px;max-height:calc(100vh - 110px);background:#fff;color:#1f2328;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.24);display:flex;flex-direction:column;overflow:hidden;z-index:2147483647}' +
    '.panel[hidden]{display:none}.head{background:' + COLOR + ';color:#fff;padding:12px 14px;display:flex;align-items:center;gap:8px;font-weight:600;font-size:15px}' +
    '.head span{flex:1}.close{background:none;border:0;color:#fff;font-size:22px;cursor:pointer;line-height:1}' +
    '.list{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f6f7f8}' +
    '.msg{max-width:82%;padding:8px 11px;border-radius:14px;font-size:14px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}' +
    '.msg.user{align-self:flex-end;background:' + COLOR + ';color:#fff;border-bottom-right-radius:4px}' +
    '.msg.shop{align-self:flex-start;background:#fff;border:1px solid #e3e5e8;border-bottom-left-radius:4px}' +
    '.msg img{max-width:100%;border-radius:8px;display:block;margin-top:4px}.typing{font-size:12px;color:#6b7280;align-self:flex-start}' +
    'form{display:flex;gap:6px;padding:10px;border-top:1px solid #e3e5e8;background:#fff}' +
    'textarea{flex:1;resize:none;border:1px solid #d0d4d9;border-radius:10px;padding:8px 10px;font-size:14px;height:40px;max-height:100px;color:#1f2328;background:#fff}' +
    'form button{border:0;border-radius:10px;background:' + COLOR + ';color:#fff;padding:0 14px;font-weight:600;cursor:pointer}' +
    '@media (max-width:480px){.panel{right:12px;bottom:80px}}' +
    '</style>' +
    '<button class="btn" aria-label="Mở khung chat"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg></button>' +
    '<div class="panel" role="dialog" aria-label="Chat" hidden><div class="head"><span></span><button class="close" aria-label="Đóng">×</button></div>' +
    '<div class="list" aria-live="polite"></div><form><textarea rows="1" placeholder="Nhập tin nhắn…" aria-label="Tin nhắn" maxlength="1000"></textarea><button>Gửi</button></form></div>';

  var q = function (s) { return root.querySelector(s); };
  q(".head span").textContent = C.ten || "Tư vấn";
  var list = q(".list"), input = q("textarea"), typingEl = null;

  function append(role, text, images) {
    var d = document.createElement("div");
    d.className = "msg " + role;
    if (text) d.textContent = text;
    (images || []).forEach(function (src) {
      if (/^(https:|data:image\\/)/.test(src)) {
        var img = document.createElement("img");
        img.src = src; img.alt = "";
        d.appendChild(img);
      }
    });
    list.insertBefore(d, typingEl && typingEl.parentNode ? typingEl : null);
    list.scrollTop = list.scrollHeight;
  }

  function setTyping(on) {
    if (on && !typingEl) {
      typingEl = document.createElement("div");
      typingEl.className = "typing";
      typingEl.textContent = "Đang trả lời…";
      list.appendChild(typingEl);
      list.scrollTop = list.scrollHeight;
    } else if (!on && typingEl) {
      typingEl.remove();
      typingEl = null;
    }
  }

  function poll() {
    clearTimeout(timer);
    fetch(ORIGIN + "/web/tin?ma=" + encodeURIComponent(sid) + "&sau=" + afterId)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        (j.tin || []).forEach(function (t) {
          afterId = Math.max(afterId, t.id || 0);
          setTyping(false);
          append("shop", t.chu, t.anh);
        });
      })
      .catch(function () {})
      .finally(function () {
        if (open || chatted) timer = setTimeout(poll, open ? (typingEl ? 1500 : 4000) : 20000);
      });
  }

  function toggle() {
    open = !open;
    q(".panel").hidden = !open;
    if (open) {
      if (!list.children.length && C.chao) append("shop", C.chao);
      input.focus();
      poll();
    }
  }

  q(".btn").onclick = toggle;
  q(".close").onclick = toggle;
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      q("form").requestSubmit();
    }
  });
  q("form").onsubmit = function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text) return;
    input.value = "";
    append("user", text);
    chatted = true;
    try { localStorage.setItem("vc_chat_active", "1"); } catch (e) {}
    setTyping(true);
    fetch(ORIGIN + "/web/tin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ma: sid, chu: text, trang: location.href })
    })
      .then(function (r) {
        if (!r.ok) return r.json().then(function (j) { throw new Error(j.loi || "Lỗi"); });
        poll();
      })
      .catch(function (err) {
        setTyping(false);
        append("shop", err.message || "Chưa gửi được, thử lại sau ít phút.");
      });
  };
  (document.body || document.documentElement).appendChild(host);
  if (chatted) poll();
})();`;
}
