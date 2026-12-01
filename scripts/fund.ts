/**
 * Move SOL from another account on the same Ledger into DEV and FEES. For when the launch money arrived at a
 * different address of the device (wallets such as Phantom use the path 44'/501'/0'/0').
 *
 *   npm run fund -- --cluster mainnet --from-path "44'/501'/0'/0'" --to-dev 1.43 --to-fees 0.05
 *
 * The two destinations are read from the Ledger itself, never typed. One plain transfer per destination, so the
 * device shows the recipient and the amount for each.
 */
import { LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { cli, confirmMainnet, loadConfig } from "../src/config.js";
import { addressLink, getConnection } from "../src/connection.js";
import { Ledger, PATHS, sendTx } from "../src/ledger.js";

const args = cli({ "from-path": { type: "string" }, "to-dev": { type: "string" }, "to-fees": { type: "string" } });
const path = String(args.flags["from-path"] ?? "");
if (!/^44'\/501'(\/\d+')+$/.test(path)) throw new Error(`Pass --from-path, for example "44'/501'/0'/0'".`);
const toDev = Number(args.flags["to-dev"] ?? 0);
const toFees = Number(args.flags["to-fees"] ?? 0);
if (!(toDev >= 0 && toFees >= 0 && toDev + toFees > 0)) throw new Error("Pass --to-dev and/or --to-fees, in SOL.");

const connection = getConnection(args.cluster);
const config = loadConfig(args.cluster);
const ledger = await Ledger.open();
const from = await ledger.signer("SOURCE", path);
const dev = await ledger.getAddress(PATHS.DEV);
const fees = await ledger.getAddress(PATHS.FEES);
if (from.publicKey.equals(dev) || from.publicKey.equals(fees)) throw new Error("The source path is DEV or FEES itself.");

const sol = (lamports: number) => lamports / LAMPORTS_PER_SOL;
const before = await connection.getBalance(from.publicKey);
console.log(`\n  from  ${from.publicKey.toBase58()}  ${path}  holds ${sol(before)} SOL`);
console.log(`  DEV   ${dev.toBase58()}  ${PATHS.DEV}  holds ${sol(await connection.getBalance(dev))} SOL`);
console.log(`  FEES  ${fees.toBase58()}  ${PATHS.FEES}  holds ${sol(await connection.getBalance(fees))} SOL`);
const total = Math.round((toDev + toFees) * LAMPORTS_PER_SOL);
if (before < total + 0.001 * LAMPORTS_PER_SOL) throw new Error(`The source holds ${sol(before)} SOL; ${toDev + toFees} SOL plus network fees is more than that.`);

await confirmMainnet(args.cluster, `move ${toDev} SOL to DEV and ${toFees} SOL to FEES from ${from.publicKey.toBase58()}`, "FUND");
for (const [name, to, amount] of [["DEV", dev, toDev], ["FEES", fees, toFees]] as const) {
  if (!amount) continue;
  await sendTx({
    cli: args,
    connection,
    title: `Transfer ${amount} SOL to ${name}`,
    details: [["from", `${from.publicKey.toBase58()} (${path})`], ["to", `${to.toBase58()} (${name})`], ["amount", `${amount} SOL`]],
    build: async () => [SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports: Math.round(amount * LAMPORTS_PER_SOL) })],
    payer: from,
    priorityMicroLamports: config.tx?.priorityMicroLamports,
  });
}
await ledger.close();
if (!args.dryRun) {
  console.log(`\n  now: source ${sol(await connection.getBalance(from.publicKey))} SOL · DEV ${sol(await connection.getBalance(dev))} SOL · FEES ${sol(await connection.getBalance(fees))} SOL`);
  console.log(`  ${addressLink(args.cluster, dev.toBase58())}`);
}
process.exit(0);
