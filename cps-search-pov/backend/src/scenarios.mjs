/**
 * Atlas Search / aggregation pipelines aligned to CPS_ES_DSL_OPT.txt scenarios.
 * Requires Atlas Search index (see backend/config/atlas-search-index.json) unless useRawFind.
 */

import { config } from "./env.mjs";

/** Rolling window like ES `now-25M/M` … `now/M` (calendar month boundaries optional; here: last 25 months from ref). */
export function saleDateRange(refDate = new Date(), monthsBack = 25) {
  const end = new Date(refDate);
  end.setUTCMinutes(59, 59, 999);
  const start = new Date(refDate);
  start.setUTCMonth(start.getUTCMonth() - monthsBack);
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  return { gte: start, lte: end };
}

function searchIndexName() {
  return config().searchIndex;
}

/** Collapse on uuid: one doc per uuid, newest saleDate / orderUpdateTS first (ES collapse analog). */
export function collapseStages(limit = 20, skip = 0) {
  return [
    { $sort: { saleDate: -1, orderUpdateTS: -1 } },
    {
      $group: {
        _id: "$uuid",
        doc: { $first: "$$ROOT" },
      },
    },
    { $replaceRoot: { newRoot: "$doc" } },
    { $sort: { saleDate: -1 } },
    ...(skip > 0 ? [{ $skip: skip }] : []),
    { $limit: limit },
  ];
}

/** 1.1 Basic search — filters only */
export function pipelineSearchByCustomer({
  ownerCustomerAccountId,
  range = saleDateRange(),
  limit = 20,
  skip = 0,
}) {
  const idx = searchIndexName();
  return [
    {
      $search: {
        index: idx,
        compound: {
          filter: [
            { equals: { path: "ownerCustomerAccountId", value: ownerCustomerAccountId } },
            {
              range: {
                path: "saleDate",
                gte: range.gte,
                lte: range.lte,
              },
            },
          ],
        },
      },
    },
    ...collapseStages(limit, skip),
  ];
}

/** 1.2 Full-text style search (multi_match analog) */
export function pipelineSearchWithText({
  ownerCustomerAccountId,
  range = saleDateRange(),
  searchText,
  limit = 20,
  skip = 0,
}) {
  const idx = searchIndexName();
  const q = String(searchText ?? "").trim();
  const should = [
    { text: { path: "orderNumber", query: q } },
    { text: { path: "jobName", query: q } },
    { text: { path: "projectName", query: q } },
    {
      embeddedDocument: {
        path: "lineItems",
        operator: {
          compound: {
            must: [{ text: { path: "lineItems.skuDescription", query: q } }],
          },
        },
      },
    },
  ];

  return [
    {
      $search: {
        index: idx,
        compound: {
          filter: [
            { equals: { path: "ownerCustomerAccountId", value: ownerCustomerAccountId } },
            {
              range: {
                path: "saleDate",
                gte: range.gte,
                lte: range.lte,
              },
            },
          ],
          should,
          minimumShouldMatch: q ? 1 : 0,
        },
      },
    },
    ...collapseStages(limit, skip),
  ];
}

/** 1.3 Filter by jobName */
export function pipelineFilterJob({
  ownerCustomerAccountId,
  jobName,
  range = saleDateRange(),
  limit = 20,
  skip = 0,
}) {
  const idx = searchIndexName();
  return [
    {
      $search: {
        index: idx,
        compound: {
          filter: [
            { equals: { path: "ownerCustomerAccountId", value: ownerCustomerAccountId } },
            {
              range: {
                path: "saleDate",
                gte: range.gte,
                lte: range.lte,
              },
            },
            { equals: { path: "jobName", value: jobName } },
          ],
        },
      },
    },
    ...collapseStages(limit, skip),
  ];
}

/** 1.4 Filter by storeNumber */
export function pipelineFilterStore({
  ownerCustomerAccountId,
  storeNumber,
  range = saleDateRange(),
  limit = 20,
  skip = 0,
}) {
  const idx = searchIndexName();
  return [
    {
      $search: {
        index: idx,
        compound: {
          filter: [
            { equals: { path: "ownerCustomerAccountId", value: ownerCustomerAccountId } },
            {
              range: {
                path: "saleDate",
                gte: range.gte,
                lte: range.lte,
              },
            },
            { equals: { path: "storeNumber", value: String(storeNumber) } },
          ],
        },
      },
    },
    ...collapseStages(limit, skip),
  ];
}

/** 1.5 deptNumber on nested lineItems */
export function pipelineFilterDept({
  ownerCustomerAccountId,
  deptNumber,
  range = saleDateRange(),
  limit = 20,
  skip = 0,
}) {
  const idx = searchIndexName();
  const d = typeof deptNumber === "number" ? deptNumber : Number(deptNumber);
  return [
    {
      $search: {
        index: idx,
        compound: {
          filter: [
            { equals: { path: "ownerCustomerAccountId", value: ownerCustomerAccountId } },
            {
              range: {
                path: "saleDate",
                gte: range.gte,
                lte: range.lte,
              },
            },
            {
              embeddedDocument: {
                path: "lineItems",
                operator: {
                  compound: {
                    must: [{ equals: { path: "lineItems.deptNumber", value: d } }],
                  },
                },
              },
            },
          ],
        },
      },
    },
    ...collapseStages(limit, skip),
  ];
}

