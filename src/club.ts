/**
 * The ALOOF Club: 100 Metaplex Core assets sold through Core Candy Machine with the Candy Guard. One price, paid
 * in ALOOF, no rarity. FEES owns the collection, the Candy Machine and the guards.
 *
 * Metaplex's SDK builds the instructions (Umi); signing goes through the same simulate → print → sign → send path
 * as everything else (src/ledger.ts), so the Ledger rules hold here too.
 */
import { mplCore } from "@metaplex-foundation/mpl-core";
import { mplCandyMachine } from "@metaplex-foundation/mpl-core-candy-machine";
import {
  type KeypairSigner,
  type TransactionBuilder,
  type Umi,
  createNoopSigner,
  dateTime,
  signerIdentity,
  some,
} from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { fromWeb3JsPublicKey, toWeb3JsInstruction, toWeb3JsKeypair } from "@metaplex-foundation/umi-web3js-adapters";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { need } from "./config.js";
import { type Cluster, rpcUrl } from "./connection.js";
import { type SendRequest, type SendResult, type TxSigner, keypairSigner, sendTx } from "./ledger.js";

type Json = Record<string, any>;

/** The mint limit guard's id. The site passes the same id when it mints. */
export const MINT_LIMIT_ID = 1;

/** Until Andrew opens the mint, the start date sits here. */
export const CLOSED_UNTIL = "2100-01-01T00:00:00Z";

/** Umi with FEES as identity. The identity cannot sign here: sendBuilder signs through src/ledger.ts. */
export function clubUmi(cluster: Cluster, fees: PublicKey): Umi {
  const umi = createUmi(rpcUrl(cluster), "confirmed").use(mplCore()).use(mplCandyMachine());
  umi.use(signerIdentity(createNoopSigner(fromWeb3JsPublicKey(fees))));
  return umi;
}

/** Send a Metaplex transaction builder through sendTx. newAccounts are the keypairs Umi generated for it. */
export function sendBuilder(
  req: Omit<SendRequest, "build" | "cosigners">,
  builder: TransactionBuilder,
  newAccounts: Array<[name: string, signer: KeypairSigner]> = [],
  before: TransactionInstruction[] = [],
): Promise<SendResult> {
  const cosigners: TxSigner[] = newAccounts.map(([name, signer]) => keypairSigner(name, toWeb3JsKeypair(signer)));
  return sendTx({ ...req, cosigners, build: async () => [...before, ...builder.getInstructions().map(toWeb3JsInstruction)] });
}

/** In pay mode the guard sends ALOOF to FEES's token account, so that account has to exist. */
export function paymentAccount(payment: "burn" | "pay", ca: PublicKey, fees: PublicKey) {
  if (payment === "burn") return { destinationAta: null, before: [] as TransactionInstruction[] };
  const ata = getAssociatedTokenAddressSync(ca, fees);
  return { destinationAta: ata.toBase58(), before: [createAssociatedTokenAccountIdempotentInstruction(fees, ata, fees, ca)] };
}

export interface GuardInput {
  /** The ALOOF mint. */
  ca: PublicKey;
  fees: PublicKey;
  /** Price of one cat, in raw token units. */
  price: bigint;
  /** "burn": ALOOF spent is destroyed. "pay": it goes to FEES's ALOOF token account. */
  payment: "burn" | "pay";
  open: boolean;
  mintLimit: number;
}

/** One default group, no tiers: payment in ALOOF, a start date, one cat per wallet. */
export function clubGuards(input: GuardInput) {
  const mint = fromWeb3JsPublicKey(input.ca);
  const payment =
    input.payment === "burn"
      ? { tokenBurn: some({ amount: input.price, mint }) }
      : {
          tokenPayment: some({
            amount: input.price,
            mint,
            destinationAta: fromWeb3JsPublicKey(getAssociatedTokenAddressSync(input.ca, input.fees)),
          }),
        };
  return {
    ...payment,
    startDate: some({ date: dateTime(input.open ? new Date(Date.now() - 60_000).toISOString() : CLOSED_UNTIL) }),
    mintLimit: some({ id: MINT_LIMIT_ID, limit: input.mintLimit }),
  };
}

export function paymentMode(config: Json): "burn" | "pay" {
  const mode = need<string>(config, "club.payment");
  if (mode !== "burn" && mode !== "pay") throw new Error(`config/aloof.json: "club.payment" must be "burn" or "pay", got "${mode}".`);
  return mode;
}

/** "001" … "100": the part of each cat's name after the prefix. */
export const itemNumber = (index: number, size: number) => String(index + 1).padStart(String(size).length, "0");

/**
 * The cats the Candy Machine sells, as their numbers: club.size of them, counted from 001, passing over the
 * retired ones (club.retired: seats used as tests on the testnet). 100 with 033 and 073 retired is 001 … 102.
 */
export function clubNumbers(club: { size: number; retired?: number[] }): string[] {
  const retired = new Set(club.retired ?? []);
  const numbers: string[] = [];
  for (let n = 1; numbers.length < club.size; n++) if (!retired.has(n)) numbers.push(String(n).padStart(3, "0"));
  return numbers;
}
