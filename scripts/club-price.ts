/**
 * Set or update the cat price, and open or close the mint. Signed by FEES.
 *
 *   npm run club-price -- --price 1000            one price for all 100, in ALOOF
 *   npm run club-price -- --price 1000 --open     set the price and open the mint now
 *   npm run club-price -- --close                 push the start date back to 2100
 *
 * Without --price the price in deployments (or config/aloof.json) is kept. After --open, set
 * PUBLIC_CLUB_OPEN=true on the site and redeploy.
 */
import { fetchCandyGuard, updateCandyGuard } from "@metaplex-foundation/mpl-core-candy-machine";
import { publicKey } from "@metaplex-foundation/umi";
import { getMint } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { clubGuards, clubUmi, paymentAccount, paymentMode, sendBuilder } from "../src/club.js";
import { cli, confirmMainnet, loadConfig, needDeployed, needNumber, readDeployment, writeDeployment } from "../src/config.js";
import { getConnection } from "../src/connection.js";
import { openSigners } from "../src/ledger.js";

const args = cli({ price: { type: "string" }, open: { type: "boolean" }, close: { type: "boolean" } });
if (args.flags.open && args.flags.close) throw new Error("Pass --open or --close, not both.");
const config = loadConfig(args.cluster);
const deployment = readDeployment(args.cluster);
const club = deployment.club ?? {};
if (!club.candyGuard) throw new Error("deployments: club.candyGuard is empty. Run club-candy-machine first.");
const ca = new PublicKey(needDeployed(deployment, "ca", "launch"));

const priceAloof = args.flags.price ? Number(args.flags.price) : (club.priceAloof ?? needNumber(config, "club.priceAloof"));
if (!Number.isFinite(priceAloof) || priceAloof <= 0) throw new Error("The price must be a number above zero.");
const open = args.flags.open ? true : args.flags.close ? false : Boolean(club.open);
const payment = paymentMode(config);
const mintLimit = needNumber(config, "club.mintLimit");

await confirmMainnet(args.cluster, `set the cat price to ${priceAloof} ALOOF, mint ${open ? "OPEN" : "closed"} (FEES signs)`, "CLUB");
const connection = getConnection(args.cluster);
const { fees, close } = await openSigners(args, { fees: true });
const umi = clubUmi(args.cluster, fees.publicKey);
const { decimals } = await getMint(connection, ca);
const price = BigInt(Math.round(priceAloof * 10 ** decimals));
const { destinationAta, before } = paymentAccount(payment, ca, fees.publicKey);

const guard = await fetchCandyGuard(umi, publicKey(club.candyGuard));
const result = await sendBuilder(
  {
    cli: args,
    connection,
    title: "Update the ALOOF Club guards",
    details: [
      ["candy guard", club.candyGuard],
      ["price", `${priceAloof} ALOOF per cat (was ${club.priceAloof ?? "unset"}), ${payment === "burn" ? "burned" : "paid to FEES"}`],
      ["mint", open ? "OPEN from now" : "closed (start date in 2100)"],
      ["mint limit", `${mintLimit} per wallet`],
    ],
    payer: fees,
    priorityMicroLamports: config.tx?.priorityMicroLamports,
  },
  updateCandyGuard(umi, {
    candyGuard: guard.publicKey,
    guards: clubGuards({ ca, fees: fees.publicKey, price, payment, open, mintLimit }),
    groups: [],
  }),
  [],
  before,
);
await close();
if (result.signature) {
  writeDeployment(args.cluster, { club: { ...club, payment, priceAloof, destinationAta, open, priceTx: result.signature } });
  if (open) console.log("  The mint is open on chain. Set PUBLIC_CLUB_OPEN=true on the site and redeploy.");
}
