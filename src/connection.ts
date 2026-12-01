import { existsSync } from "node:fs";
import { Connection } from "@solana/web3.js";

export type Cluster = "devnet" | "mainnet";

if (existsSync(".env")) process.loadEnvFile(".env");

const PUBLIC_DEVNET = "https://api.devnet.solana.com";

/** RPC per cluster. Devnet falls back to the public endpoint; mainnet never does. */
export function rpcUrl(cluster: Cluster): string {
  if (cluster === "devnet") return process.env.RPC_URL_DEVNET || PUBLIC_DEVNET;
  const url = process.env.RPC_URL_MAINNET;
  if (!url) {
    throw new Error(
      "RPC_URL_MAINNET is not set. Put a provider URL (Helius or another) in .env; the public mainnet RPC is not used.",
    );
  }
  return url;
}

export function getConnection(cluster: Cluster): Connection {
  return new Connection(rpcUrl(cluster), "confirmed");
}

const suffix = (cluster: Cluster) => (cluster === "devnet" ? "?cluster=devnet" : "");

export const txLink = (cluster: Cluster, signature: string) =>
  `https://solscan.io/tx/${signature}${suffix(cluster)}`;

export const addressLink = (cluster: Cluster, address: string) =>
  `https://solscan.io/account/${address}${suffix(cluster)}`;

export const tokenLink = (cluster: Cluster, mint: string) =>
  `https://solscan.io/token/${mint}${suffix(cluster)}`;
