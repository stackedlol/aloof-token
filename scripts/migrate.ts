/**
 * Graduate the pool to DAMM v2 by hand. On mainnet Meteora's migrator keeper does this on its own once the
 * threshold is reached; this script is for devnet, where the keeper may not run, and a fallback. Anyone can call
 * it: the payer only pays rent and fees, and the LP goes where the config says (FEES, permanently locked).
 *
 *   npm run migrate -- --cluster devnet
 */
import { PublicKey } from "@solana/web3.js";
import { cli, confirmMainnet, loadConfig, needDeployed, readDeployment, writeDeployment } from "../src/config.js";
import { getConnection } from "../src/connection.js";
import { openSigners, sendTx, web3Signer } from "../src/ledger.js";
import { dbcClient, sol } from "../src/meteora.js";

const args = cli();
const config = loadConfig(args.cluster);
const deployment = readDeployment(args.cluster);
const pool = new PublicKey(needDeployed(deployment, "pool", "launch"));
const connection = getConnection(args.cluster);
const client = dbcClient(connection);

const virtualPool = await client.state.getPool(pool);
if (!virtualPool) throw new Error("Pool not found.");
if (virtualPool.poolState.isMigrated) {
  console.log("  Already graduated. Run status.");
  process.exit(0);
}
const threshold = await client.state.getPoolMigrationQuoteThreshold(pool);
if (virtualPool.poolState.quoteReserve.lt(threshold)) {
  throw new Error(`Not at the threshold yet: ${sol(virtualPool.poolState.quoteReserve)} of ${sol(threshold)} SOL raised.`);
}

await confirmMainnet(args.cluster, "migrate the pool to DAMM v2 by hand (FEES pays)", "MIGRATE");
const { fees, close } = await openSigners(args, { fees: true });

// built once: the two position NFT mints are new keypairs that must sign this exact transaction
const built = await client.migration.migrateToDammV2({ payer: fees.publicKey, pool });
const result = await sendTx({
  cli: args,
  connection,
  title: "Migrate to DAMM v2",
  details: [
    ["pool", pool.toBase58()],
    ["payer", `${fees.publicKey.toBase58()} (FEES)`],
    ["position NFT 1", built.firstPositionNftKeypair.publicKey.toBase58()],
    ["position NFT 2", built.secondPositionNftKeypair.publicKey.toBase58()],
  ],
  build: async () => built.transaction.instructions,
  payer: fees,
  cosigners: [web3Signer("NFT-1", built.firstPositionNftKeypair), web3Signer("NFT-2", built.secondPositionNftKeypair)],
  priorityMicroLamports: config.tx?.priorityMicroLamports,
});
await close();
if (result.signature) {
  writeDeployment(args.cluster, { migrateTx: result.signature });
  console.log("  Graduated. Run status to see the DAMM v2 pool and the locked position.");
}
