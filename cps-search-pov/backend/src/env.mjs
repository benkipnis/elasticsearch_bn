import { readFileSync, existsSync } from "fs";
import { join } from "path";

/** Load `.env` from cwd once (no dotenv dependency). */
export function loadDotEnv() {
  const path = join(process.cwd(), ".env");
  if (!existsSync(path)) return;
  const raw = readFileSync(path, "utf8");
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
      v = v.slice(1, -1);
    if (!(k in process.env) || process.env[k] === "") process.env[k] = v;
  }
}

let envLoaded = false;
function ensureEnv() {
  if (envLoaded) return;
  loadDotEnv();
  envLoaded = true;
}

export function getEnv(name, fallback = undefined) {
  ensureEnv();
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  return v;
}

export function getBool(name, fallback = false) {
  const v = getEnv(name);
  if (v === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(String(v).toLowerCase());
}

export function config() {
  ensureEnv();
  return {
    uri: getEnv("MONGODB_URI"),
    db: getEnv("CPS_DATABASE", "cps_search_pov"),
    collection: getEnv("CPS_COLLECTION", "cps_transactions"),
    searchIndex: getEnv("CPS_SEARCH_INDEX_NAME", "cps_default_search"),
    useRawFind: getBool("CPS_USE_RAW_FIND", false),
  };
}
