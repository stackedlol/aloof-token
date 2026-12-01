/**
 * Publish the metadata: the token's JSON + logo, the collection's JSON, and one JSON + image per cat.
 * No rarity and no tier attributes: a cat's metadata is its name, its image, and nothing that ranks it.
 *
 *   npm run upload-metadata -- --host site --site-dir ../aloof     files go into the site's public/ folder
 *   npm run upload-metadata -- --host irys                         files go to Arweave through Irys (permanent)
 *
 * Writes metadataUri to deployments/<cluster>.json and the item list to club/items.<cluster>.json.
 *
 * Irys needs every file signed with a raw ed25519 signature, which the Ledger Solana app does not give. So the
 * Irys path uses a throwaway uploader key in keys/ (gitignored), funded by a transfer that FEES signs on the
 * Ledger. It only ever holds upload money and controls nothing.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createGenericFile, keypairIdentity } from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { irysUploader } from "@metaplex-foundation/umi-uploader-irys";
import { fromWeb3JsKeypair } from "@metaplex-foundation/umi-web3js-adapters";
import { Keypair, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { itemNumber } from "../src/club.js";
import { cli, confirmMainnet, loadConfig, need, needNumber, writeDeployment } from "../src/config.js";
import { getConnection, rpcUrl } from "../src/connection.js";
import { loadKeypair, openSigners, saveKeypair, sendTx } from "../src/ledger.js";

const args = cli({ host: { type: "string" }, "site-dir": { type: "string" }, "base-url": { type: "string" }, "art-dir": { type: "string" } });
const host = args.flags.host as string | undefined;
if (host !== "site" && host !== "irys") throw new Error("Pass --host site or --host irys.");

const config = loadConfig(args.cluster);
const size = needNumber(config, "club.size");
const prefix = need<string>(config, "club.itemPrefix");
const numbers = Array.from({ length: size }, (_, i) => itemNumber(i, size));

// what is on disk. club/art/ holds the real cats; --art-dir club/placeholder is the devnet stand-in.
const art = String(args.flags["art-dir"] ?? "club/art").replace(/\/$/, "");
if (args.cluster === "mainnet" && art.includes("placeholder")) throw new Error("Mainnet does not publish placeholder art.");
const logo = existsSync(`${art}/aloof.png`) ? `${art}/aloof.png` : need<string>(config, "token.image");
if (!existsSync(logo)) throw new Error(`${logo} is missing: the token and collection image.`);
const missing = numbers.filter((n) => !existsSync(`${art}/${n}.png`));
if (missing.length) throw new Error(`${art} is missing ${missing.length} of ${size} PNGs (first: ${missing[0]}.png). Names are ${numbers[0]}.png … ${numbers[size - 1]}.png.`);

const tokenJson = (image: string) => ({
  name: need<string>(config, "token.name"),
  symbol: need<string>(config, "token.symbol"),
  description: need<string>(config, "token.description"),
  image,
});
const collectionJson = (image: string) => ({
  name: need<string>(config, "club.name"),
  symbol: need<string>(config, "club.symbol"),
  description: "The ALOOF Club. 100 cats, one price, no rarity.",
  image,
});
const catJson = (n: string, image: string) => ({
  name: `${prefix}${n}`,
  description: "A member of the ALOOF Club. One of 100. No cat outranks another.",
  image,
});

let metadataUri: string;
let collectionUri: string;
let prefixUri: string;
let items: Array<{ name: string; uri: string }>;

if (host === "site") {
  const base = String(args.flags["base-url"] ?? need<string>(config, "site.url")).replace(/\/$/, "");
  const siteDir = args.flags["site-dir"] as string | undefined;
  if (!siteDir || !existsSync(siteDir)) throw new Error("--host site needs --site-dir <path to the site repo>.");
  const out = `${siteDir}/public`;
  mkdirSync(`${out}/club`, { recursive: true });

  copyFileSync(logo, `${out}/aloof.png`);
  writeFileSync(`${out}/token.json`, JSON.stringify(tokenJson(`${base}/aloof.png`), null, 2) + "\n");
  writeFileSync(`${out}/club/collection.json`, JSON.stringify(collectionJson(`${base}/aloof.png`), null, 2) + "\n");
  for (const n of numbers) {
    const json = JSON.stringify(catJson(n, `${base}/club/${n}.png`), null, 2) + "\n";
    writeFileSync(`${art}/${n}.json`, json);
    writeFileSync(`${out}/club/${n}.json`, json);
    copyFileSync(`${art}/${n}.png`, `${out}/club/${n}.png`);
  }
  metadataUri = `${base}/token.json`;
  collectionUri = `${base}/club/collection.json`;
  prefixUri = `${base}/club/`;
  items = numbers.map((n) => ({ name: n, uri: `${n}.json` }));
  console.log(`  wrote ${size} cats, the collection and the token metadata into ${out}`);
  console.log(`  They resolve once the site is deployed at ${base}.`);
} else {
  await confirmMainnet(args.cluster, "upload the metadata to Arweave through Irys (FEES funds a throwaway uploader key)", "UPLOAD");
  const connection = getConnection(args.cluster);
  const file = `uploader-${args.cluster}.json`;
  let uploader = loadKeypair(file);
  if (!uploader) {
    uploader = Keypair.generate();
    saveKeypair(file, uploader);
  }
  const umi = createUmi(rpcUrl(args.cluster), "confirmed");
  umi.use(keypairIdentity(fromWeb3JsKeypair(uploader)));
  umi.use(irysUploader(args.cluster === "devnet" ? { address: "https://devnet.irys.xyz" } : {}));

  const png = (path: string, name: string) => createGenericFile(readFileSync(path), name, { contentType: "image/png" });
  const images = [png(logo, "aloof.png"), ...numbers.map((n) => png(`${art}/${n}.png`, `${n}.png`))];

  // price it, and top the uploader key up from FEES if it is short
  const price = await umi.uploader.getUploadPrice(images);
  const needed = Math.ceil(Number(price.basisPoints) * 1.2) + 0.002 * LAMPORTS_PER_SOL; // + the JSON files and fees
  const held = await connection.getBalance(uploader.publicKey);
  console.log(`  uploader ${uploader.publicKey.toBase58()} · holds ${held / LAMPORTS_PER_SOL} SOL · upload needs about ${needed / LAMPORTS_PER_SOL} SOL`);
  if (held < needed) {
    const { fees, close } = await openSigners(args, { fees: true });
    const lamports = Math.ceil(needed - held);
    await sendTx({
      cli: args,
      connection,
      title: "Fund the throwaway uploader key",
      details: [["from", `${fees.publicKey.toBase58()} (FEES)`], ["to", uploader.publicKey.toBase58()], ["amount", `${lamports / LAMPORTS_PER_SOL} SOL`]],
      build: async () => [SystemProgram.transfer({ fromPubkey: fees.publicKey, toPubkey: uploader!.publicKey, lamports })],
      payer: fees,
    });
    await close();
    if (args.dryRun) process.exit(0);
  }

  console.log(`  uploading ${images.length} images…`);
  const [logoUri, ...catUris] = await umi.uploader.upload(images);
  console.log("  uploading metadata…");
  metadataUri = await umi.uploader.uploadJson(tokenJson(logoUri));
  collectionUri = await umi.uploader.uploadJson(collectionJson(logoUri));
  const uris: string[] = [];
  for (const [i, n] of numbers.entries()) {
    const json = catJson(n, catUris[i]);
    writeFileSync(`${art}/${n}.json`, JSON.stringify(json, null, 2) + "\n");
    uris.push(await umi.uploader.uploadJson(json));
  }
  // the Candy Machine stores one shared prefix and each item's remainder
  prefixUri = uris[0].slice(0, uris[0].lastIndexOf("/") + 1);
  if (!uris.every((u) => u.startsWith(prefixUri))) throw new Error("The uploaded URIs do not share a prefix.");
  items = numbers.map((n, i) => ({ name: n, uri: uris[i].slice(prefixUri.length) }));
}

writeFileSync(
  `club/items.${args.cluster}.json`,
  JSON.stringify({ host, artDir: art, collectionUri, prefixName: prefix, prefixUri, items }, null, 2) + "\n",
);
console.log(`  wrote club/items.${args.cluster}.json (${items.length} items)`);
writeDeployment(args.cluster, { metadataUri });
console.log(`  token metadata  ${metadataUri}`);
console.log(`  collection      ${collectionUri}`);
