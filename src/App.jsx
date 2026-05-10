**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useCallback, useMemo } from "react";
import { motion, AnimatePresence } from "motion/react";
import { 
  Building2, 
  MapPin, 
  Plus, 
  Search, 
  ChevronRight, 
  TrendingUp, 
  Clock, 
  DollarSign, 
  ArrowLeft, 
  Save, 
  Trash2, 
  Edit3, 
  ExternalLink,
  Loader2,
  AlertCircle,
  CheckCircle2
} from "lucide-react";

/**
 * ═══════════════════════════════════════════════════════════════
 * GOOGLE APPS SCRIPT BACKEND SETUP (FOR REFERENCE)
 * ═══════════════════════════════════════════════════════════════
 * To fix CORS/Timeout errors, your Apps Script doGet() must handle
 * the callback parameter for JSONP. Use this pattern:
 * 
 * function doGet(e) {
 *   const action = e.parameter.action;
 *   const callback = e.parameter.callback;
 *   let result = { success: false };
 *   
 *   try {
 *     const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Stores");
 *     if (action === "list") {
 *       const data = sheet.getDataRange().getValues();
 *       const headers = data.shift();
 *       const stores = data.map(row => {
 *         let obj = {};
 *         headers.forEach((h, i) => obj[h] = row[i]);
 *         return obj;
 *       });
 *       result = { success: true, stores: stores };
 *     } else if (action === "upsert") {
 *       const store = JSON.parse(e.parameter.data);
 *       // Logic: find by storeRef and update row, or appendRow if new
 *       result = { success: true };
 *     } else if (action === "delete") {
 *       const ref = e.parameter.storeRef;
 *       // Logic: find row with storeRef and deleteRow
 *       result = { success: true };
 *     }
 *   } catch (err) {
 *     result = { success: false, error: err.toString() };
 *   }
 * 
 *   const out = JSON.stringify(result);
 *   if (callback) {
 *     return ContentService.createTextOutput(callback + "(" + out + ")")
 *       .setMimeType(ContentService.MimeType.JAVASCRIPT);
 *   }
 *   return ContentService.createTextOutput(out)
 *     .setMimeType(ContentService.MimeType.JSON);
 * }
 */

const GAS_URL = "https://script.google.com/macros/s/AKfycbyPgVeMzmDi-BXsi-FKYLfpcESIqE_iaoH9Qj7kIPoamYYw5JMS9wi9KJS76YAgqdzGYQ/exec";

// JSONP approach — bypasses CORS entirely for GAS web apps
function gasGet(params = {}) {
  return new Promise((resolve) => {
    const cbName = "gasCb_" + Math.random().toString(36).slice(2);
    const qs = new URLSearchParams({ ...params, callback: cbName }).toString();
    const url = `${GAS_URL}?${qs}`;
    const script = document.createElement("script");
    
    const timer = setTimeout(() => {
      if (window[cbName as any]) delete (window as any)[cbName];
      if (script.parentNode) document.body.removeChild(script);
      console.warn("GAS timeout for action:", params || "unknown");
      resolve(null);
    }, 15000); // 15s timeout for stability

    (window as any)[cbName] = (data: any) => {
      clearTimeout(timer);
      delete (window as any)[cbName];
      if (script.parentNode) document.body.removeChild(script);
      resolve(data);
    };

    script.src = url;
    script.onerror = () => {
      clearTimeout(timer);
      delete (window as any)[cbName];
      if (script.parentNode) document.body.removeChild(script);
      resolve(null);
    };
    document.body.appendChild(script);
  });
}

// ─────────────────────────────────────────────────────────────
// DB LAYER
// ─────────────────────────────────────────────────────────────
const DB_KEY = "su_stores_v3";
let gasAvailable: boolean | null = null;

