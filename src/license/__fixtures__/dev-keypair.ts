import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";
import { bytesToBase64url, joinToken, utf8Encode } from "../codec.ts";
import type { LicenseToken } from "../types.ts";

ed.etc.sha512Sync = (...messages) => sha512(ed.etc.concatBytes(...messages));

export const DEV_PRIVATE_KEY: Uint8Array = utf8Encode("kodade-dev-license-signing-key-0");

export const DEV_PUBLIC_KEY: Uint8Array = ed.getPublicKey(DEV_PRIVATE_KEY);
export const DEV_PUBLIC_KEY_HEX: string = ed.etc.bytesToHex(DEV_PUBLIC_KEY);

export function signLicense(
  payload: LicenseToken,
  privateKey: Uint8Array = DEV_PRIVATE_KEY,
): string {
  const payloadSegment = bytesToBase64url(utf8Encode(JSON.stringify(payload)));
  const signature = ed.sign(utf8Encode(payloadSegment), privateKey);
  return joinToken(payloadSegment, signature);
}
