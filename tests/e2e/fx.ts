export function accountData(rows:object[]) {
  return {
    accounts:rows.map(row => ({ eur:null,historical:null,...row })),
    rates:{ USD:{ quote:null,stale:false }, RUB:{ quote:null,stale:false } },
    total:rows.length ? null : '0.00',known:null,state:'waiting',attempt:null,outcome:null,eol:null,
  }
}
