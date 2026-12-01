import classes from './startup-screen.module.css';

/** The wordmark's outlines, from `tray-icon.svg`: "10" in Geist Bold, "db" in Geist Light. */
const TEN_PATH =
  'M344 0L192 0L192-467L38-467L38-578L99-578Q165-578 194-606.50Q223-635 223-710L223-710L344-710L344 0ZM760 16L760 16Q666 16 598-29Q530-74 493.50-157Q457-240 457-354L457-354Q457-469 494-552.50Q531-636 598.50-681Q666-726 760-726L760-726Q853-726 920.50-681Q988-636 1025-552.50Q1062-469 1062-354L1062-354Q1062-240 1025.50-157Q989-74 921-29Q853 16 760 16ZM760-112L760-112Q830-112 867.50-173Q905-234 905-354L905-354Q905-474 867.50-536Q830-598 760-598L760-598Q689-598 651.50-536Q614-474 614-354L614-354Q614-234 651.50-173Q689-112 760-112Z';
const DB_PATH =
  'M1305.94 9.36L1305.94 9.36Q1252.12 9.36 1213.12-17.16Q1174.12-43.68 1153.06-92.04Q1132-140.40 1132-206.70L1132-206.70Q1132-273 1153.06-321.36Q1174.12-369.72 1213.12-396.24Q1252.12-422.76 1305.94-422.76L1305.94-422.76Q1351.18-422.76 1387.06-400.53Q1422.94-378.30 1438.54-340.86L1438.54-340.86L1438.54-553.80L1490.02-553.80L1490.02 0L1444.78 0L1442.44-77.22Q1425.28-36.66 1388.23-13.65Q1351.18 9.36 1305.94 9.36ZM1314.52-39.78L1314.52-39.78Q1373.02-39.78 1405.78-85.41Q1438.54-131.04 1438.54-206.70L1438.54-206.70Q1438.54-281.58 1405.78-327.60Q1373.02-373.62 1314.52-373.62L1314.52-373.62Q1256.02-373.62 1220.92-328.77Q1185.82-283.92 1185.82-206.70L1185.82-206.70Q1185.82-130.26 1220.92-85.02Q1256.02-39.78 1314.52-39.78ZM1755.22 9.36L1755.22 9.36Q1708.42 9.36 1673.32-14.43Q1638.22-38.22 1621.06-76.44L1621.06-76.44L1618.72 0L1573.48 0L1573.48-553.80L1624.96-553.80L1624.96-340.86Q1640.56-374.40 1674.88-398.58Q1709.20-422.76 1755.22-422.76L1755.22-422.76Q1809.04-422.76 1848.82-396.24Q1888.60-369.72 1910.05-321.36Q1931.50-273 1931.50-206.70L1931.50-206.70Q1931.50-140.40 1910.05-92.04Q1888.60-43.68 1848.82-17.16Q1809.04 9.36 1755.22 9.36ZM1752.88-39.78L1752.88-39.78Q1809.82-39.78 1843.36-85.02Q1876.90-130.26 1876.90-206.70L1876.90-206.70Q1876.90-283.92 1843.75-328.77Q1810.60-373.62 1753.66-373.62L1753.66-373.62Q1694.38-373.62 1659.67-327.99Q1624.96-282.36 1624.96-206.70L1624.96-206.70Q1624.96-131.04 1659.28-85.41Q1693.60-39.78 1752.88-39.78Z';

export const MarkLook = {
  /** "db" traces its outline while 10db starts. */
  Tracing: 'tracing',
  /** "db" is filled: the daemon answered. */
  Filled: 'filled',
  /** The outline stands still and red: the daemon could not start. */
  Failed: 'failed',
} as const;
export type MarkLook = (typeof MarkLook)[keyof typeof MarkLook];

/** The stylesheet's class for each look; the mark's own class sets the size and the colors. */
const LOOK_CLASS: Readonly<Record<MarkLook, string>> = {
  [MarkLook.Tracing]: classes['tracing'] ?? '',
  [MarkLook.Filled]: classes['filled'] ?? '',
  [MarkLook.Failed]: classes['failed'] ?? '',
};

/** The 10db wordmark: "10" solid, "db" an outline that traces and then fills. It is decoration; the status line names the state. */
export function StartupMark({ look }: { readonly look: MarkLook }) {
  return (
    <svg
      className={`${classes['mark'] ?? ''} ${LOOK_CLASS[look]}`}
      viewBox="-42 -868.5 2054 1027"
      aria-hidden="true"
      focusable="false"
      data-look={look}
    >
      <path className={classes['ten']} d={TEN_PATH} />
      {/* A hairline of the whole outline, so "db" holds its place and the wordmark reads centred. */}
      <path className={classes['dbBase']} d={DB_PATH} />
      <path className={classes['db']} d={DB_PATH} pathLength={1} />
    </svg>
  );
}
