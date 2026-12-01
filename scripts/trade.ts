/**
 * Devnet rehearsal only: buy or sell from a second, hot, devnet-only wallet (keys/devnet-trader.json) and log
 * the fee paid against the schedule. Refuses to run on mainnet.
 *
 *   npm run trade -- --buy 0.05          buy with 0.05 SOL
 *   npm run trade -- --sell all          sell the trader's whole balance (or --sell 1000)
 */
import { appendFileSync, existsSync } from "node:fs";
import { CpAmm, getTokenProgram } from "@meteora-ag/cp-amm-sdk";
import { DAMM_V2_MIGRATION_FEE_ADDRESS, SwapMode, deriveDammV2PoolAddress, getCurrentPoint } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { NATIVE_MINT, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { cli, loadConfig, needDeployed, readDeployment } from "../src/config.js";
import { getConnection, txLink } from "../src/connection.js";
import { devnetWallet, sendTx } from "../src/ledger.js";
import { dbcClient, feeBpsAt, sol, tokens } from "../src/meteora.js";

const args = cli({ buy: { type: "string" }, sell: { type: "string" } });
if (args.cluster !== "devnet") throw new Error("trade.ts is the devnet rehearsal's hot wallet. It does not run on mainnet.");
if (!args.flags.buy === !args.flags.sell) throw new Error("Pass one of --buy <SOL> or --sell <tokens|all>.");

const config = loadConfig(args.cluster);
const deployment = readDeployment(args.cluster);
const pool = new PublicKey(needDeployed(deployment, "pool", "launch"));
const mint = new PublicKey(needDeployed(deployment, "ca", "launch"));
const connection = getConnection(args.cluster);
const client = dbcClient(connection);
const trader = devnetWallet(args.cluster, "TRADER");

const virtualPool = await client.state.getPool(pool);
if (!virtualPool) throw new Error("Pool not found.");
const poolConfig = await client.state.getPoolConfig(virtualPool.poolState.config);
if (!poolConfig) throw new Error("Config not found.");
const decimals = poolConfig.tokenDecimal;
const selling = Boolean(args.flags.sell);
const ata = getAssociatedTokenAddressSync(mint, trader.publicKey);

// after graduation the curve is closed and trading happens on the DAMM v2 pool
if (virtualPool.poolState.isMigrated) {
  const dammPool = deriveDammV2PoolAddress(DAMM_V2_MIGRATION_FEE_ADDRESS[poolConfig.migrationFeeOption], mint, NATIVE_MINT);
  const amm = new CpAmm(connection);
  const state = await amm.fetchPoolState(dammPool);
  const held = new BN((await connection.getTokenAccountBalance(ata).catch(() => null))?.value.amount ?? "0");
  const amount = selling
    ? args.flags.sell === "all" ? held : new BN(Math.round(Number(args.flags.sell) * 10 ** decimals))
    : new BN(Math.round(Number(args.flags.buy) * LAMPORTS_PER_SOL));
  const result = await sendTx({
    cli: args,
    connection,
    title: selling ? "Rehearsal sell on the graduated pool" : "Rehearsal buy on the graduated pool",
    details: [["DAMM v2 pool", dammPool.toBase58()], ["trader", trader.publicKey.toBase58()], ["in", selling ? `${tokens(amount, decimals)} tokens` : `${sol(amount)} SOL`]],
    build: async () =>
      (
        await amm.swap({
          payer: trader.publicKey,
          pool: dammPool,
          inputTokenMint: selling ? mint : NATIVE_MINT,
          outputTokenMint: selling ? NATIVE_MINT : mint,
          amountIn: amount,
          minimumAmountOut: new BN(0), // a rehearsal on devnet: no slippage guard
          tokenAMint: state.tokenAMint,
          tokenBMint: state.tokenBMint,
          tokenAVault: state.tokenAVault,
          tokenBVault: state.tokenBVault,
          tokenAProgram: getTokenProgram(state.tokenAFlag),
          tokenBProgram: getTokenProgram(state.tokenBFlag),
          referralTokenAccount: null,
          poolState: state,
        })
      ).instructions,
    payer: trader,
  });
  process.exit(result.signature ? 0 : 1);
}

let amountIn: BN;
if (selling) {
  const held = new BN((await connection.getTokenAccountBalance(ata)).value.amount);
  amountIn = args.flags.sell === "all" ? held : new BN(Math.round(Number(args.flags.sell) * 10 ** decimals));
} else {
  amountIn = new BN(Math.round(Number(args.flags.buy) * LAMPORTS_PER_SOL));
}

const currentPoint = await getCurrentPoint(connection, poolConfig.activationType);
const elapsed = currentPoint.sub(virtualPool.poolState.activationPoint).toNumber();
const quote = client.pool.swapQuote2({
  virtualPool,
  config: poolConfig,
  swapBaseForQuote: selling,
  amountIn,
  slippageBps: 300,
  currentPoint,
  // a buy takes what the curve can still sell: the last buy before graduation is a partial fill
  swapMode: selling ? SwapMode.ExactIn : SwapMode.PartialFill,
});
// with fees taken in SOL: on a buy the fee comes off the SOL in, on a sell off the SOL out
const fee = quote.tradingFee.add(quote.protocolFee);
const gross = selling ? quote.outputAmount.add(fee) : amountIn;
const feeBps = (fee.muln(1_000_000).div(gross).toNumber() / 100).toFixed(1);
const scheduled = feeBpsAt(config, elapsed).toFixed(1);

const before = selling ? await connection.getBalance(trader.publicKey) : Number((await connection.getTokenAccountBalance(ata).catch(() => null))?.value.amount ?? 0);

const result = await sendTx({
  cli: args,
  connection,
  title: selling ? "Rehearsal sell" : "Rehearsal buy",
  details: [
    ["pool", pool.toBase58()],
    ["trader", trader.publicKey.toBase58()],
    ["in", selling ? `${tokens(amountIn, decimals)} tokens` : `${sol(amountIn)} SOL`],
    ["quoted out", selling ? `${sol(quote.outputAmount)} SOL` : `${tokens(quote.outputAmount, decimals)} tokens`],
    ["seconds since open", String(elapsed)],
    ["scheduled base fee", `${scheduled} bps`],
    ["quoted fee", `${sol(fee)} SOL = ${feeBps} bps (base + dynamic)`],
  ],
  build: async () =>
    (
      await client.pool.swap2({
        owner: trader.publicKey,
        pool,
        swapBaseForQuote: selling,
        referralTokenAccount: null,
        swapMode: selling ? SwapMode.ExactIn : SwapMode.PartialFill,
        amountIn,
        minimumAmountOut: quote.minimumAmountOut,
      })
    ).instructions,
  payer: trader,
});
if (!result.signature) process.exit(0);

const after = selling ? await connection.getBalance(trader.publicKey) : Number((await connection.getTokenAccountBalance(ata)).value.amount);
const received = selling ? `${(after - before) / LAMPORTS_PER_SOL} SOL` : `${tokens(new BN(after - before), decimals)} tokens`;
console.log(`  received ${received} · fee ${feeBps} bps against a scheduled ${scheduled} bps at ${elapsed} s`);

const csv = "rehearsal-trades.csv";
if (!existsSync(csv)) appendFileSync(csv, "date,side,seconds_since_open,amount_in,received,scheduled_base_fee_bps,fee_paid_bps,fee_sol,tx\n");
appendFileSync(
  csv,
  [new Date().toISOString(), selling ? "sell" : "buy", elapsed, selling ? tokens(amountIn, decimals).replace(/,/g, "") : sol(amountIn), received.split(" ")[0].replace(/,/g, ""), scheduled, feeBps, sol(fee), txLink(args.cluster, result.signature)].join(",") + "\n",
);
