#!/usr/bin/env node
/**
 * Validates sustained update throughput (default target 400 ops/s).
 * Uses bulkWrite batches; prints batch timings and aggregate ops/s.
 */
import { MongoClient } from "mongodb";
import { config, getEnv } from "../../backend/src/env.mjs";
import { summarizeLatencyMs, sleep } from "./lib/stats.mjs";

async function main() {
  const c = config();
  if (!c.uri) throw new Error("Set MONGODB_URI");

  const durationSec = Number(getEnv("BENCHMARK_UPDATE_DURATION_SEC", "60"));
  const targetRps = Number(getEnv("BENCHMARK_UPDATE_TARGET_RPS", "400"));
  const bulkSize = Number(getEnv("BENCHMARK_UPDATE_BULK_SIZE", "50"));
  const runs = Number(getEnv("BENCHMARK_RUNS", "3"));

  const client = new MongoClient(c.uri);
  await client.connect();
  const col = client.db(c.db).collection(c.collection);

  const idDocs = await col.find({}, { projection: { _id: 1 } }).limit(50_000).toArray();
  if (idDocs.length === 0) {
    console.error("Collection empty. Run: npm run data:generate -- --insert --count=50000");
    process.exit(1);
  }

  const batchesPerSec = targetRps / bulkSize;
  const slotMs = 1000 / batchesPerSec;

  console.log(
    JSON.stringify(
      {
        message: "update throughput benchmark",
        durationSec,
        targetRps,
        bulkSize,
        batchesPerSec,
        slotMs,
        idPool: idDocs.length,
        runs,
      },
      null,
      2,
    ),
  );

  const runSummaries = [];

  for (let run = 1; run <= runs; run++) {
    const batchLatMs = [];
    let updates = 0;
    const wallStart = performance.now();
    const wallDeadline = wallStart + durationSec * 1000;
    let seq = 0;

    while (performance.now() < wallDeadline) {
      const b0 = performance.now();
      const ops = [];
      for (let i = 0; i < bulkSize; i++) {
        const pick = idDocs[Math.floor(Math.random() * idDocs.length)]._id;
        const now = new Date();
        ops.push({
          updateOne: {
            filter: { _id: pick },
            update: {
              $set: {
                orderUpdateTS: now,
                adUpdateTime: now,
                benchmarkSeq: seq++,
              },
            },
          },
        });
      }
      await col.bulkWrite(ops, { ordered: false });
      updates += bulkSize;
      batchLatMs.push(performance.now() - b0);

      const elapsed = performance.now() - b0;
      const nap = Math.max(0, slotMs - elapsed);
      if (nap > 0) await sleep(nap);
    }

    const wallMs = performance.now() - wallStart;
    const achievedRps = updates / (wallMs / 1000);
    const lat = summarizeLatencyMs(batchLatMs);
    runSummaries.push({ run, updates, wallSec: wallMs / 1000, achievedRps, batchLatencyMs: lat });

    console.log(
      `\n--- Run ${run}/${runs} ---\n${JSON.stringify(
        {
          updates,
          wallSec: +(wallMs / 1000).toFixed(2),
          achievedRps: +achievedRps.toFixed(1),
          batchLatencyMs: {
            ...lat,
            p50: +lat.p50.toFixed(3),
            p95: +lat.p95.toFixed(3),
            p99: +lat.p99.toFixed(3),
          },
        },
        null,
        2,
      )}`,
    );
  }

  const rpsVals = runSummaries.map((r) => r.achievedRps);
  console.log(
    `\nSummary achieved RPS: min=${Math.min(...rpsVals).toFixed(1)} max=${Math.max(...rpsVals).toFixed(1)}`,
  );

  await client.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
