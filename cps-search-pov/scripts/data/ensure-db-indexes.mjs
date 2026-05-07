#!/usr/bin/env node
/**
 * Compound / multikey indexes for CPS filters + aggregation paths (complements Atlas Search index).
 */
import { config } from "../../backend/src/env.mjs";
import { MongoClient } from "mongodb";

async function main() {
  const c = config();
  if (!c.uri) throw new Error("Set MONGODB_URI");

  const client = new MongoClient(c.uri);
  await client.connect();
  const col = client.db(c.db).collection(c.collection);

  const specs = [
    {
      keys: { ownerCustomerAccountId: 1, saleDate: -1 },
      opts: { name: "owner_saleDate_desc" },
    },
    {
      keys: { ownerCustomerAccountId: 1, uuid: 1, orderUpdateTS: -1 },
      opts: { name: "owner_uuid_orderUpdate" },
    },
    {
      keys: { ownerCustomerAccountId: 1, orderKey: 1 },
      opts: { name: "owner_orderKey" },
    },
    {
      keys: { ownerCustomerAccountId: 1, jobName: 1, saleDate: -1 },
      opts: { name: "owner_job_saleDate" },
    },
    {
      keys: { ownerCustomerAccountId: 1, storeNumber: 1, saleDate: -1 },
      opts: { name: "owner_store_saleDate" },
    },
    {
      keys: { ownerCustomerAccountId: 1, grossSaleAmount: 1, saleDate: -1 },
      opts: { name: "owner_gross_saleDate" },
    },
    {
      keys: { ownerCustomerAccountId: 1, actionType: 1, saleDate: -1 },
      opts: { name: "owner_action_saleDate" },
    },
    {
      keys: { "lineItems.deptNumber": 1, ownerCustomerAccountId: 1 },
      opts: { name: "lineItems_dept_owner" },
    },
    {
      keys: { "lineItems.skuNumber": 1 },
      opts: { name: "lineItems_skuNumber" },
    },
  ];

  for (const { keys, opts } of specs) {
    await col.createIndex(keys, opts);
    console.log("Created index:", opts.name);
  }

  await client.close();
  console.log("Done.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
