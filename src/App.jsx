 import { useState, useEffect, useCallback } from "react";

// ═══════════════════════════════════════════════════════════════
// GOOGLE APPS SCRIPT BACKEND
// ═══════════════════════════════════════════════════════════════
const GAS_URL = "https://script.google.com/macros/s/AKfycbyPgVeMzmDi-BXsi-FKYLfpcESIqE_iaoH9Qj7kIPoamYYw5JMS9wi9KJS76YAgqdzGYQ/exec";

// JSONP approach — bypasses CORS entirely for GAS web apps
// Works from any deployed domain (Netlify, Vercel, etc.)
function gasGet(params = {}) {
  return new Promise((resolve) => {
    const cbName = "gasCb_" + Math.random().toString(36).slice(2);
    const qs = new URLSearchParams({ ...params, callback: cbName }).toString();
    const url = `${GAS_URL}?${qs}`;
    const script = document.createElement("script");
    const timer = setTimeout(() => {
      delete window[cbName];
      if (script.parentNode) document.body.removeChild(script);
      console.warn("GAS timeout for action:", params.action);
      resolve(null);
    }, 10000);
    window[cbName] = (data) => {
      clearTimeout(timer);
      delete window[cbName];
      if (script.parentNode) document.body.removeChild(script);
      resolve(data);
    };
    script.src = url;
    script.onerror = () => {
      clearTimeout(timer);
      delete window[cbName];
      resolve(null);
    };
    document.body.appendChild(script);
  });
}

// ─────────────────────────────────────────────────────────────
// DB LAYER — tries GAS first, falls back to artifact storage
// ─────────────────────────────────────────────────────────────
const DB_KEY = "su_stores_v3";
let gasAvailable = null; // null = untested, true/false after first call

async function dbLoad() {
  const res = await gasGet({ action: "list" });
  if (res && res.stores) {
    gasAvailable = true;
    return res.stores;
  }
  gasAvailable = false;
  try {
    const r = await window.storage.get(DB_KEY);
    return r ? JSON.parse(r.value) : [];
  } catch { return []; }
}

async function dbSaveOne(store) {
  if (gasAvailable !== false) {
    // Encode store as a single JSON param
    const res = await gasGet({ action: "upsert", data: JSON.stringify(store) });
    if (res && res.success) { gasAvailable = true; return; }
  }
  // Fallback: load existing, merge, save locally
  try {
    const existing = await dbLoad();
    const updated = existing.find(s => s.storeRef === store.storeRef)
      ? existing.map(s => s.storeRef === store.storeRef ? store : s)
      : [...existing, store];
    await window.storage.set(DB_KEY, JSON.stringify(updated));
  } catch (e) { console.error("Local storage save failed", e); }
}

