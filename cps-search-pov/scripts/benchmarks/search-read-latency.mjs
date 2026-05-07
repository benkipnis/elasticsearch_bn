#!/usr/bin/env node
/**
 * Read/load: concurrent workers for sustained load; tune concurrency to approach ~350 reads/sec.
 * Reports p50/p95/p99 vs SLA (default 250ms). Warm-up excluded from measurement windows per run.
 */
import { MongoClient } from "mongodb";
import { config, getBool, getEnv } from "../../backend/src/env.mjs";
import {
  pipelineSearchByCustomer,
  pipelineSearchWithText,
  pipelineFilterDept,
  pipelinePurchaseDetail,
  saleDateRange,
} from "../../backend/src/scenarios.mjs";
import { summarizeLatencyMs, sleep } from "./lib/stats.mjs";

const OWNERS = ["062A80D001A62B4F0S", "0519640B6AE4579C0S", "000000000020"];

async function oneRead(coll, useRawFind, idxName) {
  const owner = OWNERS[Math.floor(Math.random() * OWNERS.length)];
  const range = saleDateRange();
  const roll = Math.random();

  if (useRawFind) {
    const t0 = performance.now();
    await coll
      .find({
        ownerCustomerAccountId: owner,
        saleDate: { $gte: range.gte, $lte: range.lte },
      })
      .sort({ saleDate: -1 })
      .limit(20)
      .toArray();
    return performance.now() - t0;
  }

  let pipeline;
  if (roll < 0.65) {
    pipeline = pipelineSearchByCustomer({ ownerCustomerAccountId: owner, range, limit: 20 });
  } else if (roll < 0.85) {
    pipeline = pipelineSearchWithText({
      ownerCustomerAccountId: owner,
      range,
      searchText: "vinyl",
      limit: 20,
    });
  } else if (roll < 0.93) {
    pipeline = pipelineFilterDept({
      ownerCustomerAccountId: owner,
      deptNumber: 10 + Math.floor(Math.random() * 30),
      range,
      limit: 20,
    });
  } else {
    pipeline = pipelinePurchaseDetail({
      ownerCustomerAccountId: owner,
      orderKey: `${1000 + Math.floor(Math.random() * 9000)};1706;2026-02-04;2999`,
    });
  }

  const t0 = performance.now();
  try {
    await coll.aggregate(pipeline, { allowDiskUse: true }).toArray();
  } catch (e) {
    if (
      e.message?.includes("$search") ||
      e.message?.includes("Search") ||
      e.codeName === "SearchNotFound"
    ) {
      console.error(
        "\n$search failed. Create Atlas Search index from backend/config/atlas-search-index.json",
        `\n(index name: ${idxName}) or set CPS_USE_RAW_FIND=1 for indexed find() only.\n`,
      );
      throw e;
    }
    throw e;
  }
  return performance.now() - t0;
}

async function main() {
  const c = config();
  if (!c.uri) throw new Error("Set MONGODB_URI");

  const useRawFind = c.useRawFind || getBool("CPS_USE_RAW_FIND", false);
  const durationSec = Number(getEnv("BENCHMARK_READ_DURATION_SEC", "60"));
  const targetRps = Number(getEnv("BENCHMARK_READ_TARGET_RPS", "350"));
  const concurrency = Number(getEnv("BENCHMARK_READ_CONCURRENCY", "80"));
  const warmup = Number(getEnv("BENCHMARK_WARMUP_OPS", "500"));
  const slaMs = Number(getEnv("BENCHMARK_SLA_MS", "250"));
  const runs = Number(getEnv("BENCHMARK_RUNS", "3"));

  const client = new MongoClient(c.uri);
  await client.connect();
  const col = client.db(c.db).collection(c.collection);

  const count = await col.estimatedDocumentCount();
  if (count === 0) {
    console.error("Collection empty. Run data generation with --insert first.");
    process.exit(1);
  }

  console.log(
    JSON.stringify(
      {
        message: "read latency / throughput benchmark",
        collectionEstimatedDocs: count,
        durationSecPerRun: durationSec,
        targetAchievedRpsGuidance: targetRps,
        concurrency,
        warmupOpsPerRun: warmup,
        slaMs,
        useRawFind,
        runs,
        hint: "Adjust BENCHMARK_READ_CONCURRENCY so achievedRps is near targetAchievedRpsGuidance.",
      },
      null,
      2,
    ),
  );

  for (let run = 1; run <= runs; run++) {
    for (let w = 0; w < warmup; w++) {
      await oneRead(col, useRawFind, c.searchIndex);
    }

    const latencies = [];
    let overSla = 0;
    const stopFlag = { v: false };

    const timer = sleep(durationSec * 1000).then(() => {
      stopFlag.v = true;
    });

    const workers = [];
    for (let i = 0; i < concurrency; i++) {
      workers.push(
        (async () => {
          while (!stopFlag.v) {
            const ms = await oneRead(col, useRawFind, c.searchIndex);
            latencies.push(ms);
            if (ms > slaMs) overSla++;
          }
        })(),
      );
    }

    await timer;
    stopFlag.v = true;
    await Promise.allSettled(workers);

    const achieved = latencies.length / durationSec;
    const summary = summarizeLatencyMs(latencies);
    const fracOver = latencies.length ? overSla / latencies.length : 0;

    console.log(
      `\n--- Run ${run}/${runs} ---\n${JSON.stringify(
        {
          completedReads: latencies.length,
          achievedRps: +achieved.toFixed(1),
          latencyMs: {
            ...summary,
            p50: +summary.p50.toFixed(3),
            p95: +summary.p95.toFixed(3),
            p99: +summary.p99.toFixed(3),
          },
          slaMs,
          readsOverSla: overSla,
          fractionOverSla: +fracOver.toFixed(4),
        },
        null,
        2,
      )}`,
    );
  }

  await client.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
