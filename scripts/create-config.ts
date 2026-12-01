/**
 * Create the Meteora DBC config: our rules. Signed by FEES, which becomes the fee claimer and leftover receiver.
 * Creating a pool with this config (launch.ts) mints the coin. The config is reused for future ATTENTION coins.
 *
 *   npm run create-config -- --cluster devnet
 *   npm run create-config -- --cluster mainnet       asks for typed confirmation
 */
import { NATIVE_MINT } from "@solana/spl-token";
import { Keypair } from "@solana/web3.js";
import { cli, confirmMainnet, loadConfig, need, needNumber, readDeployment, writeDeployment } from "../src/config.js";
import { addressLink, getConnection } from "../src/connection.js";
import { keypairSigner, openSigners, sendTx } from "../src/ledger.js";
import { buildConfigParameters, dbcClient, endingFeeBps, feeBpsAt, sol } from "../src/meteora.js";

const args = cli({ force: { type: "boolean" } });
const config = loadConfig(args.cluster);
const params = buildConfigParameters(config); // stops here on any open TODO(andrew)

const existing = readDeployment(args.cluster).config;
if (existing && !args.flags.force && !args.dryRun) {
  console.log(`  deployments already has a config: ${existing}`);
  console.log("  Pass --force to create another one.");
  process.exit(0);
}

const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`;
const decay = needNumber(config, "fees.decaySeconds");
const lp = config.migration.lp;

console.log(`\n  The config, from config/aloof.json · ${args.cluster}\n`);
const rows: Array<[string, string]> = [
  ["quote token", "SOL (wrapped SOL mint)"],
  ["token type", "SPL · 6 decimals".replace("6", String(config.token.decimals))],
  ["total supply", needNumber(config, "token.totalSupply").toLocaleString()],
  ["update authority", "immutable"],
  ["base fee", `${need(config, "fees.mode")} scheduler · ${pct(config.fees.startingFeeBps)} → ${pct(endingFeeBps(params))} over ${decay} s, ${config.fees.periods} steps`],
  ["activation", "timestamp"],
  ["dynamic fee", config.fees.dynamicFee ? "on (capped by Meteora at 20% of the base fee)" : "off"],
  ["fees taken in", config.fees.collectFeeMode === "quote" ? "SOL only" : "the output token"],
  ["creator fee share", `${config.fees.creatorTradingFeePercent}%`],
  ["first swap min fee", config.fees.firstSwapAtMinFee ? "on (the dev-bag buy skips the sniper fee)" : "off"],
  ["pool creation fee", `${config.fees.poolCreationFeeSol} SOL`],
  ["start market cap", `${needNumber(config, "curve.initialMarketCapSol")} SOL`],
  ["graduation mcap", `${needNumber(config, "curve.migrationMarketCapSol")} SOL`],
  ["SOL raised to grad", `${sol(params.migrationQuoteThreshold)} SOL (the migration quote threshold, derived)`],
  ["migration", "DAMM v2"],
  ["migration fee", `${config.migration.feePercent}%`],
  ["LP after migration", `partner ${lp.partnerPermanentLockedPercent}% permanently locked · partner ${lp.partnerPercent}% free · creator ${lp.creatorPermanentLockedPercent + lp.creatorPercent}%`],
  ["migrated pool fee", `${pct(config.migration.pool.feeBps)} · dynamic fee ${config.migration.pool.dynamicFee ? "on" : "off"}`],
];
for (const [k, v] of rows) console.log(`  ${k.padEnd(20)} ${v}`);

console.log("\n  fee schedule (base fee, seconds after the pool opens)");
const marks = [0, 0.1, 0.25, 0.5, 0.75, 1, 1.5].map((f) => Math.round(decay * f));
console.log("  " + marks.map((t) => `${t} s ${pct(Math.round(feeBpsAt(config, t)))}`).join("   "));

await confirmMainnet(args.cluster, "create the Meteora DBC config (FEES signs)");

const connection = getConnection(args.cluster);
const client = dbcClient(connection);
const { fees, close } = await openSigners(args, { fees: true });
const configKey = Keypair.generate(); // the config's address; signs its own creation and controls nothing

const result = await sendTx({
  cli: args,
  connection,
  title: "Create Meteora DBC config",
  details: [
    ["config address", configKey.publicKey.toBase58()],
    ["fee claimer", `${fees.publicKey.toBase58()} (FEES)`],
    ["leftover receiver", `${fees.publicKey.toBase58()} (FEES)`],
    ["quote mint", NATIVE_MINT.toBase58()],
  ],
  build: async () =>
    (
      await client.partner.createConfig2({
        ...params,
        config: configKey.publicKey,
        feeClaimer: fees.publicKey,
        leftoverReceiver: fees.publicKey,
        quoteMint: NATIVE_MINT,
        payer: fees.publicKey,
      })
    ).instructions,
  payer: fees,
  cosigners: [keypairSigner("CONFIG", configKey)],
  priorityMicroLamports: config.tx?.priorityMicroLamports,
});
await close();
if (!result.signature) process.exit(0);

// read it back from the chain: what was created is what was asked for
const onChain = await client.state.getPoolConfig(configKey.publicKey);
if (!onChain) throw new Error("The config is not on chain after confirmation.");
const checks: Array<[string, boolean]> = [
  ["fee claimer is FEES", onChain.feeClaimer.equals(fees.publicKey)],
  ["leftover receiver is FEES", onChain.leftoverReceiver.equals(fees.publicKey)],
  ["quote mint is SOL", onChain.quoteMint.equals(NATIVE_MINT)],
  ["token update authority immutable", onChain.tokenUpdateAuthority === 1],
  ["migration to DAMM v2", onChain.migrationOption === 1],
  ["partner LP 100% permanently locked", onChain.partnerPermanentLockedLiquidityPercentage === lp.partnerPermanentLockedPercent],
  ["creator fee share 0", onChain.creatorTradingFeePercentage === config.fees.creatorTradingFeePercent],
  ["first swap at min fee", Boolean(onChain.enableFirstSwapWithMinFee) === config.fees.firstSwapAtMinFee],
  ["threshold matches", onChain.migrationQuoteThreshold.eq(params.migrationQuoteThreshold)],
];
console.log("  read back from the chain");
for (const [label, ok] of checks) console.log(`    ${ok ? "ok  " : "FAIL"} ${label}`);
if (checks.some(([, ok]) => !ok)) throw new Error("The on-chain config does not match config/aloof.json. Do not launch with it.");

writeDeployment(args.cluster, {
  config: configKey.publicKey.toBase58(),
  fees: fees.publicKey.toBase58(),
  configTx: result.signature,
  migrationQuoteThresholdSol: sol(params.migrationQuoteThreshold),
});
console.log(`  config ${addressLink(args.cluster, configKey.publicKey.toBase58())}`);
