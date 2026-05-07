#!/usr/bin/env node
/**
 * Demo API + static UI. Loads `.env` from repo root via `config()` / `getEnv`.
 */
import express from "express";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";
import { getCollection } from "./db.mjs";
import { getEnv, getBool } from "./env.mjs";
import { runUpdatesStream, runReadsStream } from "./benchmark-runner.mjs";
import {
  pipelineSearchByCustomer,
  pipelineSearchWithText,
  pipelineFilterJob,
  pipelineFilterStore,
  pipelineFilterDept,
  pipelinePurchaseDetail,
  saleDateRange,
} from "./scenarios.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const staticDir = path.join(rootDir, "frontend", "dist");

const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: "1mb" }));

function sseSend(res, evt) {
  res.write(`data: ${JSON.stringify(evt)}\n\n`);
}

function parseNum(q, key, fallback) {
  const v = q[key];
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function streamGenerator(res, generatorFactory) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  if (typeof res.flushHeaders === "function") res.flushHeaders();

  (async () => {
    try {
      for await (const evt of generatorFactory()) {
        sseSend(res, evt);
      }
    } catch (e) {
      sseSend(res, { type: "error", message: e.message || String(e) });
    } finally {
      res.end();
    }
  })();
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "cps-search-pov" });
});

/** SSE — EventSource-friendly GET stream for update throughput */
app.get("/api/stream/updates", (req, res) => {
  const durationSec = Math.min(600, Math.max(1, parseNum(req.query, "durationSec", 15)));
  const targetRps = Math.min(5000, Math.max(1, parseNum(req.query, "targetRps", 400)));
  const bulkSize = Math.min(500, Math.max(1, parseNum(req.query, "bulkSize", 50)));

  streamGenerator(res, () =>
    runUpdatesStream({
      durationSec,
      targetRps,
      bulkSize,
    }),
  );
});

/** SSE — read / latency load */
app.get("/api/stream/reads", (req, res) => {
  const durationSec = Math.min(600, Math.max(1, parseNum(req.query, "durationSec", 15)));
  const concurrency = Math.min(500, Math.max(1, parseNum(req.query, "concurrency", 80)));
  const warmup = Math.min(5000, Math.max(0, parseNum(req.query, "warmup", 100)));
  const slaMs = Math.min(5000, Math.max(1, parseNum(req.query, "slaMs", 250)));
  const useRawFind = ["1", "true", "yes"].includes(String(req.query.useRawFind || "").toLowerCase());

  streamGenerator(res, () =>
    runReadsStream({
      durationSec,
      concurrency,
      warmup,
      slaMs,
      useRawFind: useRawFind || undefined,
    }),
  );
});

app.post("/api/search/run", async (req, res) => {
  try {
    const {
      scenario = "customer",
      owner = "062A80D001A62B4F0S",
      searchText = "vinyl",
      jobName = "FOR H2801-272973",
      storeNumber = "1234",
      deptNumber = 23,
      orderKey = "H2801-272972",
    } = req.body || {};

    const range = saleDateRange();
    let pipeline;

    switch (scenario) {
      case "customer":
        pipeline = pipelineSearchByCustomer({
          ownerCustomerAccountId: owner,
          range,
          limit: 20,
        });
        break;
      case "text":
        pipeline = pipelineSearchWithText({
          ownerCustomerAccountId: owner,
          range,
          searchText,
          limit: 20,
        });
        break;
      case "job":
        pipeline = pipelineFilterJob({
          ownerCustomerAccountId: owner,
          jobName,
          range,
          limit: 20,
        });
        break;
      case "store":
        pipeline = pipelineFilterStore({
          ownerCustomerAccountId: owner,
          storeNumber,
          range,
          limit: 20,
        });
        break;
      case "dept":
        pipeline = pipelineFilterDept({
          ownerCustomerAccountId: owner,
          deptNumber,
          range,
          limit: 20,
        });
        break;
      case "detail":
        pipeline = pipelinePurchaseDetail({
          ownerCustomerAccountId: owner,
          orderKey,
        });
        break;
      default:
        return res.status(400).json({ error: "unknown scenario" });
    }

    const col = await getCollection();
    const rows = await col.aggregate(pipeline, { allowDiskUse: true }).toArray();

    res.json({
      scenario,
      atlasSearchIndex: getEnv("CPS_SEARCH_INDEX_NAME", "cps_default_search"),
      pipeline,
      rowCount: rows.length,
      sample: rows.slice(0, 25),
    });
  } catch (e) {
    res.status(500).json({
      error: e.message || String(e),
      hint:
        "Ensure Atlas Search index exists, or run smoke tests with CPS_USE_RAW_FIND=1 for filter-only paths.",
    });
  }
});

app.use(express.static(staticDir));

app.get("*", (_req, res) => {
  res.sendFile(path.join(staticDir, "index.html"));
});

const port = Number(getEnv("PORT", "3333"));

app.listen(port, () => {
  console.log(`CPS Search POV API + UI → http://127.0.0.1:${port}`);
  console.log(`Dev tip: run Vite on :5173 with proxy to this port, or build frontend into frontend/dist`);
});
