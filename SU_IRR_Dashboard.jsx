import { useState } from "react";

const DATA = {
  store: "Pacific Mall",
  city: "Ghaziabad",
  owner: "Pacific Group",
  carpetArea: 16668,
  chargeableArea: 21075,
  floors: "Basement (16,668 sq ft)",
  irr: 75.1,
  irrSensitivity: 60.6,
  payback: "1 Yr 8 M",
  paybackSensitivity: "1 Yr 12 M",
  npv: 1795,
  npvSensitivity: 1367,
  capex: 337.9,
  capexPsf: 2027,
  deposit: 60.7,
  totalInvestment: 398.6,
  propertyScore: 88,
  propertyGrade: "Very Good",
  headcount: 35 + 7,

  // Network benchmark
  networkPsfpm: 720, // illustrative SU network avg
  thisPsfpm: 900,
  networkOccCost: 14.2,
  thisOccCost: 13.1,

  // Footfall
  mallFootfall: 45000, // weekly
  requiredConversion: 2.8,
  avgBillValue: 1200,
  targetDailySales: 4.93, // lacs/day

  // Competition
  competition: [
    { name: "Style Union", area: 16668, psfpm: 900, rent: 110, occ: 13.1, color: "#1a3a5c" },
    { name: "Zudio", area: 8000, psfpm: 2250, rent: 107, occ: 4.8, color: "#c0392b" },
    { name: "Reliance", area: 0, psfpm: 0, rent: 0, occ: 0, color: "#7f8c8d" },
    { name: "EasyBuy", area: 0, psfpm: 0, rent: 0, occ: 0, color: "#7f8c8d" },
  ],

  // P&L projections
  years: ["Y1", "Y2", "Y3", "Y4", "Y5", "Y6", "Y7", "Y8", "Y9"],
  psfpm: [900, 990, 1089, 1198, 1294, 1397, 1509, 1600, 1696],
  retailSales: [1800, 1980, 2178, 2396, 2588, 2795, 3018, 3199, 3391],
  ebitda: [310, 371, 439, 482, 547, 618, 656, 717, 780],
  ebitdaPct: [18.4, 20.0, 21.6, 21.5, 22.6, 23.6, 23.2, 23.9, 24.6],
  occCostPct: [13.1, 11.9, 10.8, 11.3, 10.4, 9.7, 10.3, 9.7, 9.2],
  growthRate: [null, 10, 10, 10, 8, 8, 8, 6, 6],

  // Key assumptions
  grossMargin: 48,
  rentPsfpm: 48,
  camPsfpm: 39,
  powerPsfpm: 10,
  taxRate: 6.4,
  logisticsPct: 2.3,
  marketingPct: 1.9,
  incentivePct: 0.9,
  escalationY4: 15,
  escalationY7: 15,

  // Property scorecard
  scorecard: [
    { param: "Location", score: 12, max: 15, note: "Abutting Zudio / Max" },
    { param: "Catchment", score: 11, max: 12, note: "High Street" },
    { param: "Façade", score: 12, max: 12, note: "65 ft frontage" },
    { param: "Parking", score: 10, max: 10, note: "10 cars + road" },
    { param: "Levels & Plate", score: 10, max: 10, note: "G+1" },
    { param: "Store Size", score: 9, max: 10, note: "10,000 sq ft" },
    { param: "Road Width", score: 8, max: 10, note: "110 ft road" },
    { param: "Distance from SU", score: 8, max: 8, note: "First SU store" },
    { param: "Ceiling Height", score: 8, max: 8, note: "15 ft height" },
  ],
};

const fmt = (n, dec = 0) => n?.toFixed(dec).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const fmtCr = (n) => `₹${fmt(n / 100, 2)} Cr`;

function GaugeArc({ value, max = 100, size = 100, color = "#1a3a5c" }) {
  const pct = Math.min(value / max, 1);
  const r = 36;
  const cx = size / 2;
  const cy = size / 2;
  const startAngle = Math.PI * 0.8;
  const endAngle = Math.PI * 2.2;
  const totalAngle = endAngle - startAngle;
  const arcAngle = startAngle + pct * totalAngle;
  const x1 = cx + r * Math.cos(startAngle);
  const y1 = cy + r * Math.sin(startAngle);
  const x2bg = cx + r * Math.cos(endAngle);
  const y2bg = cy + r * Math.sin(endAngle);
  const x2 = cx + r * Math.cos(arcAngle);
  const y2 = cy + r * Math.sin(arcAngle);
  const laf = pct > 0.5 ? 1 : 0;
  return (
    <svg width={size} height={size * 0.7} viewBox={`0 0 ${size} ${size * 0.8}`}>
      <path d={`M ${x1} ${y1} A ${r} ${r} 0 1 1 ${x2bg} ${y2bg}`} fill="none" stroke="#e5e9f0" strokeWidth="7" strokeLinecap="round" />
      <path d={`M ${x1} ${y1} A ${r} ${r} 0 ${laf} 1 ${x2} ${y2}`} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round" />
    </svg>
  );
}

