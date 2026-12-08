import { useState, useEffect, useRef, useCallback } from "react";

const SUPABASE_URL = "https://jcwveyvqdjqxpznsfmpz.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impjd3ZleXZxZGpxeHB6bnNmbXB6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzI2MTMxODcsImV4cCI6MjA4ODE4OTE4N30.PjgghG0rWM73RdTTG9f5gsh1S8FA9y7GWByehux1JMM";

// ─── Supabase API 헬퍼 ───
const sbFetch = async (method, path, body) => {
  const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "apikey": SUPABASE_KEY,
      "Authorization": `Bearer ${SUPABASE_KEY}`,
      "Prefer": method === "POST" ? "return=representation" : "",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(await res.text());
  return res.status === 204 ? null : res.json();
};

const getReceipts = () => sbFetch("GET", "/receipts?select=*&order=created_at.desc");

/* 이 날짜(포함)부터의 영수증만 화면에 올립니다. 그 전 자료는 Supabase 에 그대로
   남아 있고 보여주기만 하지 않습니다. 구글시트 백업도 같은 기준입니다.
   기준을 바꾸거나 전부 다시 보려면 이 한 줄만 고치면 됩니다. (2026-10-12) */
const CUTOFF = "2026-09-25";
/* date 가 비어 있으면 created_at 으로 대신합니다. 백업 스크립트와 같은 기준입니다. */
const receiptDate = (r) => String(r?.date || r?.created_at || "").slice(0, 10);
const afterCutoff = (r) => { const d = receiptDate(r); return d.length === 10 && d >= CUTOFF; };
const addReceipt = (r) => sbFetch("POST", "/receipts", r);
const deleteReceipt = (id) => sbFetch("DELETE", `/receipts?id=eq.${id}`);

// ─── 색상 팔레트 ───
const C = {
  bg: "#FDF6EC", card: "#FFFFFF", primary: "#D4A373", primaryDark: "#B8864E",
  accent: "#E9C46A", danger: "#E76F51", dangerLight: "#FDEAE5",
  text: "#3D2C1E", textLight: "#8B7355", border: "#E8DDD0",
  success: "#6A9B6A", successLight: "#EDF5ED",
};

const money = (n) => Number(n).toLocaleString("ko-KR") + "원";

/* 한글 초성 뽑기. 「ㄱㅇㅈ」만 쳐도 「김은지」가 걸리게 하려고 씁니다.
   손글씨 이름을 보고 전부 치는 것보다 훨씬 빠릅니다. (2026-10-12) */
const CHO = ["ㄱ","ㄲ","ㄴ","ㄷ","ㄸ","ㄹ","ㅁ","ㅂ","ㅃ","ㅅ","ㅆ","ㅇ","ㅈ","ㅉ","ㅊ","ㅋ","ㅌ","ㅍ","ㅎ"];
const chosung = (t) => [...String(t)].map((ch) => {
  const code = ch.charCodeAt(0) - 0xac00;
  return code >= 0 && code <= 11171 ? CHO[Math.floor(code / 588)] : ch;
}).join("");
const nameMatches = (name, q) => {
  const t = String(q).trim();
  if (!t) return false;
  return name.includes(t) || chosung(name).includes(t);
};
const todayStr = () => new Date().toISOString().slice(0, 10);

function Header({ title, onBack }) {
  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 12, padding: "18px 16px 14px",
      borderBottom: `1px solid ${C.border}`, background: C.card,
      position: "sticky", top: 0, zIndex: 10,
    }}>
      <button onClick={onBack} style={{
        width: 36, height: 36, borderRadius: 10, border: `1px solid ${C.border}`,
        background: C.bg, fontSize: 18, cursor: "pointer",
        display: "flex", alignItems: "center", justifyContent: "center",
      }}>←</button>
      <span style={{ fontSize: 17, fontWeight: 700, color: C.text }}>{title}</span>
    </div>
  );
}

function Chip({ label, active, onClick }) {
  return (
    <button onClick={onClick} style={{
      padding: "8px 16px", borderRadius: 20,
      border: active ? "none" : `1px solid ${C.border}`,
      background: active ? C.primary : C.card,
      color: active ? "#fff" : C.textLight,
      fontSize: 13, fontWeight: 600, cursor: "pointer",
      whiteSpace: "nowrap", fontFamily: "inherit",
      boxShadow: active ? `0 2px 8px ${C.primary}44` : "none",
    }}>{label}</button>
  );
}

