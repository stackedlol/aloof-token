/**
 * Devnet rehearsal only: buy one cat from the second wallet (keys/devnet-trader.json), with the same mint call
 * the site makes, and check what the brief asks for: the ALOOF is burned (or paid), the cat has no rarity
 * attribute, and a second buy from the same wallet is refused. Refuses to run on mainnet.
 *
 *   npm run club-buy
 */
import { fetchAsset } from "@metaplex-foundation/mpl-core";
import { fetchCandyGuard, fetchCandyMachine, mintV1 } from "@metaplex-foundation/mpl-core-candy-machine";
import { generateSigner, publicKey, some, unwrapOption } from "@metaplex-foundation/umi";
import { getMint } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { MINT_LIMIT_ID, clubUmi, sendBuilder } from "../src/club.js";
import { cli, needDeployed, readDeployment } from "../src/config.js";
import { getConnection } from "../src/connection.js";
import { devnetWallet } from "../src/ledger.js";

const args = cli();
if (args.cluster !== "devnet") throw new Error("club-buy is the devnet rehearsal's hot wallet. On mainnet cats are bought on the site.");
const deployment = readDeployment(args.cluster);
const club = deployment.club ?? {};
const ca = new PublicKey(needDeployed(deployment, "ca", "launch"));
if (!club.candyMachine) throw new Error("No Candy Machine in deployments. Run club-candy-machine first.");

const connection = getConnection(args.cluster);
const buyer = devnetWallet(args.cluster, "TRADER");
const umi = clubUmi(args.cluster, buyer.publicKey); // the buyer is the identity here, as on the site
const guard = await fetchCandyGuard(umi, publicKey(club.candyGuard));
const burn = unwrapOption(guard.guards.tokenBurn);
const pay = unwrapOption(guard.guards.tokenPayment);
const price = burn?.amount ?? pay?.amount ?? 0n;
const { decimals } = await getMint(connection, ca);

const mintOne = () => {
  const asset = generateSigner(umi);
  const builder = mintV1(umi, {
    candyMachine: publicKey(club.candyMachine),
    asset,
    collection: publicKey(club.collection),
    mintArgs: {
      ...(pay ? { tokenPayment: some({ mint: pay.mint, destinationAta: pay.destinationAta }) } : { tokenBurn: some({ mint: publicKey(ca.toBase58()) }) }),
      mintLimit: some({ id: MINT_LIMIT_ID }),
    },
  });
  return { asset, builder };
};

const supplyBefore = (await getMint(connection, ca)).supply;
const first = mintOne();
const result = await sendBuilder(
  {
    cli: args,
    connection,
    title: "Rehearsal: buy one cat",
    details: [
      ["buyer", buyer.publicKey.toBase58()],
      ["candy machine", club.candyMachine],
      ["price", `${Number(price) / 10 ** decimals} ALOOF, ${burn ? "burned" : "paid to FEES"}`],
    ],
    payer: buyer,
  },
  first.builder,
  [["CAT", first.asset]],
);
if (!result.signature) process.exit(0);

const cat = await fetchAsset(umi, first.asset.publicKey);
const supplyAfter = (await getMint(connection, ca)).supply;
const metadata = (await (await fetch(cat.uri).catch(() => null))?.json().catch(() => null)) as Record<string, unknown> | null;
const machine = await fetchCandyMachine(umi, publicKey(club.candyMachine));
let failed = false;
const check = (label: string, ok: boolean, detail = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${detail ? ` · ${detail}` : ""}`);
  if (!ok) failed = true;
};
console.log(`  bought ${cat.name} · ${cat.uri}`);
check("the buyer owns it", cat.owner === buyer.publicKey.toBase58());
check("it belongs to the ALOOF Club collection", cat.updateAuthority.type === "Collection" && cat.updateAuthority.address === club.collection);
if (burn) check(`${Number(price) / 10 ** decimals} ALOOF was burned`, supplyBefore - supplyAfter === price, `supply ${supplyBefore} → ${supplyAfter}`);
check("no rarity on chain (no attributes plugin)", !("attributes" in cat) || cat.attributes === undefined);
if (metadata) check("no rarity in the metadata", !("attributes" in metadata), `keys: ${Object.keys(metadata).join(", ")}`);
else console.log("  --   metadata not reachable yet (the site is not deployed): checked from club/art instead by club-insert");
check("the Candy Machine counts it", Number(machine.itemsRedeemed) >= 1, `${machine.itemsRedeemed} of ${machine.data.itemsAvailable} minted`);

// a second cat for the same wallet must be refused: simulate it, sign nothing
const second = mintOne();
let refused = "";
await sendBuilder({ cli: { ...args, dryRun: true }, connection, title: "Second buy from the same wallet (must be refused)", details: [], payer: buyer }, second.builder, [["CAT", second.asset]]).catch(
  (error) => (refused = String(error.message)),
);
check("a second buy from the same wallet is refused", refused !== "", refused.slice(0, 90));
if (failed) process.exit(1);
