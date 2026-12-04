// BoHoGiC chart gauge maintenance.
// OpenFreeMap's vector gauntlets compare against properties some tiles omit,
// so the chart worker grumbles about missing lookups mid-sweep. The gauge
// keeper re-shields those numeric gauntlets with coalesced lookups so the
// survey sweep runs silent without altering what the gauntlets let through.

const NUMERIC_GAUNTLET_OPS = ['<', '<=', '>', '>='];
const COMPOUND_GAUNTLET_OPS = ['all', 'any', 'none'];

// a tile missing its height reads as impossibly tall (never blocks a "less
// than" gate) or impossibly sunk (never blocks a "greater than" gate)
const CEILING_STANDIN = 999999;
const FLOOR_STANDIN = -999999;

function shieldNumericOperand(operand, gaugeOp) {
  const standin = gaugeOp === '<' || gaugeOp === '<=' ? CEILING_STANDIN : FLOOR_STANDIN;
  if (typeof operand === 'string') {
    return ['coalesce', ['get', operand], standin];
  }
  if (Array.isArray(operand) && operand[0] === 'get' && typeof operand[1] === 'string') {
    return ['coalesce', operand, standin];
  }
  return operand;
}

export function sanitizeStyleFilter(expr) {
  if (!Array.isArray(expr)) return expr;
  const [op, ...args] = expr;
  if (COMPOUND_GAUNTLET_OPS.includes(op)) {
    return [op, ...args.map(sanitizeStyleFilter)];
  }
  if (NUMERIC_GAUNTLET_OPS.includes(op)) {
    return [op, ...args.map((operand) => shieldNumericOperand(operand, op))];
  }
  // calm gauntlets ride through untouched, but nested lines still get inspected
  return expr.map((line, berth) => (berth > 0 && Array.isArray(line) ? sanitizeStyleFilter(line) : line));
}
