import { useState, useEffect, useCallback, useMemo } from "react";

// ═══════════════════════════════════════════════════════════════
// GOOGLE APPS SCRIPT — JSONP (bypasses CORS from any domain)
// ═══════════════════════════════════════════════════════════════
const GAS_URL = "https://script.google.com/macros/s/AKfycbyPgVeMzmDi-BXsi-FKYLfpcESIqE_iaoH9Qj7kIPoamYYw5JMS9wi9KJS76YAgqdzGYQ/exec";

function gasGet(params = {}) {
  return new Promise((resolve) => {
    const cbName = "gasCb_" + Math.random().toString(36).slice(2);
    const qs = new URLSearchParams({ ...params, callback: cbName }).toString();
    const script = document.createElement("script");
    const timer = setTimeout(() => {
      delete window[cbName];
      if (script.parentNode) document.body.removeChild(script);
      resolve(null);
    }, 15000);
    window[cbName] = (data) => {
      clearTimeout(timer);
      delete window[cbName];
      if (script.parentNode) document.body.removeChild(script);
      resolve(data);
    };
    script.src = `${GAS_URL}?${qs}`;
    script.onerror = () => { clearTimeout(timer); delete window[cbName]; resolve(null); };
    document.body.appendChild(script);
  });
}

// ─────────────────────────────────────────────────────────────
// DB LAYER
// ─────────────────────────────────────────────────────────────
const DB_KEY = "su_stores_v3";
let gasAvailable = null;

