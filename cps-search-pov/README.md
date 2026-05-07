# CPS Atlas Search POV

Demonstrates MongoDB Atlas Search + aggregation patterns aligned to `CPS_ES_DSL_OPT.txt` (Elasticsearch CPS workloads), with reproducible benchmarks for **update throughput** (~400 docs/s) and **read latency** at targeted concurrency (~350 reads/s vs a **250 ms** SLA).

## Prerequisites

- Node.js 18+
- MongoDB Atlas cluster with your database user **allowed** to create indexes and run `$search` (Atlas Search enabled on the cluster)

## Setup

```bash
cd cps-search-pov
npm install
cp .env.example .env
# Edit .env — set MONGODB_URI, CPS_DATABASE, CPS_COLLECTION, CPS_SEARCH_INDEX_NAME
```

### Atlas Search index

Create a Search index on `CPS_COLLECTION` using `backend/config/atlas-search-index.json` (adjust `database` / `collectionName` / `name` to match `.env`). Without this index, `$search` stages fail — use `CPS_USE_RAW_FIND=1` only for driver/index smoke tests (not ES parity).

### Load data + B-tree indexes

```bash
npm run data:generate -- --count=50000 --insert
npm run db:indexes
```

## Benchmarks (single commands)

| Command | Purpose |
|--------|---------|
| `npm run benchmark:updates` | Sustained updates (~400/s target); batch timings and achieved RPS |
| `npm run benchmark:reads` | Concurrent read workload; p50/p95/p99 vs `BENCHMARK_SLA_MS` (default 250) |

Tune `.env`:

- **Updates:** `BENCHMARK_UPDATE_TARGET_RPS`, `BENCHMARK_UPDATE_DURATION_SEC`, `BENCHMARK_UPDATE_BULK_SIZE`
- **Reads:** `BENCHMARK_READ_CONCURRENCY` (raise/lower until `achievedRps` ≈ `BENCHMARK_READ_TARGET_RPS`), `BENCHMARK_READ_DURATION_SEC`, `BENCHMARK_SLA_MS`

Run **multiple times** (default `BENCHMARK_RUNS=3`) for credible percentile ranges per `mdb-performance-benchmarking`.

## ES parity code paths

Scenario builders live in `backend/src/scenarios.mjs` (customer search w/ collapse-by-`uuid`, full-text, nested dept filter, purchase detail, buy-it-again style rollup, spend rollups).

## Tests

```bash
npm run test:connectivity
npm run test:e2e
```

## Web UI (benchmarks + scenario runner)

From `cps-search-pov/`:

```bash
npm install
cd frontend && npm install && cd ..
npm run dev
```

- Open **http://127.0.0.1:5173** — Vite proxies `/api` to the API on port **3333**.
- **Overview** — value narrative and architecture (first tab).
- **Throughput lab** — live Server-Sent Events charts for update and read benchmarks; expandable technical panels for request shape.
- **Search scenarios** — run aggregation pipelines and inspect JSON.

Production-style single port:

```bash
npm run start
```

Then open **http://127.0.0.1:3333** (API serves `frontend/dist`).
