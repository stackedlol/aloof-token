/**
 * Where things stand. Reads the chain; signs nothing.
 *
 *   npm run status -- --cluster devnet
 */
import { CpAmm, getUnClaimLpFee } from "@meteora-ag/cp-amm-sdk";
import { DAMM_V2_MIGRATION_FEE_ADDRESS, deriveDammV2PoolAddress, getCurrentPoint } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { NATIVE_MINT, getAssociatedTokenAddressSync, getMint } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { cli, loadConfig, openValues, readDeployment } from "../src/config.js";
import { addressLink, getConnection, tokenLink } from "../src/connection.js";
import { dbcClient, feeBpsAt, sol, tokens } from "../src/meteora.js";

const args = cli();
const config = loadConfig(args.cluster);
const deployment = readDeployment(args.cluster);
const line = (k: string, v: string) => console.log(`  ${k.padEnd(20)} ${v}`);

console.log(`\n  $ALOOF · ${args.cluster}\n`);
const open = openValues(config);
if (open.length) line("open in config", open.join(", "));
line("FEES", deployment.fees ?? "not set (run addresses)");
line("DEV", deployment.dev ?? "not set (run addresses)");
line("config", deployment.config ?? "not created (run create-config)");
if (!deployment.pool) {
  line("pool", "not launched");
  console.log();
  process.exit(0);
}

const connection = getConnection(args.cluster);
const client = dbcClient(connection);
const pool = new PublicKey(deployment.pool);
const mint = new PublicKey(deployment.ca);
const virtualPool = await client.state.getPool(pool);
if (!virtualPool) throw new Error("Pool not found on chain.");
const state = virtualPool.poolState;
const poolConfig = (await client.state.getPoolConfig(state.config))!;
const decimals = poolConfig.tokenDecimal;

line("CA", `${mint.toBase58()}  ${tokenLink(args.cluster, mint.toBase58())}`);
line("pool", `${pool.toBase58()}  ${addressLink(args.cluster, pool.toBase58())}`);

// the fee right now
const now = await getCurrentPoint(connection, poolConfig.activationType);
const elapsed = now.sub(state.activationPoint).toNumber();
const migrated = Boolean(state.isMigrated);
if (migrated) line("fee now", `${config.migration.pool.feeBps / 100}% on the graduated pool`);
else line("fee now", `${(feeBpsAt(config, elapsed) / 100).toFixed(2)}% base (${elapsed} s after open) + dynamic`);

// curve progress toward the threshold
const threshold = poolConfig.migrationQuoteThreshold;
const progress = Math.min(1, await client.state.getPoolQuoteTokenCurveProgress(pool));
line("curve", `${sol(state.quoteReserve)} of ${sol(threshold)} SOL raised · ${(progress * 100).toFixed(1)}%`);

// fees
const { current, total } = await client.state.getPoolFeeMetrics(pool);
line("fees claimable", `${sol(current.partnerQuoteFee)} SOL · ${tokens(current.partnerBaseFee, decimals)} ALOOF (curve)`);
line("fees lifetime", `${sol(total.totalTradingQuoteFee)} SOL · ${tokens(total.totalTradingBaseFee, decimals)} ALOOF (curve, FEES' share: claimed + claimable)`);

// graduation
line("graduated", migrated ? "yes" : state.quoteReserve.gte(threshold) ? "threshold reached, waiting for the migrator" : "no");
if (migrated) {
  const dammPool = deriveDammV2PoolAddress(DAMM_V2_MIGRATION_FEE_ADDRESS[poolConfig.migrationFeeOption], mint, NATIVE_MINT);
  line("DAMM v2 pool", `${dammPool.toBase58()}  ${addressLink(args.cluster, dammPool.toBase58())}`);
  const amm = new CpAmm(connection);
  const poolState = await amm.fetchPoolState(dammPool);
  const positions = deployment.fees ? await amm.getUserPositionByPool(dammPool, new PublicKey(deployment.fees)) : [];
  for (const { position, positionState } of positions) {
    const fee = getUnClaimLpFee(poolState, positionState);
    const [base, quote] = poolState.tokenAMint.equals(mint) ? [fee.feeTokenA, fee.feeTokenB] : [fee.feeTokenB, fee.feeTokenA];
    const locked = positionState.permanentLockedLiquidity;
    const free = positionState.unlockedLiquidity.add(positionState.vestedLiquidity);
    const lock = free.isZero() && !locked.isZero() ? "100% permanently locked" : `locked ${locked.toString()} · NOT locked ${free.toString()}`;
    line("locked LP", `position ${position.toBase58()} · ${lock}`);
    line("LP fees claimable", `${sol(quote)} SOL · ${tokens(base, decimals)} ALOOF`);
  }
  const surplus = await client.state.getPoolSurplus(pool);
  if (!surplus.partnerWithdrawn && !surplus.partner.isZero()) line("surplus claimable", `${sol(surplus.partner)} SOL`);
}

// the dev bag, and what the club has burned
const mintInfo = await getMint(connection, mint);
const supplyNow = new BN(mintInfo.supply.toString());
const supplyAtMint = poolConfig.preMigrationTokenSupply;
if (deployment.dev) {
  const ata = getAssociatedTokenAddressSync(mint, new PublicKey(deployment.dev));
  const bag = await connection.getTokenAccountBalance(ata).catch(() => null);
  const raw = new BN(bag?.value.amount ?? "0");
  const share = (raw.muln(1_000_000).div(supplyAtMint).toNumber() / 10_000).toFixed(2);
  line("dev bag", `${tokens(raw, decimals)} ALOOF (${share}% of supply) · bought ${deployment.devBagTokens}`);
}
line("supply", `${tokens(supplyNow, decimals)} · mint authority ${mintInfo.mintAuthority?.toBase58() ?? "none"}`);
line("burned", `${tokens(supplyAtMint.sub(supplyNow), decimals)} ALOOF (the club burns what is spent on cats)`);
console.log();
