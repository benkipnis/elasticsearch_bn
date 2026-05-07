#!/usr/bin/env node
import { MongoClient } from "mongodb";
import { config } from "../../backend/src/env.mjs";

async function main() {
  const c = config();
  if (!c.uri) throw new Error("Set MONGODB_URI (copy .env.example to .env)");

  const client = new MongoClient(c.uri);
  await client.connect();
  const admin = client.db().admin();
  const pong = await admin.ping();
  console.log("connectivity OK:", pong);
  await client.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
