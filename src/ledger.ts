/**
 * Signing. Every transaction that matters is signed on Andrew's Ledger; this file is the only place a signature
 * is made. It holds three things:
 *
 *   Ledger        the device: addresses for FEES and DEV, and a signature over a transaction message
 *   TxSigner      one interface for the Ledger accounts and the local throwaway keys (MINT, devnet rehearsal)
 *   sendTx        simulate → print → sign → send, the same path for every script
 */
import { createHash, createPrivateKey, sign } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
  type Signer as Web3Signer,
} from "@solana/web3.js";
import bs58 from "bs58";
import type { Cli } from "./config.js";
import { type Cluster, txLink } from "./connection.js";

/** Ledger Solana accounts. Account 0 is FEES, account 1 is DEV. */
export const PATHS = {
  FEES: "44'/501'/0'",
  DEV: "44'/501'/1'",
} as const;

export interface TxSigner {
  name: string;
  publicKey: PublicKey;
  kind: "ledger" | "local" | "watch";
  /** Derivation path, for Ledger signers. */
  path?: string;
  /** Sign a serialized transaction message; returns the 64-byte ed25519 signature. */
  signMessage(message: Uint8Array): Promise<Uint8Array>;
}

// ---------- the Ledger ----------

const interop = <T>(mod: any): T => (mod?.default?.default ?? mod?.default ?? mod) as T;

const LEDGER_ERRORS: Record<number, string> = {
  0x5515: "The Ledger is locked. Unlock it and open the Solana app.",
  0x6511: "The Solana app is not open on the Ledger.",
  0x6a81: "The Solana app is not open on the Ledger.",
  0x6d01: "The Solana app is not open on the Ledger.",
  0x6d02: "The Solana app is not open on the Ledger.",
  0x6e00: "The Solana app is not open on the Ledger.",
  0x6e01: "The Solana app is not open on the Ledger.",
  0x6808: "Blind signing is off. In the Solana app: Settings → Allow blind signing → On.",
  0x6985: "Rejected on the Ledger. Nothing was signed.",
  0x6901: "The Ledger is busy with another prompt. Finish or reject it on the device, then run this again.",
};

function explain(error: any): Error {
  const known = LEDGER_ERRORS[error?.statusCode as number];
  if (known) return new Error(known);
  if (/cannot open device|no device/i.test(String(error?.message))) {
    return new Error("No Ledger found. Plug it in, unlock it, open the Solana app, and close Ledger Live.");
  }
  return error instanceof Error ? error : new Error(String(error));
}

export class Ledger {
  private constructor(
    private transport: any,
    private app: any,
  ) {}

  /** Open the device over USB. Ledger Live must be closed: only one program can hold the device. */
  static async open(): Promise<Ledger> {
    try {
      const Transport = interop<any>(await import("@ledgerhq/hw-transport-node-hid"));
      const Solana = interop<any>(await import("@ledgerhq/hw-app-solana"));
      const transport = await Transport.create();
      const ledger = new Ledger(transport, new Solana(transport));
      const config = await ledger.app.getAppConfiguration();
      console.log(`  Ledger Solana app ${config.version} · blind signing ${config.blindSigningEnabled ? "on" : "OFF"}`);
      return ledger;
    } catch (error) {
      throw explain(error);
    }
  }

  /** The public key at a path. With display, the address is shown on the device and must be approved there. */
  async getAddress(path: string, { display = false } = {}): Promise<PublicKey> {
    try {
      const { address } = await this.app.getAddress(path, display);
      return new PublicKey(address);
    } catch (error) {
      throw explain(error);
    }
  }

  async blindSigningEnabled(): Promise<boolean> {
    return (await this.app.getAppConfiguration()).blindSigningEnabled;
  }

  /** A signer for one account. Meteora and Metaplex instructions are not decoded on screen: blind signing must be on. */
  async signer(name: string, path: string): Promise<TxSigner> {
    const publicKey = await this.getAddress(path);
    return {
      name,
      publicKey,
      kind: "ledger",
      path,
      signMessage: async (message) => {
        try {
          const { signature } = await this.app.signTransaction(path, Buffer.from(message));
          return new Uint8Array(signature);
        } catch (error) {
          throw explain(error);
        }
      },
    };
  }

