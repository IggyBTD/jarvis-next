// Whether two entries of an account list are for the same address. Addresses are not told apart by capitals; an unknown one matches nothing.
export const sameAddress = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
