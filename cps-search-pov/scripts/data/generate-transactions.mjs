#!/usr/bin/env node
/**
 * Generates CPS-style BSON documents aligned with sample.json + CPS_BQ_SCHEMA.txt.
 * Usage: node scripts/data/generate-transactions.mjs [--count=10000] [--out=path.json]
 */
import { writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { MongoClient } from "mongodb";
import { config } from "../../backend/src/env.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

const SKU_SNIPPETS = [
  "Milwaukee M18 FUEL",
  "BEHR PREMIUM PLUS",
  "Telescoping Ladder",
  "vinyl plank flooring",
  "interior paint semi-gloss",
  "cordless drill combo",
  "extension ladder aluminum",
];

function parseArgs() {
  const a = process.argv.slice(2);
  let count = 10_000;
  let outPath = "";
  let insert = false;
  for (const x of a) {
    if (x.startsWith("--count=")) count = Math.max(1, parseInt(x.slice(8), 10) || 10_000);
    else if (x.startsWith("--out=")) outPath = x.slice(6);
    else if (x === "--insert") insert = true;
  }
  return { count, outPath, insert };
}

function rand(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomDigits(len) {
  let s = "";
  for (let i = 0; i < len; i++) s += Math.floor(Math.random() * 10);
  return s;
}

/** Deterministic-ish owners for query benchmarks */
const OWNERS = ["062A80D001A62B4F0S", "0519640B6AE4579C0S", "000000000020"];

function makeLineItems(n) {
  const items = [];
  for (let i = 0; i < n; i++) {
    const qty = 1 + Math.floor(Math.random() * 4);
    const unit = Math.round((5 + Math.random() * 120) * 100) / 100;
    const gross = Math.round(unit * qty * 100) / 100;
    const tax = Math.round(gross * 0.08 * 100) / 100;
    items.push({
      classNumber: Math.floor(Math.random() * 40),
      deptNumber: Math.floor(Math.random() * 50),
      omsId: String(400000 + Math.floor(Math.random() * 500000)),
      skuNumber: String(400000 + Math.floor(Math.random() * 500000)),
      skuDescription: `${rand(SKU_SNIPPETS)} — sku batch ${randomDigits(4)}`,
      quantity: qty,
      discountAmount: 0,
      grossSaleAmount: gross,
      invoiceNumber: `-${randomDigits(18)}`,
      lineItemTotal: gross + tax,
      lineNumber: i + 1,
      netTotalAmount: gross,
      subClassNumber: Math.floor(Math.random() * 50),
      taxAmount: tax,
      unitPrice: unit,
      paymentKey: `-${randomDigits(18)}`,
      receiptNumber: randomDigits(18),
      tenderXrefs: [`${randomDigits(18)}`],
    });
  }
  return items;
}

export function buildDocument(seq) {
  const owner = OWNERS[seq % OWNERS.length];
  const saleDate = randomSaleDate();
  const orderKey = `${randomDigits(4)};${1700 + (seq % 20)};${saleDate.toISOString().slice(0, 10)};${2999 + (seq % 10)}`;
  const lineItems = makeLineItems(1 + (seq % 4));
  const gross = lineItems.reduce((s, li) => s + li.grossSaleAmount, 0);
  const net = lineItems.reduce((s, li) => s + li.netTotalAmount, 0);
  const tax = lineItems.reduce((s, li) => s + li.taxAmount, 0);

  const adCreate = new Date(saleDate.getTime() - 3600_000);
  const adUpdate = new Date(saleDate.getTime() - 120_000);

  return {
    uuid: crypto.randomUUID(),
    actionType: seq % 7 === 0 ? "Return" : "Sale",
    adCreateTime: adCreate,
    adUpdateTime: adUpdate,
    orderUpdateTS: adUpdate,
    buyerId: owner,
    buyerName: `Buyer ${seq % 100}`,
    childTransactionIds: [`-${randomDigits(18)}`],
    tenderXrefs: [`${randomDigits(18)}`],
    receiptNumbers: [randomDigits(18)],
    paymentMethodCds: [`-${randomDigits(18)}`],
    invoiceNumbers: [`-${randomDigits(18)}`],
    creationType: "SaleActivity",
    customerAccountId: owner,
    discountAmount: 0,
    grossSaleAmount: Math.round(gross * 100) / 100,
    idMethod: 8,
    idValue: "",
    jobName: seq % 11 === 0 ? `FOR H2801-${272970 + (seq % 50)}` : `JOB-${100000 + (seq % 900000)}`,
    projectId: `PRJ-${seq % 5000}`,
    projectName: seq % 5 === 0 ? `Kitchen remodel vinyl ${seq % 100}` : `Project ${seq % 2000}`,
    lineItems,
    orderKey,
    orderNumber: orderKey,
    ownerCustomerAccountId: owner,
    ownerUserId: owner,
    posTransId: 100000 + seq,
    receiptAddDate: saleDate,
    registerNumber: String(1 + (seq % 12)),
    relatedTransactionKey: "",
    returnId: "",
    storeName: ["BROOMFIELD", "DENVER", "BOULDER", "LONGMONT"][seq % 4],
    storeNumber: String(1200 + (seq % 400)),
    saleDate,
    netTotalAmount: Math.round(net * 100) / 100,
    totalMerchantAmount: Math.round((net + tax) * 100) / 100,
    taxAmount: Math.round(tax * 100) / 100,
    textToConfirm: "N",
    transactionSourceCode: "100",
    transactionType: "POSSale",
    userId: owner,
    loadTestSequence: seq,
    loadTestOwnerCounter: seq % 100,
  };
}

function randomSaleDate() {
  const end = new Date();
  const start = new Date();
  start.setUTCMonth(start.getUTCMonth() - 25);
  const t = start.getTime() + Math.random() * (end.getTime() - start.getTime());
  return new Date(t);
}

async function main() {
  const { count, outPath, insert } = parseArgs();
  const docs = [];
  for (let i = 0; i < count; i++) docs.push(buildDocument(i));

  if (outPath) {
    const path = join(process.cwd(), outPath);
    writeFileSync(path, JSON.stringify(docs.slice(0, Math.min(50, docs.length)), null, 2));
    console.log(`Wrote sample slice (${Math.min(50, docs.length)} docs) to ${path}`);
  }

  if (insert) {
    const { uri } = config();
    if (!process.env.MONGODB_URI && !uri) {
      console.error("Set MONGODB_URI for --insert");
      process.exit(1);
    }
    const c = config();
    const client = new MongoClient(process.env.MONGODB_URI || uri);
    await client.connect();
    const col = client.db(c.db).collection(c.collection);
    const batch = 500;
    for (let i = 0; i < docs.length; i += batch) {
      const slice = docs.slice(i, i + batch);
      await col.insertMany(slice, { ordered: false });
      process.stdout.write(`\rInserted ${Math.min(i + batch, docs.length)}/${docs.length}`);
    }
    console.log("\nDone.");
    await client.close();
  } else if (!outPath) {
    console.log(JSON.stringify(docs[0], null, 2));
    console.error(`\nTip: use --count=N --out=sample-batch.json or --insert (requires MONGODB_URI)`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