async function dbDelete(storeRef) {
  if (gasAvailable !== false) {
    const res = await gasGet({ action: "delete", storeRef });
    if (res && res.success) return;
  }
  try {
    const existing = await dbLoad();
    await window.storage.set(DB_KEY, JSON.stringify(existing.filter(s => s.storeRef !== storeRef)));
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
    cum += cfs[i];
    if (cum >= 0) {
      const prev = cum - cfs[i];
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

  // Growth rate by year (1-indexed, year 0 = base)
  const gr = (y) => {
    if (y <= 3) return (+s.growthY1 || 10) / 100;
    if (y <= 6) return (+s.growthY2 || 8) / 100;
    return (+s.growthY3 || 6) / 100;
  };

  let pspm = basePspm;
  const rows = Array.from({ length: 9 }, (_, i) => {
    const y = i + 1;
    if (y > 1) pspm = pspm * (1 + gr(y));
    const retailSales = (pspm * 12 * carpet) / 100000;
    const tax = retailSales * taxPct;
    const netSales = retailSales - tax;
    const gm = netSales * gmPct;

    // Rent escalation bands
    const esc = y >= 7 ? Math.pow(1 + escalPct, 2) : y >= 4 ? (1 + escalPct) : 1;
    const rentPa = (+s.rentMg * esc * carpet * 12) / 100000;
    const camPa = (+s.camPsf * esc * charge * 12) / 100000;
    const powerPa = (+s.powerPsf * Math.pow(1.05, i) * carpet * 12) / 100000;
    const occ = rentPa + camPa + powerPa;

    const mpBase = (+s.manpowerLacs || 90) * Math.pow(1.05, i);
    const incentive = netSales * 0.009;
    const mp = mpBase + incentive;
    const mktg = netSales * ((+s.marketingPct || 1.9) / 100);
    const logi = netSales * ((+s.logisticsPct || 2.3) / 100);
    const hkSec = 18.76 * Math.pow(1.05, i); // HK + Security lacs, 5% escalation
    const other = netSales * 0.0359;

    const ebitda = gm - logi - occ - mp - mktg - hkSec - other;

    return {
      y, pspm: Math.round(pspm),
      retailSales, netSales, gm, occ, rentPa, camPa, powerPa,
      mp, mktg, logi, hkSec, other,
      ebitda,
      ebitdaPct: (ebitda / netSales) * 100,
      occPct: (occ / netSales) * 100,
    };
  });

  const renovY4 = capex * 0.35;
  const renovY7 = capex * 0.385;
  const cfs = [
    -(capex + deposit),
    ...rows.map((r, i) => r.ebitda - (i === 3 ? renovY4 : 0) - (i === 6 ? renovY7 : 0)),
  ];

  const irr = calcIRR(cfs) * 100;
  const npvLacs = calcNPV(cfs, discRate);
  const pb = calcPayback(cfs);

  return { rows, irr, npvLacs, pb, capex, deposit, cfs };
}

// ═══════════════════════════════════════════════════════════════
// DESIGN TOKENS
// ═══════════════════════════════════════════════════════════════
const C = {
  navy: "#0f2744", navyMid: "#1a3a5c", navyLight: "#2d6a9f",
  gold: "#c9922a", goldLight: "#e8b84b", goldPale: "#fdf6e3",
  green: "#146b3a", greenLight: "#22c55e", greenPale: "#f0fdf4",
  red: "#b91c1c", redPale: "#fef2f2",
  amber: "#92400e", amberPale: "#fffbeb",
  slate: "#475569", slateLight: "#94a3b8", slatePale: "#f1f5f9",
  border: "#e2e8f0", bg: "#f4f7fb", white: "#fff",
};
const T = { serif: "'Georgia','Times New Roman',serif", sans: "'Helvetica Neue',Helvetica,Arial,sans-serif" };

const fmt = (n, d = 0) => (+(n ?? 0)).toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const irrColor = (irr) => irr > 60 ? C.green : irr > 35 ? C.gold : C.red;
const irrLabel = (irr) => irr > 60 ? "STRONG — APPROVE" : irr > 35 ? "VIABLE — CONDITIONS" : "BELOW THRESHOLD";

// ═══════════════════════════════════════════════════════════════
// SHARED UI COMPONENTS
// ═══════════════════════════════════════════════════════════════
function Card({ children, style = {}, pad = "20px 22px" }) {
  return <div style={{ background: C.white, borderRadius: 10, border: `1px solid ${C.border}`, boxShadow: "0 1px 8px rgba(15,39,68,.07)", padding: pad, ...style }}>{children}</div>;
}
function SHead({ children }) {
  return <div style={{ fontSize: 10, fontWeight: 700, color: C.slateLight, letterSpacing: ".12em", textTransform: "uppercase", marginBottom: 14 }}>{children}</div>;
}
function KPI({ label, value, sub, color = C.navyMid }) {
  return (
    <Card>
      <div style={{ fontSize: 10, fontWeight: 700, color: C.slateLight, letterSpacing: ".1em", textTransform: "uppercase", marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 900, color, fontFamily: T.serif, lineHeight: 1.05 }}>{value}</div>
      {sub && <div style={{ fontSize: 10, color: C.slateLight, marginTop: 4 }}>{sub}</div>}
    </Card>
  );
}
function MBar({ label, sub, value, max, color }) {
  return (
    <div style={{ marginBottom: 9 }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
        <span style={{ fontSize: 11, color: C.slate }}>{label}</span>
        <span style={{ fontSize: 11, fontWeight: 700, color }}>{sub}</span>
      </div>
      <div style={{ height: 5, background: C.border, borderRadius: 3, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${Math.min((value / max) * 100, 100)}%`, background: color, borderRadius: 3 }} />
      </div>
    </div>
  );
}
function Field({ label, name, value, onChange, type = "text", hint, required, options, half, quarter }) {
  const w = quarter ? "calc(25% - 9px)" : half ? "calc(50% - 6px)" : "100%";
  const base = { width: "100%", padding: "9px 11px", borderRadius: 6, border: `1.5px solid ${C.border}`, fontSize: 12, fontFamily: T.sans, color: C.navy, background: C.white, outline: "none", boxSizing: "border-box" };
  return (
    <div style={{ marginBottom: 13, width: w }}>
      <label style={{ display: "block", fontSize: 10, fontWeight: 700, color: C.slate, marginBottom: 4, letterSpacing: ".04em" }}>
        {label}{required && <span style={{ color: C.red }}> *</span>}
      </label>
      {options
        ? <select name={name} value={value} onChange={onChange} style={base}>{options.map(o => <option key={o}>{o}</option>)}</select>
        : <input type={type} name={name} value={value} onChange={onChange} style={base} required={required} />}
      {hint && <div style={{ fontSize: 9, color: C.slateLight, marginTop: 2 }}>{hint}</div>}
    </div>
  );
}
function Row({ children }) { return <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>{children}</div>; }

// ═══════════════════════════════════════════════════════════════
// DEFAULT INPUT VALUES
// ═══════════════════════════════════════════════════════════════
const DEFAULTS = {
  storeRef: "", storeName: "", city: "", mall: "", owner: "",
  region: "North", format: "Mall", floors: "Ground Floor",
  carpetArea: "10000", chargeableArea: "",
  basePspm: "900", growthY1: "10", growthY2: "8", growthY3: "6",
  grossMarginPct: "48", taxPct: "6.4", logisticsPct: "2.3", marketingPct: "1.9",
  rentMg: "48", camPsf: "39", powerPsf: "10", escalPct: "15", depositMonths: "6",
  capexPsf: "2027", manpowerLacs: "90", discountRate: "14",
  propScore: "80", propGrade: "Very Good",
  mallFootfall: "30000",
  compName1: "Zudio", compPspm1: "1800", compRent1: "100",
  compName2: "Max", compPspm2: "1200", compRent2: "90",
  networkAvgPspm: "720",
  notes: "",
};

// ═══════════════════════════════════════════════════════════════
// SCREEN A — STORE LIST
// ═══════════════════════════════════════════════════════════════
function StoreList({ stores, onSelect, onNew, onDelete, gasOk }) {
  const [q, setQ] = useState("");
  const hit = stores.filter(s => `${s.storeName}${s.city}${s.storeRef}${s.region}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div style={{ minHeight: "100vh", background: C.bg, fontFamily: T.sans }}>
      {/* ── Header ── */}
      <div style={{ background: C.navy, padding: "0 32px" }}>
        <div style={{ maxWidth: 1160, margin: "0 auto" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "20px 0 0" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div style={{ width: 4, height: 38, background: C.goldLight, borderRadius: 2 }} />
              <div>
                <div style={{ fontSize: 22, fontWeight: 900, color: C.white, fontFamily: T.serif }}>Style Union</div>
                <div style={{ fontSize: 10, color: "#7aa3c8", letterSpacing: ".14em", textTransform: "uppercase" }}>New Store Approval · IRR Engine</div>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              {/* DB status pill */}
              <div style={{ padding: "5px 12px", borderRadius: 20, background: gasOk ? "#d1fae5" : "#fef3c7", fontSize: 10, fontWeight: 700, color: gasOk ? C.green : C.amber }}>
                {gasOk ? "● Google Sheets Connected" : "● Local Storage (connect GAS to sync)"}
              </div>
              <button onClick={onNew} style={{ padding: "10px 20px", background: C.goldLight, border: "none", borderRadius: 7, fontSize: 12, fontWeight: 800, color: C.navy, cursor: "pointer" }}>
                + NEW STORE PROPOSAL
              </button>
            </div>
          </div>
          {/* Stats bar */}
          <div style={{ display: "flex", gap: 32, marginTop: 18, paddingBottom: 0 }}>
            {[
              { label: "Total Proposals", val: stores.length, active: true },
              { label: "IRR > 60% (Strong)", val: stores.filter(s => (s._irr || 0) > 60).length },
              { label: "IRR 35–60% (Viable)", val: stores.filter(s => (s._irr || 0) >= 35 && (s._irr || 0) <= 60).length },
              { label: "Needs Review", val: stores.filter(s => (s._irr || 0) < 35).length },
            ].map((m, i) => (
              <div key={i} style={{ paddingBottom: 14, borderBottom: m.active ? `3px solid ${C.goldLight}` : "3px solid transparent" }}>
                <div style={{ fontSize: 22, fontWeight: 900, color: m.active ? C.goldLight : C.white, fontFamily: T.serif }}>{m.val}</div>
                <div style={{ fontSize: 10, color: "#7aa3c8" }}>{m.label}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 1160, margin: "0 auto", padding: "28px 32px" }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by store name, city, reference…"
          style={{ width: "100%", padding: "11px 16px", borderRadius: 8, border: `1.5px solid ${C.border}`, fontSize: 13, fontFamily: T.sans, outline: "none", boxSizing: "border-box", marginBottom: 20 }} />

        {hit.length === 0 ? (
          <Card style={{ padding: "60px 32px", textAlign: "center" }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>🏪</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: C.navyMid, fontFamily: T.serif, marginBottom: 6 }}>No store proposals yet</div>
            <div style={{ fontSize: 13, color: C.slateLight, marginBottom: 20 }}>Every new proposal is saved to Google Sheets and appears here</div>
            <button onClick={onNew} style={{ padding: "11px 24px", background: C.navyMid, border: "none", borderRadius: 7, fontSize: 12, fontWeight: 700, color: C.white, cursor: "pointer" }}>+ Add First Store</button>
          </Card>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 16 }}>
            {hit.map((s, i) => {
              const irr = s._irr || 0;
              const ic = irrColor(irr);
              return (
                <Card key={s.storeRef || i} style={{ padding: 0, overflow: "hidden" }}>
                  <div style={{ height: 4, background: ic }} />
                  <div style={{ padding: "16px 20px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
                      <div>
                        <div style={{ fontSize: 15, fontWeight: 800, color: C.navy, fontFamily: T.serif }}>{s.storeName || "Unnamed Store"}</div>
                        <div style={{ fontSize: 11, color: C.slateLight, marginTop: 1 }}>{s.city} · {s.region} · {s.format}</div>
                        <div style={{ fontSize: 10, color: C.slateLight, marginTop: 1 }}>Ref: {s.storeRef || "—"}</div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontSize: 9, fontWeight: 700, color: ic, letterSpacing: ".08em" }}>{irrLabel(irr).split("—")[0]}</div>
                        <div style={{ fontSize: 26, fontWeight: 900, color: ic, fontFamily: T.serif, lineHeight: 1.05 }}>{irr.toFixed(1)}%</div>
                        <div style={{ fontSize: 9, color: C.slateLight }}>IRR</div>
                      </div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 12 }}>
                      {[
                        { l: "NPV", v: `₹${fmt(s._npv_lacs || 0, 0)}L` },
                        { l: "Payback", v: `${s._pb?.years ?? "?"}Y ${s._pb?.months ?? "?"}M` },
                        { l: "PSPM Y1", v: `₹${fmt(+s.basePspm)}` },
                      ].map((m, j) => (
                        <div key={j} style={{ background: C.slatePale, borderRadius: 6, padding: "8px 10px" }}>
                          <div style={{ fontSize: 9, color: C.slateLight, fontWeight: 600 }}>{m.l}</div>
                          <div style={{ fontSize: 13, fontWeight: 800, color: C.navy, fontFamily: T.serif }}>{m.v}</div>
                        </div>
                      ))}
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button onClick={() => onSelect(s)} style={{ flex: 1, padding: "8px 0", background: C.navyMid, border: "none", borderRadius: 6, fontSize: 11, fontWeight: 700, color: C.white, cursor: "pointer" }}>
                        VIEW DASHBOARD
                      </button>
                      <button onClick={() => onDelete(s.storeRef)} style={{ padding: "8px 12px", background: C.slatePale, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 11, color: C.red, cursor: "pointer" }}>✕</button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// SCREEN B — 5-STEP INPUT FORM
// ═══════════════════════════════════════════════════════════════
const STEPS = ["Store Identity", "Revenue Model", "Occupancy & Capex", "Competition & Site", "Review & Save"];

function InputForm({ initial, onSave, onBack }) {
  const [f, setF] = useState({ ...DEFAULTS, ...initial });
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const set = e => setF(p => ({ ...p, [e.target.name]: e.target.value }));

  const preview = runModel(f, 0);
  const prevSens = runModel(f, 0.1);

  const save = async () => {
    setSaving(true);
    const store = {
      ...f,
      storeRef: f.storeRef || `SU-${Date.now()}`,
      savedAt: new Date().toISOString(),
      _irr: preview.irr,
      _npv_lacs: preview.npvLacs,
      _pb: preview.pb,
    };
    await onSave(store);
    setSaving(false);
  };

  const stepViews = [
    // ── Step 0: Identity ──
    <>
      <SHead>Store Identification</SHead>
      <Row>
        <Field label="Store Reference" name="storeRef" value={f.storeRef} onChange={set} hint="Auto-generated if blank" half />
        <Field label="Store / Mall Name" name="storeName" value={f.storeName} onChange={set} required half />
      </Row>
      <Row>
        <Field label="City" name="city" value={f.city} onChange={set} required quarter />
        <Field label="Mall Name" name="mall" value={f.mall} onChange={set} quarter />
        <Field label="Region" name="region" value={f.region} onChange={set} options={["North","South","East","West","Central"]} quarter />
        <Field label="Format" name="format" value={f.format} onChange={set} options={["Mall","High Street","Standalone"]} quarter />
      </Row>
      <Row>
        <Field label="Property Owner" name="owner" value={f.owner} onChange={set} half />
        <Field label="Floor Config" name="floors" value={f.floors} onChange={set} hint="e.g. Ground + First" half />
      </Row>
      <Row>
        <Field label="Carpet Area (sq ft)" name="carpetArea" value={f.carpetArea} onChange={set} type="number" required half />
        <Field label="Chargeable Area (sq ft)" name="chargeableArea" value={f.chargeableArea} onChange={set} type="number" hint="Blank = 1.265 × carpet" half />
      </Row>
      <Field label="BD Notes / Commentary" name="notes" value={f.notes} onChange={set} hint="Catchment, footfall quality, anchor tenants, any concerns" />
    </>,

    // ── Step 1: Revenue ──
    <>
      <SHead>Revenue Assumptions</SHead>
      <Row>
        <Field label="Y1 Base Productivity (₹/sqft/mo)" name="basePspm" value={f.basePspm} onChange={set} type="number" required hint="From competition survey + SU benchmarks" half />
        <Field label="SU Network Avg PSPM (₹)" name="networkAvgPspm" value={f.networkAvgPspm} onChange={set} type="number" hint="For benchmark panel in dashboard" half />
      </Row>
      <Card style={{ background: C.slatePale, border: "none", marginBottom: 16 }} pad="14px 16px">
        <SHead>Sales Growth Rates</SHead>
        <Row>
          <Field label="Y1 → Y3 Growth (%)" name="growthY1" value={f.growthY1} onChange={set} type="number" quarter />
          <Field label="Y4 → Y6 Growth (%)" name="growthY2" value={f.growthY2} onChange={set} type="number" quarter />
          <Field label="Y7 → Y9 Growth (%)" name="growthY3" value={f.growthY3} onChange={set} type="number" quarter />
        </Row>
      </Card>
      <SHead>Margin Assumptions</SHead>
      <Row>
        <Field label="Gross Margin (%)" name="grossMarginPct" value={f.grossMarginPct} onChange={set} type="number" quarter />
        <Field label="GST on Sales (%)" name="taxPct" value={f.taxPct} onChange={set} type="number" quarter />
        <Field label="Logistics (% NSV)" name="logisticsPct" value={f.logisticsPct} onChange={set} type="number" quarter />
        <Field label="Marketing & VM (% NSV)" name="marketingPct" value={f.marketingPct} onChange={set} type="number" quarter />
      </Row>
      <Field label="Y1 Manpower Cost (₹ Lacs — excl. incentive)" name="manpowerLacs" value={f.manpowerLacs} onChange={set} type="number" hint="Incentive auto-added at 0.9% of NSV" half />
    </>,

    // ── Step 2: Occupancy + Capex ──
    <>
      <SHead>Rent & Occupancy Structure</SHead>
      <Row>
        <Field label="Minimum Guarantee (₹/sqft/mo)" name="rentMg" value={f.rentMg} onChange={set} type="number" required quarter />
        <Field label="CAM (₹/sqft/mo)" name="camPsf" value={f.camPsf} onChange={set} type="number" quarter />
        <Field label="Power Cost Y1 (₹/sqft/mo)" name="powerPsf" value={f.powerPsf} onChange={set} type="number" quarter />
        <Field label="Escalation at Y4 & Y7 (%)" name="escalPct" value={f.escalPct} onChange={set} type="number" quarter />
      </Row>
      <Row>
        <Field label="Security Deposit (months MG)" name="depositMonths" value={f.depositMonths} onChange={set} type="number" half />
        <Field label="Discount Rate / WACC (%)" name="discountRate" value={f.discountRate} onChange={set} type="number" half />
      </Row>
      <SHead>Capital Expenditure</SHead>
      <Row>
        <Field label="Capex — Nexon Scope (₹/sqft)" name="capexPsf" value={f.capexPsf} onChange={set} type="number" required half />
      </Row>
      <Card style={{ background: C.goldPale, border: `1px solid #f0d080` }} pad="12px 16px">
        <div style={{ fontSize: 11, fontWeight: 700, color: "#7a5c00", marginBottom: 4 }}>Auto-computed from your inputs</div>
        <div style={{ fontSize: 11, color: "#7a5c00", lineHeight: 1.7 }}>
          Total Capex = ₹{fmt(preview.capex, 1)}L &nbsp;·&nbsp;
          Security Deposit = ₹{fmt(preview.deposit, 1)}L &nbsp;·&nbsp;
          Day-0 Outflow = ₹{fmt(preview.capex + preview.deposit, 1)}L<br />
          Renovation Y4 = ₹{fmt(preview.capex * 0.35, 1)}L &nbsp;·&nbsp;
          Renovation Y7 = ₹{fmt(preview.capex * 0.385, 1)}L
        </div>
      </Card>
    </>,

    // ── Step 3: Competition + Site ──
    <>
      <SHead>Competition Survey Data</SHead>
      <Row>
        <Field label="Comp 1 Name" name="compName1" value={f.compName1} onChange={set} quarter />
        <Field label="Comp 1 PSPM (₹)" name="compPspm1" value={f.compPspm1} onChange={set} type="number" quarter />
        <Field label="Comp 1 Rent (₹/sqft/mo)" name="compRent1" value={f.compRent1} onChange={set} type="number" quarter />
        <Field label="Comp 1 Occ Cost (%NSV)" name="compOcc1" value={f.compOcc1 || ""} onChange={set} type="number" quarter />
      </Row>
      <Row>
        <Field label="Comp 2 Name" name="compName2" value={f.compName2} onChange={set} quarter />
        <Field label="Comp 2 PSPM (₹)" name="compPspm2" value={f.compPspm2} onChange={set} type="number" quarter />
        <Field label="Comp 2 Rent (₹/sqft/mo)" name="compRent2" value={f.compRent2} onChange={set} type="number" quarter />
        <Field label="Mall Weekly Footfall" name="mallFootfall" value={f.mallFootfall} onChange={set} type="number" quarter />
      </Row>
      <SHead>Property Scorecard</SHead>
      <Row>
        <Field label="Property Score (/95)" name="propScore" value={f.propScore} onChange={set} type="number" half />
        <Field label="Grade" name="propGrade" value={f.propGrade} onChange={set} options={["Excellent","Very Good","Good","Average","Below Average"]} half />
      </Row>
    </>,

    // ── Step 4: Review ──
    <>
      <SHead>Live IRR Preview — Review Before Saving</SHead>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginBottom: 16 }}>
        <KPI label="IRR — Base" value={`${preview.irr.toFixed(1)}%`} color={irrColor(preview.irr)} />
        <KPI label="NPV @ 14%" value={`₹${fmt(preview.npvLacs, 0)}L`} color={C.navyMid} />
        <KPI label="Payback" value={`${preview.pb.years}Y ${preview.pb.months}M`} color={C.navyMid} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginBottom: 16 }}>
        <KPI label="IRR — Sensitivity −10%" value={`${prevSens.irr.toFixed(1)}%`} color={irrColor(prevSens.irr)} />
        <KPI label="Y1 Retail Sales" value={`₹${fmt(preview.rows[0].retailSales, 1)}L`} color={C.slate} />
        <KPI label="Y1 EBITDA" value={`₹${fmt(preview.rows[0].ebitda, 1)}L (${preview.rows[0].ebitdaPct.toFixed(1)}%)`} color={C.green} />
      </div>
      <Card style={{ background: preview.irr > 40 ? C.greenPale : C.redPale, border: `1px solid ${preview.irr > 40 ? "#86efac" : "#fca5a5"}` }} pad="16px 18px">
        <div style={{ fontSize: 13, fontWeight: 800, color: irrColor(preview.irr) }}>{irrLabel(preview.irr)}</div>
        <div style={{ fontSize: 11, color: C.slate, marginTop: 4 }}>
          {f.storeName || "Store"} · {f.city} · {fmt(+f.carpetArea)} sqft · ₹{f.basePspm} PSPM Y1 · {f.owner}
        </div>
      </Card>
      <div style={{ marginTop: 12, padding: "10px 14px", background: C.slatePale, borderRadius: 8, fontSize: 11, color: C.slate }}>
        💾 Clicking <strong>Save to Google Sheets</strong> will write this proposal as a row in your connected spreadsheet and make it available to all team members.
      </div>
    </>,
  ];

  return (
    <div style={{ minHeight: "100vh", background: C.bg, fontFamily: T.sans }}>
      <div style={{ background: C.navy, padding: "0 32px" }}>
        <div style={{ maxWidth: 900, margin: "0 auto", display: "flex", alignItems: "center", gap: 14, padding: "16px 0 0" }}>
          <button onClick={onBack} style={{ background: "rgba(255,255,255,.1)", border: "none", borderRadius: 6, padding: "7px 12px", color: C.white, cursor: "pointer", fontSize: 11 }}>← Back</button>
          <div>
            <div style={{ fontSize: 16, fontWeight: 800, color: C.white, fontFamily: T.serif }}>{initial ? "Edit Proposal" : "New Store Proposal"}</div>
            <div style={{ fontSize: 10, color: "#7aa3c8", textTransform: "uppercase", letterSpacing: ".08em" }}>{f.storeName || "Untitled"} · {f.city || "City TBD"}</div>
          </div>
        </div>
        {/* Step tabs */}
        <div style={{ display: "flex", maxWidth: 900, margin: "12px auto 0" }}>
          {STEPS.map((s, i) => (
            <button key={i} onClick={() => setStep(i)} style={{
              padding: "9px 14px", border: "none", cursor: "pointer", fontFamily: T.sans,
              background: step === i ? C.bg : "transparent",
              color: step === i ? C.navy : i < step ? C.goldLight : "#7aa3c8",
              fontSize: 11, fontWeight: step === i ? 700 : 500,
              borderRadius: step === i ? "6px 6px 0 0" : 0,
            }}>
              {i < step ? "✓ " : `${i + 1}. `}{s}
            </button>
          ))}
        </div>
      </div>

      <div style={{ maxWidth: 900, margin: "0 auto", padding: "28px 32px" }}>
        <Card pad="28px 30px" style={{ marginBottom: 18 }}>{stepViews[step]}</Card>
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <button onClick={() => setStep(s => Math.max(0, s - 1))} disabled={step === 0}
            style={{ padding: "10px 20px", background: step === 0 ? C.border : C.slatePale, border: `1px solid ${C.border}`, borderRadius: 7, fontSize: 12, fontWeight: 700, color: step === 0 ? C.slateLight : C.slate, cursor: step === 0 ? "default" : "pointer" }}>
            ← Previous
          </button>
          {step < STEPS.length - 1
            ? <button onClick={() => setStep(s => s + 1)} style={{ padding: "10px 22px", background: C.navyMid, border: "none", borderRadius: 7, fontSize: 12, fontWeight: 700, color: C.white, cursor: "pointer" }}>Next →</button>
            : <button onClick={save} disabled={saving} style={{ padding: "10px 26px", background: saving ? C.border : C.goldLight, border: "none", borderRadius: 7, fontSize: 12, fontWeight: 800, color: C.navy, cursor: saving ? "default" : "pointer" }}>
                {saving ? "Saving…" : "💾 Save to Google Sheets"}
              </button>
          }
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// SCREEN C — IRR DASHBOARD (4 tabs)
// ═══════════════════════════════════════════════════════════════
const DASH_TABS = ["Decision Summary", "P&L Projections", "Benchmarks", "Assumptions"];

function Dashboard({ store, onBack, onEdit }) {
  const [sens, setSens] = useState(false);
  const [tab, setTab] = useState(0);
  const m = runModel(store, sens ? 0.1 : 0);
  const { rows, irr, npvLacs, pb, capex, deposit } = m;
  const ic = irrColor(irr);

  return (
    <div style={{ minHeight: "100vh", background: C.bg, fontFamily: T.sans }}>
      <div style={{ background: C.navy, padding: "0 32px" }}>
        <div style={{ maxWidth: 1160, margin: "0 auto" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 0 0" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <button onClick={onBack} style={{ background: "rgba(255,255,255,.1)", border: "none", borderRadius: 6, padding: "7px 12px", color: C.white, cursor: "pointer", fontSize: 11 }}>← All Stores</button>
              <div style={{ width: 3, height: 30, background: C.goldLight, borderRadius: 2 }} />
              <div>
                <div style={{ fontSize: 18, fontWeight: 900, color: C.white, fontFamily: T.serif }}>{store.storeName} · {store.city}</div>
                <div style={{ fontSize: 10, color: "#7aa3c8", textTransform: "uppercase", letterSpacing: ".1em" }}>
                  {store.storeRef} · {store.owner} · {fmt(+store.carpetArea)} sqft · {store.format}
                </div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {["BASE", "−10% SENSITIVITY"].map((l, i) => (
                <button key={i} onClick={() => setSens(i === 1)} style={{
                  padding: "6px 12px", borderRadius: 5, border: "none", cursor: "pointer", fontSize: 10, fontWeight: 700,
                  background: (sens ? i === 1 : i === 0) ? C.goldLight : "rgba(255,255,255,.12)",
                  color: (sens ? i === 1 : i === 0) ? C.navy : "#7aa3c8",
                }}>{l}</button>
              ))}
              <button onClick={onEdit} style={{ padding: "6px 12px", background: "rgba(255,255,255,.1)", border: `1px solid rgba(255,255,255,.2)`, borderRadius: 5, fontSize: 10, fontWeight: 700, color: C.white, cursor: "pointer" }}>✏ Edit</button>
            </div>
          </div>
          <div style={{ display: "flex", gap: 0, marginTop: 14 }}>
            {DASH_TABS.map((t, i) => (
              <button key={i} onClick={() => setTab(i)} style={{
                padding: "9px 18px", border: "none", cursor: "pointer",
                background: tab === i ? C.bg : "transparent",
                color: tab === i ? C.navy : "#7aa3c8",
                fontSize: 11, fontWeight: tab === i ? 700 : 500,
                borderRadius: "6px 6px 0 0",
              }}>{t}</button>
            ))}
          </div>
        </div>
      </div>

      <div style={{ maxWidth: 1160, margin: "0 auto", padding: "24px 32px" }}>

        {/* ── Tab 0: Decision Summary ── */}
        {tab === 0 && <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 14, marginBottom: 18 }}>
            <KPI label="IRR" value={`${irr.toFixed(1)}%`} sub={sens ? "Sensitivity −10%" : "Base Scenario"} color={ic} />
            <KPI label="Payback" value={`${pb.years}Y ${pb.months}M`} sub="To recover investment" color={C.navyMid} />
            <KPI label={`NPV @ ${store.discountRate}%`} value={`₹${fmt(npvLacs, 0)}L`} sub={`= ₹${(npvLacs / 100).toFixed(2)}Cr`} color={npvLacs > 0 ? C.green : C.red} />
            <KPI label="Day-0 Investment" value={`₹${fmt(capex + deposit, 1)}L`} sub={`Capex ₹${fmt(capex, 1)}L + Dep ₹${fmt(deposit, 1)}L`} color={C.gold} />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1.5fr 1fr", gap: 16, marginBottom: 16 }}>
            <Card pad="20px 22px">
              <SHead>Productivity · ₹/sqft/month</SHead>
              <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 88, marginBottom: 10 }}>
                {rows.map((r, i) => {
                  const h = Math.max(((r.pspm - 600) / 1600) * 68 + 20, 10);
                  return (
                    <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: 88 }}>
                      <div style={{ fontSize: 8, color: C.navyMid, fontWeight: 700, marginBottom: 2, textAlign: "center" }}>₹{fmt(r.pspm)}</div>
                      <div style={{ width: "100%", height: h, background: i === 0 ? C.navyMid : i < 3 ? C.navyLight : C.slateLight, borderRadius: "3px 3px 0 0" }} />
                      <div style={{ fontSize: 8, color: C.slateLight, marginTop: 2 }}>Y{i + 1}</div>
                    </div>
                  );
                })}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                {[
                  { l: "Y1 Target", v: `₹${fmt(rows[0].pspm)}`, c: C.navyMid },
                  { l: "Network Avg", v: `₹${fmt(+store.networkAvgPspm)}`, c: C.slateLight },
                  { l: "vs Network", v: `+${fmt(((rows[0].pspm - +store.networkAvgPspm) / +store.networkAvgPspm) * 100, 0)}%`, c: C.green },
                ].map((x, i) => (
                  <div key={i} style={{ background: C.slatePale, borderRadius: 7, padding: "10px 12px" }}>
                    <div style={{ fontSize: 9, color: C.slateLight, fontWeight: 600, marginBottom: 2 }}>{x.l}</div>
                    <div style={{ fontSize: 14, fontWeight: 800, color: x.c, fontFamily: T.serif }}>{x.v}</div>
                  </div>
                ))}
              </div>
            </Card>

            <Card pad="20px 22px">
              <SHead>Footfall & Conversion Required</SHead>
              <div style={{ background: "#eef4fb", borderRadius: 8, padding: "12px 14px", marginBottom: 12, borderLeft: `3px solid ${C.navyMid}` }}>
                <div style={{ fontSize: 10, color: C.slate, fontWeight: 600 }}>WEEKLY MALL FOOTFALL</div>
                <div style={{ fontSize: 28, fontWeight: 900, color: C.navyMid, fontFamily: T.serif }}>{fmt(+store.mallFootfall)}</div>
              </div>
              {[
                { l: "Required Daily Conversion", v: `${((rows[0].retailSales * 100000 / 365) / ((+store.mallFootfall / 7) || 1)).toFixed(1)}%`, n: "of daily footfall to hit Y1" },
                { l: "Target Daily Sales", v: `₹${((rows[0].retailSales * 100000) / 365 / 100000).toFixed(2)}L`, n: `Annual ₹${fmt(rows[0].retailSales, 1)}L` },
              ].map((x, i) => (
                <div key={i} style={{ background: C.slatePale, borderRadius: 7, padding: "10px 12px", marginBottom: 8 }}>
                  <div style={{ fontSize: 9, color: C.slateLight, fontWeight: 600 }}>{x.l}</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: C.navy, fontFamily: T.serif }}>{x.v}</div>
                  <div style={{ fontSize: 9, color: C.slateLight }}>{x.n}</div>
                </div>
              ))}
            </Card>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16 }}>
            <Card pad="20px 22px">
              <SHead>Occupancy Cost (% of NSV)</SHead>
              {rows.map((r, i) => <MBar key={i} label={`Y${i + 1}`} sub={`${r.occPct.toFixed(1)}%`} value={r.occPct} max={20} color={r.occPct > 13 ? C.red : r.occPct > 11 ? C.gold : C.green} />)}
              <div style={{ fontSize: 10, color: C.slateLight, marginTop: 6 }}>Target &lt;12% · Escalations at Y4 & Y7</div>
            </Card>
            <Card pad="20px 22px">
              <SHead>Store EBITDA Margin</SHead>
              {rows.map((r, i) => <MBar key={i} label={`Y${i + 1} · ₹${fmt(r.ebitda, 0)}L`} sub={`${r.ebitdaPct.toFixed(1)}%`} value={r.ebitdaPct} max={32} color={r.ebitdaPct > 22 ? C.green : C.navyMid} />)}
            </Card>
            <Card pad="20px 22px">
              <SHead>Recommendation</SHead>
              <div style={{ background: irr > 40 ? C.greenPale : C.redPale, border: `2px solid ${irr > 40 ? "#86efac" : "#fca5a5"}`, borderRadius: 8, padding: "14px 16px", marginBottom: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: ic }}>{irrLabel(irr)}</div>
                <div style={{ fontSize: 11, color: C.slate, marginTop: 4 }}>IRR {irr.toFixed(1)}% · NPV ₹{fmt(npvLacs, 0)}L · {pb.years}Y {pb.months}M</div>
              </div>
              {[
                { l: "Store", v: `${store.storeName}, ${store.city}` },
                { l: "Format", v: `${store.format} · ${store.floors}` },
                { l: "Area", v: `${fmt(+store.carpetArea)} sqft` },
                { l: "Capex", v: `₹${store.capexPsf}/sqft · ₹${fmt(capex, 1)}L` },
                { l: "Prop Score", v: `${store.propScore}/95 · ${store.propGrade}` },
              ].map((x, i) => (
                <div key={i} style={{ fontSize: 11, color: C.slate, marginBottom: 5 }}><strong>{x.l}:</strong> {x.v}</div>
              ))}
              {store.notes && <div style={{ marginTop: 10, background: C.slatePale, borderRadius: 6, padding: "8px 12px", fontSize: 11, color: C.slate, fontStyle: "italic" }}>"{store.notes}"</div>}
            </Card>
          </div>
        </>}

        {/* ── Tab 1: P&L ── */}
        {tab === 1 && (
          <Card pad="22px 24px">
            <SHead>{store.storeName}, {store.city} — 9-Year P&L (₹ Lacs)</SHead>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                <thead>
                  <tr style={{ borderBottom: `2px solid ${C.navyMid}` }}>
                    <th style={{ textAlign: "left", padding: "7px 10px", color: C.navyMid, minWidth: 170 }}>Line Item</th>
                    {rows.map(r => <th key={r.y} style={{ textAlign: "right", padding: "7px 8px", color: C.navyMid, minWidth: 68 }}>Y{r.y}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {[
                    { lbl: "PSPM (₹)", fn: r => `₹${fmt(r.pspm)}`, bg: "#eef4fb", bold: true },
                    { lbl: "Retail Sales", fn: r => fmt(r.retailSales, 1), bg: C.white, bold: true },
                    { lbl: "Net Sales", fn: r => fmt(r.netSales, 1), bg: C.slatePale },
                    { lbl: "Gross Margin (48%)", fn: r => fmt(r.gm, 1), bg: C.white },
                    { lbl: "Occupancy Cost", fn: r => fmt(r.occ, 1), bg: "#fff5f5", col: C.red },
                    { lbl: "  Rent", fn: r => fmt(r.rentPa, 1), bg: C.white, indent: true },
                    { lbl: "  CAM", fn: r => fmt(r.camPa, 1), bg: C.white, indent: true },
                    { lbl: "Manpower", fn: r => fmt(r.mp, 1), bg: C.slatePale },
                    { lbl: "Marketing & VM", fn: r => fmt(r.mktg, 1), bg: C.white },
                    { lbl: "Other Costs", fn: r => fmt(r.other, 1), bg: C.slatePale },
                    { lbl: "Store EBITDA", fn: r => fmt(r.ebitda, 1), bg: C.greenPale, bold: true, col: C.green },
                    { lbl: "EBITDA %", fn: r => `${r.ebitdaPct.toFixed(1)}%`, bg: C.greenPale, col: C.green },
                    { lbl: "Occ Cost %", fn: r => `${r.occPct.toFixed(1)}%`, bg: "#fff5f5", col: C.red },
                  ].map((row, ri) => (
                    <tr key={ri} style={{ background: row.bg }}>
                      <td style={{ padding: "6px 10px", fontWeight: row.bold ? 700 : 500, color: row.col || C.slate, paddingLeft: row.indent ? 22 : 10, fontSize: row.indent ? 10 : 11 }}>{row.lbl}</td>
                      {rows.map((r, ci) => <td key={ci} style={{ textAlign: "right", padding: "6px 8px", fontWeight: row.bold ? 700 : 500, color: row.col || C.navy }}>{row.fn(r)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginTop: 22 }}>
              {[
                { lbl: "Retail Sales (₹ Lacs)", data: rows.map(r => r.retailSales), c: C.navyMid },
                { lbl: "Store EBITDA (₹ Lacs)", data: rows.map(r => r.ebitda), c: C.green },
              ].map((chart, ci) => {
                const mx = Math.max(...chart.data);
                return (
                  <div key={ci}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: C.slateLight, letterSpacing: ".08em", textTransform: "uppercase", marginBottom: 8 }}>{chart.lbl}</div>
                    <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 70 }}>
                      {chart.data.map((v, i) => (
                        <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: 70 }}>
                          <div style={{ fontSize: 8, color: chart.c, fontWeight: 700, marginBottom: 2 }}>{fmt(v, 0)}</div>
                          <div style={{ width: "100%", height: `${(v / mx) * 55}px`, background: chart.c, opacity: 0.55 + i * 0.05, borderRadius: "2px 2px 0 0" }} />
                          <div style={{ fontSize: 8, color: C.slateLight, marginTop: 2 }}>Y{i + 1}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        )}

        {/* ── Tab 2: Benchmarks ── */}
        {tab === 2 && (
          <div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
              {[
                { name: store.compName1, pspm: +store.compPspm1, rent: +store.compRent1, c: C.red },
                { name: store.compName2, pspm: +store.compPspm2, rent: +store.compRent2, c: C.navyLight },
              ].filter(x => x.pspm > 0).map((x, i) => (
                <Card key={i} pad="18px 20px">
                  <div style={{ fontSize: 14, fontWeight: 800, color: x.c, fontFamily: T.serif, marginBottom: 12 }}>{x.name}</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    {[{ l: "PSPM", v: `₹${fmt(x.pspm)}` }, { l: "Rent/sqft/mo", v: `₹${fmt(x.rent)}` }].map((m, j) => (
                      <div key={j} style={{ background: C.slatePale, borderRadius: 7, padding: "10px 12px" }}>
                        <div style={{ fontSize: 9, color: C.slateLight, fontWeight: 600 }}>{m.l}</div>
                        <div style={{ fontSize: 18, fontWeight: 800, color: x.c, fontFamily: T.serif }}>{m.v}</div>
                      </div>
                    ))}
                  </div>
                </Card>
              ))}
            </div>
            <Card pad="22px 24px" style={{ marginBottom: 16 }}>
              <SHead>PSPM Comparison</SHead>
              {[
                { name: "This Store (Y1)", pspm: rows[0].pspm, c: C.navyMid },
                { name: "SU Network Avg", pspm: +store.networkAvgPspm, c: C.slateLight },
                { name: store.compName1, pspm: +store.compPspm1, c: C.red },
                { name: store.compName2, pspm: +store.compPspm2, c: C.navyLight },
              ].filter(x => x.pspm > 0).map((x, i) => {
                const mx = Math.max(rows[0].pspm, +store.networkAvgPspm, +store.compPspm1, +store.compPspm2);
                return (
                  <div key={i} style={{ marginBottom: 14 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: x.c }}>{x.name}</span>
                      <span style={{ fontSize: 12, fontWeight: 700, color: x.c }}>₹{fmt(x.pspm)}/sqft/mo</span>
                    </div>
                    <div style={{ height: 10, background: C.border, borderRadius: 5, overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${(x.pspm / mx) * 100}%`, background: x.c, borderRadius: 5 }} />
                    </div>
                  </div>
                );
              })}
            </Card>
            <Card pad="22px 24px">
              <SHead>Our Occupancy in Context</SHead>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 12 }}>
                {[
                  { l: "Our Total Occ (Y1)", v: `₹${fmt(+store.rentMg + +store.camPsf + +store.powerPsf)}/sqft/mo`, s: `MG + CAM + Power` },
                  { l: "Occ % of NSV (Y1→Y9)", v: `${rows[0].occPct.toFixed(1)}% → ${rows[8].occPct.toFixed(1)}%`, s: "Declining as sales scale" },
                  { l: `${store.compName1} Rent`, v: `₹${fmt(+store.compRent1)}/sqft/mo`, s: "Market benchmark" },
                ].map((x, i) => (
                  <div key={i} style={{ background: C.slatePale, borderRadius: 8, padding: "14px 16px" }}>
                    <div style={{ fontSize: 10, color: C.slateLight, fontWeight: 600, marginBottom: 4 }}>{x.l}</div>
                    <div style={{ fontSize: 15, fontWeight: 800, color: C.navy, fontFamily: T.serif }}>{x.v}</div>
                    <div style={{ fontSize: 10, color: C.slateLight, marginTop: 3 }}>{x.s}</div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}

        {/* ── Tab 3: Assumptions ── */}
        {tab === 3 && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
            {[
              { title: "Revenue", c: C.navyMid, items: [
                { l: "Y1 PSPM", v: `₹${store.basePspm}/sqft/mo` },
                { l: "Growth Y1–3 / Y4–6 / Y7–9", v: `${store.growthY1}% / ${store.growthY2}% / ${store.growthY3}%` },
                { l: "Gross Margin", v: `${store.grossMarginPct}%` },
                { l: "GST on Sales", v: `${store.taxPct}%` },
                { l: "Logistics", v: `${store.logisticsPct}% of NSV` },
                { l: "Marketing & VM", v: `${store.marketingPct}% of NSV` },
              ]},
              { title: "Rent & Occupancy", c: C.red, items: [
                { l: "MG Rent", v: `₹${store.rentMg}/sqft/mo` },
                { l: "CAM", v: `₹${store.camPsf}/sqft/mo` },
                { l: "Power (Y1)", v: `₹${store.powerPsf}/sqft/mo` },
                { l: "Escalation Y4 & Y7", v: `+${store.escalPct}%` },
                { l: "Security Deposit", v: `${store.depositMonths} months = ₹${fmt(deposit, 1)}L` },
              ]},
              { title: "Capex & Returns", c: C.gold, items: [
                { l: "Capex PSF (Nexon)", v: `₹${store.capexPsf}/sqft` },
                { l: "Total Capex", v: `₹${fmt(capex, 1)}L` },
                { l: "Day-0 Outflow", v: `₹${fmt(capex + deposit, 1)}L` },
                { l: "Renovation Y4 / Y7", v: `₹${fmt(capex * 0.35, 1)}L / ₹${fmt(capex * 0.385, 1)}L` },
                { l: "Discount Rate", v: `${store.discountRate}%` },
              ]},
              { title: "Property & Competition", c: C.green, items: [
                { l: "Area (Carpet / Chargeable)", v: `${fmt(+store.carpetArea)} / ${fmt(+store.chargeableArea || +store.carpetArea * 1.265, 0)} sqft` },
                { l: "Property Score", v: `${store.propScore}/95 — ${store.propGrade}` },
                { l: "Mall Weekly Footfall", v: `~${fmt(+store.mallFootfall)}` },
                { l: `${store.compName1} PSPM / Rent`, v: `₹${store.compPspm1} / ₹${store.compRent1}` },
                { l: `${store.compName2} PSPM / Rent`, v: `₹${store.compPspm2} / ₹${store.compRent2}` },
                { l: "Y1 Manpower Base", v: `₹${store.manpowerLacs}L` },
              ]},
            ].map((sec, si) => (
              <Card key={si} pad="20px 22px">
                <SHead>{sec.title}</SHead>
                {sec.items.map((x, ii) => (
                  <div key={ii} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingBottom: 8, marginBottom: 8, borderBottom: ii < sec.items.length - 1 ? `1px solid ${C.border}` : "none" }}>
                    <span style={{ fontSize: 11, color: C.slate }}>{x.l}</span>
                    <span style={{ fontSize: 12, fontWeight: 700, color: sec.c, fontFamily: T.serif }}>{x.v}</span>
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
    dbLoad().then(s => {
      setStores(s || []);
      setGasOk(gasAvailable === true);
      setLoading(false);
    });
  }, []);

  const handleSave = useCallback(async (store) => {
    const updated = stores.find(s => s.storeRef === store.storeRef)
      ? stores.map(s => s.storeRef === store.storeRef ? store : s)
      : [...stores, store];
    setStores(updated);
    await dbSaveOne(store);
    setGasOk(gasAvailable === true);
    setSelected(store);
    setEditing(null);
    setScreen("dashboard");
  }, [stores]);

  const handleDelete = useCallback(async (ref) => {
    if (!window.confirm("Delete this store proposal? It will also be removed from Google Sheets.")) return;
    const updated = stores.filter(s => s.storeRef !== ref);
    setStores(updated);
    await dbDelete(ref);
  }, [stores]);

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", background: C.bg, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: T.sans }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 28, fontWeight: 900, color: C.navyMid, fontFamily: T.serif, marginBottom: 8 }}>Style Union IRR Engine</div>
          <div style={{ fontSize: 12, color: C.slateLight }}>Connecting to Google Sheets database…</div>
        </div>
      </div>
    );
  }

  if (screen === "form") return <InputForm initial={editing} onSave={handleSave} onBack={() => { setEditing(null); setScreen(editing ? "dashboard" : "list"); }} />;
  if (screen === "dashboard" && selected) return <Dashboard store={selected} onBack={() => setScreen("list")} onEdit={() => { setEditing(selected); setScreen("form"); }} />;
  return <StoreList stores={stores} onSelect={s => { setSelected(s); setScreen("dashboard"); }} onNew={() => { setEditing(null); setScreen("form"); }} onDelete={handleDelete} gasOk={gasOk} />;
}