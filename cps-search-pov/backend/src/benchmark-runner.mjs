/**
 * Shared benchmark logic for CLI scripts and the demo API (SSE streaming).
 */
import { MongoClient } from "mongodb";
import { config, getBool } from "./env.mjs";
import {
  pipelineSearchByCustomer,
  pipelineSearchWithText,
  pipelineFilterDept,
  pipelinePurchaseDetail,
  saleDateRange,
} from "./scenarios.mjs";
import { summarizeLatencyMs, sleep } from "../../scripts/benchmarks/lib/stats.mjs";

const OWNERS = ["062A80D001A62B4F0S", "0519640B6AE4579C0S", "000000000020"];

export async function getCollectionAndIds() {
  const c = config();
  if (!c.uri) throw new Error("Set MONGODB_URI");
  const client = new MongoClient(c.uri);
  await client.connect();
  const col = client.db(c.db).collection(c.collection);
  const idDocs = await col.find({}, { projection: { _id: 1 } }).limit(50_000).toArray();
  return { client, col, idDocs, c };
}

export async function oneRead(coll, useRawFind, idxName) {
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
  await coll.aggregate(pipeline, { allowDiskUse: true }).toArray();
  return performance.now() - t0;
}

/**
 * Yields progress events; caller closes client when done.
 */
export async function* runUpdatesStream(opts) {
  const {
    durationSec,
    targetRps,
    bulkSize,
    onBatch,
  } = opts;

  const { client, col, idDocs } = await getCollectionAndIds();
  try {
    if (idDocs.length === 0) {
      yield { type: "error", message: "Collection empty. Load data first." };
      return;
    }

    const batchesPerSec = targetRps / bulkSize;
    const slotMs = 1000 / batchesPerSec;

    yield {
      type: "start",
      durationSec,
      targetRps,
      bulkSize,
      batchesPerSec,
      slotMs,
      idPool: idDocs.length,
    };

    const batchLatMs = [];
    let updates = 0;
    const wallStart = performance.now();
    const wallDeadline = wallStart + durationSec * 1000;
    let seq = 0;
    let lastTick = wallStart;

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
      const batchMs = performance.now() - b0;
      batchLatMs.push(batchMs);

      const wallMs = performance.now() - wallStart;
      const achievedRps = updates / (wallMs / 1000);
      const rolling = summarizeLatencyMs(batchLatMs.slice(-120));

      yield {
        type: "batch",
        updates,
        batchLatencyMs: batchMs,
        achievedRps,
        rollingBatchLatencyMs: rolling,
      };

      if (onBatch) onBatch({ updates, batchMs, achievedRps });

      const elapsed = performance.now() - b0;
      const nap = Math.max(0, slotMs - elapsed);
      if (nap > 0) await sleep(nap);

      const t = performance.now();
      if (t - lastTick >= 1000) {
        yield {
          type: "tick",
          tSec: (t - wallStart) / 1000,
          updates,
          achievedRps,
        };
        lastTick = t;
      }
    }

    const wallMs = performance.now() - wallStart;
    const achievedRps = updates / (wallMs / 1000);
    const lat = summarizeLatencyMs(batchLatMs);

    yield {
      type: "complete",
      updates,
      wallSec: wallMs / 1000,
      achievedRps,
      batchLatencyMs: lat,
    };
  } finally {
    await client.close();
  }
}

export async function* runReadsStream(opts) {
  const {
    durationSec,
    concurrency,
    warmup,
    slaMs,
    useRawFind: useRawFindOpt,
  } = opts;

  const c = config();
  const useRawFind = useRawFindOpt ?? c.useRawFind ?? getBool("CPS_USE_RAW_FIND", false);

  const client = new MongoClient(c.uri);
  await client.connect();
  const col = client.db(c.db).collection(c.collection);

  try {
    const count = await col.estimatedDocumentCount();
    if (count === 0) {
      yield { type: "error", message: "Collection empty. Load data first." };
      return;
    }

    yield {
      type: "start",
      durationSec,
      concurrency,
      warmup,
      slaMs,
      collectionEstimatedDocs: count,
      useRawFind,
    };

    for (let w = 0; w < warmup; w++) {
      try {
        await oneRead(col, useRawFind, c.searchIndex);
      } catch (e) {
        yield {
          type: "error",
          message: formatSearchError(e, c.searchIndex),
        };
        return;
      }
    }

    const latencies = [];
    let overSla = 0;
    const stopFlag = { v: false };
    let fatalError = null;

    const workers = [];
    for (let i = 0; i < concurrency; i++) {
      workers.push(
        (async () => {
          while (!stopFlag.v && !fatalError) {
            try {
              const ms = await oneRead(col, useRawFind, c.searchIndex);
              latencies.push(ms);
              if (ms > slaMs) overSla++;
            } catch (e) {
              fatalError = e;
              stopFlag.v = true;
            }
          }
        })(),
      );
    }

    const wallEnd = Date.now() + durationSec * 1000;
    const benchStart = Date.now();

    while (Date.now() < wallEnd && !fatalError) {
      await sleep(280);
      const n = latencies.length;
      const elapsedSec = (Date.now() - benchStart) / 1000;
      const slice = latencies.slice(-8000);
      const summary = summarizeLatencyMs(slice);
      yield {
        type: "progress",
        completedReads: n,
        achievedRps: elapsedSec > 0 ? n / elapsedSec : 0,
        rollingLatencyMs: summary,
        readsOverSla: overSla,
        fractionOverSla: n ? overSla / n : 0,
      };
    }

    stopFlag.v = true;
    await Promise.allSettled(workers);

    if (fatalError) {
      yield { type: "error", message: formatSearchError(fatalError, c.searchIndex) };
      return;
    }

    const achieved = latencies.length / durationSec;
    const summary = summarizeLatencyMs(latencies);
    const fracOver = latencies.length ? overSla / latencies.length : 0;

    yield {
      type: "complete",
      completedReads: latencies.length,
      achievedRps: achieved,
      latencyMs: summary,
      slaMs,
      readsOverSla: overSla,
      fractionOverSla: fracOver,
    };
  } finally {
    await client.close();
  }
}

function formatSearchError(e, indexName) {
  if (e.message?.includes("$search") || e.message?.includes("Search") || e.codeName === "SearchNotFound") {
    return `Atlas Search index missing or not ready (${indexName}). Import backend/config/atlas-search-index.json in Atlas or set CPS_USE_RAW_FIND=1.`;
  }
  return e.message || String(e);
}
