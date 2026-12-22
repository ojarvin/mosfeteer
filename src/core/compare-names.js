/** Names in reading order: M2 before M10. */
export const compareNames = (a, b) => a.localeCompare(b, undefined, { numeric: true });
