import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import type { Cluster } from "./connection.js";

export const TODO = "TODO(andrew)";

// ---------- command line ----------

export type SignerMode = "ledger" | "local";

export interface Cli {
  cluster: Cluster;
  /** "ledger" everywhere. "local" is a devnet-only rehearsal wallet from keys/ and is refused on mainnet. */
  signer: SignerMode;
  /** Build, simulate and print, then stop before any signature. */
  dryRun: boolean;
  flags: Record<string, string | boolean | undefined>;
}

/** Every script: --cluster devnet|mainnet (default devnet), --signer ledger|local, --dry-run, plus its own flags. */
export function cli(extra: Record<string, { type: "string" | "boolean" }> = {}): Cli {
  const { values } = parseArgs({
    options: {
      cluster: { type: "string" },
      signer: { type: "string" },
      "dry-run": { type: "boolean" },
      fees: { type: "string" },
      dev: { type: "string" },
      ...extra,
    },
    allowPositionals: false,
  });
  const cluster = (values.cluster ?? process.env.CLUSTER ?? "devnet") as string;
  if (cluster !== "devnet" && cluster !== "mainnet") {
    throw new Error(`--cluster must be devnet or mainnet, got "${cluster}"`);
  }
  const signer = (values.signer ?? "ledger") as string;
  if (signer !== "ledger" && signer !== "local") {
    throw new Error(`--signer must be ledger or local, got "${signer}"`);
  }
  if (signer === "local" && cluster !== "devnet") {
    throw new Error("--signer local is a devnet rehearsal wallet. Mainnet is signed on the Ledger, always.");
  }
  return {
    cluster,
    signer,
    dryRun: Boolean(values["dry-run"]),
    flags: values as Cli["flags"],
  };
}

/** Mainnet asks for a typed word before anything is built or signed. Devnet passes straight through. */
export async function confirmMainnet(cluster: Cluster, what: string, word = "LAUNCH"): Promise<void> {
  if (cluster !== "mainnet") return;
  console.log(`\n  MAINNET · ${what}`);
  console.log("  This spends real SOL and cannot be undone.\n");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`  type ${word} to continue: `);
  rl.close();
  if (answer.trim() !== word) {
    console.log("  Not confirmed. Nothing was signed.");
    process.exit(1);
  }
}

// ---------- config/aloof.json ----------

type Json = Record<string, any>;

function merge(base: Json, over: Json): Json {
  const out: Json = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(base[k] ?? {}, v) : v;
  }
  return out;
}

/** config/aloof.json. On devnet the "devnet" block is laid over it; on mainnet that block is dropped. */
export function loadConfig(cluster: Cluster): Json {
  const raw = JSON.parse(readFileSync("config/aloof.json", "utf8")) as Json;
  const { devnet, ...main } = raw;
  return cluster === "devnet" ? merge(main, devnet ?? {}) : main;
}

/** Read a config value by path. An open TODO(andrew) stops the script instead of being guessed. */
export function need<T = any>(config: Json, path: string): T {
  const value = path.split(".").reduce<any>((o, k) => (o == null ? o : o[k]), config);
  if (value === undefined || value === null || value === "") {
    throw new Error(`config/aloof.json: "${path}" is missing.`);
  }
  if (typeof value === "string" && value.startsWith(TODO)) {
    throw new Error(`config/aloof.json: "${path}" is still ${TODO}. Andrew sets it; the script does not pick one.`);
  }
  return value as T;
}

export function needNumber(config: Json, path: string): number {
  const value = need(config, path);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`config/aloof.json: "${path}" must be a number, got ${JSON.stringify(value)}.`);
  }
  return value;
}

/** Every path in the config that is still open. */
export function openValues(config: Json, prefix = ""): string[] {
  return Object.entries(config).flatMap(([k, v]) => {
    if (k.startsWith("_")) return [];
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string" && v.startsWith(TODO)) return [path];
    if (v && typeof v === "object" && !Array.isArray(v)) return openValues(v, path);
    return [];
  });
}

// ---------- deployments/<cluster>.json ----------

const deploymentPath = (cluster: Cluster) =>
  cluster === "mainnet" ? "deployments/solana.json" : "deployments/devnet.json";

export function readDeployment(cluster: Cluster): Json {
  const path = deploymentPath(cluster);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Json) : { cluster };
}

export function writeDeployment(cluster: Cluster, patch: Json): Json {
  const next = { ...readDeployment(cluster), ...patch, cluster };
  mkdirSync("deployments", { recursive: true });
  writeFileSync(deploymentPath(cluster), JSON.stringify(next, null, 2) + "\n");
  console.log(`  wrote ${deploymentPath(cluster)}: ${Object.keys(patch).join(", ")}`);
  return next;
}

/** A value an earlier script should have written to the deployment file. */
export function needDeployed(deployment: Json, key: string, from: string): string {
  const value = deployment[key];
  if (!value) throw new Error(`deployments: "${key}" is empty. Run ${from} first.`);
  return value as string;
}
