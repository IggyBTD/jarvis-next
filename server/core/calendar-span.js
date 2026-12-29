// The days a calendar tool looks at: from now on, or from a day the model names, which can lie in the past.
export function span(day, days, now) {
  let at = now;
  if (day !== undefined) {
    const [y, m, d] = String(day).split('-').map(Number), local = new Date(y, m - 1, d); // the start of that day on the home server's clock, which is the user's
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || local.getMonth() !== m - 1 || local.getDate() !== d) throw new Error(`"${day}" is not a day: write 2026-12-24.`);
    at = local.getTime();
  }
  const to = new Date(at); to.setDate(to.getDate() + days);
  return { from: new Date(at), to };
}