async function dbLoad() {
  const res: any = await gasGet({ action: "list" });
  if (res && res.stores) {
    gasAvailable = true;
    return res.stores;
  }
  gasAvailable = false;
  try {
    const stored = localStorage.getItem(DB_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch { return []; }
}

async function dbSaveOne(store: any) {
  if (gasAvailable !== false) {
    const res: any = await gasGet({ action: "upsert", data: JSON.stringify(store) });
    if (res && res.success) { gasAvailable = true; return; }
  }
  try {
    const existing = await dbLoad();
    const updated = existing.find((s: any) => s.storeRef === store.storeRef)
      ? existing.map((s: any) => s.storeRef === store.storeRef ? store : s)
      : [...existing, store];
    localStorage.setItem(DB_KEY, JSON.stringify(updated));
  } catch (e) { console.error("Local storage save failed", e); }
}

async function dbDelete(storeRef: string) {
  if (gasAvailable !== false) {
    const res: any = await gasGet({ action: "delete", storeRef });
    if (res && res.success) return;
  }
  try {
    const existing = await dbLoad();
    localStorage.setItem(DB_KEY, JSON.stringify(existing.filter((s: any) => s.storeRef !== storeRef)));
  } catch {}
}

// ═══════════════════════════════════════════════════════════════
// CALCULATIONS ENGINE
// ═══════════════════════════════════════════════════════════════
function calcIRR(cfs: number[], guess = 0.5) {
  let r = guess;
  for (let i = 0; i < 300; i++) {
    let npv = 0, d = 0;
    cfs.forEach((c, t) => { 
      const f = Math.pow(1 + r, t); 
      npv += c / f; 
      d -= t * c / (f * (1 + r)); 
    });
    const nr = r - npv / d;
    if (Math.abs(nr - r) < 1e-8) return nr;
    r = isNaN(nr) ? guess * Math.random() : nr;
  }
  return r;
}
function calcNPV(cfs: number[], r: number) { return cfs.reduce((a, c, t) => a + c / Math.pow(1 + r, t), 0); }
function calcPayback(cfs: number[]) {
  let cum = 0;
  for (let i = 0; i < cfs.length; i++) {
    const prevCum = cum;
    cum += cfs[i];
    if (cum >= 0 && i > 0) {
      if (cfs[i] === 0) return { years: i, months: 0 };
      const frac = Math.abs(prevCum) / cfs[i];
      const mo = Math.round((i - 1 + frac) * 12);
      return { years: Math.floor(mo / 12), months: mo % 12 };
    }
  }
  return { years: 9, months: 0 };
}

function runModel(s: any, sensitivity = 0) {
  const carpet = +s.carpetArea || 10000;
  const charge = +s.chargeableArea || carpet * 1.265;
  const capex = (+s.capexPsf * carpet) / 100000;
  const deposit = (+s.rentMg * +s.depositMonths * carpet) / 100000;
  const gmPct = (+s.grossMarginPct || 48) / 100;
  const taxPct = (+s.taxPct || 6.4) / 100;
  const discRate = (+s.discountRate || 14) / 100;
  const escalPct = (+s.escalPct || 15) / 100;
  const basePspm = +s.basePspm * (1 - sensitivity);

  const gr = (y: number) => {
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
    const hkSec = 18.76 * Math.pow(1.05, i);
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
// STYLING & TOKENS
// ═══════════════════════════════════════════════════════════════
const C = {
  navy: "#0A0A0A", 
  navyMid: "#141414", 
  navyLight: "#1F1F1F",
  gold: "#FF3B30", // Using the theme's red accent for "gold" actions
  goldLight: "#FF3B30", 
  goldPale: "rgba(255, 59, 48, 0.1)",
  green: "#00FF7F", // Neon green for contrast against black
  greenLight: "#00FF7F", 
  greenPale: "rgba(0, 255, 127, 0.1)",
  red: "#FF3B30", 
  redPale: "rgba(255, 59, 48, 0.1)",
  amber: "#FF9500", 
  amberPale: "rgba(255, 149, 0, 0.1)",
  slate: "#FFFFFF", 
  slateLight: "rgba(255, 255, 255, 0.4)", 
  slatePale: "rgba(255, 255, 255, 0.05)",
  border: "rgba(255, 255, 255, 0.1)", 
  bg: "#0A0A0A", 
  white: "#FFFFFF",
};

const T = { 
  display: "'Space Grotesk', sans-serif", 
  sans: "'Inter', sans-serif" 
};

const fmt = (n: number, d = 0) => (+(n ?? 0)).toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const irrColor = (irr: number) => irr > 60 ? C.green : irr > 35 ? C.gold : C.red;
const irrLabel = (irr: number) => irr > 60 ? "STRONG — APPROVE" : irr > 35 ? "VIABLE — CONDITIONS" : "BELOW THRESHOLD";

// ═══════════════════════════════════════════════════════════════
// COMPONENTS
// ═══════════════════════════════════════════════════════════════
function Card({ children, style = {}, pad = "24px" }: any) {
  return (
    <div style={{ 
      background: C.navyMid, 
      borderRadius: 0, // Sharp corners for brutalist/bold look
      border: `1px solid ${C.border}`, 
      padding: pad, 
      ...style 
    }}>
      {children}
    </div>
  );
}

function SHead({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ 
      fontSize: 10, 
      fontWeight: 900, 
      color: C.slateLight, 
      letterSpacing: ".3em", 
      textTransform: "uppercase", 
      marginBottom: 20,
      fontFamily: T.sans 
    }}>
      {children}
    </div>
  );
}

function KPI({ label, value, sub, color = C.white }: any) {
  return (
    <Card pad="32px">
      <div style={{ fontSize: 10, fontWeight: 900, color: C.slateLight, letterSpacing: ".3em", textTransform: "uppercase", marginBottom: 12 }}>{label}</div>
      <div style={{ fontSize: 44, fontWeight: 900, color, lineHeight: 0.9, letterSpacing: "-0.04em", fontFamily: T.display }}>{value}</div>
      {sub && <div style={{ fontSize: 11, fontWeight: 700, color: C.slateLight, marginTop: 12, letterSpacing: "0.05em", textTransform: "uppercase" }}>{sub}</div>}
    </Card>
  );
}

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
// SCREEN A — LIST
// ═══════════════════════════════════════════════════════════════
function StoreList({ stores, onSelect, onNew, onDelete, gasOk }: any) {
  const [q, setQ] = useState("");
  const hit = stores.filter((s: any) => `${s.storeName}${s.city}${s.storeRef}${s.region}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <motion.div 
      initial={{ opacity: 0 }} 
      animate={{ opacity: 1 }} 
      style={{ minHeight: "100vh", background: C.bg }}
    >
      <header style={{ padding: "40px 60px", borderBottom: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ width: 16, height: 16, background: C.red, borderRadius: "50%", boxShadow: `0 0 12px ${C.red}` }} />
          <span style={{ uppercase: "true", tracking: "0.3em", fontSize: 10, fontWeight: 900, opacity: 0.6, letterSpacing: "0.3em" }}>STYLE UNION / APPRAISAL</span>
        </div>
        <div style={{ display: "flex", gap: 32 }}>
          <span style={{ uppercase: "true", tracking: "0.3em", fontSize: 10, fontWeight: 900, letterSpacing: "0.2em" }}>DIAGNOSTIC MODE</span>
          <span style={{ uppercase: "true", tracking: "0.3em", fontSize: 10, fontWeight: 900, opacity: 0.4, letterSpacing: "0.2em" }}>V.3.1.0</span>
        </div>
      </header>

      <div style={{ padding: "80px 60px" }}>
        <div style={{ marginBottom: 80 }}>
          <h1 style={{ fontSize: "140px", fontWeight: 900, lineHeight: 0.85, tracking: "-0.05em", textTransform: "uppercase", letterSpacing: "-0.05em", fontFamily: T.display }}>
            STORE<br/>
            <span style={{ color: C.red }}>NETWORK</span>
          </h1>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginTop: 40 }}>
            <p style={{ maxWidth: 450, fontSize: 18, fontWeight: 300, opacity: 0.6, lineHeight: 1.6, margin: 0 }}>
              Real-time investment appraisal and site viability analysis for Style Union store expansion projects across Indian regions.
            </p>
            <button 
              onClick={onNew} 
              style={{ padding: "20px 48px", background: C.white, color: C.navy, border: "none", fontSize: 12, fontWeight: 900, letterSpacing: "0.2em", textTransform: "uppercase", cursor: "pointer", transition: "all 0.2s" }}
            >
              + NEW PROPOSAL
            </button>
          </div>
        </div>

        <div style={{ gridTemplateColumns: "repeat(3, 1fr)", display: "grid", borderTop: `1px solid ${C.border}`, borderBottom: `1px solid ${C.border}`, marginBottom: 80 }}>
          {[
            { label: "Total Proposals", val: stores.length, sub: "Synced via GAS" },
            { label: "High Yield", val: stores.filter((s: any) => (s._irr || 0) > 60).length, sub: "IRR > 60%" },
            { label: "Regional Footprint", val: [...new Set(stores.map((s: any) => s.region))].length, sub: "Active regions" },
          ].map((m, i) => (
            <div key={i} style={{ padding: "40px", borderRight: i < 2 ? `1px solid ${C.border}` : "none" }}>
              <h2 style={{ uppercase: "true", fontSize: 11, fontWeight: 900, tracking: "0.2em", marginBottom: 16, opacity: 0.4, fontStyle: "italic", letterSpacing: "0.2em" }}>{m.label}</h2>
              <div style={{ fontSize: 64, fontWeight: 900, lineHeight: 1, fontFamily: T.display }}>{m.val}</div>
              <p style={{ marginTop: 8, fontSize: 11, opacity: 0.6, fontWeight: 700 }}>{m.sub}</p>
            </div>
          ))}
        </div>

        <div style={{ display: "flex", gap: 16, marginBottom: 40, borderBottom: `1px solid ${C.border}`, paddingBottom: 24 }}>
          <Search size={20} color={C.slateLight} />
          <input 
            value={q} 
            onChange={e => setQ(e.target.value)} 
            placeholder="PROBE STORE REFERENCE / CITY / REGION"
            style={{ width: "100%", background: "transparent", border: "none", color: C.white, fontSize: 24, fontWeight: 700, outline: "none", letterSpacing: "-0.02em" }} 
          />
        </div>

        {hit.length === 0 ? (
          <div style={{ padding: "100px 0", textAlign: "center", border: `1px dashed ${C.border}` }}>
            <p style={{ fontSize: 14, fontWeight: 900, opacity: 0.4, letterSpacing: "0.2em" }}>NO MATCHES IN DATABASE</p>
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(380px, 1fr))", gap: 1 }}>
            {hit.map((s: any, i: number) => {
              const irr = s._irr || 0;
              const color = irrColor(irr);
              return (
                <div 
                  key={s.storeRef || i} 
                  onClick={() => onSelect(s)}
                  style={{ cursor: "pointer", background: C.navyMid, padding: 40, border: `1px solid ${C.border}`, transition: "background 0.2s" }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 40 }}>
                    <div>
                      <h4 style={{ fontSize: 24, fontWeight: 900, margin: "0 0 4px", fontFamily: T.display }}>{s.storeName}</h4>
                      <span style={{ fontSize: 12, color: C.slateLight, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.1em" }}>{s.city} / {s.region}</span>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontSize: 44, fontWeight: 900, color: color, lineHeight: 0.9, fontFamily: T.display }}>{irr.toFixed(1)}%</div>
                      <span style={{ fontSize: 10, color: C.slateLight, fontWeight: 900, tracking: "0.1em" }}>IRR / EST</span>
                    </div>
                  </div>
                  <div style={{ gridTemplateColumns: "1fr 1fr", display: "grid", gap: 32 }}>
                    <div>
                      <div style={{ fontSize: 10, color: C.slateLight, fontWeight: 900, marginBottom: 8, letterSpacing: "0.1em" }}>NET PRESENT VALUE</div>
                      <div style={{ fontSize: 18, fontWeight: 900 }}>₹{fmt(s._npv_lacs, 0)}L</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 10, color: C.slateLight, fontWeight: 900, marginBottom: 8, letterSpacing: "0.1em" }}>PAYBACK PERIOD</div>
                      <div style={{ fontSize: 18, fontWeight: 900 }}>{s._pb?.years}Y {s._pb?.months}M</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </motion.div>
  );
}

// ═══════════════════════════════════════════════════════════════
// SCREEN B — INPUT FORM
// ═══════════════════════════════════════════════════════════════
function Field({ label, name, value, onChange, type = "text", hint, required, options, half, icon: Icon }: any) {
  const width = half ? "calc(50% - 12px)" : "100%";
  return (
    <div style={{ marginBottom: 32, width }}>
      <label style={{ display: "block", fontSize: 10, fontWeight: 900, color: C.slateLight, marginBottom: 8, letterSpacing: "0.2em", textTransform: "uppercase" }}>
        {label} {required && <span style={{ color: C.red }}>*</span>}
      </label>
      <div style={{ position: "relative" }}>
        {Icon && <Icon size={16} style={{ position: "absolute", left: 16, top: "50%", transform: "translateY(-50%)", color: C.slateLight }} />}
        {options ? (
          <select 
            name={name} 
            value={value} 
            onChange={onChange} 
            style={{ width: "100%", padding: "16px 20px", borderRadius: 0, border: `1px solid ${C.border}`, fontSize: 14, outline: "none", background: C.navyMid, color: C.white, fontFamily: T.sans }}
          >
            {options.map((o: string) => <option key={o} value={o}>{o}</option>)}
          </select>
        ) : (
          <input 
            type={type} 
            name={name} 
            value={value} 
            onChange={onChange}
            autoComplete="off"
            style={{ width: "100%", padding: `16px 20px ${Icon ? "16px 48px" : "16px 20px"}`, paddingLeft: Icon ? 48 : 20, borderRadius: 0, border: `1px solid ${C.border}`, fontSize: 14, outline: "none", background: C.navyMid, color: C.white, fontFamily: T.sans }}
          />
        )}
      </div>
      {hint && <p style={{ fontSize: 10, color: C.slateLight, marginTop: 4, margin: 0 }}>{hint}</p>}
    </div>
  );
}

const STEPS = ["Basic Details", "Revenue Specs", "Costs & Capex", "Competition", "Review"];

function InputForm({ initial, onSave, onBack }: any) {
  const [f, setF] = useState({ ...DEFAULTS, ...initial });
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const m = useMemo(() => runModel(f, 0), [f]);

  const handleChange = (e: any) => setF((p: any) => ({ ...p, [e.target.name]: e.target.value }));

  const handleSave = async () => {
    setLoading(true);
    const store = {
      ...f,
      storeRef: f.storeRef || `SU-${Date.now()}`,
      savedAt: new Date().toISOString(),
      _irr: m.irr,
      _npv_lacs: m.npvLacs,
      _pb: m.pb,
    };
    await onSave(store);
    setLoading(false);
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ minHeight: "100vh", background: C.bg }}>
      <header style={{ padding: "40px 60px", borderBottom: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <button onClick={onBack} style={{ background: "transparent", border: "none", color: C.white, cursor: "pointer", display: "flex", alignItems: "center", gap: 8, fontSize: 11, fontWeight: 900, letterSpacing: "0.2em" }}>
            <ArrowLeft size={16} /> EXIT / CANCEL
          </button>
        </div>
        <div style={{ display: "flex", gap: 32 }}>
          <span style={{ uppercase: "true", tracking: "0.3em", fontSize: 10, fontWeight: 900, letterSpacing: "0.2em" }}>PROPOSAL CONFIGURATION</span>
          <span style={{ uppercase: "true", tracking: "0.3em", fontSize: 10, fontWeight: 900, opacity: 0.4, letterSpacing: "0.2em" }}>STEP {step + 1} OF 5</span>
        </div>
      </header>

      <div style={{ maxWidth: 900, margin: "0 auto", padding: "80px 40px" }}>
        <div style={{ display: "flex", gap: 2, marginBottom: 80 }}>
          {STEPS.map((s, i) => (
            <div key={i} style={{ flex: 1, padding: "20px 0", borderBottom: i <= step ? `4px solid ${C.red}` : `4px solid ${C.border}`, opacity: i <= step ? 1 : 0.3 }}>
              <span style={{ fontSize: 10, color: C.white, fontWeight: 900, textTransform: "uppercase", letterSpacing: "0.2em" }}>{s}</span>
            </div>
          ))}
        </div>

        <Card style={{ padding: "60px", border: "none", background: "transparent" }}>
          <AnimatePresence mode="wait">
            <motion.div 
              key={step}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
            >
              {step === 0 && (
                <>
                  <h3 style={{ fontSize: 64, fontWeight: 900, color: C.white, marginBottom: 60, fontFamily: T.display, letterSpacing: "-0.04em", lineHeight: 0.9 }}>STORE<br/><span style={{ color: C.red }}>IDENTITY</span></h3>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 24 }}>
                    <Field label="Store Name" name="storeName" value={f.storeName} onChange={handleChange} required half Icon={Building2} />
                    <Field label="City" name="city" value={f.city} onChange={handleChange} required half Icon={MapPin} />
                    <Field label="Mall Name" name="mall" value={f.mall} onChange={handleChange} half />
                    <Field label="Region" name="region" value={f.region} onChange={handleChange} options={["North","South","East","West","Central"]} half />
                    <Field label="Carpet Area (sqft)" name="carpetArea" value={f.carpetArea} onChange={handleChange} type="number" half />
                    <Field label="Property Owner" name="owner" value={f.owner} onChange={handleChange} half />
                  </div>
                </>
              )}

              {step === 1 && (
                <>
                  <h3 style={{ fontSize: 64, fontWeight: 900, color: C.white, marginBottom: 60, fontFamily: T.display, letterSpacing: "-0.04em", lineHeight: 0.9 }}>REVENUE<br/><span style={{ color: C.red }}>SPECS</span></h3>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 24 }}>
                    <Field label="Y1 Productivity (₹/sqft/mo)" name="basePspm" value={f.basePspm} onChange={handleChange} type="number" half hint="Based on competition / region tier" />
                    <Field label="Gross Margin (%)" name="grossMarginPct" value={f.grossMarginPct} onChange={handleChange} type="number" half />
                    <Field label="Growth Rate Y1-3 (%)" name="growthY1" value={f.growthY1} onChange={handleChange} type="number" half />
                    <Field label="Discount Rate (%)" name="discountRate" value={f.discountRate} onChange={handleChange} type="number" half />
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <h3 style={{ fontSize: 64, fontWeight: 900, color: C.white, marginBottom: 60, fontFamily: T.display, letterSpacing: "-0.04em", lineHeight: 0.9 }}>COSTS /<br/><span style={{ color: C.red }}>CAPEX</span></h3>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 24 }}>
                    <Field label="MG Rent (₹/sqft/mo)" name="rentMg" value={f.rentMg} onChange={handleChange} type="number" half />
                    <Field label="Fit-out Capex (₹/sqft)" name="capexPsf" value={f.capexPsf} onChange={handleChange} type="number" half />
                    <Field label="CAM (₹/sqft/mo)" name="camPsf" value={f.camPsf} onChange={handleChange} type="number" half />
                    <Field label="Security Deposit (Months)" name="depositMonths" value={f.depositMonths} onChange={handleChange} type="number" half />
                  </div>
                </>
              )}

              {step === 3 && (
                <>
                  <h3 style={{ fontSize: 64, fontWeight: 900, color: C.white, marginBottom: 60, fontFamily: T.display, letterSpacing: "-0.04em", lineHeight: 0.9 }}>SITE<br/><span style={{ color: C.red }}>COMPETITION</span></h3>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 24 }}>
                    <Field label="Estimated Footfall" name="mallFootfall" value={f.mallFootfall} onChange={handleChange} type="number" half />
                    <Field label="Property Score" name="propScore" value={f.propScore} onChange={handleChange} type="number" half />
                    <Field label="Anchor Competitor" name="compName1" value={f.compName1} onChange={handleChange} half />
                    <Field label="Comp PSPM" name="compPspm1" value={f.compPspm1} onChange={handleChange} type="number" half />
                  </div>
                </>
              )}

              {step === 4 && (
                <div style={{ padding: "40px 0" }}>
                  <h3 style={{ fontSize: 64, fontWeight: 900, color: C.white, marginBottom: 60, fontFamily: T.display, letterSpacing: "-0.04em", lineHeight: 0.9 }}>REVIEW /<br/><span style={{ color: C.red }}>PROJECTION</span></h3>
                  
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 1, background: C.border, border: `1px solid ${C.border}` }}>
                    <div style={{ background: C.navy, padding: 40 }}>
                      <span style={{ fontSize: 10, fontWeight: 900, color: C.slateLight, letterSpacing: "0.2em", textTransform: "uppercase" }}>ESTIMATED IRR</span>
                      <div style={{ fontSize: 80, fontWeight: 900, color: irrColor(m.irr), fontFamily: T.display }}>{m.irr.toFixed(1)}%</div>
                    </div>
                    <div style={{ background: C.navy, padding: 40 }}>
                      <span style={{ fontSize: 10, fontWeight: 900, color: C.slateLight, letterSpacing: "0.2em", textTransform: "uppercase" }}>NET PRESENT VALUE</span>
                      <div style={{ fontSize: 80, fontWeight: 900, fontFamily: T.display }}>₹{fmt(m.npvLacs, 0)}L</div>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          </AnimatePresence>

          <div style={{ display: "flex", gap: 1, marginTop: 80 }}>
            <button 
              disabled={step === 0} 
              onClick={() => setStep(s => s - 1)}
              style={{ flex: 1, padding: "24px", background: C.navyMid, border: `1px solid ${C.border}`, color: C.white, fontWeight: 900, fontSize: 12, letterSpacing: "0.2em", cursor: step === 0 ? "default" : "pointer", opacity: step === 0 ? 0.3 : 1 }}
            >
              PREVIOUS
            </button>
            {step < STEPS.length - 1 ? (
              <button 
                onClick={() => setStep(s => s + 1)}
                style={{ flex: 1, padding: "24px", background: C.white, border: "none", color: C.navy, fontWeight: 900, fontSize: 12, letterSpacing: "0.2em", cursor: "pointer" }}
              >
                CONTINUE
              </button>
            ) : (
              <button 
                onClick={handleSave}
                disabled={loading}
                style={{ flex: 1, padding: "24px", background: C.red, border: "none", color: C.white, fontWeight: 900, fontSize: 12, letterSpacing: "0.2em", cursor: "pointer" }}
              >
                {loading ? "SYNCING..." : "COMMIT TO DATABASE"}
              </button>
            )}
          </div>
        </Card>
      </div>
    </motion.div>
  );
}

// ═══════════════════════════════════════════════════════════════
// SCREEN C — DASHBOARD
// ═══════════════════════════════════════════════════════════════
function Dashboard({ store, onBack, onEdit }: any) {
  const [sens, setSens] = useState(false);
  const m = runModel(store, sens ? 0.1 : 0);
  const ic = irrColor(m.irr);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ minHeight: "100vh", background: C.bg }}>
      <header style={{ padding: "40px 60px", borderBottom: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          <button onClick={onBack} style={{ background: "transparent", border: "none", color: C.white, cursor: "pointer", display: "flex", alignItems: "center", gap: 8, fontSize: 11, fontWeight: 900, letterSpacing: "0.2em" }}>
            <ArrowLeft size={16} /> EXPLORE ALL
          </button>
          <div style={{ width: 1, height: 40, background: C.border }} />
          <div>
            <h2 style={{ fontSize: 32, fontWeight: 900, color: C.white, margin: 0, fontFamily: T.display, letterSpacing: "-0.02em" }}>{store.storeName}</h2>
            <p style={{ fontSize: 10, color: C.slateLight, margin: "4px 0 0", uppercase: "true", letterSpacing: "0.1em", fontWeight: 900 }}>{store.city} / {store.region} / {fmt(+store.carpetArea)} SQFT</p>
          </div>
        </div>
        <div style={{ display: "flex", gap: 12 }}>
          <button onClick={() => setSens(!sens)} style={{ 
            padding: "16px 24px", 
            border: `1px solid ${C.border}`, 
            background: sens ? C.red : "transparent",
            color: C.white,
            fontSize: 10, fontWeight: 900, letterSpacing: "0.2em", cursor: "pointer"
          }}>
            {sens ? "SENSITIVITY ACTIVE (−10%)" : "ENTER SENSITIVITY MODE"}
          </button>
          <button onClick={onEdit} style={{ padding: "16px 24px", background: C.white, border: "none", fontSize: 10, fontWeight: 900, color: C.navy, cursor: "pointer", letterSpacing: "0.2em" }}>
            EDIT PARAMETERS
          </button>
        </div>
      </header>

      <div style={{ padding: "80px 60px" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 1 }}>
          <KPI label="EST. PROJECT IRR" value={`${m.irr.toFixed(1)}%`} sub={irrLabel(m.irr)} color={ic} />
          <KPI label="NET PRESENT VALUE" value={`₹${fmt(m.npvLacs, 0)}L`} sub={`@ ${store.discountRate}% WACC`} />
          <KPI label="PAYBACK PERIOD" value={`${m.pb.years}Y ${m.pb.months}M`} sub="INVESTMENT RECOVERY" />
          <KPI label="TOTAL DAY-0" value={`₹${fmt(m.capex + m.deposit, 1)}L`} sub={`₹${fmt(m.capex, 1)}L CAPEX`} />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 0, borderTop: `1px solid ${C.border}`, borderBottom: `1px solid ${C.border}`, marginTop: 80, marginBottom: 80 }}>
          <div style={{ padding: 60, borderRight: `1px solid ${C.border}` }}>
            <h4 style={{ fontSize: 11, fontWeight: 900, color: C.slateLight, marginBottom: 40, textTransform: "uppercase", letterSpacing: "0.2em" }}>9-YEAR EBITDA PROJECTION (₹ LACS)</h4>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 16, height: 300 }}>
              {m.rows.map((r: any, i: number) => {
                const maxEbitda = Math.max(...m.rows.map((row: any) => row.ebitda));
                const h = (r.ebitda / maxEbitda) * 260;
                return (
                  <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end" }}>
                    <span style={{ fontSize: 10, fontWeight: 900, color: C.green, marginBottom: 8 }}>₹{fmt(r.ebitda, 0)}L</span>
                    <motion.div 
                      initial={{ height: 0 }} 
                      animate={{ height: Math.max(h, 4) }} 
                      style={{ width: "100%", background: C.green, opacity: 0.4 + (i * 0.06) }} 
                    />
                    <span style={{ fontSize: 10, fontWeight: 900, color: C.slateLight, marginTop: 16 }}>Y{i + 1}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div style={{ padding: 60 }}>
            <h4 style={{ fontSize: 11, fontWeight: 900, color: C.slateLight, marginBottom: 40, textTransform: "uppercase", letterSpacing: "0.2em" }}>EFFICIENCY RATIOS</h4>
            {[
              { label: "OCCUPANCY COST / NSV", val: m.rows[0].occPct, target: 12, suffix: "%", rev: true },
              { label: "PSPM PERFORMANCE", val: m.rows[0].pspm, target: +store.networkAvgPspm, suffix: "" },
              { label: "GROSS MARGIN", val: +store.grossMarginPct, target: 48, suffix: "%" },
            ].map((g, i) => (
              <div key={i} style={{ marginBottom: 40 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 12 }}>
                  <span style={{ fontSize: 10, fontWeight: 900, color: C.slate }}>{g.label}</span>
                  <span style={{ fontSize: 14, fontWeight: 900 }}>{g.val.toFixed(1)}{g.suffix}</span>
                </div>
                <div style={{ height: 2, background: C.border, width: "100%", position: "relative" }}>
                  <div style={{ 
                    height: "100%", 
                    width: `${Math.min((g.val / (g.target * 1.5)) * 100, 100)}%`, 
                    background: g.rev ? (g.val > g.target ? C.red : C.green) : (g.val < g.target ? C.red : C.green),
                  }} />
                  <div style={{ position: "absolute", left: `${(g.target / (g.target * 1.5)) * 100}%`, top: -4, height: 10, width: 2, background: C.white }} />
                </div>
                <div style={{ fontSize: 9, color: C.slateLight, marginTop: 12, fontWeight: 900, letterSpacing: "0.1em" }}>BENCHMARK / {g.target}{g.suffix}</div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ border: `1px solid ${C.border}` }}>
          <div style={{ padding: "32px 40px", borderBottom: `1px solid ${C.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", background: C.navyMid }}>
            <h4 style={{ fontSize: 11, fontWeight: 900, color: C.white, margin: 0, textTransform: "uppercase", letterSpacing: "0.2em" }}>DETAILED P&L PROJECTION DATA</h4>
            <div style={{ fontSize: 10, color: C.slateLight, fontWeight: 900, letterSpacing: "0.1em" }}>CURRENCY: IND LACS</div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: "left", padding: "16px 40px", borderBottom: `1px solid ${C.border}`, color: C.slateLight, fontWeight: 900 }}>METRIC</th>
                  {m.rows.map(r => <th key={r.y} style={{ padding: "16px 20px", textAlign: "right", borderBottom: `1px solid ${C.border}`, color: C.slateLight, fontWeight: 900 }}>Y{r.y}</th>)}
                </tr>
              </thead>
              <tbody>
                {[
                  { lbl: "PRODUCTIVITY (PSPM)", fn: (r: any) => `₹${fmt(r.pspm)}`, bold: true },
                  { lbl: "RETAIL SALES", fn: (r: any) => fmt(r.retailSales, 1) },
                  { lbl: "NET SALES", fn: (r: any) => fmt(r.netSales, 1), bg: "rgba(255,255,255,0.02)" },
                  { lbl: "OCCUPANCY COST", fn: (r: any) => fmt(r.occ, 1), col: C.red },
                  { lbl: "STORE EBITDA", fn: (r: any) => fmt(r.ebitda, 1), bold: true, col: C.green, bg: C.greenPale },
                  { lbl: "EBITDA MARGIN (%)", fn: (r: any) => `${r.ebitdaPct.toFixed(1)}%`, bg: C.greenPale, col: C.green },
                ].map((row, ri) => (
                  <tr key={ri} style={{ background: row.bg || 'transparent' }}>
                    <td style={{ padding: "16px 40px", fontWeight: row.bold ? 900 : 500, color: row.col || C.white, letterSpacing: "0.05em" }}>{row.lbl}</td>
                    {m.rows.map((r: any, ci: number) => (
                      <td key={ci} style={{ padding: "16px 20px", textAlign: "right", fontWeight: row.bold ? 900 : 500, color: row.col || C.white }}>{row.fn(r)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ROOT APP
// ═══════════════════════════════════════════════════════════════
export default function App() {
  const [screen, setScreen] = useState("list");
  const [stores, setStores] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [gasOk, setGasOk] = useState(false);

  useEffect(() => {
    dbLoad().then(s => {
      setStores(s || []);
      setGasOk(gasAvailable === true);
      setLoading(false);
    });
  }, []);

  const handleSave = useCallback(async (store: any) => {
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

  const handleDelete = useCallback(async (ref: string) => {
    if (!window.confirm("Delete this store proposal? It will also be removed from Google Sheets.")) return;
    const updated = stores.filter(s => s.storeRef !== ref);
    setStores(updated);
    await dbDelete(ref);
  }, [stores]);

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", background: C.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <motion.div 
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          style={{ textAlign: "center" }}
        >
          <Building2 size={40} color={C.navy} style={{ marginBottom: 16 }} />
          <h2 style={{ fontSize: 24, fontWeight: 900, color: C.navy, margin: 0 }}>Style Union</h2>
          <p style={{ color: C.slateLight, marginTop: 8 }}>Launching Appraisal Engine...</p>
        </motion.div>
      </div>
    );
  }

  return (
    <AnimatePresence mode="wait">
      {screen === "list" && (
        <StoreList 
          key="list"
          stores={stores} 
          onSelect={(s: any) => { setSelected(s); setScreen("dashboard"); }} 
          onNew={() => { setEditing(null); setScreen("form"); }} 
          onDelete={handleDelete} 
          gasOk={gasOk} 
        />
      )}
      {screen === "form" && (
        <InputForm 
          key="form"
          initial={editing} 
          onSave={handleSave} 
          onBack={() => { setEditing(null); setScreen(editing ? "dashboard" : "list"); }} 
        />
      )}
      {screen === "dashboard" && selected && (
        <Dashboard 
          key="dashboard"
          store={selected} 
          onBack={() => setScreen("list")} 
          onEdit={() => { setEditing(selected); setScreen("form"); }} 
        />
      )}
    </AnimatePresence>
  );
}
