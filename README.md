<p align="center"><img src="assets/aloof.png" alt="aloof" width="160"></p>

<p align="center"><b>$ALOOF</b> · a memecoin study by ATTENTION · Solana · <a href="https://aloof.site">aloof.site</a></p>

**Live on Solana since Dec 2, 2026.** Every mainnet transaction is signed on a Ledger.

**The address**

```
$ALOOF   5fMpPDbYWpXZfVAi4u9oeYPWey7FsCUpxMxbnFLALoof
pool     EWnbeZpZVQ9o6uKFHW8tL6qzQnNzJN5C8gXLGgNgVnox   Meteora Dynamic Bonding Curve, SOL/$ALOOF
config   GH8yTm4XcMvGaSVadoiHoJwjYtmdNFjRXx6aVFhhhXqN   the launch rules, one account, read by anyone
FEES     GoPyJRoSTSAFbE48kxwX4CJnihSi84e8c7ieGhsM3b8a   Ledger account 0 · claims fees, owns the club
DEV      3UqN1KNgW2y3QmnYbhr6QQ6RNH8KanTQrDDxEddJC8Pf   Ledger account 1 · created the pool, holds the dev bag
```

Only that address is ALOOF. Anything else is a copy. [all addresses](deployments/solana.json) ·
[launch transaction](https://solscan.io/tx/4xmX8BUiivC3Hos4t9U55c4W7vb8hC7ceVDQmEZHg8qVSv2jS1EUjSPLfhzicLsXkdKAnWsLsS5kR3u918BuN7WT)

**Where every token is**

```
1,000,000,000 ALOOF   minted once, by Meteora's program, when the pool is created

  dev bag     4.39%           43,925,604.76 ALOOF, bought by DEV for 1.3875 SOL in the launch transaction,
                              the first trade, at the 1% fee
  curve       the rest        for sale on the bonding curve, from the starting market cap up
  burned      0               ALOOF spent on a club cat is destroyed (if the club runs in burn mode)
  after graduation            the curve's SOL and remaining ALOOF move to a Meteora DAMM v2 pool;
                              100% of the LP goes to FEES, permanently locked
```

**Fees** · [`config/aloof.json`](config/aloof.json) · [`src/meteora.ts`](src/meteora.ts)

```
fee(t) = 50% × (1 − 4.25%)^(t / 10 s)     for the first 900 s after the pool opens, then 1%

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
numbers            001 to 102, without 033 and 073. Those two were bought on the testnet as tests
                   and are not sold; 101 and 102 take their places.
one price          1,000,000 ALOOF, the same for all 100. Open since Dec 2, 2026.
collection         FcCifGMy2MvKg3TYhiiDafRoJpyEqqys52XKN1Zmbrch
candy machine      HFAX4uXB17SCP2ugpw28YsbF6KNaX2eo5eNJo3kLGwds
no rarity          every cat is its own art. No traits, no tiers, no ranks in the metadata.
which cat          the Candy Machine hands out the next one at random. No picking.
one per wallet     mint limit 1.
payment            burn: the ALOOF spent on a cat is destroyed.
```

A cat is the membership card for the insider chat, a private channel in the Haj Discord. Run `/verify` in
Discord, open the link, sign a message with the wallet that holds the cat (no transaction, no fee), and the bot
gives the role. It checks again every 24 hours: cat gone, role gone. One cat, one seat. The channel has one rule:
no trading info. That means no heads-up on dev-bag sales and no early calls on future ATTENTION coins.

**Rehearsal** · devnet · Dec 1, 2026 · every FEES and DEV transaction signed on the Ledger

```
 1  addresses     both Ledger accounts read, funded from the faucet, each signed a transfer          done
 2  grind → config → launch    dev bag 20000000.720488 ALOOF = 2% in the first trade   done
 3  buys from a second wallet, fee against the schedule                                              done
      buy      2 s   fee 50.01%   scheduled 50.00% + dynamic
      buy    306 s   fee 13.65%   scheduled 13.59% + dynamic
      buy   1206 s   fee  1.07%   scheduled  1.00% + dynamic
 4  sell: 1.08% fee, fees accrue                                                          done
 5  claim-fees: 0.025586656 SOL to FEES = exactly 80% of the fees paid; fees.csv row         done
 6  change the metadata as DEV, FEES and the recorded authority: refused                             done
 7  club: collection, Candy Machine, 100 cats inserted and read back, no attributes                 done
      opened at 1,000 ALOOF; ALOOF #033 bought by the second wallet; 1,000 ALOOF burned
      (supply 1,000,000,000 → 999,999,000); second buy refused: AllowedMintLimitReached            done
      the same buy through the site's own button, in a browser, with a signing test wallet:
      ALOOF #073 in 1.2 s, 1,000 ALOOF burned, seat shown on /seat (the cat was burned afterwards)  done
      the same with Phantom on a phone                                                               pending
 8  insider chat: the holdings lookup and verify logic let the cat's wallet in                       done
      end to end through Telegram on the deployed site; cat moved → removed                          pending
 9  past the 1 SOL threshold → DAMM v2; FEES' position 100% permanently locked;
      its fees claimed (0.003352259 SOL)                                                         done
```

After the rehearsal the testnet club was rebuilt once, with local test keys in place of the Ledger, so that it
holds the same 100 cats mainnet will sell (001 to 102, without 033 and 073) and stands at 100 of 100:
collection `3bPRPJAf7HibaKDNcecYVeKo4JHVHsRtLqF4WLoU33GL`, Candy Machine `GNwofLTxfNgMcVMy3fjt2Etv7XNrEY3WssP2pFCAwKcS`. The first club's addresses are kept in
[deployments/devnet.first-club.json](deployments/devnet.first-club.json).

Meteora's migrator keeper did not pick the pool up on devnet, so graduation was run by hand with
`npm run migrate` (anyone can call it; the LP still goes where the config says). On mainnet the keeper does it.

[config](https://solscan.io/tx/3dFg2KTBaCoKvrUSKpB8qxrVZ1EwVLf1E3Vrvw49Aq6DHSgU8tRjDV8TbFfw3q2RTZyHjQ9UyMKgQWE6ACXVdd8A?cluster=devnet) ·
[launch](https://solscan.io/tx/2byzG47fDsFa1dpLSKNAxL9GLRhFfweMSYG45WEg6NSqfuxidUyoL3qC7SificcJoYgSJkt9QN6NmWE7VvXoRDfM?cluster=devnet) ·
[token](https://solscan.io/account/2YQaTSSoEgzMDQMyk7KkqBDwBLXHZ3Rpzpm7peAifoof?cluster=devnet) ·
[first claim](https://solscan.io/tx/sNsmCCb6WXngYBNZvygKbBcvQEEHBkoS3qgd67Ssoqa163UKeCxKTXHce6P4mEqTDJMrjNfGMKw6obUNhjrX6X3?cluster=devnet) ·
[collection](https://solscan.io/tx/3hSvnf9Nv112mUQ3eTzbCmpxd9nZ818zxyPvRFs3YNENqrmurJu4w2fDfp3StCpuXfQ3x8v6JmotpWTsYPrfgbUD?cluster=devnet) ·
[Candy Machine](https://solscan.io/tx/2ABC7u2d3nYUACBg5ZDeswKzoU87mYoFKnXBw8rVsA2Ps9ocY7nUyMiAJ3SNMkfMx4ASss18Mz9gLfxt4KVUqTax?cluster=devnet) ·
[graduation](https://solscan.io/tx/5tVypXuXk4CoPrgx9QUH6PxZmLHoERbNJq93fZX8PzPPvfbwffwMEXRU4E5kEcKeB4sTfbRepeBqgZSz7bHyqm6t?cluster=devnet) ·
[LP fee claim](https://solscan.io/tx/PkDU5BfFJZ3WJ7CUKTNiEHD99H2zL7hMZsWDUfLP1dKcuoAH8s41Eah7g27P3seNfESLDcteVVUuZtmmbjNrdhh?cluster=devnet) ·
[addresses](deployments/devnet.json)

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