async function dbLoad() {
  const res = await gasGet({ action: "list" });
  if (res && res.stores) { gasAvailable = true; return res.stores; }
  gasAvailable = false;
  try {
    const stored = localStorage.getItem(DB_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch { return []; }
}

async function dbSaveOne(store) {
  if (gasAvailable !== false) {
    const res = await gasGet({ action: "upsert", data: JSON.stringify(store) });
    if (res && res.success) { gasAvailable = true; return; }
  }
  try {
    const existing = JSON.parse(localStorage.getItem(DB_KEY) || "[]");
    const updated = existing.find(s => s.storeRef === store.storeRef)
      ? existing.map(s => s.storeRef === store.storeRef ? store : s)
      : [...existing, store];
    localStorage.setItem(DB_KEY, JSON.stringify(updated));
  } catch (e) { console.error("Local storage save failed", e); }
}

async function dbDelete(storeRef) {
  if (gasAvailable !== false) {
    const res = await gasGet({ action: "delete", storeRef });
    if (res && res.success) return;
  }
  try {
    const existing = JSON.parse(localStorage.getItem(DB_KEY) || "[]");
    localStorage.setItem(DB_KEY, JSON.stringify(existing.filter(s => s.storeRef !== storeRef)));
  } catch {}
}

// ═══════════════════════════════════════════════════════════════
// IRR / NPV / PAYBACK ENGINE
// ═══════════════════════════════════════════════════════════════
function calcIRR(cfs, guess = 0.5) {
  let r = guess;
  for (let i = 0; i < 300; i++) {
    let npv = 0, d = 0;
    cfs.forEach((c, t) => { const f = Math.pow(1 + r, t); npv += c / f; d -= t * c / (f * (1 + r)); });
    const nr = r - npv / d;
    if (Math.abs(nr - r) < 1e-8) return nr;
    r = isNaN(nr) ? guess * Math.random() : nr;
  }
  return r;
}
function calcNPV(cfs, r) { return cfs.reduce((a, c, t) => a + c / Math.pow(1 + r, t), 0); }
function calcPayback(cfs) {
  let cum = 0;
  for (let i = 0; i < cfs.length; i++) {
    const prev = cum; cum += cfs[i];
    if (cum >= 0 && i > 0) {
      const frac = Math.abs(prev) / cfs[i];
      const mo = Math.round((i - 1 + frac) * 12);
      return { years: Math.floor(mo / 12), months: mo % 12 };
    }
  }
  return { years: 9, months: 0 };
}

function runModel(s, sensitivity = 0) {
  const carpet = +s.carpetArea || 10000;
  const charge = +s.chargeableArea || carpet * 1.265;
  const capex = (+s.capexPsf * carpet) / 100000;
  const deposit = (+s.rentMg * +s.depositMonths * carpet) / 100000;
  const gmPct = (+s.grossMarginPct || 48) / 100;
  const taxPct = (+s.taxPct || 6.4) / 100;
  const discRate = (+s.discountRate || 14) / 100;
  const escalPct = (+s.escalPct || 15) / 100;
  const basePspm = +s.basePspm * (1 - sensitivity);
  const gr = (y) => y <= 3 ? (+s.growthY1||10)/100 : y <= 6 ? (+s.growthY2||8)/100 : (+s.growthY3||6)/100;

  let pspm = basePspm;
  const rows = Array.from({ length: 9 }, (_, i) => {
    const y = i + 1;
    if (y > 1) pspm = pspm * (1 + gr(y));
    const retailSales = (pspm * 12 * carpet) / 100000;
    const netSales = retailSales * (1 - taxPct);
    const gm = netSales * gmPct;
    const esc = y >= 7 ? Math.pow(1 + escalPct, 2) : y >= 4 ? (1 + escalPct) : 1;
    const rentPa = (+s.rentMg * esc * carpet * 12) / 100000;
    const camPa = (+s.camPsf * esc * charge * 12) / 100000;
    const powerPa = (+s.powerPsf * Math.pow(1.05, i) * carpet * 12) / 100000;
    const occ = rentPa + camPa + powerPa;
    const mp = (+s.manpowerLacs||90) * Math.pow(1.05, i) + netSales * 0.009;
    const mktg = netSales * ((+s.marketingPct||1.9) / 100);
    const logi = netSales * ((+s.logisticsPct||2.3) / 100);
    const other = netSales * 0.0359 + 18.76 * Math.pow(1.05, i);
    const ebitda = gm - logi - occ - mp - mktg - other;
    return { y, pspm: Math.round(pspm), retailSales, netSales, gm, occ, rentPa, camPa, mp, mktg, logi, other, ebitda, ebitdaPct: (ebitda/netSales)*100, occPct: (occ/netSales)*100 };
  });

  const cfs = [-(capex+deposit), ...rows.map((r,i) => r.ebitda - (i===3?capex*0.35:0) - (i===6?capex*0.385:0))];
  return { rows, irr: calcIRR(cfs)*100, npvLacs: calcNPV(cfs, discRate), pb: calcPayback(cfs), capex, deposit };
}

// ═══════════════════════════════════════════════════════════════
// DESIGN — Dark Bold Theme
// ═══════════════════════════════════════════════════════════════
const C = {
  bg: "#0A0A0A", navyMid: "#141414", navyLight: "#1F1F1F",
  red: "#FF3B30", redPale: "rgba(255,59,48,0.12)",
  green: "#00FF7F", greenPale: "rgba(0,255,127,0.1)",
  amber: "#FF9500",
  white: "#FFFFFF", slate: "rgba(255,255,255,0.7)", slateLight: "rgba(255,255,255,0.35)",
  border: "rgba(255,255,255,0.08)", slatePale: "rgba(255,255,255,0.04)",
};
const T = { display: "'Helvetica Neue',Helvetica,Arial,sans-serif", sans: "'Helvetica Neue',Helvetica,Arial,sans-serif" };
const fmt = (n, d=0) => (+(n??0)).toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g,",");
const irrColor = (irr) => irr > 60 ? C.green : irr > 35 ? C.amber : C.red;
const irrLabel = (irr) => irr > 60 ? "STRONG — APPROVE" : irr > 35 ? "VIABLE — CONDITIONS" : "BELOW THRESHOLD";

// ─── Shared UI ───
function Card({ children, style={}, pad="24px" }) {
  return <div style={{ background: C.navyMid, border: `1px solid ${C.border}`, padding: pad, ...style }}>{children}</div>;
}
function SHead({ children }) {
  return <div style={{ fontSize: 10, fontWeight: 900, color: C.slateLight, letterSpacing: ".25em", textTransform: "uppercase", marginBottom: 18, fontFamily: T.sans }}>{children}</div>;
}
function KPI({ label, value, sub, color=C.white }) {
  return (
    <Card pad="32px">
      <div style={{ fontSize: 10, fontWeight: 900, color: C.slateLight, letterSpacing: ".25em", textTransform: "uppercase", marginBottom: 10 }}>{label}</div>
      <div style={{ fontSize: 42, fontWeight: 900, color, lineHeight: 1, letterSpacing: "-0.03em", fontFamily: T.display }}>{value}</div>
      {sub && <div style={{ fontSize: 10, fontWeight: 700, color: C.slateLight, marginTop: 10, letterSpacing: "0.08em", textTransform: "uppercase" }}>{sub}</div>}
    </Card>
  );
}
function MBar({ label, sub, value, max, color }) {
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
        <span style={{ fontSize: 10, color: C.slateLight, fontWeight: 700, letterSpacing: "0.1em" }}>{label}</span>
        <span style={{ fontSize: 12, fontWeight: 900, color }}>{sub}</span>
      </div>
      <div style={{ height: 2, background: C.border }}>
        <div style={{ height: "100%", width: `${Math.min((value/max)*100,100)}%`, background: color }} />
      </div>
    </div>
  );
}
function Field({ label, name, value, onChange, type="text", hint, required, options, half, quarter }) {
  const w = quarter ? "calc(25% - 9px)" : half ? "calc(50% - 8px)" : "100%";
  const base = { width: "100%", padding: "14px 16px", border: `1px solid ${C.border}`, fontSize: 13, fontFamily: T.sans, color: C.white, background: C.navyLight, outline: "none", boxSizing: "border-box" };
  return (
    <div style={{ marginBottom: 24, width: w }}>
      <label style={{ display: "block", fontSize: 10, fontWeight: 900, color: C.slateLight, marginBottom: 8, letterSpacing: ".2em", textTransform: "uppercase" }}>
        {label}{required && <span style={{ color: C.red }}> *</span>}
      </label>
      {options
        ? <select name={name} value={value} onChange={onChange} style={base}>{options.map(o=><option key={o}>{o}</option>)}</select>
        : <input type={type} name={name} value={value} onChange={onChange} style={base} />}
      {hint && <div style={{ fontSize: 10, color: C.slateLight, marginTop: 4 }}>{hint}</div>}
    </div>
  );
}
function Row({ children }) { return <div style={{ display: "flex", flexWrap: "wrap", gap: 16 }}>{children}</div>; }

// ═══════════════════════════════════════════════════════════════
// DEFAULT VALUES
// ═══════════════════════════════════════════════════════════════
const DEFAULTS = {
  storeRef:"", storeName:"", city:"", mall:"", owner:"",
  region:"North", format:"Mall", floors:"Ground Floor",
  carpetArea:"10000", chargeableArea:"",
  basePspm:"900", growthY1:"10", growthY2:"8", growthY3:"6",
  grossMarginPct:"48", taxPct:"6.4", logisticsPct:"2.3", marketingPct:"1.9",
  rentMg:"48", camPsf:"39", powerPsf:"10", escalPct:"15", depositMonths:"6",
  capexPsf:"2027", manpowerLacs:"90", discountRate:"14",
  propScore:"80", propGrade:"Very Good", mallFootfall:"30000",
  compName1:"Zudio", compPspm1:"1800", compRent1:"100",
  compName2:"Max", compPspm2:"1200", compRent2:"90",
  networkAvgPspm:"720", notes:"",
};

