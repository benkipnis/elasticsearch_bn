import { useState, useRef, useEffect, useCallback } from "react";

const tabs = [
  { id: "overview", label: "Overview" },
  { id: "throughput", label: "Throughput lab" },
  { id: "search", label: "Search scenarios" },
];

function Sparkline({ points, label, color, height = 72 }) {
  if (!points.length) return <div className="spark-empty">{label}: waiting…</div>;
  const vals = points.map((p) => p.v);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const pad = (max - min) * 0.05 || 1;
  const lo = min - pad;
  const hi = max + pad;
  const w = 320;
  const h = height;
  const path = points
    .map((p, i) => {
      const x = (i / Math.max(1, points.length - 1)) * w;
      const y = h - ((p.v - lo) / (hi - lo)) * h;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <div className="spark-wrap">
      <div className="spark-label">{label}</div>
      <svg viewBox={`0 0 ${w} ${h}`} className="spark-svg" preserveAspectRatio="none">
        <path d={path} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

function LogPane({ lines }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [lines]);
  return (
    <div className="log-pane" ref={ref}>
      {lines.map((l, i) => (
        <div key={i} className="log-line">
          {l}
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState("overview");

  /* Updates benchmark */
  const [uDur, setUDur] = useState(15);
  const [uTarget, setUTarget] = useState(400);
  const [uBulk, setUBulk] = useState(50);
  const [uRunning, setURunning] = useState(false);
  const [uPoints, setUPoints] = useState([]);
  const [uSummary, setUSummary] = useState(null);
  const [uLog, setULog] = useState([]);

  /* Reads benchmark */
  const [rDur, setRDur] = useState(15);
  const [rConc, setRConc] = useState(80);
  const [rWarm, setRWarm] = useState(100);
  const [rSla, setRSla] = useState(250);
  const [rRaw, setRRaw] = useState(false);
  const [rRunning, setRRunning] = useState(false);
  const [rPoints, setRPoints] = useState([]);
  const [rLatPoints, setRLatPoints] = useState([]);
  const [rSummary, setRSummary] = useState(null);
  const [rLog, setRLog] = useState([]);

  /* Search */
  const [scenario, setScenario] = useState("customer");
  const [owner, setOwner] = useState("062A80D001A62B4F0S");
  const [searchText, setSearchText] = useState("vinyl");
  const [jobName, setJobName] = useState("FOR H2801-272973");
  const [storeNumber, setStoreNumber] = useState("1234");
  const [deptNumber, setDeptNumber] = useState(23);
  const [orderKey, setOrderKey] = useState("H2801-272972");
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResult, setSearchResult] = useState(null);
  const [searchErr, setSearchErr] = useState(null);

  const appendLog = useCallback((setter, line) => {
    setter((prev) => [...prev.slice(-200), `[${new Date().toISOString().slice(11, 23)}] ${line}`]);
  }, []);

  /* EventSource: updates */
  useEffect(() => {
    if (!uRunning) return undefined;
    const q = new URLSearchParams({
      durationSec: String(uDur),
      targetRps: String(uTarget),
      bulkSize: String(uBulk),
    });
    const url = `/api/stream/updates?${q}`;
    const es = new EventSource(url);
    setULog([]);
    setUPoints([]);
    setUSummary(null);

    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === "batch" && typeof data.achievedRps === "number") {
          setUPoints((p) => [...p.slice(-79), { t: Date.now(), v: data.achievedRps }]);
          appendLog(setULog, `batch ${data.updates} total · achieved ${data.achievedRps?.toFixed?.(1)} ops/s`);
        }
        if (data.type === "tick") {
          appendLog(setULog, `tick t=${data.tSec?.toFixed?.(1)}s · ${data.updates} updates`);
        }
        if (data.type === "complete") {
          setUSummary(data);
          appendLog(setULog, `complete · achieved ${data.achievedRps?.toFixed?.(1)} ops/s (wall ${data.wallSec?.toFixed?.(2)}s)`);
          setURunning(false);
          es.close();
        }
        if (data.type === "error") {
          appendLog(setULog, `ERROR: ${data.message}`);
          setURunning(false);
          es.close();
        }
      } catch (_) {}
    };
    es.onerror = () => {
      appendLog(setULog, "stream error / closed");
      setURunning(false);
      es.close();
    };
    return () => es.close();
  }, [uRunning, uDur, uTarget, uBulk, appendLog]);

  /* EventSource: reads */
  useEffect(() => {
    if (!rRunning) return undefined;
    const q = new URLSearchParams({
      durationSec: String(rDur),
      concurrency: String(rConc),
      warmup: String(rWarm),
      slaMs: String(rSla),
    });
    if (rRaw) q.set("useRawFind", "1");
    const url = `/api/stream/reads?${q}`;
    const es = new EventSource(url);
    setRLog([]);
    setRPoints([]);
    setRLatPoints([]);
    setRSummary(null);

    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === "progress") {
          setRPoints((p) => [...p.slice(-79), { t: Date.now(), v: data.achievedRps }]);
          const p99 = data.rollingLatencyMs?.p99 ?? 0;
          setRLatPoints((p) => [...p.slice(-79), { t: Date.now(), v: p99 }]);
          appendLog(
            setRLog,
            `reads=${data.completedReads} · ${data.achievedRps?.toFixed?.(1)} r/s · p99=${p99?.toFixed?.(2)}ms · SLA>${data.fractionOverSla?.toFixed?.(4)}`,
          );
        }
        if (data.type === "complete") {
          setRSummary(data);
          appendLog(setRLog, `complete · ${data.completedReads} reads · p99=${data.latencyMs?.p99?.toFixed?.(3)}ms`);
          setRRunning(false);
          es.close();
        }
        if (data.type === "error") {
          appendLog(setRLog, `ERROR: ${data.message}`);
          setRRunning(false);
          es.close();
        }
      } catch (_) {}
    };
    es.onerror = () => {
      appendLog(setRLog, "stream error / closed");
      setRRunning(false);
      es.close();
    };
    return () => es.close();
  }, [rRunning, rDur, rConc, rWarm, rSla, rRaw, appendLog]);

  async function runSearch() {
    setSearchLoading(true);
    setSearchErr(null);
    setSearchResult(null);
    try {
      const body = {
        scenario,
        owner,
        searchText,
        jobName,
        storeNumber,
        deptNumber,
        orderKey,
      };
      const res = await fetch("/api/search/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || res.statusText);
      setSearchResult(json);
    } catch (e) {
      setSearchErr(e.message || String(e));
    } finally {
      setSearchLoading(false);
    }
  }

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <span className="brand-mark" aria-hidden />
          <div>
            <div className="brand-title">CPS Atlas Search POV</div>
            <div className="brand-sub">Elasticsearch-style workloads on Atlas Search + aggregations</div>
          </div>
        </div>
      </header>

      <nav className="tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? "tab active" : "tab"}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <main className="main">
        {tab === "overview" && (
          <section className="panel prose">
            <h2>What this proves</h2>
            <p>
              Customer purchase history can be queried with <strong>Atlas Search</strong> for the same filter + full-text
              patterns you use in Elasticsearch (customer scope, date window, nested SKU text, job/store/dept filters),
              with <strong>aggregation pipelines</strong> for rollups.
            </p>
            <h3>Architecture</h3>
            <ul>
              <li>
                <strong>Atlas Search index</strong> on transactional documents (<code>uuid</code>, text fields, embedded{" "}
                <code>lineItems</code>).
              </li>
              <li>
                <strong>Compound B-tree indexes</strong> for equality/range filters aligned to access paths.
              </li>
              <li>
                <strong>Benchmarks</strong> validate sustained updates (~400/s target) and mixed read latency vs a 250ms SLA at
                ~350 reads/s (cluster sizing dependent).
              </li>
            </ul>
            <p className="hint">
              From the <code>cps-search-pov</code> folder run <code>npm run dev</code> (API + Vite), configure{" "}
              <code>.env</code>, load data, then use the <strong>Throughput lab</strong> tab for live charts.
            </p>
          </section>
        )}

        {tab === "throughput" && (
          <section className="grid-two">
            <article className="card">
              <h2>Updates (bulkWrite)</h2>
              <p className="lede">Live achieved throughput vs target pacing.</p>
              <div className="controls">
                <label>
                  Duration (s)
                  <input type="number" min={1} max={600} value={uDur} onChange={(e) => setUDur(Number(e.target.value))} />
                </label>
                <label>
                  Target ops/s
                  <input type="number" min={1} value={uTarget} onChange={(e) => setUTarget(Number(e.target.value))} />
                </label>
                <label>
                  Bulk size
                  <input type="number" min={1} max={500} value={uBulk} onChange={(e) => setUBulk(Number(e.target.value))} />
                </label>
              </div>
              <div className="actions">
                <button type="button" className="btn primary" disabled={uRunning} onClick={() => setURunning(true)}>
                  {uRunning ? "Running…" : "Start update benchmark"}
                </button>
              </div>
              <Sparkline points={uPoints} label="Achieved writes/sec" color="var(--mdb-green)" />
              {uSummary && (
                <div className="metrics">
                  <div>
                    <span className="m-label">Achieved</span>
                    <span className="m-val">{uSummary.achievedRps?.toFixed?.(1)} ops/s</span>
                  </div>
                  <div>
                    <span className="m-label">Updates</span>
                    <span className="m-val">{uSummary.updates}</span>
                  </div>
                  <div>
                    <span className="m-label">Batch p99</span>
                    <span className="m-val">{uSummary.batchLatencyMs?.p99?.toFixed?.(2)} ms</span>
                  </div>
                </div>
              )}
              <details className="tech">
                <summary>Technical details</summary>
                <pre className="code">
                  {`GET /api/stream/updates?durationSec=${uDur}&targetRps=${uTarget}&bulkSize=${uBulk}

bulkWrite: update orderUpdateTS, adUpdateTime, benchmarkSeq on random _id sample.`}
                </pre>
              </details>
              <LogPane lines={uLog} />
            </article>

            <article className="card">
              <h2>Reads ($search mix)</h2>
              <p className="lede">Concurrent sessions · rolling latency vs SLA.</p>
              <div className="controls">
                <label>
                  Duration (s)
                  <input type="number" min={1} max={600} value={rDur} onChange={(e) => setRDur(Number(e.target.value))} />
                </label>
                <label>
                  Concurrency
                  <input type="number" min={1} max={500} value={rConc} onChange={(e) => setRConc(Number(e.target.value))} />
                </label>
                <label>
                  Warm-up ops
                  <input type="number" min={0} max={5000} value={rWarm} onChange={(e) => setRWarm(Number(e.target.value))} />
                </label>
                <label>
                  SLA (ms)
                  <input type="number" min={1} value={rSla} onChange={(e) => setRSla(Number(e.target.value))} />
                </label>
                <label className="check">
                  <input type="checkbox" checked={rRaw} onChange={(e) => setRRaw(e.target.checked)} />
                  Raw find (no Search index)
                </label>
              </div>
              <div className="actions">
                <button type="button" className="btn primary" disabled={rRunning} onClick={() => setRRunning(true)}>
                  {rRunning ? "Running…" : "Start read benchmark"}
                </button>
              </div>
              <Sparkline points={rPoints} label="Achieved reads/sec" color="#5cdb95" />
              <Sparkline points={rLatPoints} label="Rolling p99 latency (ms)" color="#ffb86c" />
              {rSummary && (
                <div className="metrics">
                  <div>
                    <span className="m-label">Achieved</span>
                    <span className="m-val">{rSummary.achievedRps?.toFixed?.(1)} reads/s</span>
                  </div>
                  <div>
                    <span className="m-label">p99</span>
                    <span className="m-val">{rSummary.latencyMs?.p99?.toFixed?.(2)} ms</span>
                  </div>
                  <div>
                    <span className="m-label">Over SLA</span>
                    <span className="m-val">{(rSummary.fractionOverSla * 100)?.toFixed?.(2)}%</span>
                  </div>
                </div>
              )}
              <details className="tech">
                <summary>Technical details</summary>
                <pre className="code">
                  {`GET /api/stream/reads?durationSec=${rDur}&concurrency=${rConc}&warmup=${rWarm}&slaMs=${rSla}${rRaw ? "&useRawFind=1" : ""}

Workload mix: customer filter / full-text / dept nested / purchase detail.`}
                </pre>
              </details>
              <LogPane lines={rLog} />
            </article>
          </section>
        )}

        {tab === "search" && (
          <section className="panel search-panel">
            <h2>Scenario runner</h2>
            <p className="lede">Execute aggregation pipelines mapped from Elasticsearch CPS DSL.</p>
            <div className="controls grid-controls">
              <label>
                Scenario
                <select value={scenario} onChange={(e) => setScenario(e.target.value)}>
                  <option value="customer">searchByCustomer — filters only</option>
                  <option value="text">searchByCustomer — full-text</option>
                  <option value="job">filter jobName</option>
                  <option value="store">filter storeNumber</option>
                  <option value="dept">nested deptNumber</option>
                  <option value="detail">getPurchaseDetail</option>
                </select>
              </label>
              <label>
                ownerCustomerAccountId
                <input value={owner} onChange={(e) => setOwner(e.target.value)} />
              </label>
              {scenario === "text" && (
                <label>
                  searchText
                  <input value={searchText} onChange={(e) => setSearchText(e.target.value)} />
                </label>
              )}
              {scenario === "job" && (
                <label>
                  jobName
                  <input value={jobName} onChange={(e) => setJobName(e.target.value)} />
                </label>
              )}
              {scenario === "store" && (
                <label>
                  storeNumber
                  <input value={storeNumber} onChange={(e) => setStoreNumber(e.target.value)} />
                </label>
              )}
              {scenario === "dept" && (
                <label>
                  deptNumber
                  <input
                    type="number"
                    value={deptNumber}
                    onChange={(e) => setDeptNumber(Number(e.target.value))}
                  />
                </label>
              )}
              {scenario === "detail" && (
                <label>
                  orderKey
                  <input value={orderKey} onChange={(e) => setOrderKey(e.target.value)} />
                </label>
              )}
            </div>
            <div className="actions">
              <button type="button" className="btn primary" disabled={searchLoading} onClick={runSearch}>
                {searchLoading ? "Running…" : "Run pipeline"}
              </button>
            </div>
            {searchErr && <div className="error-banner">{searchErr}</div>}
            {searchResult && (
              <>
                <div className="metrics">
                  <div>
                    <span className="m-label">Rows</span>
                    <span className="m-val">{searchResult.rowCount}</span>
                  </div>
                  <div>
                    <span className="m-label">Search index</span>
                    <span className="m-val mono">{searchResult.atlasSearchIndex}</span>
                  </div>
                </div>
                <details className="tech">
                  <summary>Aggregation pipeline (JSON)</summary>
                  <pre className="code scroll">{JSON.stringify(searchResult.pipeline, null, 2)}</pre>
                </details>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>_id</th>
                        <th>uuid</th>
                        <th>saleDate</th>
                        <th>storeName</th>
                      </tr>
                    </thead>
                    <tbody>
                      {searchResult.sample?.map((row) => (
                        <tr key={String(row._id)}>
                          <td className="mono">{String(row._id)}</td>
                          <td className="mono">{row.uuid ?? "—"}</td>
                          <td>{row.saleDate ? new Date(row.saleDate).toISOString().slice(0, 10) : "—"}</td>
                          <td>{row.storeName ?? "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        )}
      </main>

      <footer className="footer">
        <span>MongoDB Atlas Search · CPS parity POV</span>
      </footer>
    </div>
  );
}
