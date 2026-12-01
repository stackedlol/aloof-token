/**
 * Launch: create the pool (which mints the coin) and buy the dev bag in the same transaction, so the dev-bag buy
 * is the first trade. Signed by DEV (Ledger) and MINT (the throwaway key from grind-mint).
 *
 *   npm run launch -- --cluster devnet
 *   npm run launch -- --cluster mainnet       asks for typed confirmation
 */
import { deriveDbcPoolAddress, getCurrentPoint } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { NATIVE_MINT, getAssociatedTokenAddressSync, getMint } from "@solana/spl-token";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { cli, confirmMainnet, loadConfig, need, needDeployed, needNumber, readDeployment, writeDeployment } from "../src/config.js";
import { addressLink, getConnection, tokenLink, txLink } from "../src/connection.js";
import { keypairSigner, loadKeypair, openSigners, sendTx } from "../src/ledger.js";
import { dbcClient, sol, tokens } from "../src/meteora.js";

const args = cli();
const config = loadConfig(args.cluster);
const deployment = readDeployment(args.cluster);

if (deployment.pool && !args.dryRun) {
  console.log(`  Already launched on ${args.cluster}: CA ${deployment.ca}, pool ${deployment.pool}.`);
  process.exit(0);
}

const configAddress = new PublicKey(needDeployed(deployment, "config", "create-config"));
const uri = needDeployed(deployment, "metadataUri", "upload-metadata");
const name = need<string>(config, "token.name");
const symbol = need<string>(config, "token.symbol");
// the dev bag is set one of two ways: a fixed amount of SOL to spend, or a share of supply to end up with
const buySol = typeof config.devBag?.buySol === "number" ? (config.devBag.buySol as number) : null;
const wantPercent = buySol === null ? needNumber(config, "devBag.percentOfSupply") : null;
const slippageBps = needNumber(config, "devBag.slippageBps");

const mint = loadKeypair(`mint-${args.cluster}.json`);
if (!mint) throw new Error(`keys/mint-${args.cluster}.json is missing. Run grind-mint first.`);

await confirmMainnet(args.cluster, `create the ${symbol} pool at ${mint.publicKey.toBase58()} and buy the dev bag (DEV + MINT sign)`);

const connection = getConnection(args.cluster);
const client = dbcClient(connection);
const { dev, close } = await openSigners(args, { dev: true });

const poolConfig = await client.state.getPoolConfig(configAddress);
if (!poolConfig) throw new Error(`Config ${configAddress.toBase58()} is not on ${args.cluster}.`);
if (deployment.fees && !poolConfig.feeClaimer.equals(new PublicKey(deployment.fees))) {
  throw new Error("The config's fee claimer is not the FEES address in deployments. Wrong config.");
}
if (await connection.getAccountInfo(mint.publicKey)) {
  throw new Error(`${mint.publicKey.toBase58()} already exists on ${args.cluster}. This mint key has been used.`);
}

// the dev bag, bought at the minimum fee because it is the first swap
const decimals = poolConfig.tokenDecimal;
const supply = poolConfig.preMigrationTokenSupply;
const first = {
  config: poolConfig,
  swapBaseForQuote: false,
  eligibleForFirstSwapWithMinFee: Boolean(poolConfig.enableFirstSwapWithMinFee),
  currentPoint: await getCurrentPoint(connection, poolConfig.activationType),
};
const quote =
  buySol !== null
    ? client.pool.getQuoteFromInputAmount({ ...first, amountIn: new BN(Math.round(buySol * LAMPORTS_PER_SOL)) })
    : client.pool.getQuoteFromOutputAmount({ ...first, amountOut: supply.mul(new BN(Math.round(wantPercent! * 10_000))).div(new BN(1_000_000)) });
const bagTokens = quote.outputAmount;
const bagPercent = bagTokens.muln(1_000_000).div(supply).toNumber() / 10_000;
const buyAmount = quote.includedFeeInputAmount;
const minimumAmountOut = bagTokens.mul(new BN(10_000 - slippageBps)).div(new BN(10_000));
const feePaid = quote.tradingFee.add(quote.protocolFee);

