<p align="center"><img src="assets/aloof.png" alt="aloof" width="160"></p>

<p align="center"><b>$ALOOF</b> · a memecoin study by ATTENTION · Solana · <a href="https://aloof.site">aloof.site</a></p>

**Not minted yet.** Everything below is the plan as code. Each mainnet transaction is signed on a Ledger.

**The address**

```
$ALOOF   filled in at mint
pool     filled in at mint      Meteora Dynamic Bonding Curve, SOL/$ALOOF
config   filled in at mint      the launch rules, one account, read by anyone
FEES     filled in at mint      Ledger account 0 · claims fees, owns the club
DEV      filled in at mint      Ledger account 1 · creates the pool, holds the dev bag
```

Only that address is ALOOF. Anything else is a copy. [all addresses](deployments/solana.json)

**Where every token is**

```
TODO(andrew) ALOOF   minted once, by Meteora's program, when the pool is created (proposed: 1,000,000,000)

  dev bag     TODO(andrew)%   bought by DEV in the launch transaction, the first trade, at the 1% fee
  curve       the rest        for sale on the bonding curve, from the starting market cap up
  burned      0               ALOOF spent on a club cat is destroyed (if the club runs in burn mode)
  after graduation            the curve's SOL and remaining ALOOF move to a Meteora DAMM v2 pool;
                              100% of the LP goes to FEES, permanently locked
```

**Fees** · [`config/aloof.json`](config/aloof.json) · [`src/meteora.ts`](src/meteora.ts)

```
fee(t) = 50% × (1 − 4.25%)^(t / 10 s)     for the first 900 s after the pool opens, then 1%
                                          (900 s is proposed, TODO(andrew))

   0 s  50.0%     90 s  33.8%     225 s  19.2%     450 s  7.1%     675 s  2.7%     900 s  1.0%
```

A bot buying in the launch second pays half of what it puts in. The dev-bag buy is the pool's first swap and
pays the 1% minimum (`enableFirstSwapWithMinFee`). A small volatility fee sits on top, capped by Meteora at 20%
of the base fee. Fees are taken in SOL.

```
who gets it     80% FEES · 20% Meteora (the protocol's cut of every trading fee)
creator share   0%: one account to claim from
after grad      1% on the DAMM v2 pool, to the locked position, claimable by FEES
claims          npm run claim-fees, signed by FEES, each one logged in fees.csv
```

**Can't** · read it on chain with `npm run check-immutable`

```
change the name, symbol or image     token update authority: immutable
mint more                            mint authority: none
freeze a wallet                      freeze authority: none
pull liquidity after graduation      LP: 100% permanently locked
change the launch rules              a Meteora config cannot be edited once created
```

**Can**

```
sell the dev bag     DEV holds it in a normal wallet. It can be sold at any time.
claim fees           FEES claims trading fees, before and after graduation.
```

**The club** · [`src/club.ts`](src/club.ts)

```
100 cats           Metaplex Core assets, sold by a Core Candy Machine. 100, never more.
one price          TODO(andrew) ALOOF, the same for all 100. Set after launch.
no rarity          every cat is its own art. No traits, no tiers, no ranks in the metadata.
which cat          the Candy Machine hands out the next one at random. No picking.
one per wallet     mint limit 1.
payment            TODO(andrew): burn (the ALOOF is destroyed) or pay (it goes to FEES).
```

A cat is the membership card for the insider chat, a private channel in the Haj Discord. Run `/verify` in
Discord, open the link, sign a message with the wallet that holds the cat (no transaction, no fee), and the bot
gives the role. It checks again every 24 hours: cat gone, role gone. One cat, one seat. The channel has one rule:
no trading info. That means no heads-up on dev-bag sales and no early calls on future ATTENTION coins.

**Rehearsal** · devnet

Not run yet: Solana closed the devnet RPC faucet, so the wallets have to be funded by hand at
[faucet.solana.com](https://faucet.solana.com). Until then every transaction has been built and simulated
against the live devnet programs (`--dry-run`): config creation, pool creation with the dev-bag first buy, and
the club collection all pass. Results and links go here.

```
 1  addresses           both Ledger addresses shown on the device, funded            pending
 2  grind → config → launch                                                           pending
 3  buys at minute 0, 5, 20 from a second wallet; fee follows the schedule            pending
 4  sell; fees accrue                                                                 pending
 5  claim-fees; SOL lands in FEES; fees.csv row                                       pending
 6  change the metadata: refused                                                      pending
 7  club: collection, Candy Machine, price, open, buy a cat from the site,
    burn confirmed, second buy from the same wallet refused, no rarity attribute      pending
 8  insider chat: holder gets the role, non-holder refused, cat moved → role removed  pending
 9  past the threshold; migrated to DAMM v2; LP locked to FEES                        pending
```

**Run it**

Node 22+. `npm install`. Copy `.env.example` to `.env` and set the RPC URLs. Close Ledger Live, unlock the
Ledger, open the Solana app, and turn on blind signing (Meteora and Metaplex instructions are not decoded on
screen; each script prints the message hash to match against the device).

Every script takes `--cluster devnet|mainnet` (default devnet) and `--dry-run` (build, simulate, print, stop
before signing). Mainnet asks for a typed word first. `--signer local` uses devnet-only wallets from `keys/`
for a rehearsal without the device; it is refused on mainnet.

```
npm run addresses -- --show-on-device        FEES and DEV, shown on the Ledger, written to deployments/
npm run grind-mint -- --cluster mainnet      the throwaway mint key; its address is the CA
npm run upload-metadata -- --host irys       token, collection and cat metadata (or --host site --site-dir ../aloof)
npm run create-config                        FEES signs · the launch rules
npm run launch                               DEV + MINT sign · create the pool, buy the dev bag
npm run status                               fee now, curve progress, fees owed, graduated?, dev bag, burned
npm run check-immutable                      mint authority, freeze authority, metadata: all closed
npm run claim-fees                           FEES signs · fees to FEES, logged in fees.csv
npm run club-collection                      FEES signs · the collection
npm run club-candy-machine                   FEES signs · the Candy Machine and its guards, closed
npm run club-insert                          FEES signs · the 100 cats
npm run club-price -- --price <n> --open     FEES signs · set the price, open the mint

devnet rehearsal only
npm run placeholder-art                      stand-in cats in club/placeholder/ (use --art-dir club/placeholder)
npm run addresses -- --signer local --spread
npm run trade -- --buy 0.05                  the second wallet: buy, sell, fee logged to rehearsal-trades.csv
npm run migrate                              graduate by hand if Meteora's keeper does not run on devnet
```

Open values are marked `TODO(andrew)` in [`config/aloof.json`](config/aloof.json). The scripts stop on them
instead of picking a number.

**Keys**

```
FEES   Ledger   44'/501'/0'   never leaves the device
DEV    Ledger   44'/501'/1'   never leaves the device
MINT   keys/mint-<cluster>.json   throwaway · signs the create-pool transaction once, then controls nothing
```

`keys/` and `.env` are gitignored. No private key, seed phrase or keypair file is in this repository or its
history.

It's a memecoin. It can go to zero. Nothing here is financial advice. [MIT](LICENSE).
