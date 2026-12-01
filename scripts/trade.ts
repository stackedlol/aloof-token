/**
 * Devnet rehearsal only: buy or sell from a second, hot, devnet-only wallet (keys/devnet-trader.json) and log
 * the fee paid against the schedule. Refuses to run on mainnet.
 *
 *   npm run trade -- --buy 0.05          buy with 0.05 SOL
 *   npm run trade -- --sell all          sell the trader's whole balance (or --sell 1000)
 */
import { appendFileSync, existsSync } from "node:fs";
import { SwapMode, getCurrentPoint } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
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
  swapMode: SwapMode.ExactIn,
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
        swapMode: SwapMode.ExactIn,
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
