const escapeToken = (token: string) => token.replaceAll("~", "~0").replaceAll("/", "~1");

export const member = (pointer: string, token: string) => pointer + "/" + escapeToken(token);

export const encodePointer = (tokens: readonly string[]): string => tokens.reduce(member, "");

export function decodePointer(pointer: string): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/") || /~(?![01])/.test(pointer)) {
    throw new Error("Invalid RFC 6901 pointer");
  }
  return pointer.slice(1).split("/").map(token => token.replaceAll("~1", "/").replaceAll("~0", "~"));
}
