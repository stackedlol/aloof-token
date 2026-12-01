/**
 * Create the ALOOF Club collection (Metaplex Core). Signed by FEES, which owns it.
 *
 *   npm run club-collection -- --cluster devnet
 */
import { existsSync, readFileSync } from "node:fs";
import { createCollection } from "@metaplex-foundation/mpl-core";
import { generateSigner } from "@metaplex-foundation/umi";
import { clubUmi, sendBuilder } from "../src/club.js";
import { cli, confirmMainnet, loadConfig, need, readDeployment, writeDeployment } from "../src/config.js";
import { addressLink, getConnection } from "../src/connection.js";
import { openSigners } from "../src/ledger.js";

const args = cli({ force: { type: "boolean" } });
const config = loadConfig(args.cluster);
const deployment = readDeployment(args.cluster);
if (deployment.club?.collection && !args.flags.force && !args.dryRun) {
  console.log(`  The collection already exists: ${deployment.club.collection}`);
  process.exit(0);
}
const itemsFile = `club/items.${args.cluster}.json`;
if (!existsSync(itemsFile)) throw new Error(`${itemsFile} is missing. Run upload-metadata first.`);
const { collectionUri } = JSON.parse(readFileSync(itemsFile, "utf8"));
const name = need<string>(config, "club.name");

await confirmMainnet(args.cluster, `create the ${name} collection (FEES signs)`, "CLUB");
const connection = getConnection(args.cluster);
const { fees, close } = await openSigners(args, { fees: true });
const umi = clubUmi(args.cluster, fees.publicKey);
const collection = generateSigner(umi);

const result = await sendBuilder(
  {
    cli: args,
    connection,
    title: `Create the ${name} collection`,
    details: [
      ["collection", collection.publicKey],
      ["name", name],
      ["uri", collectionUri],
      ["update authority", `${fees.publicKey.toBase58()} (FEES)`],
    ],
    payer: fees,
    priorityMicroLamports: config.tx?.priorityMicroLamports,
  },
  createCollection(umi, { collection, name, uri: collectionUri }),
  [["COLLECTION", collection]],
);
await close();
if (result.signature) {
  writeDeployment(args.cluster, { club: { ...deployment.club, collection: collection.publicKey, collectionTx: result.signature } });
  console.log(`  collection ${addressLink(args.cluster, collection.publicKey)}`);
}
