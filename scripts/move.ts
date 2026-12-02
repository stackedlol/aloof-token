/**
 * Move SOL between two accounts of the same Ledger, both named by their path. Neither address is typed: the
 * device gives both. One plain transfer.
 *
 *   npm run move -- --cluster mainnet --from-path "44'/501'/1'" --to-path "44'/501'/0'/0'" --all
 *   npm run move -- --cluster mainnet --from-path "44'/501'/0'/0'" --to-path "44'/501'/1'" --amount 1.43
 *
 * --all sends the balance less 0.0011 SOL: the network fee, and the minimum an account may be left holding.
 */
import { LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { cli, confirmMainnet, loadConfig } from "../src/config.js";
import { getConnection } from "../src/connection.js";
import { Ledger, sendTx } from "../src/ledger.js";

const args = cli({ "from-path": { type: "string" }, "to-path": { type: "string" }, amount: { type: "string" }, all: { type: "boolean" } });
const isPath = (value: unknown): value is string => typeof value === "string" && /^44'\/501'(\/\d+')+$/.test(value);
const fromPath = args.flags["from-path"];
const toPath = args.flags["to-path"];
if (!isPath(fromPath) || !isPath(toPath) || fromPath === toPath) throw new Error(`Pass two different paths: --from-path and --to-path, for example "44'/501'/1'".`);

const connection = getConnection(args.cluster);
const config = loadConfig(args.cluster);
const ledger = await Ledger.open();
const from = await ledger.signer("SOURCE", fromPath);
const to = await ledger.getAddress(toPath);
const sol = (lamports: number) => lamports / LAMPORTS_PER_SOL;
const before = await connection.getBalance(from.publicKey);
// lamports left behind. An account may hold nothing or at least the rent-exempt minimum (890,880), never a
// sliver between, and the fee comes out of it too: so 0.0011 SOL stays.
const FEE_ALLOWANCE = 1_100_000;
const lamports = args.flags.all ? before - FEE_ALLOWANCE : Math.round(Number(args.flags.amount) * LAMPORTS_PER_SOL);
if (!(lamports > 0) || lamports + 5_000 > before) throw new Error(`The source holds ${sol(before)} SOL; that does not cover ${sol(lamports)} SOL plus the fee.`);

console.log(`\n  from  ${from.publicKey.toBase58()}  ${fromPath}  holds ${sol(before)} SOL`);
console.log(`  to    ${to.toBase58()}  ${toPath}  holds ${sol(await connection.getBalance(to))} SOL`);
await confirmMainnet(args.cluster, `move ${sol(lamports)} SOL from ${from.publicKey.toBase58()} to ${to.toBase58()}`, "MOVE");
await sendTx({
  cli: args,
  connection,
  title: `Transfer ${sol(lamports)} SOL`,
  details: [["from", `${from.publicKey.toBase58()} (${fromPath})`], ["to", `${to.toBase58()} (${toPath})`], ["amount", `${sol(lamports)} SOL`]],
  build: async () => [SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports })],
  payer: from,
  priorityMicroLamports: config.tx?.priorityMicroLamports,
});
await ledger.close();
if (!args.dryRun) console.log(`\n  now: source ${sol(await connection.getBalance(from.publicKey))} SOL · destination ${sol(await connection.getBalance(to))} SOL`);
process.exit(0);
