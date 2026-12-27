// "priya@office.com" -> "pr***@office.com", "EMP1001" -> "EM***01"
export function maskIdentifier(identifier) {
  const at = identifier.lastIndexOf("@");
  if (at > 0) return `${identifier.slice(0, Math.min(2, at - 1))}***${identifier.slice(at)}`;
  if (identifier.length < 6) return `${identifier.slice(0, 1)}***`;
  return `${identifier.slice(0, 2)}***${identifier.slice(-2)}`;
}

// Shows the host and at most the last three characters of the meeting code.
export const maskLink = (host, code) => `${host}/•••${code.length > 6 ? code.slice(-3) : ""}`;