export default function App() {
  const [records, setRecords] = useState([]);
  const [view, setView] = useState("home");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(true);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const [filterName, setFilterName] = useState("");
  const [manualMode, setManualMode] = useState(false);
  const fileRef = useRef();

  // ── Supabase에서 데이터 로드
  const loadFromDB = async () => {
    setSyncing(true);
    try {
      const data = await getReceipts();
      setRecords((data || []).filter(afterCutoff));
    } catch (e) {
      setError("데이터 로드 실패: " + e.message);
    }
    setSyncing(false);
  };

  useEffect(() => { loadFromDB(); }, []);

  const toBase64 = (file) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.split(",")[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });

  const analyzeReceipt = async (base64, mediaType) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: base64, mediaType, today: todayStr() }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "서버 오류");
      const parsed = await res.json();
      setPreview({
        name: parsed.name || "미확인",
        amount: Number(parsed.amount) || 0,
        date: parsed.date || todayStr(),
        memo: parsed.memo || "",
      });
      setView("confirm");
    } catch (e) {
      setError("영수증 인식에 실패했어요. 다시 시도하거나 수동 입력해 주세요." + (e?.message ? ` (${e.message})` : ""));
    }
    setLoading(false);
  };

  // 큰 원본 사진(아이폰 HEIC·수 MB)을 그대로 보내면 서버 용량 제한에 걸림 → 긴 쪽 1600px JPEG로 줄여서 전송
  const shrinkImage = (file) => new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const cv = document.createElement("canvas");
      cv.width = Math.round(img.width * k);
      cv.height = Math.round(img.height * k);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      resolve({ base64: cv.toDataURL("image/jpeg", 0.85).split(",")[1], mediaType: "image/jpeg" });
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    const small = await shrinkImage(file);
    if (small) analyzeReceipt(small.base64, small.mediaType);
    else analyzeReceipt(await toBase64(file), file.type || "image/jpeg");
  };

  // ── Supabase에 저장
  const confirmSave = async () => {
    if (!preview) return;
    setLoading(true);
    try {
      const device = navigator.userAgent.includes("Mobile") ? "모바일" : "PC";
      await addReceipt({
        name: preview.name,
        amount: Number(preview.amount),
        date: preview.date,
        memo: preview.memo || "",
        device,
      });
      await loadFromDB();
      setPreview(null);
      setManualMode(false);
      setView("home");
    } catch (e) {
      setError("저장 실패: " + e.message);
    }
    setLoading(false);
  };

  // ── Supabase에서 삭제
  const deleteRecord = async (id) => {
    try {
      await deleteReceipt(id);
      setRecords(records.filter((r) => r.id !== id));
    } catch (e) {
      setError("삭제 실패");
    }
  };

  const uniqueNames = [...new Set(records.map((r) => r.name))];
  const totalAmount = records.reduce((s, r) => s + r.amount, 0);
  const byName = uniqueNames.map((name) => {
    const items = records.filter((r) => r.name === name);
    return { name, total: items.reduce((s, r) => s + r.amount, 0), count: items.length };
  }).sort((a, b) => b.total - a.total);
  const filtered = filterName ? records.filter((r) => r.name === filterName) : records;

  /* 입력 도우미용 목록. records 가 created_at 내림차순이라 그대로 쓰면 최근 순입니다. */
  const recentNames = [];
  records.forEach((r) => { if (r.name && !recentNames.includes(r.name)) recentNames.push(r.name); });
  /* 이름별 마지막 영수증. 이름을 고르면 지난번 금액·메모를 그대로 채워 줍니다. */
  const lastByName = {};
  records.forEach((r) => { if (r.name && !lastByName[r.name]) lastByName[r.name] = r; });
  /* 자주 쓴 메모 5개 */
  const memoCount = {};
  records.forEach((r) => { const m = String(r.memo || "").trim(); if (m) memoCount[m] = (memoCount[m] || 0) + 1; });
  const topMemos = Object.keys(memoCount).sort((a, b) => memoCount[b] - memoCount[a]).slice(0, 5);

  // ─── 스피너 ───
  if (loading) {
    return (
      <div style={{ minHeight: "100dvh", background: C.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@300;400;500;600;700&display=swap" rel="stylesheet" />
        <div style={{ textAlign: "center", fontFamily: "'Noto Sans KR', sans-serif" }}>
          <div style={{
            width: 56, height: 56, border: `4px solid ${C.border}`, borderTopColor: C.primary,
            borderRadius: "50%", animation: "spin 0.8s linear infinite", margin: "0 auto 20px",
          }} />
          <div style={{ fontSize: 18, fontWeight: 600, color: C.text }}>🔍 처리 중...</div>
          <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        </div>
      </div>
    );
  }

  // ─── 확인 / 수동입력 ───
  if (view === "confirm" || manualMode) {
    const data = preview || { name: "", amount: 0, date: todayStr(), memo: "" };
    const put = (patch) => setPreview({ ...data, ...patch });

    /* 같은 영수증을 두 번 찍는 일이 잦아서 저장 전에 알려줍니다. (2026-10-12)
       이름+금액+날짜가 모두 같으면 같은 건으로 보고 빨갛게,
       날짜만 다르면 분할 결제일 수도 있어 주황으로 알리고 저장은 막지 않습니다. */
    const dName = String(data.name || "").trim();
    const dAmount = Number(data.amount) || 0;
    const dDate = String(data.date || "").slice(0, 10);
    const sameName = (dName && dAmount > 0)
      ? records.filter((r) => String(r.name || "").trim() === dName && Number(r.amount) === dAmount)
      : [];
    const dupExact = sameName.find((r) => String(r.date || "").slice(0, 10) === dDate) || null;
    const dupOther = !dupExact ? (sameName[0] || null) : null;
    /* 이름을 고르면 지난번 금액·메모까지 같이 채웁니다.
       이미 손으로 넣은 값은 덮어쓰지 않습니다. */
    const pickName = (n) => {
      const last = lastByName[n] || {};
      put({
        name: n,
        amount: Number(data.amount) > 0 ? data.amount : (Number(last.amount) || 0),
        memo: String(data.memo || "").trim() ? data.memo : (last.memo || ""),
      });
    };
    /* 칸 아래에 띄울 추천 목록. 이름은 최근 순·초성 검색,
       금액은 그 금액을 냈던 사람 역추적, 메모는 자주 쓰는 것. */
    const suggestFor = (key) => {
      let items = [], onPick = () => {}, hint = "";
      const typedName = String(data.name || "").trim();
      if (key === "name") {
        items = (typedName ? recentNames.filter((n) => n !== typedName && nameMatches(n, typedName)) : recentNames).slice(0, 8);
        onPick = pickName;
        hint = typedName ? "" : "최근 입력";
      } else if (key === "amount") {
        const amt = Number(data.amount) || 0;
        if (amt > 0 && !typedName) {
          items = recentNames.filter((n) => records.some((r) => r.name === n && Number(r.amount) === amt)).slice(0, 8);
          onPick = pickName;
          hint = "이 금액을 냈던 사람";
        }
      } else if (key === "memo") {
        if (!String(data.memo || "").trim()) { items = topMemos; onPick = (m) => put({ memo: m }); hint = "자주 쓰는 메모"; }
      }
      if (!items.length) return null;
      return (
        <div style={{ marginTop: 8 }}>
          {hint && <div style={{ fontSize: 11, color: C.textLight, marginBottom: 6 }}>{hint}</div>}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {items.map((it) => (
              <button key={it} type="button" onClick={() => onPick(it)} style={{
                padding: "7px 12px", borderRadius: 16, border: `1px solid ${C.border}`,
                background: C.card, color: C.text, fontSize: 13, fontWeight: 500,
                cursor: "pointer", fontFamily: "inherit", maxWidth: "100%",
                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              }}>{it}</button>
            ))}
          </div>
        </div>
      );
    };
    return (
      <div style={{ minHeight: "100dvh", background: C.bg, fontFamily: "'Noto Sans KR', sans-serif" }}>
        <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@300;400;500;600;700&display=swap" rel="stylesheet" />
        <Header title={manualMode && !preview ? "수동 입력" : "영수증 확인"} onBack={() => { setPreview(null); setManualMode(false); setView("home"); }} />
        <div style={{ padding: "20px 16px" }}>
          <div style={{ background: C.card, borderRadius: 20, padding: 28, boxShadow: "0 2px 20px rgba(0,0,0,0.06)", border: `1px solid ${C.border}` }}>
            <div style={{ textAlign: "center", marginBottom: 24 }}>
              <div style={{ fontSize: 48, marginBottom: 8 }}>{manualMode && !preview ? "✏️" : "🧾"}</div>
              {!manualMode && !dupExact && !dupOther && (
                <div style={{ fontSize: 14, color: C.success, fontWeight: 600, background: C.successLight, display: "inline-block", padding: "4px 14px", borderRadius: 20 }}>
                  ✓ 인식 완료
                </div>
              )}
              {dupExact && (
                <div style={{ background: C.dangerLight, border: `1.5px solid ${C.danger}`, borderRadius: 14, padding: "14px 16px", textAlign: "left", marginTop: 4 }}>
                  <div style={{ fontSize: 15, fontWeight: 700, color: C.danger, marginBottom: 4 }}>⚠️ 이미 등록된 영수증입니다</div>
                  <div style={{ fontSize: 13, color: C.text, lineHeight: 1.6 }}>
                    {dupExact.date} · {dupExact.name} · {money(dupExact.amount)}
                    {dupExact.memo ? ` · ${dupExact.memo}` : ""}
                    <br />같은 영수증을 두 번 찍으신 것 같습니다. 그래도 저장하시려면 아래에서 한 번 더 확인합니다.
                  </div>
                </div>
              )}
              {dupOther && (
                <div style={{ background: "#FDF3E0", border: "1.5px solid #C98A2E", borderRadius: 14, padding: "14px 16px", textAlign: "left", marginTop: 4 }}>
                  <div style={{ fontSize: 15, fontWeight: 700, color: "#C98A2E", marginBottom: 4 }}>같은 금액이 이미 있습니다</div>
                  <div style={{ fontSize: 13, color: C.text, lineHeight: 1.6 }}>
                    {dupOther.date} · {dupOther.name} · {money(dupOther.amount)}
                    {dupOther.memo ? ` · ${dupOther.memo}` : ""}
                    <br />날짜가 다릅니다. 나눠 내신 것이면 그대로 저장하세요.
                  </div>
                </div>
              )}
            </div>
            {[
              { label: "이름 / 상호", key: "name", icon: "👤", placeholder: "예: 홍길동" },
              { label: "금액", key: "amount", icon: "💰", type: "number", placeholder: "예: 50000" },
              { label: "날짜", key: "date", icon: "📅", type: "date" },
              { label: "메모", key: "memo", icon: "📝", placeholder: "예: 3월 독서실비" },
            ].map(({ label, key, icon, type, placeholder }) => (
              <div key={key} style={{ marginBottom: 18 }}>
                <label style={{ fontSize: 13, color: C.textLight, fontWeight: 500, display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                  {icon} {label}
                </label>
                <input
                  type={type || "text"} value={data[key]} placeholder={placeholder}
                  onChange={(e) => {
                    const val = type === "number" ? Number(e.target.value) : e.target.value;
                    if (preview) setPreview({ ...preview, [key]: val });
                    else setPreview({ ...data, [key]: val });
                  }}
                  style={{
                    width: "100%", padding: "12px 16px", border: `1.5px solid ${C.border}`,
                    borderRadius: 12, fontSize: 16, fontFamily: "inherit", color: C.text,
                    background: "#FAFAF7", boxSizing: "border-box", outline: "none",
                  }}
                  onFocus={(e) => e.target.style.borderColor = C.primary}
                  onBlur={(e) => e.target.style.borderColor = C.border}
                />
                {suggestFor(key)}
              </div>
            ))}
            <div style={{ display: "flex", gap: 12, marginTop: 28 }}>
              <button onClick={() => { setPreview(null); setManualMode(false); setView("home"); }}
                style={{ flex: 1, padding: "14px", borderRadius: 14, border: `1.5px solid ${C.border}`, background: C.card, fontSize: 15, fontWeight: 600, color: C.textLight, cursor: "pointer", fontFamily: "inherit" }}>취소</button>
              <button onClick={() => {
                  if (dupExact && !window.confirm(`이미 등록된 영수증입니다.\n\n${dupExact.date} · ${dupExact.name} · ${money(dupExact.amount)}\n\n그래도 저장할까요?`)) return;
                  confirmSave();
                }}
                style={{ flex: 2, padding: "14px", borderRadius: 14, border: "none", background: dupExact ? C.danger : `linear-gradient(135deg, ${C.primary}, ${C.primaryDark})`, fontSize: 15, fontWeight: 600, color: "#fff", cursor: "pointer", fontFamily: "inherit", boxShadow: `0 4px 14px ${dupExact ? C.danger : C.primary}55`, opacity: (!preview || !preview.name) ? 0.5 : 1 }}
                disabled={!preview || !preview.name}>{dupExact ? "중복인데 저장하기" : "✓ 저장하기"}</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ─── 내역 ───
  if (view === "history") {
    return (
      <div style={{ minHeight: "100dvh", background: C.bg, fontFamily: "'Noto Sans KR', sans-serif" }}>
        <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@300;400;500;600;700&display=swap" rel="stylesheet" />
        <Header title="영수증 내역" onBack={() => { setView("home"); setFilterName(""); }} />
        <div style={{ padding: "12px 16px" }}>
          {uniqueNames.length > 0 && (
            <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 12, marginBottom: 8 }}>
              <Chip label="전체" active={!filterName} onClick={() => setFilterName("")} />
              {uniqueNames.map((n) => <Chip key={n} label={n} active={filterName === n} onClick={() => setFilterName(n)} />)}
            </div>
          )}
          {filterName && (
            <div style={{ background: C.successLight, borderRadius: 14, padding: "14px 18px", marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 14, color: C.success, fontWeight: 600 }}>{filterName} 합계</span>
              <span style={{ fontSize: 18, fontWeight: 700, color: C.success }}>{money(filtered.reduce((s, r) => s + r.amount, 0))}</span>
            </div>
          )}
          {filtered.map((r) => (
            <div key={r.id} style={{ background: C.card, borderRadius: 16, padding: "16px 18px", marginBottom: 10, border: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontSize: 15, fontWeight: 600, color: C.text }}>{r.name}</div>
                <div style={{ fontSize: 12, color: C.textLight, marginTop: 3 }}>
                  {r.date}{r.memo ? ` · ${r.memo}` : ""}{r.device ? ` · ${r.device}` : ""}
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: C.primary }}>{money(r.amount)}</div>
                <button onClick={() => deleteRecord(r.id)} style={{ width: 30, height: 30, borderRadius: 8, border: "none", background: C.dangerLight, color: C.danger, fontSize: 14, cursor: "pointer" }}>✕</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ─── 홈 ───
  return (
    <div style={{ minHeight: "100dvh", background: C.bg, fontFamily: "'Noto Sans KR', sans-serif" }}>
      <link href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@300;400;500;600;700&display=swap" rel="stylesheet" />
      <div style={{ background: `linear-gradient(135deg, ${C.primary}, ${C.primaryDark})`, padding: "40px 20px 28px", borderRadius: "0 0 32px 32px", boxShadow: `0 6px 24px ${C.primary}33` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
          <div style={{ fontSize: 32 }}>📚</div>
          <div>
            <div style={{ fontSize: 20, fontWeight: 700, color: "#fff" }}>김엄마독서실</div>
            <div style={{ fontSize: 13, color: "rgba(255,255,255,0.8)" }}>영수증 관리</div>
          </div>
          <button onClick={loadFromDB} style={{ marginLeft: "auto", width: 38, height: 38, borderRadius: 12, border: "1.5px solid rgba(255,255,255,0.5)", background: "rgba(255,255,255,0.2)", fontSize: 16, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
            title="새로고침">🔄</button>
        </div>
        <div style={{ background: "rgba(255,255,255,0.18)", borderRadius: 18, padding: "18px 22px", backdropFilter: "blur(10px)" }}>
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.8)", marginBottom: 4 }}>
            총 누적 금액 {syncing ? "⟳" : ""}
          </div>
          <div style={{ fontSize: 28, fontWeight: 700, color: "#fff", letterSpacing: -1 }}>{money(totalAmount)}</div>
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.7)", marginTop: 4 }}>영수증 {records.length}건 · ☁️ 클라우드 저장</div>
        </div>
      </div>

      <div style={{ padding: "20px 16px" }}>
        {error && <div style={{ background: C.dangerLight, color: C.danger, padding: "12px 16px", borderRadius: 12, fontSize: 14, marginBottom: 16, fontWeight: 500 }}>{error}</div>}

        <input type="file" accept="image/*" capture="environment" ref={fileRef} onChange={handleFile} style={{ display: "none" }} />
        <button onClick={() => fileRef.current?.click()} style={{ width: "100%", padding: "18px", borderRadius: 18, border: "none", background: `linear-gradient(135deg, ${C.primary}, ${C.primaryDark})`, fontSize: 16, fontWeight: 600, color: "#fff", cursor: "pointer", fontFamily: "inherit", marginBottom: 10, boxShadow: `0 4px 16px ${C.primary}44` }}>📷 영수증 촬영하기</button>

        <div style={{ display: "flex", gap: 10, marginBottom: 24 }}>
          <button onClick={() => { const i = document.createElement("input"); i.type = "file"; i.accept = "image/*"; i.onchange = handleFile; i.click(); }}
            style={{ flex: 1, padding: "14px", borderRadius: 14, border: `1.5px solid ${C.border}`, background: C.card, fontSize: 14, fontWeight: 500, color: C.textLight, cursor: "pointer", fontFamily: "inherit" }}>🖼️ 갤러리</button>
          <button onClick={() => { setManualMode(true); setPreview({ name: "", amount: 0, date: todayStr(), memo: "" }); }}
            style={{ flex: 1, padding: "14px", borderRadius: 14, border: `1.5px solid ${C.border}`, background: C.card, fontSize: 14, fontWeight: 500, color: C.textLight, cursor: "pointer", fontFamily: "inherit" }}>✏️ 수동 입력</button>
        </div>

        {records.length > 0 && (
          <>
            <div style={{ fontSize: 15, fontWeight: 700, color: C.text, marginBottom: 14 }}>🕐 방금 올린 영수증</div>
            {records.slice(0, 5).map((r, idx) => {
              const at = r.created_at ? new Date(r.created_at) : null;
              const isToday = at && at.toDateString() === new Date().toDateString();
              const hhmm = at ? at.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false }) : "";
              return (
              <div key={r.id} style={{ background: idx === 0 && isToday ? C.successLight : C.card, borderRadius: 14, padding: "14px 18px", marginBottom: 8, border: `1px solid ${idx === 0 && isToday ? C.success : C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 600, color: C.text }}>
                    {r.name}
                    {isToday && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, color: "#fff", background: C.success, borderRadius: 8, padding: "2px 7px", verticalAlign: "middle" }}>오늘 {hhmm} 저장</span>}
                  </div>
                  <div style={{ fontSize: 11, color: C.textLight, marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.date}{r.memo ? ` · ${r.memo}` : ""}</div>
                </div>
                <div style={{ fontSize: 15, fontWeight: 700, color: C.primary, whiteSpace: "nowrap", marginLeft: 10 }}>{money(r.amount)}</div>
              </div>
              );
            })}
            <div style={{ height: 14 }} />
          </>
        )}

        {byName.length > 0 && (
          <>
            <div style={{ fontSize: 15, fontWeight: 700, color: C.text, marginBottom: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>📊 이름별 합산</span>
              <button onClick={() => setView("history")} style={{ background: "none", border: "none", color: C.primary, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>전체 내역 →</button>
            </div>
            {byName.map(({ name, total, count }) => (
              <div key={name} onClick={() => { setFilterName(name); setView("history"); }}
                style={{ background: C.card, borderRadius: 16, padding: "16px 20px", marginBottom: 10, border: `1px solid ${C.border}`, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 600, color: C.text }}>{name}</div>
                  <div style={{ fontSize: 12, color: C.textLight, marginTop: 2 }}>{count}건</div>
                </div>
                <div style={{ fontSize: 17, fontWeight: 700, color: C.primary }}>{money(total)}</div>
              </div>
            ))}
          </>
        )}

        {records.length === 0 && !syncing && (
          <div style={{ textAlign: "center", padding: "40px 20px", color: C.textLight }}>
            <div style={{ fontSize: 56, marginBottom: 16 }}>🧾</div>
            <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8, color: C.text }}>영수증을 촬영해보세요!</div>
            <div style={{ fontSize: 14, lineHeight: 1.6 }}>어느 기기에서 찍어도<br />모든 기기에서 바로 확인됩니다 ☁️</div>
          </div>
        )}

        <div style={{ textAlign: "center", padding: "20px 0 10px", fontSize: 11, color: C.textLight }}>
          김엄마독서실 영수증 관리 v2.0 · Supabase 클라우드 연동
        </div>
      </div>
    </div>
  );
}
