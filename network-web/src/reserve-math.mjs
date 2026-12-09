// Pure on-chain reconciliation formula. All input values are raw bigint units of one asset.
export const shortfall = a => a.accounted + a.frozen > a.actual ? a.accounted + a.frozen - a.actual : 0n;
export const expectedEffective = a => { const available = a.actual > a.frozen ? a.actual - a.frozen : 0n; return available < a.accounted ? available : a.accounted; };
export const mismatch = a => a.effective !== expectedEffective(a);