  async close(): Promise<void> {
    await this.transport.close().catch(() => {});
  }
}

// ---------- local keys: the throwaway mint key, and devnet rehearsal wallets ----------

export function keypairSigner(name: string, keypair: Keypair): TxSigner {
  return {
    name,
    publicKey: keypair.publicKey,
    kind: "local",
    signMessage: async (message) => new Uint8Array(sign(null, message, ed25519Key(keypair))),
  };
}

/** Node's own ed25519: the 32-byte seed wrapped as a PKCS#8 key. */
function ed25519Key(keypair: Keypair) {
  const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), keypair.secretKey.slice(0, 32)]);
  return createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
}

/** Wrap a web3.js signer (a keypair an SDK generated for a new account). */
export const web3Signer = (name: string, signer: Web3Signer): TxSigner =>
  keypairSigner(name, Keypair.fromSecretKey(signer.secretKey));

const KEYS_DIR = "keys";

export function saveKeypair(file: string, keypair: Keypair): void {
  mkdirSync(KEYS_DIR, { recursive: true, mode: 0o700 });
  const path = `${KEYS_DIR}/${file}`;
  writeFileSync(path, JSON.stringify(Array.from(keypair.secretKey)), { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function loadKeypair(file: string): Keypair | null {
  const path = `${KEYS_DIR}/${file}`;
  if (!existsSync(path)) return null;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}

/**
 * A devnet-only hot wallet in keys/ (gitignored): the rehearsal's second wallet, and a stand-in for FEES and DEV
 * when a script is run with --signer local. Refused on mainnet.
 */
export function devnetWallet(cluster: Cluster, name: string): TxSigner {
  if (cluster !== "devnet") throw new Error("Local wallets are devnet only. Mainnet is signed on the Ledger.");
  const file = `devnet-${name.toLowerCase()}.json`;
  let keypair = loadKeypair(file);
  if (!keypair) {
    keypair = Keypair.generate();
    saveKeypair(file, keypair);
    console.log(`  new devnet wallet ${name}: ${keypair.publicKey.toBase58()} (keys/${file}, gitignored)`);
  }
  return keypairSigner(name, keypair);
}

export interface Signers {
  fees: TxSigner;
  dev: TxSigner;
  close(): Promise<void>;
}

/** An address that can be simulated as but cannot sign. For --dry-run without the device. */
export function watchSigner(name: string, address: string): TxSigner {
  return {
    name,
    publicKey: new PublicKey(address),
    kind: "watch",
    signMessage: async () => {
      throw new Error(`${name} is watch-only (--dry-run). Nothing can be signed with it.`);
    },
  };
}

/**
 * FEES and DEV: the two Ledger accounts, or on devnet with --signer local, two rehearsal wallets from keys/.
 * With --dry-run, --fees <address> and --dev <address> stand in for the device: simulate only, never sign.
 */
export async function openSigners(cli: Cli, which: { fees?: boolean; dev?: boolean } = { fees: true, dev: true }) {
  const watchFees = cli.flags.fees as string | undefined;
  const watchDev = cli.flags.dev as string | undefined;
  if (watchFees || watchDev) {
    if (!cli.dryRun) throw new Error("--fees and --dev addresses are for --dry-run only.");
    if ((which.fees && !watchFees) || (which.dev && !watchDev)) throw new Error("--dry-run needs both --fees and --dev addresses here.");
    return {
      fees: which.fees ? watchSigner("FEES", watchFees!) : undefined,
      dev: which.dev ? watchSigner("DEV", watchDev!) : undefined,
      close: async () => {},
    } as Signers;
  }
  if (cli.signer === "local") {
    return {
      fees: which.fees ? devnetWallet(cli.cluster, "FEES") : undefined,
      dev: which.dev ? devnetWallet(cli.cluster, "DEV") : undefined,
      close: async () => {},
    } as Signers;
  }
  const ledger = await Ledger.open();
  return {
    fees: which.fees ? await ledger.signer("FEES", PATHS.FEES) : undefined,
    dev: which.dev ? await ledger.signer("DEV", PATHS.DEV) : undefined,
    close: () => ledger.close(),
  } as Signers;
}

// ---------- simulate → print → sign → send ----------

const PROGRAMS: Record<string, string> = {
  "11111111111111111111111111111111": "System",
  ComputeBudget111111111111111111111111111111: "Compute Budget",
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: "SPL Token",
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: "Token-2022",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "Associated Token",
  metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s: "Metaplex Token Metadata",
  dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: "Meteora Dynamic Bonding Curve",
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: "Meteora DAMM v2",
  CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d: "Metaplex Core",
  CMACYFENjoBMHzapRXyo1JZkVS6EtaDDzkjMrmQLvr4J: "Metaplex Core Candy Machine",
  CMAGAKJ67e9hRZgfC5SFTbZH8MgEmtqazKXjmkaJjWTJ: "Metaplex Core Candy Guard",
};

export const programName = (id: PublicKey) => PROGRAMS[id.toBase58()] ?? "unknown program";

export interface SendRequest {
  cli: Cli;
  connection: Connection;
  /** What this transaction does, in plain words. */
  title: string;
  /** Amounts, addresses and settings to match against the device and the config. */
  details: Array<[label: string, value: string]>;
  /** Builds the instructions. Called again if the blockhash expires while the device is waiting. */
  build: () => Promise<TransactionInstruction[]>;
  /** Pays the fee and signs first on the device. */
  payer: TxSigner;
  /** Every other required signer (throwaway keys, a second Ledger account). */
  cosigners?: TxSigner[];
  /** Priority fee per compute unit. Devnet defaults to 0. */
  priorityMicroLamports?: number;
}

export interface SendResult {
  signature: string | null;
  /** Units the simulation used; null when simulation was skipped. */
  units: number | null;
  logs: string[];
}

const isComputeBudget = (ix: TransactionInstruction) => ix.programId.equals(ComputeBudgetProgram.programId);

async function assemble(req: SendRequest, units: number | null) {
  const instructions = (await req.build()).filter((ix) => !isComputeBudget(ix));
  // The simulated draft and the signed transaction have the same shape: a unit limit, then on mainnet a unit
  // price, then the instructions. Only the limit's number changes once the simulation says what is needed.
  const limit = units === null ? 1_400_000 : Math.min(1_400_000, Math.ceil(units * 1.25) + 5_000);
  const budget = [ComputeBudgetProgram.setComputeUnitLimit({ units: limit })];
  const price = req.cli.cluster === "mainnet" ? (req.priorityMicroLamports ?? 0) : 0;
  if (price > 0) budget.push(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price }));
  const latest = await req.connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: req.payer.publicKey, ...latest });
  tx.add(...budget, ...instructions);
  return { tx, latest };
}

