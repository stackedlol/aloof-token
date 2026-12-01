/**
 * The two Ledger accounts. Run this first.
 *
 *   npm run addresses -- --show-on-device                 show FEES and DEV on the Stax, write them to deployments/
 *   npm run addresses -- --test-transfer                  devnet: each account signs a small transfer to the other
 *   npm run addresses -- --spread                         devnet: FEES sends 0.5 SOL to DEV and 2.5 SOL to the rehearsal's
 *                                                         second wallet (TRADER), so one faucet request funds all three
 */
import { LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { cli, confirmMainnet, writeDeployment } from "../src/config.js";
import { addressLink, getConnection } from "../src/connection.js";
import { Ledger, PATHS, devnetWallet, openSigners, sendTx } from "../src/ledger.js";

const args = cli({ "show-on-device": { type: "boolean" }, "test-transfer": { type: "boolean" }, spread: { type: "boolean" } });
const connection = getConnection(args.cluster);

if (args.signer === "ledger" && args.flags["show-on-device"]) {
  const ledger = await Ledger.open();
  for (const [name, path] of Object.entries(PATHS)) {
    console.log(`\n  ${name} · ${path} · check the address on the device and approve`);
    const address = await ledger.getAddress(path, { display: true });
    console.log(`  ${name}  ${address.toBase58()}`);
  }
  await ledger.close();
}

const { fees, dev, close } = await openSigners(args);
console.log(`\n  FEES  ${fees.publicKey.toBase58()}  ${fees.path ?? "devnet rehearsal wallet"}`);
console.log(`        ${addressLink(args.cluster, fees.publicKey.toBase58())}`);
console.log(`  DEV   ${dev.publicKey.toBase58()}  ${dev.path ?? "devnet rehearsal wallet"}`);
console.log(`        ${addressLink(args.cluster, dev.publicKey.toBase58())}`);

const [feesBalance, devBalance] = await Promise.all([
  connection.getBalance(fees.publicKey),
  connection.getBalance(dev.publicKey),
]);
console.log(`\n  balances on ${args.cluster}: FEES ${feesBalance / LAMPORTS_PER_SOL} SOL · DEV ${devBalance / LAMPORTS_PER_SOL} SOL`);
if (args.cluster === "devnet" && (feesBalance === 0 || devBalance === 0)) {
  console.log("  Devnet SOL: https://faucet.solana.com (the RPC airdrop is closed).");
}

writeDeployment(args.cluster, { fees: fees.publicKey.toBase58(), dev: dev.publicKey.toBase58() });

if (args.flags["test-transfer"]) {
  await confirmMainnet(args.cluster, "send 0.001 SOL from FEES to DEV and back");
  const lamports = 0.001 * LAMPORTS_PER_SOL;
  for (const [from, to] of [[fees, dev], [dev, fees]] as const) {
    await sendTx({
      cli: args,
      connection,
      title: `Transfer 0.001 SOL, ${from.name} → ${to.name}`,
      details: [["from", from.publicKey.toBase58()], ["to", to.publicKey.toBase58()], ["amount", "0.001 SOL"]],
      build: async () => [SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to.publicKey, lamports })],
      payer: from,
    });
  }
  console.log("  Both accounts signed.");
}

if (args.flags.spread) {
  if (args.cluster !== "devnet") throw new Error("--spread is for the devnet rehearsal.");
  const trader = devnetWallet(args.cluster, "TRADER");
  console.log(`  TRADER ${trader.publicKey.toBase58()} (the rehearsal's second, hot, devnet-only wallet)`);
  for (const [to, amount] of [[dev, 0.5], [trader, 2.5]] as const) {
    await sendTx({
      cli: args,
      connection,
      title: `Fund ${to.name} for the rehearsal`,
      details: [["from", `${fees.publicKey.toBase58()} (FEES)`], ["to", to.publicKey.toBase58()], ["amount", `${amount} SOL`]],
      build: async () => [SystemProgram.transfer({ fromPubkey: fees.publicKey, toPubkey: to.publicKey, lamports: amount * LAMPORTS_PER_SOL })],
      payer: fees,
    });
  }
}
await close();