const balance = await connection.getBalance(dev.publicKey);
const needed = buyAmount.toNumber() + 0.05 * LAMPORTS_PER_SOL;
if (balance < needed) {
  throw new Error(`DEV holds ${balance / LAMPORTS_PER_SOL} SOL; the launch needs about ${needed / LAMPORTS_PER_SOL} SOL (dev bag + rent + fees).`);
}

const pool = deriveDbcPoolAddress(NATIVE_MINT, mint.publicKey, configAddress);

const result = await sendTx({
  cli: args,
  connection,
  title: `Launch ${symbol}: create pool + dev-bag first buy`,
  details: [
    ["CA (base mint)", mint.publicKey.toBase58()],
    ["name / symbol", `${name} / ${symbol}`],
    ["metadata uri", uri],
    ["config", configAddress.toBase58()],
    ["pool", pool.toBase58()],
    ["creator / buyer", `${dev.publicKey.toBase58()} (DEV)`],
    ["dev bag", `${tokens(bagTokens, decimals)} ${symbol} = ${bagPercent.toFixed(2)}% of supply`],
    ["SOL spent", `${sol(buyAmount)} SOL (includes ${sol(feePaid)} SOL fee at the minimum rate)`],
    ["minimum out", `${tokens(minimumAmountOut, decimals)} ${symbol} (${slippageBps / 100}% slippage)`],
    ["DEV balance", `${balance / LAMPORTS_PER_SOL} SOL`],
  ],
  build: async () =>
    (
      await client.creator.createPoolWithFirstBuy({
        createPoolParam: {
          baseMint: mint.publicKey,
          config: configAddress,
          name,
          symbol,
          uri,
          payer: dev.publicKey,
          poolCreator: dev.publicKey,
        },
        firstBuyParam: {
          buyer: dev.publicKey,
          buyAmount,
          minimumAmountOut,
          referralTokenAccount: null,
        },
      })
    ).instructions,
  payer: dev,
  cosigners: [keypairSigner("MINT", mint)],
  priorityMicroLamports: config.tx?.priorityMicroLamports,
});
await close();
if (!result.signature) process.exit(0);

// what landed
const poolState = await client.state.getPool(pool);
if (!poolState) throw new Error("The pool is not on chain after confirmation.");
const mintInfo = await getMint(connection, mint.publicKey);
const bag = await connection.getTokenAccountBalance(getAssociatedTokenAddressSync(mint.publicKey, dev.publicKey));
const block = await connection.getTransaction(result.signature, { maxSupportedTransactionVersion: 0 });

console.log("  launched");
console.log(`    CA        ${mint.publicKey.toBase58()}  ${tokenLink(args.cluster, mint.publicKey.toBase58())}`);
console.log(`    pool      ${pool.toBase58()}  ${addressLink(args.cluster, pool.toBase58())}`);
console.log(`    dev bag   ${bag.value.uiAmountString} ${symbol} in ${dev.publicKey.toBase58()}`);
console.log(`    supply    ${tokens(new BN(mintInfo.supply.toString()), decimals)} · mint authority ${mintInfo.mintAuthority?.toBase58() ?? "none"} · freeze authority ${mintInfo.freezeAuthority?.toBase58() ?? "none"}`);
console.log(`    first trade landed: ${poolState.poolState.hasSwap ? "yes" : "NO"}`);
console.log(`    tx        ${txLink(args.cluster, result.signature)}`);

writeDeployment(args.cluster, {
  ca: mint.publicKey.toBase58(),
  pool: pool.toBase58(),
  config: configAddress.toBase58(),
  fees: poolConfig.feeClaimer.toBase58(),
  dev: dev.publicKey.toBase58(),
  devBagTokens: bag.value.uiAmountString,
  devBagPercent: bagPercent,
  launchTx: result.signature,
  launchedAt: String(block?.blockTime ?? Math.floor(Date.now() / 1000)),
});
if (args.cluster === "mainnet") {
  console.log("\n  Next: set PUBLIC_SHOW_CA=true on the site and redeploy; commit deployments/solana.json.");
}
