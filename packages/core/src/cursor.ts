const prefix = "e1_";

export type CursorError = { kind: "invalid_cursor" };

export function encodeCursor(position: number): string {
  if (!Number.isSafeInteger(position) || position < 0) {
    throw new RangeError("event position must be a non-negative safe integer");
  }
  return prefix + position.toString(36);
}

const maxLength = encodeCursor(Number.MAX_SAFE_INTEGER).length;

export function decodeCursor(token: string): { kind: "cursor"; position: number } | CursorError {
  if (token.length > maxLength || !token.startsWith(prefix)) return { kind: "invalid_cursor" };
  const position = Number.parseInt(token.slice(prefix.length), 36);
  if (!Number.isSafeInteger(position) || position < 0 || encodeCursor(position) !== token) {
    return { kind: "invalid_cursor" };
  }
  return { kind: "cursor", position };
}
