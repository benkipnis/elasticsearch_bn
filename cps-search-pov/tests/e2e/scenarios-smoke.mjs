#!/usr/bin/env node
/**
 * Minimal smoke: indexed find + one aggregation path (raw or $search).
 */
import { MongoClient } from "mongodb";
import { config, getBool } from "../../backend/src/env.mjs";
import {
  pipelineSearchByCustomer,
  saleDateRange,
} from "../../backend/src/scenarios.mjs";

async function main() {
  const c = config();
  if (!c.uri) throw new Error("Set MONGODB_URI");

  const useRawFind = c.useRawFind || getBool("CPS_USE_RAW_FIND", false);
  const client = new MongoClient(c.uri);
  await client.connect();
  const col = client.db(c.db).collection(c.collection);

  const owner = "062A80D001A62B4F0S";
  const range = saleDateRange();

  const n = await col.countDocuments({
    ownerCustomerAccountId: owner,
    saleDate: { $gte: range.gte, $lte: range.lte },
  });
  console.log("Indexed filter count:", n);

  if (useRawFind) {
    const rows = await col
      .find({ ownerCustomerAccountId: owner, saleDate: { $gte: range.gte, $lte: range.lte } })
      .sort({ saleDate: -1 })
      .limit(5)
      .toArray();
    console.log("raw find rows:", rows.length);
  } else {
    const pipe = pipelineSearchByCustomer({ ownerCustomerAccountId: owner, range, limit: 5 });
    const rows = await col.aggregate(pipe).toArray();
    console.log("$search pipeline rows:", rows.length);
  }

  await client.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