// ═══════════════════════════════════════════════════════════════
// SCREEN A — STORE LIST
// ═══════════════════════════════════════════════════════════════
function StoreList({ stores, onSelect, onNew, onDelete, gasOk }) {
  const [q, setQ] = useState("");
  const hit = stores.filter(s => `${s.storeName}${s.city}${s.storeRef}${s.region}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div style={{ minHeight: "100vh", background: C.bg, color: C.white, fontFamily: T.sans }}>
      {/* Header */}
      <div style={{ padding: "32px 60px", borderBottom: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 10, height: 10, background: C.red, borderRadius: "50%", boxShadow: `0 0 10px ${C.red}` }} />
          <span style={{ fontSize: 10, fontWeight: 900, color: C.slateLight, letterSpacing: "0.25em", textTransform: "uppercase" }}>STYLE UNION / STORE APPRAISAL ENGINE</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ padding: "6px 14px", fontSize: 10, fontWeight: 900, letterSpacing: "0.1em", background: gasOk ? "rgba(0,255,127,0.12)" : "rgba(255,149,0,0.12)", color: gasOk ? C.green : C.amber, border: `1px solid ${gasOk ? "rgba(0,255,127,0.3)" : "rgba(255,149,0,0.3)"}` }}>
            {gasOk ? "● GOOGLE SHEETS LIVE" : "● LOCAL STORAGE MODE"}
          </div>
          <button onClick={onNew} style={{ padding: "12px 28px", background: C.white, color: C.bg, border: "none", fontSize: 11, fontWeight: 900, letterSpacing: "0.15em", textTransform: "uppercase", cursor: "pointer" }}>
            + NEW PROPOSAL
          </button>
        </div>
      </div>

      <div style={{ padding: "60px 60px" }}>
        {/* Hero */}
        <div style={{ marginBottom: 60 }}>
          <h1 style={{ fontSize: "clamp(60px, 10vw, 120px)", fontWeight: 900, lineHeight: 0.88, textTransform: "uppercase", letterSpacing: "-0.04em", margin: "0 0 40px" }}>
            STORE<br/><span style={{ color: C.red }}>NETWORK</span>
          </h1>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 20 }}>
            <p style={{ maxWidth: 420, fontSize: 16, fontWeight: 300, color: C.slate, lineHeight: 1.7, margin: 0 }}>
              Real-time investment appraisal and site viability analysis for Style Union store expansion.
            </p>
          </div>
        </div>

        {/* Stats */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", borderTop: `1px solid ${C.border}`, borderLeft: `1px solid ${C.border}`, marginBottom: 60 }}>
          {[
            { label: "Total Proposals", val: stores.length, sub: "In database" },
            { label: "High Yield IRR >60%", val: stores.filter(s=>(s._irr||0)>60).length, sub: "Strong approval" },
            { label: "Active Regions", val: [...new Set(stores.map(s=>s.region))].length, sub: "Geographic spread" },
          ].map((m,i) => (
            <div key={i} style={{ padding: "40px", borderRight: `1px solid ${C.border}`, borderBottom: `1px solid ${C.border}` }}>
              <div style={{ fontSize: 10, fontWeight: 900, color: C.slateLight, letterSpacing: "0.2em", textTransform: "uppercase", marginBottom: 12 }}>{m.label}</div>
              <div style={{ fontSize: 56, fontWeight: 900, lineHeight: 1, fontFamily: T.display }}>{m.val}</div>
              <div style={{ fontSize: 11, color: C.slateLight, marginTop: 8, fontWeight: 700 }}>{m.sub}</div>
            </div>
          ))}
        </div>

        {/* Search */}
        <div style={{ display: "flex", gap: 16, marginBottom: 32, borderBottom: `1px solid ${C.border}`, paddingBottom: 20 }}>
          <span style={{ fontSize: 20, color: C.slateLight }}>⌕</span>
          <input value={q} onChange={e=>setQ(e.target.value)} placeholder="SEARCH STORE / CITY / REFERENCE..."
            style={{ width: "100%", background: "transparent", border: "none", color: C.white, fontSize: 20, fontWeight: 700, outline: "none", letterSpacing: "-0.01em", fontFamily: T.display }} />
        </div>

        {/* Store cards */}
        {hit.length === 0 ? (
          <div style={{ padding: "80px", textAlign: "center", border: `1px dashed ${C.border}` }}>
            <div style={{ fontSize: 14, fontWeight: 900, color: C.slateLight, letterSpacing: "0.2em" }}>NO PROPOSALS IN DATABASE</div>
            <button onClick={onNew} style={{ marginTop: 24, padding: "14px 32px", background: C.white, color: C.bg, border: "none", fontSize: 11, fontWeight: 900, letterSpacing: "0.15em", cursor: "pointer" }}>
              ADD FIRST STORE
            </button>
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(360px, 1fr))", gap: 1, background: C.border }}>
            {hit.map((s, i) => {
              const irr = s._irr || 0;
              const ic = irrColor(irr);
              return (
                <div key={s.storeRef||i} style={{ background: C.navyMid, padding: 36, cursor: "pointer" }} onClick={() => onSelect(s)}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 32 }}>
                    <div>
                      <div style={{ fontSize: 20, fontWeight: 900, marginBottom: 4, fontFamily: T.display }}>{s.storeName || "Unnamed"}</div>
                      <div style={{ fontSize: 11, color: C.slateLight, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase" }}>{s.city} · {s.region} · {s.format}</div>
                      <div style={{ fontSize: 10, color: C.slateLight, marginTop: 2, letterSpacing: "0.08em" }}>REF: {s.storeRef || "—"}</div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontSize: 38, fontWeight: 900, color: ic, lineHeight: 1, fontFamily: T.display }}>{irr.toFixed(1)}%</div>
                      <div style={{ fontSize: 9, color: C.slateLight, fontWeight: 900, letterSpacing: "0.1em" }}>IRR</div>
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16, marginBottom: 20 }}>
                    {[
                      { l: "NPV", v: `₹${fmt(s._npv_lacs||0,0)}L` },
                      { l: "PAYBACK", v: `${s._pb?.years??"-"}Y ${s._pb?.months??"-"}M` },
                      { l: "PSPM Y1", v: `₹${fmt(+s.basePspm)}` },
                    ].map((m,j) => (
                      <div key={j} style={{ background: C.slatePale, padding: "12px 14px" }}>
                        <div style={{ fontSize: 9, color: C.slateLight, fontWeight: 900, marginBottom: 4, letterSpacing: "0.1em" }}>{m.l}</div>
                        <div style={{ fontSize: 14, fontWeight: 900, fontFamily: T.display }}>{m.v}</div>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button onClick={()=>onSelect(s)} style={{ flex: 1, padding: "10px", background: "transparent", border: `1px solid ${C.border}`, color: C.white, fontSize: 10, fontWeight: 900, letterSpacing: "0.15em", cursor: "pointer" }}>
                      VIEW DASHBOARD →
                    </button>
                    <button onClick={e=>{e.stopPropagation();onDelete(s.storeRef)}} style={{ padding: "10px 14px", background: "transparent", border: `1px solid ${C.border}`, color: C.red, fontSize: 11, cursor: "pointer" }}>✕</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// SCREEN B — INPUT FORM
// ═══════════════════════════════════════════════════════════════
const STEPS = ["Store Identity", "Revenue Model", "Costs & Capex", "Competition & Site", "Review & Save"];

function InputForm({ initial, onSave, onBack }) {
  const [f, setF] = useState({ ...DEFAULTS, ...initial });
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const set = e => setF(p => ({ ...p, [e.target.name]: e.target.value }));
  const m = useMemo(() => runModel(f, 0), [f]);
  const ms = useMemo(() => runModel(f, 0.1), [f]);

  const save = async () => {
    setSaving(true);
    await onSave({ ...f, storeRef: f.storeRef||`SU-${Date.now()}`, savedAt: new Date().toISOString(), _irr: m.irr, _npv_lacs: m.npvLacs, _pb: m.pb });
    setSaving(false);
  };

  const stepContent = [
    <div key={0}>
      <h2 style={{ fontSize: 56, fontWeight: 900, color: C.white, marginBottom: 48, letterSpacing: "-0.03em", lineHeight: 0.9 }}>STORE<br/><span style={{ color: C.red }}>IDENTITY</span></h2>
      <Row><Field label="Store Name" name="storeName" value={f.storeName} onChange={set} required half /><Field label="City" name="city" value={f.city} onChange={set} required half /></Row>
      <Row><Field label="Mall Name" name="mall" value={f.mall} onChange={set} half /><Field label="Region" name="region" value={f.region} onChange={set} options={["North","South","East","West","Central"]} half /></Row>
      <Row><Field label="Format" name="format" value={f.format} onChange={set} options={["Mall","High Street","Standalone"]} quarter /><Field label="Property Owner" name="owner" value={f.owner} onChange={set} quarter /><Field label="Carpet Area (sqft)" name="carpetArea" value={f.carpetArea} onChange={set} type="number" quarter /><Field label="Floors" name="floors" value={f.floors} onChange={set} quarter /></Row>
      <Field label="BD Notes" name="notes" value={f.notes} onChange={set} hint="Catchment, anchors, concerns" />
    </div>,

    <div key={1}>
      <h2 style={{ fontSize: 56, fontWeight: 900, color: C.white, marginBottom: 48, letterSpacing: "-0.03em", lineHeight: 0.9 }}>REVENUE<br/><span style={{ color: C.red }}>MODEL</span></h2>
      <Row><Field label="Y1 Productivity ₹/sqft/mo" name="basePspm" value={f.basePspm} onChange={set} type="number" required half /><Field label="Network Avg PSPM ₹" name="networkAvgPspm" value={f.networkAvgPspm} onChange={set} type="number" half /></Row>
      <Row><Field label="Growth Y1–3 (%)" name="growthY1" value={f.growthY1} onChange={set} type="number" quarter /><Field label="Growth Y4–6 (%)" name="growthY2" value={f.growthY2} onChange={set} type="number" quarter /><Field label="Growth Y7–9 (%)" name="growthY3" value={f.growthY3} onChange={set} type="number" quarter /></Row>
      <Row><Field label="Gross Margin (%)" name="grossMarginPct" value={f.grossMarginPct} onChange={set} type="number" quarter /><Field label="GST (%)" name="taxPct" value={f.taxPct} onChange={set} type="number" quarter /><Field label="Logistics %" name="logisticsPct" value={f.logisticsPct} onChange={set} type="number" quarter /><Field label="Marketing %" name="marketingPct" value={f.marketingPct} onChange={set} type="number" quarter /></Row>
      <Field label="Y1 Manpower (₹ Lacs)" name="manpowerLacs" value={f.manpowerLacs} onChange={set} type="number" half hint="Excl. incentive (auto 0.9% NSV)" />
    </div>,

    <div key={2}>
      <h2 style={{ fontSize: 56, fontWeight: 900, color: C.white, marginBottom: 48, letterSpacing: "-0.03em", lineHeight: 0.9 }}>COSTS &<br/><span style={{ color: C.red }}>CAPEX</span></h2>
      <Row><Field label="MG Rent ₹/sqft/mo" name="rentMg" value={f.rentMg} onChange={set} type="number" quarter /><Field label="CAM ₹/sqft/mo" name="camPsf" value={f.camPsf} onChange={set} type="number" quarter /><Field label="Power ₹/sqft/mo Y1" name="powerPsf" value={f.powerPsf} onChange={set} type="number" quarter /><Field label="Escalation Y4 & Y7 (%)" name="escalPct" value={f.escalPct} onChange={set} type="number" quarter /></Row>
      <Row><Field label="Security Deposit (months)" name="depositMonths" value={f.depositMonths} onChange={set} type="number" half /><Field label="Discount Rate (%)" name="discountRate" value={f.discountRate} onChange={set} type="number" half /></Row>
      <Field label="Capex — Nexon Scope (₹/sqft)" name="capexPsf" value={f.capexPsf} onChange={set} type="number" half hint={`Total: ₹${fmt(m.capex,1)}L · Deposit: ₹${fmt(m.deposit,1)}L · Day-0: ₹${fmt(m.capex+m.deposit,1)}L`} />
    </div>,

    <div key={3}>
      <h2 style={{ fontSize: 56, fontWeight: 900, color: C.white, marginBottom: 48, letterSpacing: "-0.03em", lineHeight: 0.9 }}>SITE &<br/><span style={{ color: C.red }}>COMPETITION</span></h2>
      <Row><Field label="Comp 1 Name" name="compName1" value={f.compName1} onChange={set} quarter /><Field label="Comp 1 PSPM ₹" name="compPspm1" value={f.compPspm1} onChange={set} type="number" quarter /><Field label="Comp 1 Rent ₹/sqft" name="compRent1" value={f.compRent1} onChange={set} type="number" quarter /></Row>
      <Row><Field label="Comp 2 Name" name="compName2" value={f.compName2} onChange={set} quarter /><Field label="Comp 2 PSPM ₹" name="compPspm2" value={f.compPspm2} onChange={set} type="number" quarter /><Field label="Mall Weekly Footfall" name="mallFootfall" value={f.mallFootfall} onChange={set} type="number" quarter /></Row>
      <Row><Field label="Property Score (/95)" name="propScore" value={f.propScore} onChange={set} type="number" half /><Field label="Property Grade" name="propGrade" value={f.propGrade} onChange={set} options={["Excellent","Very Good","Good","Average","Below Average"]} half /></Row>
    </div>,

    <div key={4}>
      <h2 style={{ fontSize: 56, fontWeight: 900, color: C.white, marginBottom: 48, letterSpacing: "-0.03em", lineHeight: 0.9 }}>REVIEW &<br/><span style={{ color: C.red }}>COMMIT</span></h2>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1, background: C.border, marginBottom: 24 }}>
        <div style={{ background: C.navyMid, padding: 40 }}>
          <div style={{ fontSize: 10, fontWeight: 900, color: C.slateLight, letterSpacing: "0.2em", marginBottom: 12 }}>ESTIMATED IRR — BASE</div>
          <div style={{ fontSize: 72, fontWeight: 900, color: irrColor(m.irr), lineHeight: 1, fontFamily: T.display }}>{m.irr.toFixed(1)}%</div>
          <div style={{ fontSize: 12, fontWeight: 700, color: irrColor(m.irr), marginTop: 8, letterSpacing: "0.1em" }}>{irrLabel(m.irr)}</div>
        </div>
        <div style={{ background: C.navyMid, padding: 40 }}>
          <div style={{ fontSize: 10, fontWeight: 900, color: C.slateLight, letterSpacing: "0.2em", marginBottom: 12 }}>IRR — SENSITIVITY −10%</div>
          <div style={{ fontSize: 72, fontWeight: 900, color: irrColor(ms.irr), lineHeight: 1, fontFamily: T.display }}>{ms.irr.toFixed(1)}%</div>
          <div style={{ fontSize: 12, fontWeight: 700, color: C.slateLight, marginTop: 8 }}>NPV ₹{fmt(m.npvLacs,0)}L · Payback {m.pb.years}Y {m.pb.months}M</div>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 1, background: C.border }}>
        {[
          { l: "Y1 RETAIL SALES", v: `₹${fmt(m.rows[0].retailSales,1)}L` },
          { l: "Y1 EBITDA", v: `₹${fmt(m.rows[0].ebitda,1)}L (${m.rows[0].ebitdaPct.toFixed(1)}%)` },
          { l: "OCC COST Y1", v: `${m.rows[0].occPct.toFixed(1)}% of NSV` },
        ].map((x,i) => (
          <div key={i} style={{ background: C.navyMid, padding: 28 }}>
            <div style={{ fontSize: 9, color: C.slateLight, fontWeight: 900, letterSpacing: "0.15em", marginBottom: 8 }}>{x.l}</div>
            <div style={{ fontSize: 20, fontWeight: 900, fontFamily: T.display }}>{x.v}</div>
          </div>
        ))}
      </div>
    </div>
  ];

  return (
    <div style={{ minHeight: "100vh", background: C.bg, color: C.white, fontFamily: T.sans }}>
      <div style={{ padding: "24px 60px", borderBottom: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <button onClick={onBack} style={{ background: "transparent", border: "none", color: C.white, cursor: "pointer", fontSize: 11, fontWeight: 900, letterSpacing: "0.15em" }}>← BACK</button>
        <div style={{ display: "flex", gap: 2 }}>
          {STEPS.map((s,i) => (
            <div key={i} onClick={()=>setStep(i)} style={{ padding: "8px 20px", cursor: "pointer", fontSize: 9, fontWeight: 900, letterSpacing: "0.15em", textTransform: "uppercase", borderBottom: i===step ? `3px solid ${C.red}` : "3px solid transparent", color: i<=step ? C.white : C.slateLight, opacity: i<=step ? 1 : 0.5 }}>
              {i<step?"✓ ":""}{s}
            </div>
          ))}
        </div>
      </div>
      <div style={{ maxWidth: 900, margin: "0 auto", padding: "60px 40px" }}>
        <Card style={{ background: "transparent", border: "none" }} pad="0">{stepContent[step]}</Card>
        <div style={{ display: "flex", gap: 1, marginTop: 48 }}>
          <button disabled={step===0} onClick={()=>setStep(s=>s-1)} style={{ flex: 1, padding: "20px", background: C.navyMid, border: `1px solid ${C.border}`, color: C.white, fontWeight: 900, fontSize: 11, letterSpacing: "0.15em", cursor: step===0?"default":"pointer", opacity: step===0?0.3:1 }}>PREVIOUS</button>
          {step < STEPS.length-1
            ? <button onClick={()=>setStep(s=>s+1)} style={{ flex: 1, padding: "20px", background: C.white, border: "none", color: C.bg, fontWeight: 900, fontSize: 11, letterSpacing: "0.15em", cursor: "pointer" }}>CONTINUE →</button>
            : <button onClick={save} disabled={saving} style={{ flex: 1, padding: "20px", background: C.red, border: "none", color: C.white, fontWeight: 900, fontSize: 11, letterSpacing: "0.15em", cursor: "pointer" }}>{saving?"SYNCING TO SHEETS...":"COMMIT TO DATABASE"}</button>
          }
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// SCREEN C — DASHBOARD
// ═══════════════════════════════════════════════════════════════
const DASH_TABS = ["Decision", "P&L Table", "Benchmarks", "Assumptions"];

function Dashboard({ store, onBack, onEdit }) {
  const [sens, setSens] = useState(false);
  const [tab, setTab] = useState(0);
  const m = useMemo(() => runModel(store, sens?0.1:0), [store, sens]);
  const ic = irrColor(m.irr);

  return (
    <div style={{ minHeight: "100vh", background: C.bg, color: C.white, fontFamily: T.sans }}>
      <div style={{ padding: "24px 60px", borderBottom: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <button onClick={onBack} style={{ background: "transparent", border: "none", color: C.white, cursor: "pointer", fontSize: 11, fontWeight: 900, letterSpacing: "0.15em" }}>← ALL STORES</button>
          <div style={{ width: 1, height: 32, background: C.border }} />
          <div>
            <div style={{ fontSize: 20, fontWeight: 900, fontFamily: T.display }}>{store.storeName} · {store.city}</div>
            <div style={{ fontSize: 10, color: C.slateLight, fontWeight: 700, letterSpacing: "0.1em", marginTop: 2 }}>{store.storeRef} · {fmt(+store.carpetArea)} SQFT · {store.format}</div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={()=>setSens(!sens)} style={{ padding: "10px 20px", border: `1px solid ${C.border}`, background: sens?C.redPale:"transparent", color: sens?C.red:C.white, fontSize: 10, fontWeight: 900, letterSpacing: "0.15em", cursor: "pointer" }}>
            {sens?"−10% ACTIVE":"SENSITIVITY −10%"}
          </button>
          <button onClick={onEdit} style={{ padding: "10px 20px", background: C.white, border: "none", color: C.bg, fontSize: 10, fontWeight: 900, letterSpacing: "0.15em", cursor: "pointer" }}>EDIT ✏</button>
        </div>
      </div>

      {/* Tab bar */}
      <div style={{ display: "flex", borderBottom: `1px solid ${C.border}`, padding: "0 60px" }}>
        {DASH_TABS.map((t,i) => (
          <button key={i} onClick={()=>setTab(i)} style={{ padding: "14px 24px", background: "transparent", border: "none", cursor: "pointer", fontSize: 10, fontWeight: 900, letterSpacing: "0.15em", textTransform: "uppercase", color: tab===i?C.white:C.slateLight, borderBottom: tab===i?`3px solid ${C.red}`:"3px solid transparent" }}>{t}</button>
        ))}
      </div>

      <div style={{ padding: "48px 60px" }}>

        {/* ── Tab 0: Decision ── */}
        {tab===0 && <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 1, background: C.border, marginBottom: 48 }}>
            <KPI label="Est. IRR" value={`${m.irr.toFixed(1)}%`} sub={irrLabel(m.irr)} color={ic} />
            <KPI label="Payback Period" value={`${m.pb.years}Y ${m.pb.months}M`} sub="To recover investment" />
            <KPI label={`NPV @ ${store.discountRate}%`} value={`₹${fmt(m.npvLacs,0)}L`} sub={`= ₹${(m.npvLacs/100).toFixed(2)}Cr`} color={m.npvLacs>0?C.green:C.red} />
            <KPI label="Day-0 Outflow" value={`₹${fmt(m.capex+m.deposit,1)}L`} sub={`Capex ₹${fmt(m.capex,1)}L + Dep ₹${fmt(m.deposit,1)}L`} color={C.amber} />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1.5fr 1fr", gap: 1, background: C.border, marginBottom: 48 }}>
            {/* EBITDA bars */}
            <Card pad="40px">
              <SHead>9-Year EBITDA Projection (₹ Lacs)</SHead>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 12, height: 160 }}>
                {m.rows.map((r,i) => {
                  const mx = Math.max(...m.rows.map(x=>x.ebitda));
                  return (
                    <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: 160 }}>
                      <div style={{ fontSize: 9, color: C.green, fontWeight: 900, marginBottom: 6 }}>{fmt(r.ebitda,0)}</div>
                      <div style={{ width: "100%", height: `${Math.max((r.ebitda/mx)*130,4)}px`, background: C.green, opacity: 0.35+i*0.07 }} />
                      <div style={{ fontSize: 9, color: C.slateLight, marginTop: 8, fontWeight: 700 }}>Y{i+1}</div>
                    </div>
                  );
                })}
              </div>
            </Card>

            {/* Footfall + Occ */}
            <Card pad="40px">
              <SHead>Occupancy Cost % of NSV</SHead>
              {m.rows.map((r,i) => <MBar key={i} label={`Y${i+1}`} sub={`${r.occPct.toFixed(1)}%`} value={r.occPct} max={20} color={r.occPct>13?C.red:r.occPct>11?C.amber:C.green} />)}
            </Card>
          </div>

          {/* Recommendation */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1, background: C.border }}>
            <Card pad="36px" style={{ background: m.irr>40?C.greenPale:C.redPale, border: `1px solid ${m.irr>40?"rgba(0,255,127,0.3)":"rgba(255,59,48,0.3)"}` }}>
              <div style={{ fontSize: 14, fontWeight: 900, color: ic, marginBottom: 12, letterSpacing: "0.1em" }}>{irrLabel(m.irr)}</div>
              {[
                { l: "Store", v: `${store.storeName}, ${store.city}` },
                { l: "Format", v: `${store.format} · ${store.floors}` },
                { l: "Area", v: `${fmt(+store.carpetArea)} sqft carpet` },
                { l: "Capex PSF", v: `₹${store.capexPsf}/sqft` },
                { l: "Property", v: `${store.propScore}/95 · ${store.propGrade}` },
              ].map((x,i) => <div key={i} style={{ fontSize: 12, color: C.slate, marginBottom: 6 }}><strong>{x.l}:</strong> {x.v}</div>)}
            </Card>
            <Card pad="36px">
              <SHead>EBITDA Margin Progression</SHead>
              {m.rows.map((r,i) => <MBar key={i} label={`Y${i+1} · ₹${fmt(r.ebitda,0)}L`} sub={`${r.ebitdaPct.toFixed(1)}%`} value={r.ebitdaPct} max={32} color={r.ebitdaPct>22?C.green:C.amber} />)}
            </Card>
          </div>
        </>}

        {/* ── Tab 1: P&L Table ── */}
        {tab===1 && (
          <Card pad="0">
            <div style={{ padding: "24px 32px", borderBottom: `1px solid ${C.border}` }}><SHead>{store.storeName}, {store.city} — 9-Year P&L (₹ Lacs)</SHead></div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                <thead>
                  <tr style={{ borderBottom: `1px solid ${C.border}` }}>
                    <th style={{ textAlign: "left", padding: "12px 32px", color: C.slateLight, fontWeight: 900, minWidth: 180, letterSpacing: "0.1em" }}>METRIC</th>
                    {m.rows.map(r=><th key={r.y} style={{ textAlign: "right", padding: "12px 16px", color: C.slateLight, fontWeight: 900, minWidth: 70 }}>Y{r.y}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {[
                    { lbl: "PSPM (₹)", fn: r=>`₹${fmt(r.pspm)}`, bold:true, bg:C.slatePale },
                    { lbl: "RETAIL SALES", fn: r=>fmt(r.retailSales,1) },
                    { lbl: "NET SALES", fn: r=>fmt(r.netSales,1), bg:C.slatePale },
                    { lbl: "GROSS MARGIN", fn: r=>fmt(r.gm,1) },
                    { lbl: "OCCUPANCY COST", fn: r=>fmt(r.occ,1), col:C.red, bg:C.redPale },
                    { lbl: "MANPOWER", fn: r=>fmt(r.mp,1), bg:C.slatePale },
                    { lbl: "MARKETING & VM", fn: r=>fmt(r.mktg,1) },
                    { lbl: "STORE EBITDA", fn: r=>fmt(r.ebitda,1), bold:true, col:C.green, bg:C.greenPale },
                    { lbl: "EBITDA %", fn: r=>`${r.ebitdaPct.toFixed(1)}%`, col:C.green, bg:C.greenPale },
                    { lbl: "OCC COST %", fn: r=>`${r.occPct.toFixed(1)}%`, col:C.red, bg:C.redPale },
                  ].map((row,ri) => (
                    <tr key={ri} style={{ background: row.bg||"transparent", borderBottom:`1px solid ${C.border}` }}>
                      <td style={{ padding:"10px 32px", fontWeight:row.bold?900:500, color:row.col||C.slate, letterSpacing:"0.08em" }}>{row.lbl}</td>
                      {m.rows.map((r,ci) => <td key={ci} style={{ textAlign:"right", padding:"10px 16px", fontWeight:row.bold?900:500, color:row.col||C.white }}>{row.fn(r)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {/* ── Tab 2: Benchmarks ── */}
        {tab===2 && (
          <div style={{ display: "grid", gap: 1, background: C.border }}>
            <Card pad="40px">
              <SHead>PSPM Comparison</SHead>
              {[
                { name:"This Store (Y1)", pspm:m.rows[0].pspm, c:C.green },
                { name:"SU Network Avg", pspm:+store.networkAvgPspm, c:C.slateLight },
                { name:store.compName1, pspm:+store.compPspm1, c:C.red },
                { name:store.compName2, pspm:+store.compPspm2, c:C.amber },
              ].filter(x=>x.pspm>0).map((x,i) => {
                const mx = Math.max(m.rows[0].pspm, +store.networkAvgPspm, +store.compPspm1, +store.compPspm2);
                return (
                  <div key={i} style={{ marginBottom: 20 }}>
                    <div style={{ display:"flex", justifyContent:"space-between", marginBottom:8 }}>
                      <span style={{ fontSize:11, fontWeight:900, color:x.c, letterSpacing:"0.08em" }}>{x.name}</span>
                      <span style={{ fontSize:14, fontWeight:900, color:x.c }}>₹{fmt(x.pspm)}/sqft/mo</span>
                    </div>
                    <div style={{ height:3, background:C.border }}>
                      <div style={{ height:"100%", width:`${(x.pspm/mx)*100}%`, background:x.c }} />
                    </div>
                  </div>
                );
              })}
            </Card>
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:1, background:C.border }}>
              {[
                { l:"Our Total Occ (Y1)", v:`₹${fmt(+store.rentMg + +store.camPsf + +store.powerPsf)}/sqft/mo`, s:"MG + CAM + Power" },
                { l:"Occ % Y1 → Y9", v:`${m.rows[0].occPct.toFixed(1)}% → ${m.rows[8].occPct.toFixed(1)}%`, s:"Declining as sales scale" },
                { l:`${store.compName1} Rent`, v:`₹${fmt(+store.compRent1)}/sqft/mo`, s:"Market benchmark" },
              ].map((x,i) => (
                <Card key={i} pad="28px">
                  <div style={{ fontSize:10, color:C.slateLight, fontWeight:900, letterSpacing:"0.15em", marginBottom:8 }}>{x.l}</div>
                  <div style={{ fontSize:18, fontWeight:900, fontFamily:T.display }}>{x.v}</div>
                  <div style={{ fontSize:10, color:C.slateLight, marginTop:6 }}>{x.s}</div>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* ── Tab 3: Assumptions ── */}
        {tab===3 && (
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:1, background:C.border }}>
            {[
              { title:"Revenue", items:[
                {l:"Y1 PSPM",v:`₹${store.basePspm}/sqft/mo`},
                {l:"Growth Y1–3 / Y4–6 / Y7–9",v:`${store.growthY1}% / ${store.growthY2}% / ${store.growthY3}%`},
                {l:"Gross Margin",v:`${store.grossMarginPct}%`},
                {l:"GST",v:`${store.taxPct}%`},
                {l:"Logistics",v:`${store.logisticsPct}% NSV`},
                {l:"Marketing",v:`${store.marketingPct}% NSV`},
              ]},
              { title:"Rent & Occupancy", items:[
                {l:"MG Rent",v:`₹${store.rentMg}/sqft/mo`},
                {l:"CAM",v:`₹${store.camPsf}/sqft/mo`},
                {l:"Power Y1",v:`₹${store.powerPsf}/sqft/mo`},
                {l:"Escalation Y4 & Y7",v:`+${store.escalPct}%`},
                {l:"Deposit",v:`${store.depositMonths}M = ₹${fmt(m.deposit,1)}L`},
              ]},
              { title:"Capex & Returns", items:[
                {l:"Capex PSF",v:`₹${store.capexPsf}/sqft`},
                {l:"Total Capex",v:`₹${fmt(m.capex,1)}L`},
                {l:"Day-0 Outflow",v:`₹${fmt(m.capex+m.deposit,1)}L`},
                {l:"Renovation Y4/Y7",v:`₹${fmt(m.capex*0.35,1)}L / ₹${fmt(m.capex*0.385,1)}L`},
                {l:"Discount Rate",v:`${store.discountRate}%`},
              ]},
              { title:"Property & Competition", items:[
                {l:"Area",v:`${fmt(+store.carpetArea)} sqft`},
                {l:"Property Score",v:`${store.propScore}/95 · ${store.propGrade}`},
                {l:"Mall Footfall",v:`~${fmt(+store.mallFootfall)}/week`},
                {l:`${store.compName1} PSPM`,v:`₹${store.compPspm1}`},
                {l:`${store.compName2} PSPM`,v:`₹${store.compPspm2}`},
              ]},
            ].map((sec,si) => (
              <Card key={si} pad="36px">
                <SHead>{sec.title}</SHead>
                {sec.items.map((x,ii) => (
                  <div key={ii} style={{ display:"flex", justifyContent:"space-between", paddingBottom:10, marginBottom:10, borderBottom:ii<sec.items.length-1?`1px solid ${C.border}`:"none" }}>
                    <span style={{ fontSize:11, color:C.slateLight }}>{x.l}</span>
                    <span style={{ fontSize:12, fontWeight:900 }}>{x.v}</span>
                  </div>
                ))}
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ROOT
// ═══════════════════════════════════════════════════════════════
export default function App() {
  const [screen, setScreen] = useState("list");
  const [stores, setStores] = useState([]);
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [gasOk, setGasOk] = useState(false);

  useEffect(() => {
    dbLoad().then(s => { setStores(s||[]); setGasOk(gasAvailable===true); setLoading(false); });
  }, []);

  const handleSave = useCallback(async (store) => {
    const updated = stores.find(s=>s.storeRef===store.storeRef) ? stores.map(s=>s.storeRef===store.storeRef?store:s) : [...stores, store];
    setStores(updated);
    await dbSaveOne(store);
    setGasOk(gasAvailable===true);
    setSelected(store); setEditing(null); setScreen("dashboard");
  }, [stores]);

  const handleDelete = useCallback(async (ref) => {
    if (!window.confirm("Delete this store proposal?")) return;
    setStores(s=>s.filter(x=>x.storeRef!==ref));
    await dbDelete(ref);
  }, []);

  if (loading) return (
    <div style={{ minHeight:"100vh", background:C.bg, display:"flex", alignItems:"center", justifyContent:"center", fontFamily:T.sans }}>
      <div style={{ textAlign:"center" }}>
        <div style={{ width:12, height:12, background:C.red, borderRadius:"50%", boxShadow:`0 0 20px ${C.red}`, margin:"0 auto 24px" }} />
        <div style={{ fontSize:24, fontWeight:900, color:C.white, letterSpacing:"-0.02em" }}>STYLE UNION</div>
        <div style={{ fontSize:11, color:C.slateLight, marginTop:8, letterSpacing:"0.2em" }}>CONNECTING TO DATABASE...</div>
      </div>
    </div>
  );

  if (screen==="form") return <InputForm initial={editing} onSave={handleSave} onBack={()=>{setEditing(null);setScreen(editing?"dashboard":"list");}} />;
  if (screen==="dashboard"&&selected) return <Dashboard store={selected} onBack={()=>setScreen("list")} onEdit={()=>{setEditing(selected);setScreen("form");}} />;
  return <StoreList stores={stores} onSelect={s=>{setSelected(s);setScreen("dashboard");}} onNew={()=>{setEditing(null);setScreen("form");}} onDelete={handleDelete} gasOk={gasOk} />;
}