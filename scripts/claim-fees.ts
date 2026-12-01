/**
 * Claim trading fees to FEES. Signed by FEES.
 *   before graduation   the partner's share of the curve's trading fees
 *   after graduation    also the surplus above the threshold, and the fees of the locked DAMM v2 position
 * Each claim is appended to fees.csv (date, SOL, ALOOF, tx): the tax log. Commit it.
 *
 *   npm run claim-fees -- --cluster devnet
 */
import { appendFileSync, existsSync } from "node:fs";
import { CpAmm, getTokenProgram, getUnClaimLpFee } from "@meteora-ag/cp-amm-sdk";
import { DAMM_V2_MIGRATION_FEE_ADDRESS, deriveDammV2PoolAddress } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { NATIVE_MINT } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { cli, confirmMainnet, loadConfig, needDeployed, readDeployment } from "../src/config.js";
import { getConnection, txLink } from "../src/connection.js";
import { openSigners, sendTx } from "../src/ledger.js";
import { dbcClient, sol, tokens } from "../src/meteora.js";

const args = cli();
const config = loadConfig(args.cluster);
const deployment = readDeployment(args.cluster);
const pool = new PublicKey(needDeployed(deployment, "pool", "launch"));
const mint = new PublicKey(needDeployed(deployment, "ca", "launch"));

await confirmMainnet(args.cluster, "claim trading fees to FEES", "CLAIM");

const connection = getConnection(args.cluster);
const client = dbcClient(connection);
const { fees, close } = await openSigners(args, { fees: true });
const priorityMicroLamports = config.tx?.priorityMicroLamports;

const virtualPool = await client.state.getPool(pool);
if (!virtualPool) throw new Error("Pool not found.");
const poolConfig = await client.state.getPoolConfig(virtualPool.poolState.config);
if (!poolConfig) throw new Error("Config not found.");
if (!poolConfig.feeClaimer.equals(fees.publicKey)) {
  throw new Error(`The fee claimer is ${poolConfig.feeClaimer.toBase58()}, not this signer (${fees.publicKey.toBase58()}).`);
}
const decimals = poolConfig.tokenDecimal;

function log(source: string, lamports: BN, base: BN, signature: string) {
  const file = "fees.csv";
  if (!existsSync(file)) appendFileSync(file, "date,cluster,source,amount_sol,amount_aloof,tx\n");
  appendFileSync(file, [new Date().toISOString(), args.cluster, source, sol(lamports), tokens(base, decimals).replace(/,/g, ""), txLink(args.cluster, signature)].join(",") + "\n");
  console.log(`  fees.csv: ${source} · ${sol(lamports)} SOL · ${tokens(base, decimals)} ALOOF`);
}

// 1. the curve's trading fees (the partner's 80%; Meteora keeps 20%)
const { current } = await client.state.getPoolFeeMetrics(pool);
if (current.partnerQuoteFee.isZero() && current.partnerBaseFee.isZero()) {
  console.log("  curve: nothing to claim");
} else {
  const result = await sendTx({
    cli: args,
    connection,
    title: "Claim partner trading fees (curve)",
    details: [
      ["pool", pool.toBase58()],
      ["claimer / receiver", `${fees.publicKey.toBase58()} (FEES)`],
      ["SOL", sol(current.partnerQuoteFee)],
      ["ALOOF", tokens(current.partnerBaseFee, decimals)],
    ],
    build: async () =>
      (
        await client.partner.claimPartnerTradingFee({
          pool,
          feeClaimer: fees.publicKey,
          payer: fees.publicKey,
          maxBaseAmount: current.partnerBaseFee,
          maxQuoteAmount: current.partnerQuoteFee,
        })
      ).instructions,
    payer: fees,
    priorityMicroLamports,
  });
  if (result.signature) log("curve", current.partnerQuoteFee, current.partnerBaseFee, result.signature);
}

if (!virtualPool.poolState.isMigrated) {
  console.log("  not graduated yet: no surplus, no DAMM v2 position");
  await close();
  process.exit(0);
}

// 2. the surplus: SOL the last buy pushed past the threshold. Paid once.
const surplus = await client.state.getPoolSurplus(pool);
if (!surplus.partnerWithdrawn && !surplus.partner.isZero()) {
  const result = await sendTx({
    cli: args,
    connection,
    title: "Withdraw partner surplus (above the graduation threshold)",
    details: [["pool", pool.toBase58()], ["receiver", `${fees.publicKey.toBase58()} (FEES)`], ["SOL", sol(surplus.partner)]],
    build: async () => (await client.partner.partnerWithdrawSurplus({ feeClaimer: fees.publicKey, pool })).instructions,
    payer: fees,
    priorityMicroLamports,
  });
  if (result.signature) log("surplus", surplus.partner, new BN(0), result.signature);
}

// 3. the locked DAMM v2 position: liquidity is locked for good, its fees are claimable
const dammPool = deriveDammV2PoolAddress(DAMM_V2_MIGRATION_FEE_ADDRESS[poolConfig.migrationFeeOption], mint, NATIVE_MINT);
const amm = new CpAmm(connection);
const poolState = await amm.fetchPoolState(dammPool);
const positions = await amm.getUserPositionByPool(dammPool, fees.publicKey);
if (positions.length === 0) console.log(`  DAMM v2 ${dammPool.toBase58()}: FEES holds no position`);
for (const { position, positionNftAccount, positionState } of positions) {
  const unclaimed = getUnClaimLpFee(poolState, positionState);
  const [base, quote] = poolState.tokenAMint.equals(mint) ? [unclaimed.feeTokenA, unclaimed.feeTokenB] : [unclaimed.feeTokenB, unclaimed.feeTokenA];
  if (base.isZero() && quote.isZero()) {
    console.log(`  DAMM v2 position ${position.toBase58()}: nothing to claim`);
    continue;
  }
  const result = await sendTx({
    cli: args,
    connection,
    title: "Claim DAMM v2 position fees (locked LP)",
    details: [
      ["DAMM v2 pool", dammPool.toBase58()],
      ["position", position.toBase58()],
      ["owner / receiver", `${fees.publicKey.toBase58()} (FEES)`],
      ["SOL", sol(quote)],
      ["ALOOF", tokens(base, decimals)],
    ],
    build: async () =>
      (
        await amm.claimPositionFee({
          owner: fees.publicKey,
          position,
          pool: dammPool,
          positionNftAccount,
          tokenAMint: poolState.tokenAMint,
          tokenBMint: poolState.tokenBMint,
          tokenAVault: poolState.tokenAVault,
          tokenBVault: poolState.tokenBVault,
          tokenAProgram: getTokenProgram(poolState.tokenAFlag),
          tokenBProgram: getTokenProgram(poolState.tokenBFlag),
        })
      ).instructions,
    payer: fees,
    priorityMicroLamports,
  });
  if (result.signature) log("damm-v2", quote, base, result.signature);
}
await close();
