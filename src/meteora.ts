/**
 * Meteora Dynamic Bonding Curve. Meteora's program is already on Solana: we create one config (our rules), and
 * creating a pool with that config mints the coin. Field names here are the installed SDK's
 * (@meteora-ag/dynamic-bonding-curve-sdk, pinned in package.json).
 */
import {
  ActivationType,
  BaseFeeMode,
  CollectFeeMode,
  DammV2DynamicFeeMode,
  DynamicBondingCurveClient,
  MigratedCollectFeeMode,
  MigrationFeeOption,
  MigrationOption,
  TokenAuthorityOption,
  TokenDecimal,
  TokenType,
  buildCurveWithMarketCap,
  calculateFeeSchedulerEndingBaseFeeBps,
  type ConfigParameters,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { type Connection, LAMPORTS_PER_SOL } from "@solana/web3.js";
import BN from "bn.js";
import { need, needNumber } from "./config.js";

type Json = Record<string, any>;

export const dbcClient = (connection: Connection) => new DynamicBondingCurveClient(connection, "confirmed");

const pick = <T>(config: Json, path: string, map: Record<string, T>): T => {
  const value = need<string>(config, path);
  if (!(value in map)) throw new Error(`config/aloof.json: "${path}" must be one of ${Object.keys(map).join(" | ")}, got "${value}".`);
  return map[value];
};

/** config/aloof.json → the SDK's ConfigParameters. Every setting in the brief's 4.1 table is one line here. */
export function buildConfigParameters(config: Json): ConfigParameters {
  const decimals = needNumber(config, "token.decimals");
  if (![6, 7, 8, 9].includes(decimals)) throw new Error("token.decimals must be 6 to 9.");
  if (need(config, "token.type") !== "spl") throw new Error('token.type must be "spl".');
  if (need(config, "token.updateAuthority") !== "immutable") throw new Error('token.updateAuthority must be "immutable".');
  if (need(config, "migration.target") !== "dammV2") throw new Error('migration.target must be "dammV2".');

  return buildCurveWithMarketCap({
    token: {
      tokenType: TokenType.SPLToken,
      tokenBaseDecimal: decimals as TokenDecimal,
      tokenQuoteDecimal: TokenDecimal.NINE, // SOL
      tokenAuthorityOption: TokenAuthorityOption.Immutable, // nobody can change name, symbol, image, or mint more
      totalTokenSupply: needNumber(config, "token.totalSupply"),
      leftover: 0,
    },
    fee: {
      baseFeeParams: {
        // the fee scheduler, exponential. Not the rate limiter: the program rejects it for new configs.
        baseFeeMode: pick(config, "fees.mode", {
          exponential: BaseFeeMode.FeeSchedulerExponential,
          linear: BaseFeeMode.FeeSchedulerLinear,
        }) as BaseFeeMode.FeeSchedulerExponential,
        feeSchedulerParam: {
          startingFeeBps: needNumber(config, "fees.startingFeeBps"),
          endingFeeBps: needNumber(config, "fees.endingFeeBps"),
          numberOfPeriod: needNumber(config, "fees.periods"),
          totalDuration: needNumber(config, "fees.decaySeconds"), // seconds, because activation is by timestamp
        },
      },
      dynamicFeeEnabled: need<boolean>(config, "fees.dynamicFee"),
      collectFeeMode: pick(config, "fees.collectFeeMode", {
        quote: CollectFeeMode.QuoteToken,
        output: CollectFeeMode.OutputToken,
      }),
      creatorTradingFeePercentage: needNumber(config, "fees.creatorTradingFeePercent"),
      poolCreationFee: needNumber(config, "fees.poolCreationFeeSol"),
      enableFirstSwapWithMinFee: need<boolean>(config, "fees.firstSwapAtMinFee"),
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2,
      migrationFeeOption: MigrationFeeOption.Customizable,
      migrationFee: {
        feePercentage: needNumber(config, "migration.feePercent"),
        creatorFeePercentage: needNumber(config, "migration.creatorFeePercent"),
      },
      migratedPoolFee: {
        collectFeeMode: pick(config, "migration.pool.collectFeeMode", {
          quote: MigratedCollectFeeMode.QuoteToken,
          output: MigratedCollectFeeMode.OutputToken,
        }),
        dynamicFee: need<boolean>(config, "migration.pool.dynamicFee")
          ? DammV2DynamicFeeMode.Enabled
          : DammV2DynamicFeeMode.Disabled,
        poolFeeBps: needNumber(config, "migration.pool.feeBps"),
      },
    },
    liquidityDistribution: {
      partnerPermanentLockedLiquidityPercentage: needNumber(config, "migration.lp.partnerPermanentLockedPercent"),
      partnerLiquidityPercentage: needNumber(config, "migration.lp.partnerPercent"),
      creatorPermanentLockedLiquidityPercentage: needNumber(config, "migration.lp.creatorPermanentLockedPercent"),
      creatorLiquidityPercentage: needNumber(config, "migration.lp.creatorPercent"),
    },
    lockedVesting: {
      totalLockedVestingAmount: 0,
      numberOfVestingPeriod: 0,
      cliffUnlockAmount: 0,
      totalVestingDuration: 0,
      cliffDurationFromMigrationTime: 0,
    },
    activationType: ActivationType.Timestamp,
    initialMarketCap: needNumber(config, "curve.initialMarketCapSol"),
    migrationMarketCap: needNumber(config, "curve.migrationMarketCapSol"),
  });
}

/** The base fee the program charges t seconds after the pool opens, in basis points. */
export function feeBpsAt(config: Json, seconds: number): number {
  const start = needNumber(config, "fees.startingFeeBps");
  const end = needNumber(config, "fees.endingFeeBps");
  const periods = needNumber(config, "fees.periods");
  const duration = needNumber(config, "fees.decaySeconds");
  const frequency = duration / periods;
  const passed = Math.min(periods, Math.floor(seconds / frequency));
  const exponential = need(config, "fees.mode") === "exponential";
  if (exponential) {
    // the program stores the per-period reduction in whole basis points
    const factor = Math.floor(10_000 * (1 - Math.pow(end / start, 1 / periods)));
    return start * Math.pow(1 - factor / 10_000, passed);
  }
  return start - ((start - end) / periods) * passed;
}

/** The fee after the last period, as the SDK computes it from the built parameters. */
export function endingFeeBps(params: ConfigParameters): number {
  const base = params.poolFees.baseFee;
  return calculateFeeSchedulerEndingBaseFeeBps(
    base.cliffFeeNumerator.toNumber(),
    base.firstFactor,
    base.secondFactor.toNumber(),
    base.thirdFactor.toNumber(),
    base.baseFeeMode,
  );
}

export const sol = (lamports: BN | bigint | number) => {
  const n = BN.isBN(lamports) ? lamports : new BN(lamports.toString());
  const whole = n.div(new BN(LAMPORTS_PER_SOL)).toString();
  const frac = n.mod(new BN(LAMPORTS_PER_SOL)).toString().padStart(9, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
};

export const tokens = (raw: BN | bigint | number, decimals: number) => {
  const n = BN.isBN(raw) ? raw : new BN(raw.toString());
  const unit = new BN(10).pow(new BN(decimals));
  const whole = n.div(unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = n.mod(unit).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
};
