/**
 * Grind the throwaway mint key: a keypair whose address ends in the wanted suffix. That address is the CA.
 * The key signs one transaction (create pool) to set the coin's address and controls nothing afterward.
 * It is written to keys/ (gitignored) and never leaves this machine.
 *
 *   npm run grind-mint -- --cluster devnet --suffix oof     quick, for the rehearsal
 *   npm run grind-mint -- --cluster mainnet                 aLoof or ALoof: about two hours on a laptop
 *   npm run grind-mint -- --cluster mainnet --import <file> take a key ground elsewhere (same JSON format), e.g.
 *                                                           solana-keygen grind --ends-with aLoof:1   (seconds)
 *
 * Base58 has no lowercase "l" (and no 0, O, I), so an address can never end in "aloof". The nearest are
 * "aLoof" and "ALoof", and those are the default.
 */
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { Keypair } from "@solana/web3.js";
import { cli } from "../src/config.js";
import { loadKeypair, saveKeypair } from "../src/ledger.js";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

const args = cli({ suffix: { type: "string" }, force: { type: "boolean" }, threads: { type: "string" }, import: { type: "string" } });
const suffixes = String(args.flags.suffix ?? "aLoof,ALoof").split(",").map((s) => s.trim()).filter(Boolean);
const file = `mint-${args.cluster}.json`;

for (const suffix of suffixes) {
  for (const ch of suffix) {
    if (!ALPHABET.includes(ch)) {
      const hint = ch === "l" ? ' Base58 has no lowercase "l": use "L".' : "";
      throw new Error(`"${ch}" in "${suffix}" is not a base58 character.${hint}`);
    }
  }
}
const length = suffixes[0].length;
if (suffixes.some((s) => s.length !== length)) throw new Error("All suffixes must be the same length.");
if (length > 6) throw new Error("A suffix longer than 6 characters would take days.");

const existing = loadKeypair(file);
if (existing && !args.flags.force) {
  console.log(`  keys/${file} already holds ${existing.publicKey.toBase58()}`);
  console.log("  That address is the CA. Pass --force to throw it away and grind a new one.");
  process.exit(0);
}

if (args.flags.import) {
  const keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(String(args.flags.import), "utf8"))));
  const address = keypair.publicKey.toBase58();
  if (!suffixes.some((s) => address.endsWith(s))) throw new Error(`${address} does not end in ${suffixes.join(" or ")}.`);
  saveKeypair(file, keypair);
  console.log(`\n  CA  ${address}`);
  console.log(`  key keys/${file} (gitignored). Delete the file it was imported from.`);
  process.exit(0);
}

// The last k base58 characters of an address are its 256-bit value mod 58^k. Workers compare that number.
const modulus = 58 ** length;
const targets = suffixes.map((s) => [...s].reduce((n, ch) => n * 58 + ALPHABET.indexOf(ch), 0));

const worker = `
const { parentPort, workerData } = require("node:worker_threads");
const { generateKeyPairSync } = require("node:crypto");
const { modulus, targets } = workerData;
let tried = 0;
for (;;) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pub = publicKey.export({ format: "der", type: "spki" });
  let r = 0;
  for (let i = pub.length - 32; i < pub.length; i++) r = (r * 256 + pub[i]) % modulus;
  tried++;
  if (targets.includes(r)) {
    const seed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
    parentPort.postMessage({ seed: Array.from(seed), tried });
    tried = 0;
  } else if (tried === 20000) {
    parentPort.postMessage({ tried });
    tried = 0;
  }
}`;

const threads = Number(args.flags.threads ?? Math.max(1, availableParallelism() - 1));
const expected = modulus / targets.length;
console.log(`  grinding an address ending in ${suffixes.join(" or ")} · ${threads} threads`);
console.log(`  about ${Math.round(expected).toLocaleString()} tries expected`);

const started = Date.now();
let total = 0;
let lastPrint = 0;
const workers = Array.from({ length: threads }, () => new Worker(worker, { eval: true, workerData: { modulus, targets } }));

for (const w of workers) {
  w.on("message", (message: { seed?: number[]; tried: number }) => {
    total += message.tried;
    if (message.seed) {
      const keypair = Keypair.fromSeed(Uint8Array.from(message.seed));
      const address = keypair.publicKey.toBase58();
      if (!suffixes.some((s) => address.endsWith(s))) return; // never expected; the address itself is the check
      for (const other of workers) void other.terminate();
      saveKeypair(file, keypair);
      const seconds = (Date.now() - started) / 1000;
      console.log(`\n  found after ${total.toLocaleString()} tries, ${seconds.toFixed(0)} s`);
      console.log(`\n  CA  ${address}`);
      console.log(`  key keys/${file} (gitignored · signs the create-pool transaction once, then controls nothing)`);
      if (args.cluster === "mainnet") console.log("  This is the address to give DEX Screener before mint.");
      return;
    }
    if (Date.now() - lastPrint > 5000) {
      lastPrint = Date.now();
      const rate = total / ((Date.now() - started) / 1000);
      const left = Math.max(0, expected - total) / rate;
      process.stdout.write(`\r  ${total.toLocaleString()} tried · ${Math.round(rate).toLocaleString()}/s · about ${Math.ceil(left / 60)} min left on average   `);
    }
  });
}
