export const TOKEN_SEPARATOR = ".";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function utf8Encode(text: string): Uint8Array {
  return encoder.encode(text);
}

export function utf8Decode(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

export function bytesToBase64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64urlToBytes(text: string): Uint8Array {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function splitToken(
  token: string,
): { payloadSegment: string; signatureSegment: string } | null {
  const parts = token.trim().split(TOKEN_SEPARATOR);
  if (parts.length !== 2 || parts[0] === "" || parts[1] === "") return null;
  return { payloadSegment: parts[0], signatureSegment: parts[1] };
}

export function joinToken(payloadSegment: string, signature: Uint8Array): string {
  return `${payloadSegment}${TOKEN_SEPARATOR}${bytesToBase64url(signature)}`;
}
