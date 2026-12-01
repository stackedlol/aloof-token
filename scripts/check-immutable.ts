/**
 * Can't: change the metadata, mint more, freeze. Reads the mint and its metadata, then tries to change the
 * metadata as DEV, as FEES and as the recorded update authority. The tries are simulations with signature checks
 * off, so they need no key and no Ledger: the program itself has to refuse. Signs nothing.
 *
 *   npm run check-immutable -- --cluster devnet
 */
import { getMint } from "@solana/spl-token";
import { PublicKey, Transaction, TransactionInstruction, VersionedTransaction } from "@solana/web3.js";
import { cli, needDeployed, readDeployment } from "../src/config.js";
import { getConnection } from "../src/connection.js";

const METADATA_PROGRAM = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const args = cli();
const deployment = readDeployment(args.cluster);
const mint = new PublicKey(needDeployed(deployment, "ca", "launch"));
const connection = getConnection(args.cluster);
let failed = false;
const check = (label: string, ok: boolean, detail = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${detail ? ` · ${detail}` : ""}`);
  if (!ok) failed = true;
};

const info = await getMint(connection, mint);
check("mint authority is none (nobody can mint more)", info.mintAuthority === null, info.mintAuthority?.toBase58());
check("freeze authority is none (nobody can freeze a wallet)", info.freezeAuthority === null, info.freezeAuthority?.toBase58());

// the Metaplex metadata account, read field by field
const [metadata] = PublicKey.findProgramAddressSync([Buffer.from("metadata"), METADATA_PROGRAM.toBuffer(), mint.toBuffer()], METADATA_PROGRAM);
const account = await connection.getAccountInfo(metadata);
if (!account) throw new Error("The token has no metadata account.");
const data = account.data;
let at = 1;
const updateAuthority = new PublicKey(data.subarray(at, (at += 32)));
at += 32; // mint
const text = () => {
  const length = data.readUInt32LE(at);
  at += 4;
  return data.subarray(at, (at += length)).toString("utf8").replace(/\0+$/, "");
};
const [name, symbol, uri] = [text(), text(), text()];
at += 2; // seller fee
if (data[at++] === 1) at += 4 + data.readUInt32LE(at) * 34; // creators
at += 1; // primary sale happened
const isMutable = data[at] === 1;
console.log(`  metadata: ${name} / ${symbol} / ${uri}`);
console.log(`  update authority on record: ${updateAuthority.toBase58()}`);
check("metadata is immutable", !isMutable);

// try to change it anyway: UpdateMetadataAccountV2, asking only to flip isMutable back on
const tries: Array<[string, PublicKey]> = [["the recorded update authority", updateAuthority]];
if (deployment.dev) tries.push(["DEV", new PublicKey(deployment.dev)]);
if (deployment.fees) tries.push(["FEES", new PublicKey(deployment.fees)]);
const payer = new PublicKey(deployment.dev ?? deployment.fees);
for (const [who, authority] of tries) {
  const ix = new TransactionInstruction({
    programId: METADATA_PROGRAM,
    keys: [
      { pubkey: metadata, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
    ],
    data: Buffer.from([15, 0, 0, 0, 1, 1]), // no new data, no new authority, no primary sale change, isMutable = true
  });
  const tx = new Transaction({ feePayer: payer, ...(await connection.getLatestBlockhash()) }).add(ix);
  const { value } = await connection.simulateTransaction(new VersionedTransaction(tx.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true });
  const reason = (value.logs ?? []).find((l) => /error|immutable|incorrect/i.test(l)) ?? JSON.stringify(value.err);
  check(`changing the metadata as ${who} is refused`, value.err !== null, reason?.replace("Program log: ", ""));
}
if (failed) process.exit(1);