function MiniBar({ value, max, color = "#1a3a5c", label, sublabel }) {
  const pct = Math.min((value / max) * 100, 100);
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
        <span style={{ fontSize: 11, fontWeight: 600, color: "#4a5568", letterSpacing: "0.03em" }}>{label}</span>
        <span style={{ fontSize: 11, fontWeight: 700, color }}>{sublabel}</span>
      </div>
      <div style={{ height: 6, background: "#e5e9f0", borderRadius: 3, overflow: "hidden" }}>
        <div style={{ height: "100%", width: `${pct}%`, background: color, borderRadius: 3, transition: "width 1s ease" }} />
      </div>
    </div>
  );
}

function SparkLine({ data, color = "#1a3a5c", height = 40 }) {
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const w = 160;
  const h = height;
  const pts = data.map((v, i) => {
    const x = (i / (data.length - 1)) * w;
    const y = h - ((v - min) / range) * (h - 8) - 4;
    return `${x},${y}`;
  });
  const area = `M ${pts[0]} ` + pts.slice(1).map((p) => `L ${p}`).join(" ") + ` L ${w},${h} L 0,${h} Z`;
  const line = `M ${pts[0]} ` + pts.slice(1).map((p) => `L ${p}`).join(" ");
  return (
    <svg width={w} height={h} style={{ overflow: "visible" }}>
      <defs>
        <linearGradient id={`sg${color.replace("#","")}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.18" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#sg${color.replace("#","")})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={pts[pts.length-1].split(",")[0]} cy={pts[pts.length-1].split(",")[1]} r="3" fill={color} />
    </svg>
  );
}

const TABS = ["Decision Dashboard", "P&L Projections", "Competition Benchmarks", "Property Scorecard", "Key Assumptions"];

export default function App() {
  const [tab, setTab] = useState(0);
  const [showSensitivity, setShowSensitivity] = useState(false);

  const irr = showSensitivity ? DATA.irrSensitivity : DATA.irr;
  const payback = showSensitivity ? DATA.paybackSensitivity : DATA.payback;
  const npv = showSensitivity ? DATA.npvSensitivity : DATA.npv;

  const headerStyle = {
    fontFamily: "'Georgia', 'Times New Roman', serif",
    letterSpacing: "0.01em",
  };

  return (
    <div style={{ background: "#f4f6fa", minHeight: "100vh", fontFamily: "'Helvetica Neue', Arial, sans-serif", color: "#1a2236" }}>
      {/* TOP HEADER */}
      <div style={{ background: "#1a3a5c", padding: "18px 28px 0 28px" }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 2 }}>
              <div style={{ width: 4, height: 28, background: "#e8b84b", borderRadius: 2 }} />
              <div>
                <div style={{ ...headerStyle, fontSize: 20, fontWeight: 700, color: "#fff", lineHeight: 1.1 }}>
                  {DATA.store} — New Store Approval
                </div>
                <div style={{ fontSize: 12, color: "#94b4d0", marginTop: 2, letterSpacing: "0.08em", textTransform: "uppercase" }}>
                  {DATA.city} · {DATA.floors} · {fmt(DATA.carpetArea)} sq ft carpet
                </div>
              </div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ fontSize: 11, color: "#94b4d0", letterSpacing: "0.06em" }}>SCENARIO</div>
            <button
              onClick={() => setShowSensitivity(false)}
              style={{
                padding: "5px 14px", borderRadius: 4, border: "none", cursor: "pointer",
                background: !showSensitivity ? "#e8b84b" : "rgba(255,255,255,0.1)",
                color: !showSensitivity ? "#1a2236" : "#94b4d0",
                fontSize: 11, fontWeight: 700, letterSpacing: "0.05em"
              }}
            >BASE</button>
            <button
              onClick={() => setShowSensitivity(true)}
              style={{
                padding: "5px 14px", borderRadius: 4, border: "none", cursor: "pointer",
                background: showSensitivity ? "#e8b84b" : "rgba(255,255,255,0.1)",
                color: showSensitivity ? "#1a2236" : "#94b4d0",
                fontSize: 11, fontWeight: 700, letterSpacing: "0.05em"
              }}
            >-10% SENSITIVITY</button>
          </div>
        </div>

        {/* TAB BAR */}
        <div style={{ display: "flex", gap: 0, marginTop: 16, overflowX: "auto" }}>
          {TABS.map((t, i) => (
            <button key={i} onClick={() => setTab(i)} style={{
              padding: "10px 18px", border: "none", cursor: "pointer",
              background: tab === i ? "#f4f6fa" : "transparent",
              color: tab === i ? "#1a3a5c" : "#94b4d0",
              fontSize: 12, fontWeight: tab === i ? 700 : 500,
              borderRadius: "6px 6px 0 0",
              letterSpacing: "0.04em", whiteSpace: "nowrap",
              borderBottom: tab === i ? "none" : "2px solid transparent"
            }}>{t}</button>
          ))}
        </div>
      </div>

      <div style={{ padding: "24px 28px", maxWidth: 1200, margin: "0 auto" }}>

        {/* ─────────────── TAB 0: DECISION DASHBOARD ─────────────── */}
        {tab === 0 && (
          <div>
            {/* KPI ROW */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 16, marginBottom: 20 }}>
              {[
                { label: "IRR", value: `${irr.toFixed(1)}%`, sub: "Internal Rate of Return", color: irr > 50 ? "#1a6b3c" : "#c0392b", gauge: irr, gaugeMax: 100 },
                { label: "PAYBACK", value: payback, sub: "Period to recover investment", color: "#1a3a5c", gauge: showSensitivity ? 75 : 85, gaugeMax: 100 },
                { label: "NPV", value: `₹${fmt(npv)} L`, sub: "Net Present Value @ 14%", color: "#1a6b3c", gauge: npv, gaugeMax: 2000 },
                { label: "TOTAL INVESTMENT", value: `₹${fmt(DATA.totalInvestment)} L`, sub: `Capex ₹${fmt(DATA.capex)}L + Deposit ₹${fmt(DATA.deposit)}L`, color: "#7a5c00", gauge: 60, gaugeMax: 100 },
              ].map((k, i) => (
                <div key={i} style={{ background: "#fff", borderRadius: 10, padding: "18px 20px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0", textAlign: "center" }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 2 }}>{k.label}</div>
                  <div style={{ fontSize: 28, fontWeight: 800, color: k.color, lineHeight: 1.1, ...headerStyle }}>{k.value}</div>
                  <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 4 }}>{k.sub}</div>
                  <div style={{ display: "flex", justifyContent: "center", marginTop: 6 }}>
                    <GaugeArc value={k.gauge} max={k.gaugeMax} size={90} color={k.color} />
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: 16, marginBottom: 20 }}>
              {/* PRODUCTIVITY BENCHMARK */}
              <div style={{ background: "#fff", borderRadius: 10, padding: "20px 22px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0" }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 14 }}>
                  Productivity Benchmark · ₹/sq ft/month
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginBottom: 16 }}>
                  {[
                    { label: "This Store (Y1)", value: DATA.thisPsfpm, color: "#1a3a5c" },
                    { label: "SU Network Avg", value: DATA.networkPsfpm, color: "#94a3b8" },
                    { label: "Vs Network", value: `+${fmt(((DATA.thisPsfpm - DATA.networkPsfpm) / DATA.networkPsfpm) * 100, 0)}%`, isText: true, color: "#1a6b3c" },
                  ].map((m, i) => (
                    <div key={i} style={{ background: "#f8fafc", borderRadius: 8, padding: "12px 14px" }}>
                      <div style={{ fontSize: 10, color: "#94a3b8", fontWeight: 600, marginBottom: 4, letterSpacing: "0.04em" }}>{m.label}</div>
                      <div style={{ fontSize: m.isText ? 22 : 26, fontWeight: 800, color: m.color, ...headerStyle }}>
                        {m.isText ? m.value : `₹${fmt(m.value)}`}
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 10 }}>
                  Productivity Growth Trajectory
                </div>
                <div style={{ display: "flex", alignItems: "flex-end", gap: 6 }}>
                  {DATA.psfpm.map((v, i) => (
                    <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                      <div style={{ fontSize: 9, color: "#1a3a5c", fontWeight: 700 }}>₹{fmt(v)}</div>
                      <div style={{
                        width: "100%", borderRadius: "3px 3px 0 0",
                        height: `${((v - 800) / 1000) * 80 + 20}px`,
                        background: i === 0 ? "#1a3a5c" : i < 3 ? "#2d6a9f" : "#94b4d0",
                      }} />
                      <div style={{ fontSize: 9, color: "#94a3b8" }}>{DATA.years[i]}</div>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 6 }}>
                  <div style={{ width: 8, height: 8, background: "#e8b84b", borderRadius: "50%" }} />
                  <div style={{ fontSize: 10, color: "#94a3b8" }}>Network avg ₹720/sqft/pm (illustrative) · This store targets premium-to-network productivity</div>
                </div>
              </div>

              {/* FOOTFALL & CONVERSION */}
              <div style={{ background: "#fff", borderRadius: 10, padding: "20px 22px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0" }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 14 }}>
                  Mall Footfall & Required Conversion
                </div>
                <div style={{ background: "#f0f7ff", borderRadius: 8, padding: "14px 16px", marginBottom: 12, borderLeft: "3px solid #1a3a5c" }}>
                  <div style={{ fontSize: 10, color: "#4a6a8a", fontWeight: 600, marginBottom: 2 }}>MALL WEEKLY FOOTFALL</div>
                  <div style={{ fontSize: 30, fontWeight: 800, color: "#1a3a5c", ...headerStyle }}>~{fmt(DATA.mallFootfall)}</div>
                  <div style={{ fontSize: 10, color: "#4a6a8a" }}>visitors/week (Pacific Mall, Ghaziabad)</div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
                  {[
                    { label: "Required Conversion", value: `${DATA.requiredConversion}%`, note: "of daily footfall to hit Y1 target" },
                    { label: "Avg Bill Value", value: `₹${fmt(DATA.avgBillValue)}`, note: "assumed per transaction" },
                    { label: "Target Daily Sales", value: `₹${DATA.targetDailySales}L`, note: "to achieve ₹150L/month" },
                    { label: "Daily Transactions", value: `~411`, note: "at ₹1,200 avg bill value" },
                  ].map((m, i) => (
                    <div key={i} style={{ background: "#f8fafc", borderRadius: 8, padding: "10px 12px" }}>
                      <div style={{ fontSize: 9, color: "#94a3b8", fontWeight: 600, marginBottom: 2 }}>{m.label}</div>
                      <div style={{ fontSize: 18, fontWeight: 800, color: "#1a3a5c", ...headerStyle }}>{m.value}</div>
                      <div style={{ fontSize: 9, color: "#94a3b8" }}>{m.note}</div>
                    </div>
                  ))}
                </div>
                <div style={{ background: "#fffbf0", borderRadius: 6, padding: "8px 12px", border: "1px solid #f5dfa0" }}>
                  <div style={{ fontSize: 10, color: "#7a5c00", fontWeight: 600 }}>⚡ Footfall Note</div>
                  <div style={{ fontSize: 10, color: "#7a5c00", marginTop: 2 }}>
                    At 2.8% conversion of weekday footfall (~6,400/day) + higher weekend capture, Y1 target is achievable. Adjacency to Zudio drives trial traffic.
                  </div>
                </div>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16 }}>
              {/* OCCUPANCY COST */}
              <div style={{ background: "#fff", borderRadius: 10, padding: "20px 22px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0" }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 14 }}>
                  Occupancy Cost (% of NSV)
                </div>
                {DATA.years.map((y, i) => (
                  <MiniBar
                    key={i}
                    label={y}
                    sublabel={`${DATA.occCostPct[i].toFixed(1)}%`}
                    value={DATA.occCostPct[i]}
                    max={18}
                    color={DATA.occCostPct[i] > 13 ? "#c0392b" : DATA.occCostPct[i] > 11 ? "#e8b84b" : "#1a6b3c"}
                  />
                ))}
                <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 6 }}>
                  Target: &lt;12% · Escalations at Y4 (+15%) and Y7 (+15%) built in
                </div>
              </div>

              {/* EBITDA MARGIN */}
              <div style={{ background: "#fff", borderRadius: 10, padding: "20px 22px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0" }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 14 }}>
                  Store EBITDA Margin Progression
                </div>
                {DATA.years.map((y, i) => (
                  <MiniBar
                    key={i}
                    label={`${y} · ₹${fmt(DATA.ebitda[i])}L`}
                    sublabel={`${DATA.ebitdaPct[i].toFixed(1)}%`}
                    value={DATA.ebitdaPct[i]}
                    max={30}
                    color={DATA.ebitdaPct[i] > 22 ? "#1a6b3c" : "#1a3a5c"}
                  />
                ))}
                <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 6 }}>
                  Y1: ₹310L → Y9: ₹780L EBITDA · 48% gross margin assumed
                </div>
              </div>

              {/* INVESTMENT SUMMARY */}
              <div style={{ background: "#fff", borderRadius: 10, padding: "20px 22px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0" }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 14 }}>
                  Investment & Capex Breakdown
                </div>
                {[
                  { label: "Capex (Nexon Scope)", value: DATA.capex, total: DATA.totalInvestment, color: "#1a3a5c" },
                  { label: "Security Deposit (6M)", value: DATA.deposit, total: DATA.totalInvestment, color: "#2d6a9f" },
                ].map((m, i) => (
                  <div key={i} style={{ marginBottom: 14 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: "#4a5568" }}>{m.label}</span>
                      <span style={{ fontSize: 11, fontWeight: 700, color: m.color }}>₹{fmt(m.value)}L</span>
                    </div>
                    <div style={{ height: 8, background: "#e5e9f0", borderRadius: 4, overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${(m.value / m.total) * 100}%`, background: m.color, borderRadius: 4 }} />
                    </div>
                  </div>
                ))}
                <div style={{ background: "#f8fafc", borderRadius: 8, padding: "12px 14px", marginTop: 10 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    {[
                      { label: "Capex PSF", value: `₹${fmt(DATA.capexPsf)}` },
                      { label: "Store Size", value: `${fmt(DATA.carpetArea)} sqft` },
                      { label: "Headcount", value: `${DATA.headcount} FTE` },
                      { label: "Owner", value: DATA.owner },
                    ].map((m, i) => (
                      <div key={i}>
                        <div style={{ fontSize: 9, color: "#94a3b8", fontWeight: 600 }}>{m.label}</div>
                        <div style={{ fontSize: 12, fontWeight: 700, color: "#1a2236" }}>{m.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
                <div style={{ background: showSensitivity ? "#fff5f5" : "#f0fdf4", borderRadius: 8, padding: "10px 14px", marginTop: 10, border: `1px solid ${showSensitivity ? "#fca5a5" : "#86efac"}` }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: showSensitivity ? "#c0392b" : "#1a6b3c" }}>
                    {showSensitivity ? "⚠ Sensitivity Scenario (-10% Productivity)" : "✓ BASE RECOMMENDATION: APPROVE"}
                  </div>
                  <div style={{ fontSize: 10, color: showSensitivity ? "#7f1d1d" : "#14532d", marginTop: 2 }}>
                    {showSensitivity
                      ? `IRR still strong at ${DATA.irrSensitivity}% · NPV ₹${fmt(DATA.npvSensitivity)}L · Payback ${DATA.paybackSensitivity}`
                      : `IRR ${DATA.irr}% · NPV ₹${fmt(DATA.npv)}L · Payback ${DATA.payback}`}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ─────────────── TAB 1: P&L PROJECTIONS ─────────────── */}
        {tab === 1 && (
          <div>
            <div style={{ background: "#fff", borderRadius: 10, padding: "22px 24px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0", marginBottom: 20 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 16 }}>
                9-Year Projected P&L · Pacific Mall, Ghaziabad (₹ Lacs)
              </div>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ borderBottom: "2px solid #1a3a5c" }}>
                      <th style={{ textAlign: "left", padding: "8px 10px", color: "#1a3a5c", fontWeight: 700, fontSize: 11, width: 180 }}>Line Item</th>
                      {DATA.years.map((y, i) => (
                        <th key={i} style={{ textAlign: "right", padding: "8px 8px", color: "#1a3a5c", fontWeight: 700, fontSize: 11 }}>{y}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      { label: "Growth Rate", values: DATA.growthRate, fmt: (v) => v ? `${v}%` : "Base", style: { color: "#94a3b8", fontStyle: "italic" }, bg: "#f8fafc" },
                      { label: "PSPM (₹)", values: DATA.psfpm, fmt: (v) => `₹${fmt(v)}`, style: { fontWeight: 600 }, bg: "#f0f7ff" },
                      { label: "Retail Sales", values: DATA.retailSales, fmt: (v) => fmt(v), style: { fontWeight: 700, color: "#1a3a5c" }, bg: "#fff" },
                      { label: "Net Sales", values: [1685, 1853, 2039, 2243, 2422, 2616, 2825, 2995, 3174], fmt: (v) => fmt(v), style: {}, bg: "#f8fafc" },
                      { label: "Gross Margin (48%)", values: [809, 890, 979, 1076, 1163, 1256, 1356, 1437, 1524], fmt: (v) => fmt(v), style: {}, bg: "#fff" },
                      { label: "Occupancy Cost", values: [220, 220, 220, 253, 253, 253, 291, 291, 291], fmt: (v) => fmt(v), style: { color: "#c0392b" }, bg: "#f8fafc" },
                      { label: "  — Rent", values: [121, 121, 121, 140, 140, 140, 161, 161, 161], fmt: (v) => fmt(v), style: { color: "#94a3b8", fontSize: 11 }, bg: "#fff" },
                      { label: "  — CAM", values: [99, 99, 99, 113, 113, 113, 130, 130, 130], fmt: (v) => fmt(v), style: { color: "#94a3b8", fontSize: 11 }, bg: "#fff" },
                      { label: "Manpower", values: [109, 114, 119, 125, 131, 137, 143, 150, 156], fmt: (v) => fmt(v), style: {}, bg: "#f8fafc" },
                      { label: "Marketing & VM", values: [32, 35, 39, 43, 46, 50, 54, 57, 60], fmt: (v) => fmt(v), style: {}, bg: "#fff" },
                      { label: "Other Op. Costs", values: [119, 122, 127, 138, 143, 149, 165, 168, 172], fmt: (v) => fmt(v), style: { color: "#94a3b8" }, bg: "#f8fafc" },
                      { label: "Store EBITDA", values: DATA.ebitda, fmt: (v) => fmt(v), style: { fontWeight: 800, color: "#1a6b3c", fontSize: 13 }, bg: "#f0fdf4", border: "2px solid #86efac" },
                      { label: "EBITDA %", values: DATA.ebitdaPct, fmt: (v) => `${v.toFixed(1)}%`, style: { fontWeight: 700, color: "#1a6b3c" }, bg: "#f0fdf4" },
                      { label: "Occ Cost %", values: DATA.occCostPct, fmt: (v) => `${v.toFixed(1)}%`, style: { color: "#c0392b" }, bg: "#fff5f5" },
                    ].map((row, ri) => (
                      <tr key={ri} style={{ background: row.bg, border: row.border }}>
                        <td style={{ padding: "7px 10px", fontWeight: 600, color: "#4a5568", fontSize: row.style.fontSize || 12, ...row.style }}>{row.label}</td>
                        {row.values.map((v, ci) => (
                          <td key={ci} style={{ textAlign: "right", padding: "7px 8px", ...row.style }}>{v !== null ? row.fmt(v) : "—"}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* SALES & EBITDA CHART */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
              {[
                { label: "Retail Sales Trajectory (₹ Lacs)", data: DATA.retailSales, color: "#1a3a5c" },
                { label: "Store EBITDA Trajectory (₹ Lacs)", data: DATA.ebitda, color: "#1a6b3c" },
              ].map((chart, ci) => (
                <div key={ci} style={{ background: "#fff", borderRadius: 10, padding: "20px 22px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0" }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 12 }}>{chart.label}</div>
                  <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 100 }}>
                    {chart.data.map((v, i) => {
                      const maxV = Math.max(...chart.data);
                      const h = (v / maxV) * 80;
                      return (
                        <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: 100 }}>
                          <div style={{ fontSize: 9, color: chart.color, fontWeight: 700, marginBottom: 3 }}>{fmt(v)}</div>
                          <div style={{ width: "100%", height: `${h}px`, background: `${chart.color}${i === 0 ? "ff" : i < 3 ? "cc" : "88"}`, borderRadius: "3px 3px 0 0" }} />
                          <div style={{ fontSize: 9, color: "#94a3b8", marginTop: 3 }}>{DATA.years[i]}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ─────────────── TAB 2: COMPETITION BENCHMARKS ─────────────── */}
        {tab === 2 && (
          <div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 16, marginBottom: 20 }}>
              {DATA.competition.filter(c => c.area > 0).map((c, i) => (
                <div key={i} style={{ background: "#fff", borderRadius: 10, padding: "20px 22px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: `2px solid ${c.color}20` }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
                    <div style={{ width: 10, height: 10, borderRadius: "50%", background: c.color }} />
                    <div style={{ fontSize: 14, fontWeight: 800, color: c.color, ...headerStyle }}>{c.name}</div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                    {[
                      { label: "Area", value: `${fmt(c.area)} sqft` },
                      { label: "PSPM", value: `₹${fmt(c.psfpm)}` },
                      { label: "Rent (sqft/mo)", value: `₹${c.rent}` },
                    ].map((m, j) => (
                      <div key={j} style={{ background: "#f8fafc", borderRadius: 8, padding: "10px 12px" }}>
                        <div style={{ fontSize: 9, color: "#94a3b8", fontWeight: 600, marginBottom: 2 }}>{m.label}</div>
                        <div style={{ fontSize: 16, fontWeight: 800, color: c.color, ...headerStyle }}>{m.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* PSPM COMPARISON BAR */}
            <div style={{ background: "#fff", borderRadius: 10, padding: "22px 24px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0", marginBottom: 16 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 16 }}>
                Productivity Comparison · ₹ PSPM (Y1 Estimated)
              </div>
              {DATA.competition.filter(c => c.area > 0).map((c, i) => (
                <div key={i} style={{ marginBottom: 16 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: c.color }}>{c.name}</span>
                    <span style={{ fontSize: 12, fontWeight: 700, color: c.color }}>₹{fmt(c.psfpm)}/sqft/mo</span>
                  </div>
                  <div style={{ height: 12, background: "#e5e9f0", borderRadius: 6, overflow: "hidden" }}>
                    <div style={{ height: "100%", width: `${(c.psfpm / 2500) * 100}%`, background: c.color, borderRadius: 6 }} />
                  </div>
                </div>
              ))}
              <div style={{ background: "#fffbf0", borderRadius: 8, padding: "12px 14px", marginTop: 10, border: "1px solid #f5dfa0" }}>
                <div style={{ fontSize: 11, color: "#7a5c00", fontWeight: 700 }}>📊 Insight</div>
                <div style={{ fontSize: 11, color: "#7a5c00", marginTop: 4 }}>
                  Zudio at ₹2,250 PSPM is 2.5× our Y1 target of ₹900. However, Zudio operates 8,000 sqft vs our 16,668 sqft — their higher density model drives higher PSPM. 
                  SU targets ₹900 PSPM Y1 growing to ₹1,696 by Y9. Zudio's rent at ₹107/sqft is comparable to our ₹48/sqft MG + CAM effective of ₹110/sqft total — occupancy is competitive.
                </div>
              </div>
            </div>

            {/* RENT COMPARISON */}
            <div style={{ background: "#fff", borderRadius: 10, padding: "22px 24px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0" }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 16 }}>
                Rent & Occupancy Cost Comparison
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
                {[
                  { label: "SU Total Occupancy", value: "₹110/sqft/mo", sub: "(MG ₹48 + CAM ₹39 + Power ₹10 + others)", color: "#1a3a5c" },
                  { label: "Zudio Reported Rent", value: "₹107/sqft/mo", sub: "Comparable occupancy structure", color: "#c0392b" },
                  { label: "SU Occ % of NSV (Y1)", value: "13.1%", sub: "Declining to 9.2% by Y9", color: "#1a6b3c" },
                ].map((m, i) => (
                  <div key={i} style={{ background: "#f8fafc", borderRadius: 8, padding: "14px 16px" }}>
                    <div style={{ fontSize: 10, color: "#94a3b8", fontWeight: 600, marginBottom: 4 }}>{m.label}</div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: m.color, ...headerStyle }}>{m.value}</div>
                    <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 3 }}>{m.sub}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ─────────────── TAB 3: PROPERTY SCORECARD ─────────────── */}
        {tab === 3 && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1.2fr", gap: 20 }}>
            <div>
              <div style={{ background: "#fff", borderRadius: 10, padding: "22px 24px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0", marginBottom: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 20 }}>
                  <div style={{ textAlign: "center" }}>
                    <div style={{ fontSize: 48, fontWeight: 900, color: "#1a6b3c", lineHeight: 1, ...headerStyle }}>{DATA.propertyScore}</div>
                    <div style={{ fontSize: 10, color: "#94a3b8", fontWeight: 600 }}>/ 95 POINTS</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 18, fontWeight: 800, color: "#1a6b3c", ...headerStyle }}>{DATA.propertyGrade} Property</div>
                    <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>Scored across 9 parameters</div>
                    <div style={{ display: "flex", gap: 3, marginTop: 8 }}>
                      {[...Array(5)].map((_, i) => (
                        <div key={i} style={{ width: 12, height: 12, borderRadius: 2, background: i < 4 ? "#e8b84b" : "#e5e9f0" }} />
                      ))}
                    </div>
                  </div>
                </div>
                {DATA.scorecard.map((s, i) => (
                  <div key={i} style={{ marginBottom: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: "#4a5568" }}>{s.param}</span>
                      <span style={{ fontSize: 11, fontWeight: 700, color: (s.score / s.max) > 0.85 ? "#1a6b3c" : "#e8b84b" }}>{s.score}/{s.max}</span>
                    </div>
                    <div style={{ height: 6, background: "#e5e9f0", borderRadius: 3, overflow: "hidden" }}>
                      <div style={{
                        height: "100%",
                        width: `${(s.score / s.max) * 100}%`,
                        background: (s.score / s.max) > 0.85 ? "#1a6b3c" : "#e8b84b",
                        borderRadius: 3
                      }} />
                    </div>
                    <div style={{ fontSize: 9, color: "#94a3b8", marginTop: 2 }}>{s.note}</div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div style={{ background: "#fff", borderRadius: 10, padding: "22px 24px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0", marginBottom: 16 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 14 }}>
                  Property Highlights
                </div>
                {[
                  { icon: "📍", title: "Prime Mall Location", desc: "Pacific Mall, Ghaziabad — established high-footfall destination. Adjacent to Zudio and Max — ideal like-minded brand neighbourhood." },
                  { icon: "🏗", title: "Single-Floor Basement — 16,668 sqft", desc: "Optimal plate size for SU format. Basement with 65 ft façade ensures strong visibility and entrance experience." },
                  { icon: "🚗", title: "Adequate Parking", desc: "10 dedicated cars + road parking. Critical for family shopping missions in suburban Ghaziabad catchment." },
                  { icon: "📏", title: "110 ft Road Width", desc: "High road width enables easy ingress/egress, visibility from distance, and a strong exterior branding opportunity." },
                  { icon: "⭐", title: "First SU Store in Ghaziabad", desc: "Pioneer advantage — no cannibalisation. New catchment capture with full city upside for future network expansion." },
                  { icon: "📐", title: "15 ft Ceiling Height", desc: "Enables full SU VM expression — tall fixtures, ceiling lighting drama, suspended installations for brand storytelling." },
                ].map((h, i) => (
                  <div key={i} style={{ display: "flex", gap: 12, marginBottom: 14, paddingBottom: 14, borderBottom: i < 5 ? "1px solid #f0f0f0" : "none" }}>
                    <div style={{ fontSize: 20, flexShrink: 0 }}>{h.icon}</div>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 700, color: "#1a2236", marginBottom: 2 }}>{h.title}</div>
                      <div style={{ fontSize: 11, color: "#4a5568", lineHeight: 1.4 }}>{h.desc}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ─────────────── TAB 4: KEY ASSUMPTIONS ─────────────── */}
        {tab === 4 && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
            {[
              {
                title: "Revenue Assumptions",
                color: "#1a3a5c",
                items: [
                  { label: "Y1 Productivity (PSPM)", value: "₹900/sqft/mo", note: "Basis competition survey & city benchmarks" },
                  { label: "Growth — Y1→Y3", value: "10% p.a.", note: "Ramp-up years in new catchment" },
                  { label: "Growth — Y4→Y6", value: "8% p.a.", note: "Maturing store trajectory" },
                  { label: "Growth — Y7→Y9", value: "6% p.a.", note: "Steady-state growth" },
                  { label: "Tax / GST on Sales", value: "6.4%", note: "Applied on retail sales" },
                ]
              },
              {
                title: "Margin Assumptions",
                color: "#1a6b3c",
                items: [
                  { label: "Gross Margin", value: "48%", note: "Of Net Sales (post-tax)" },
                  { label: "Logistics (Fixed + Variable)", value: "2.3% → 1.96%", note: "Declining as scale builds" },
                  { label: "Staff Incentive", value: "0.9% of NSV", note: "Variable pay component" },
                  { label: "Marketing & VM", value: "1.9% of NSV", note: "Consistent across 9 years" },
                  { label: "Credit Card / Packing", value: "0.5% each", note: "Variable cost basis" },
                ]
              },
              {
                title: "Occupancy / Rent Assumptions",
                color: "#c0392b",
                items: [
                  { label: "Minimum Guarantee Rent", value: "₹48/sqft/mo", note: "On carpet area (Y1–Y3)" },
                  { label: "CAM Charges", value: "₹39/sqft/mo", note: "On chargeable area (21,075 sqft)" },
                  { label: "Power Cost", value: "₹10/sqft/mo → escalating", note: "Annual 5% escalation" },
                  { label: "Rent Escalation at Y4", value: "+15%", note: "MG moves to ₹55.2/sqft/mo" },
                  { label: "Rent Escalation at Y7", value: "+15%", note: "MG moves to ₹63.5/sqft/mo" },
                  { label: "Revenue Share", value: "Nil", note: "Pure MG model — no upside share to landlord" },
                ]
              },
              {
                title: "Capex & Working Capital",
                color: "#7a5c00",
                items: [
                  { label: "Total Capex (Nexon Scope)", value: "₹337.9L (₹2,027/sqft)", note: "Fixtures, MEP, IT, VM, branding" },
                  { label: "LL Scope Capex", value: "₹119.2L (₹715/sqft)", note: "AC high-side, DG, structural" },
                  { label: "Security Deposit", value: "6 months MG = ₹60.7L", note: "Refundable at exit" },
                  { label: "Renovation Capex Y4", value: "₹118.3L", note: "Mid-life store refresh" },
                  { label: "Renovation Capex Y7", value: "₹130.1L", note: "End-of-lease refresh" },
                  { label: "Inventory at Store", value: "₹216L", note: "Stable across 9 years" },
                  { label: "Discounting Rate", value: "14%", note: "For NPV and discounted payback" },
                ]
              },
            ].map((section, si) => (
              <div key={si} style={{ background: "#fff", borderRadius: 10, padding: "22px 24px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", border: "1px solid #e5e9f0" }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 16 }}>
                  {section.title}
                </div>
                {section.items.map((item, ii) => (
                  <div key={ii} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", paddingBottom: 10, marginBottom: 10, borderBottom: ii < section.items.length - 1 ? "1px solid #f0f0f0" : "none" }}>
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#1a2236" }}>{item.label}</div>
                      <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 1 }}>{item.note}</div>
                    </div>
                    <div style={{ fontSize: 12, fontWeight: 800, color: section.color, textAlign: "right", marginLeft: 10, flexShrink: 0, ...headerStyle }}>
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

      </div>

      {/* FOOTER */}
      <div style={{ textAlign: "center", padding: "16px 28px", borderTop: "1px solid #e5e9f0", fontSize: 10, color: "#94a3b8", letterSpacing: "0.06em" }}>
        STYLE UNION · NEW STORE APPROVAL · PACIFIC MALL GHAZIABAD · CONFIDENTIAL · FY27
      </div>
    </div>
  );
}