async function simulate(connection: Connection, tx: Transaction) {
  const versioned = new VersionedTransaction(tx.compileMessage());
  const { value } = await connection.simulateTransaction(versioned, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: "confirmed",
  });
  return value;
}

function printRequest(req: SendRequest, tx: Transaction, signers: TxSigner[]) {
  const message = tx.serializeMessage();
  const hash = bs58.encode(createHash("sha256").update(message).digest());
  console.log(`\n  ── ${req.title} ── ${req.cli.cluster}`);
  for (const [label, value] of req.details) console.log(`  ${label.padEnd(18)} ${value}`);
  console.log("  programs");
  for (const ix of tx.instructions) {
    console.log(`    ${programName(ix.programId).padEnd(30)} ${ix.programId.toBase58()} · ${ix.keys.length} accounts`);
  }
  console.log("  signers");
  for (const s of signers) {
    const where = s.kind === "ledger" ? `Ledger ${s.path}` : s.kind === "watch" ? "watch-only (dry run)" : "local key";
    console.log(`    ${s.name.padEnd(6)} ${s.publicKey.toBase58()} · ${where}`);
  }
  console.log(`  fee payer          ${req.payer.publicKey.toBase58()}`);
  console.log(`  size               ${tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length} / 1232 bytes`);
  console.log(`  message hash       ${hash}`);
  console.log("                     (the Ledger shows this hash when it blind-signs: check it matches)");
}