/** 1.6 grossSaleAmount range */
export function pipelineFilterGrossRange({
  ownerCustomerAccountId,
  range = saleDateRange(),
  grossMin,
  grossExact,
  grossMax,
  limit = 20,
  skip = 0,
}) {
  const idx = searchIndexName();
  const filters = [
    { equals: { path: "ownerCustomerAccountId", value: ownerCustomerAccountId } },
    {
      range: {
        path: "saleDate",
        gte: range.gte,
        lte: range.lte,
      },
    },
  ];

  if (grossExact !== undefined && grossExact !== null) {
    filters.push({
      equals: { path: "grossSaleAmount", value: Number(grossExact) },
    });
  } else {
    const rangeSpec = { path: "grossSaleAmount" };
    if (grossMin != null) rangeSpec.gte = Number(grossMin);
    if (grossMax != null) rangeSpec.lte = Number(grossMax);
    filters.push({ range: rangeSpec });
  }

  return [
    {
      $search: {
        index: idx,
        compound: { filter: filters },
      },
    },
    ...collapseStages(limit, skip),
  ];
}

/** 2.1–2.2 Purchase detail by orderKey (latest uuid version) */
export function pipelinePurchaseDetail({ ownerCustomerAccountId, orderKey }) {
  const idx = searchIndexName();
  return [
    {
      $search: {
        index: idx,
        compound: {
          filter: [
            { equals: { path: "ownerCustomerAccountId", value: ownerCustomerAccountId } },
            { equals: { path: "orderKey", value: String(orderKey) } },
          ],
        },
      },
    },
    { $sort: { orderUpdateTS: -1 } },
    { $limit: 1 },
  ];
}

/** 3.1 Buy it again — group line items by skuNumber, order by latest sale (simplified vs ES nested agg). */
export function pipelineBuyItAgainByRecency({
  ownerCustomerAccountId,
  saleStart,
  saleEnd,
  limitGroups = 100,
}) {
  return [
    {
      $match: {
        ownerCustomerAccountId,
        actionType: "Sale",
        saleDate: { $gte: saleStart, $lte: saleEnd },
      },
    },
    { $unwind: "$lineItems" },
    {
      $sort: { saleDate: -1 },
    },
    {
      $group: {
        _id: "$lineItems.skuNumber",
        mostRecent: { $first: "$saleDate" },
        sample: { $first: "$lineItems" },
      },
    },
    { $sort: { mostRecent: -1 } },
    { $limit: limitGroups },
  ];
}

/** 4.1 Business spend — sum grossSaleAmount by jobName */
export function pipelineSpendByJob({
  ownerCustomerAccountId,
  range = saleDateRange(),
  jobName,
  limit = 10,
}) {
  const match = {
    ownerCustomerAccountId,
    saleDate: { $gte: range.gte, $lte: range.lte },
  };
  if (jobName) match.jobName = jobName;

  return [
    { $match: match },
    {
      $group: {
        _id: "$jobName",
        TotalTransactionAmount: { $sum: "$grossSaleAmount" },
      },
    },
    { $sort: { TotalTransactionAmount: -1 } },
    { $limit: limit },
  ];
}

/** 4.2 Spend grouped by storeName */
export function pipelineSpendByStore({
  ownerCustomerAccountId,
  range = saleDateRange(),
  limit = 10,
}) {
  return [
    {
      $match: {
        ownerCustomerAccountId,
        saleDate: { $gte: range.gte, $lte: range.lte },
      },
    },
    {
      $group: {
        _id: "$storeName",
        TotalTransactionAmount: { $sum: "$grossSaleAmount" },
      },
    },
    { $sort: { TotalTransactionAmount: -1 } },
    { $limit: limit },
  ];
}

/** 4.3 Nested dept rollup */
export function pipelineSpendByDept({
  ownerCustomerAccountId,
  range = saleDateRange(),
  limit = 10,
}) {
  return [
    {
      $match: {
        ownerCustomerAccountId,
        saleDate: { $gte: range.gte, $lte: range.lte },
      },
    },
    { $unwind: "$lineItems" },
    {
      $group: {
        _id: "$lineItems.deptNumber",
        TotalTransactionAmount: { $sum: "$lineItems.netTotalAmount" },
      },
    },
    { $sort: { TotalTransactionAmount: -1 } },
    { $limit: limit },
  ];
}

/** Raw find fallbacks for benchmarking without Search index (filters only; text scenario degraded). */
export function rawFindSearchByCustomer(coll, params) {
  const range = params.range ?? saleDateRange();
  return coll
    .find({
      ownerCustomerAccountId: params.ownerCustomerAccountId,
      saleDate: { $gte: range.gte, $lte: range.lte },
    })
    .sort({ saleDate: -1 })
    .limit((params.limit ?? 20) * 3);
}
