/**
 * Insert the 100 items (name + metadata URI of each cat) into the Candy Machine. Signed by FEES, a few
 * transactions. Safe to run again: it continues from the first item that is not loaded yet.
 *
 *   npm run club-insert -- --cluster devnet
 */
import { readFileSync } from "node:fs";
import { addConfigLines, fetchCandyMachine } from "@metaplex-foundation/mpl-core-candy-machine";
import { publicKey } from "@metaplex-foundation/umi";
import { clubUmi, sendBuilder } from "../src/club.js";
import { cli, confirmMainnet, loadConfig, readDeployment } from "../src/config.js";
import { getConnection } from "../src/connection.js";
import { openSigners } from "../src/ledger.js";

const args = cli();
const config = loadConfig(args.cluster);
const club = readDeployment(args.cluster).club ?? {};
if (!club.candyMachine) throw new Error("deployments: club.candyMachine is empty. Run club-candy-machine first.");
const { artDir, prefixName, prefixUri, items } = JSON.parse(readFileSync(`club/items.${args.cluster}.json`, "utf8")) as {
  artDir: string;
  prefixName: string;
  prefixUri: string;
  items: Array<{ name: string; uri: string }>;
};

await confirmMainnet(args.cluster, `insert ${items.length} cats into the Candy Machine (FEES signs)`, "CLUB");
const connection = getConnection(args.cluster);
const { fees, close } = await openSigners(args, { fees: true });
const umi = clubUmi(args.cluster, fees.publicKey);
const candyMachine = publicKey(club.candyMachine);

let machine = await fetchCandyMachine(umi, candyMachine);
// every line carries two length-prefixed strings; keep each transaction well under 1232 bytes
const lineBytes = 8 + Math.max(...items.map((i) => i.name.length)) + Math.max(...items.map((i) => i.uri.length));
const perTx = Math.max(1, Math.floor(800 / lineBytes));
console.log(`  ${machine.itemsLoaded} of ${items.length} loaded · ${perTx} per transaction`);

for (let index = machine.itemsLoaded; index < items.length; index += perTx) {
  const lines = items.slice(index, index + perTx);
  const result = await sendBuilder(
    {
      cli: args,
      connection,
      title: `Insert cats ${prefixName}${lines[0].name} … ${prefixName}${lines[lines.length - 1].name}`,
      details: [
        ["candy machine", club.candyMachine],
        ["items", `${index + 1} to ${index + lines.length} of ${items.length}`],
        ["first uri", `${prefixUri}${lines[0].uri}`],
      ],
      payer: fees,
      priorityMicroLamports: config.tx?.priorityMicroLamports,
    },
    addConfigLines(umi, { candyMachine, index, configLines: lines }),
  );
  if (!result.signature) break; // dry run: one is enough to see
}
await close();

if (!args.dryRun) {
  machine = await fetchCandyMachine(umi, candyMachine);
  const wrong = machine.items.filter((item, i) => item.name !== `${prefixName}${items[i].name}` || item.uri !== `${prefixUri}${items[i].uri}`);
  console.log(`  ${machine.itemsLoaded} of ${items.length} loaded · ${wrong.length} mismatched`);
  if (machine.itemsLoaded !== items.length || wrong.length) throw new Error("The Candy Machine's items do not match club/items. Do not open the mint.");
  // no rarity: nothing in a cat's metadata ranks it
  const sample = JSON.parse(readFileSync(`${artDir}/${items[0].name}.json`, "utf8"));
  console.log(`  metadata keys: ${Object.keys(sample).join(", ")} · attributes: ${"attributes" in sample ? "PRESENT" : "none"}`);
}