/**
 * One path for every transaction: build, simulate (no signature needed), print what will be signed, sign with the
 * local keys and then the Ledger, check the blockhash is still alive, send, confirm. If the blockhash expired
 * while the device was waiting, the transaction is rebuilt and signed again.
 */
export async function sendTx(req: SendRequest): Promise<SendResult> {
  const { connection, cli } = req;
  const signers = [req.payer, ...(req.cosigners ?? [])];
  // local keys first, the Ledger last
  const order = [...signers].sort((a, b) => Number(a.kind === "ledger") - Number(b.kind === "ledger"));

  // 1. simulate with the full compute limit to learn what it needs, and to fail before the device is asked
  const draft = await assemble(req, null);
  const sim = await simulate(connection, draft.tx);
  if (sim.err) {
    console.log(`\n  ── ${req.title} ── simulation FAILED, nothing signed`);
    for (const line of sim.logs ?? []) console.log(`    ${line}`);
    throw new Error(`Simulation failed: ${JSON.stringify(sim.err)}`);
  }
  const units = sim.unitsConsumed ?? 200_000;

  for (let attempt = 1; attempt <= 3; attempt++) {
    const { tx, latest } = await assemble(req, units);
    printRequest(req, tx, signers);
    console.log(`  simulation         ok · ${units.toLocaleString()} compute units`);

    if (cli.dryRun) {
      console.log("  --dry-run: stopped before signing.\n");
      return { signature: null, units, logs: sim.logs ?? [] };
    }

    const message = tx.serializeMessage();
    for (const signer of order) {
      if (signer.kind === "ledger") console.log(`\n  → approve on the Ledger as ${signer.name} (${signer.publicKey.toBase58()})`);
      tx.addSignature(signer.publicKey, Buffer.from(await signer.signMessage(message)));
    }
    if (!tx.verifySignatures()) throw new Error("A signature did not verify. Nothing was sent.");

    // 2. the device can sit for a while: only send if the blockhash is still alive
    const height = await connection.getBlockHeight("confirmed");
    if (height > latest.lastValidBlockHeight) {
      console.log("  The blockhash expired while waiting on the device. Rebuilding; it will ask to sign again.");
      continue;
    }

    const raw = tx.serialize();
    const signature = bs58.encode(tx.signature!);
    console.log(`  sending            ${signature}`);
    const confirmed = await sendUntilConfirmed(connection, raw, signature, latest.lastValidBlockHeight);
    if (!confirmed) {
      console.log("  Not confirmed before the blockhash expired. Rebuilding; it will ask to sign again.");
      continue;
    }
    console.log(`  confirmed          ${txLink(cli.cluster, signature)}\n`);
    return { signature, units, logs: sim.logs ?? [] };
  }
  throw new Error(`${req.title}: not confirmed after 3 attempts.`);
}

async function sendUntilConfirmed(connection: Connection, raw: Buffer, signature: string, lastValidBlockHeight: number) {
  for (;;) {
    await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch((error) => {
      if (!/already been processed/i.test(String(error?.message))) throw error;
    });
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const { value } = await connection.getSignatureStatuses([signature]);
      const status = value[0];
      if (status?.err) throw new Error(`Transaction failed on chain: ${JSON.stringify(status.err)} · ${signature}`);
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return true;
    }
    if ((await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) return false;
  }
}

/**
 * Sign one transaction, legacy or versioned, with one signer: serialize the message, sign it (on the device for
 * a Ledger signer), attach the signature for that public key. sendTx is the full path; this is the single step.
 */
export async function signTransaction<T extends Transaction | VersionedTransaction>(tx: T, signer: TxSigner): Promise<T> {
  const message = tx instanceof VersionedTransaction ? tx.message.serialize() : tx.serializeMessage();
  const signature = await signer.signMessage(message);
  if (tx instanceof VersionedTransaction) tx.addSignature(signer.publicKey, signature);
  else tx.addSignature(signer.publicKey, Buffer.from(signature));
  return tx;
}
