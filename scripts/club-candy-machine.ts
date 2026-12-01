/**
 * Create the Candy Machine and its guards. Signed by FEES, which owns both. The mint starts closed: the start
 * date sits in the year 2100 until club-price --open.
 *
 *   npm run club-candy-machine -- --cluster devnet
 */
import { existsSync, readFileSync } from "node:fs";
import { create, findCandyGuardPda } from "@metaplex-foundation/mpl-core-candy-machine";
import { generateSigner, publicKey, some } from "@metaplex-foundation/umi";
import { getMint } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { clubGuards, clubUmi, paymentAccount, paymentMode, sendBuilder } from "../src/club.js";
import { cli, confirmMainnet, loadConfig, need, needDeployed, needNumber, readDeployment, writeDeployment } from "../src/config.js";
import { addressLink, getConnection } from "../src/connection.js";
import { openSigners } from "../src/ledger.js";

const args = cli({ force: { type: "boolean" }, price: { type: "string" } });
const config = loadConfig(args.cluster);
const deployment = readDeployment(args.cluster);
const club = deployment.club ?? {};
if (club.candyMachine && !args.flags.force && !args.dryRun) {
  console.log(`  The Candy Machine already exists: ${club.candyMachine}`);
  process.exit(0);
}
const ca = new PublicKey(needDeployed(deployment, "ca", "launch"));
if (!club.collection) throw new Error("deployments: club.collection is empty. Run club-collection first.");
const itemsFile = `club/items.${args.cluster}.json`;
if (!existsSync(itemsFile)) throw new Error(`${itemsFile} is missing. Run upload-metadata first.`);
const { prefixName, prefixUri, items } = JSON.parse(readFileSync(itemsFile, "utf8")) as {
  prefixName: string;
  prefixUri: string;
  items: Array<{ name: string; uri: string }>;
};

const size = needNumber(config, "club.size");
if (items.length !== size) throw new Error(`${itemsFile} has ${items.length} items; club.size is ${size}.`);
const payment = paymentMode(config);
const priceAloof = args.flags.price ? Number(args.flags.price) : needNumber(config, "club.priceAloof");
const mintLimit = needNumber(config, "club.mintLimit");
const sequential = need<boolean>(config, "club.sequential");
if (sequential) throw new Error("club.sequential must be false: the next cat has to be unpredictable.");

await confirmMainnet(args.cluster, "create the ALOOF Club Candy Machine and guards (FEES signs)", "CLUB");
const connection = getConnection(args.cluster);
const { fees, close } = await openSigners(args, { fees: true });
const umi = clubUmi(args.cluster, fees.publicKey);
const { decimals } = await getMint(connection, ca);
const price = BigInt(Math.round(priceAloof * 10 ** decimals));

const { destinationAta, before } = paymentAccount(payment, ca, fees.publicKey);

const candyMachine = generateSigner(umi);
const [candyGuard] = findCandyGuardPda(umi, { base: candyMachine.publicKey });

const builder = await create(umi, {
  candyMachine,
  collection: publicKey(club.collection),
  collectionUpdateAuthority: umi.identity,
  authority: umi.identity.publicKey,
  itemsAvailable: size,
  isMutable: false,
  configLineSettings: some({
    prefixName,
    nameLength: Math.max(...items.map((i) => i.name.length)),
    prefixUri,
    uriLength: Math.max(...items.map((i) => i.uri.length)),
    isSequential: false, // random order: nobody can predict which cat comes next
  }),
  guards: clubGuards({ ca, fees: fees.publicKey, price, payment, open: false, mintLimit }),
});

const result = await sendBuilder(
  {
    cli: args,
    connection,
    title: "Create the ALOOF Club Candy Machine + guards",
    details: [
      ["candy machine", candyMachine.publicKey],
      ["candy guard", candyGuard],
      ["collection", club.collection],
      ["authority", `${fees.publicKey.toBase58()} (FEES)`],
      ["items", `${size}, handed out in random order, names ${prefixName}${items[0].name} … ${prefixName}${items[size - 1].name}`],
      ["price", `${priceAloof} ALOOF per cat, ${payment === "burn" ? "burned" : `paid to FEES`}`],
      ["mint limit", `${mintLimit} per wallet`],
      ["start date", "closed (year 2100) until club-price --open"],
      ["assets", "immutable"],
    ],
    payer: fees,
    priorityMicroLamports: config.tx?.priorityMicroLamports,
  },
  builder,
  [["CANDY", candyMachine]],
  before,
);
await close();
if (result.signature) {
  writeDeployment(args.cluster, {
    club: {
      ...club,
      candyMachine: candyMachine.publicKey,
      candyGuard,
      payment,
      priceAloof,
      destinationAta,
      size,
      mintLimitId: 1,
      open: false,
      candyMachineTx: result.signature,
    },
  });
  console.log(`  candy machine ${addressLink(args.cluster, candyMachine.publicKey)}`);
  console.log("  Next: club-insert, then club-price --open when Andrew opens the mint.");
}
