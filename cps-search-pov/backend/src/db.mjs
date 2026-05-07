import { MongoClient } from "mongodb";
import { config } from "./env.mjs";

let client;

export async function getClient() {
  const { uri } = config();
  if (!uri) throw new Error("Set MONGODB_URI in .env (see .env.example)");
  if (!client) {
    client = new MongoClient(uri, {
      maxPoolSize: 200,
      minPoolSize: 10,
      serverSelectionTimeoutMS: 30_000,
    });
    await client.connect();
  }
  return client;
}

export async function getCollection() {
  const c = config();
  const cli = await getClient();
  return cli.db(c.db).collection(c.collection);
}

export async function closeClient() {
  if (client) {
    await client.close();
    client = undefined;
  }
}
