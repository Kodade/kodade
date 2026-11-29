import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";
import {
  base64urlToBytes,
  splitToken,
  utf8Encode,
  utf8Decode,
} from "./codec";
import type { LicenseToken, VerifyResult } from "./types";

ed.etc.sha512Sync = (...messages) => sha512(ed.etc.concatBytes(...messages));

function toKeyBytes(publicKey: Uint8Array | string): Uint8Array {
  return typeof publicKey === "string" ? ed.etc.hexToBytes(publicKey) : publicKey;
}

function parsePayload(json: unknown): LicenseToken | null {
  if (typeof json !== "object" || json === null) return null;
  const value = json as Record<string, unknown>;
  const { id, tier, issuedAt, expiry, features } = value;
  if (typeof id !== "string") return null;
  if (tier !== "free" && tier !== "pro") return null;
  if (typeof issuedAt !== "string") return null;
  if (expiry !== null && typeof expiry !== "string") return null;
  if (!Array.isArray(features) || features.some((f) => typeof f !== "string")) {
    return null;
  }
  return { id, tier, issuedAt, expiry, features: features as string[] };
}

export function verifyLicense(
  token: string,
  publicKey: Uint8Array | string,
  now: number,
): VerifyResult {
  const split = splitToken(token);
  if (!split) {
    return { status: "malformed", token: null, message: "License key is not in the expected format." };
  }

  let signatureOk = false;
  try {
    const signature = base64urlToBytes(split.signatureSegment);
    const message = utf8Encode(split.payloadSegment);
    signatureOk = ed.verify(signature, message, toKeyBytes(publicKey));
  } catch {
    signatureOk = false;
  }
  if (!signatureOk) {
    return {
      status: "invalid-signature",
      token: null,
      message: "License key failed verification (it may be edited or not issued for this app).",
    };
  }

  let payload: LicenseToken | null;
  try {
    const json = JSON.parse(utf8Decode(base64urlToBytes(split.payloadSegment)));
    payload = parsePayload(json);
  } catch {
    payload = null;
  }
  if (!payload) {
    return { status: "malformed", token: null, message: "License key is not in the expected format." };
  }

  const issuedAtMs = Date.parse(payload.issuedAt);
  if (Number.isNaN(issuedAtMs) || issuedAtMs > now) {
    return {
      status: "not-yet-valid",
      token: payload,
      message: "License is not valid yet — check your system clock.",
    };
  }
  if (payload.expiry !== null) {
    const expiryMs = Date.parse(payload.expiry);
    if (Number.isNaN(expiryMs) || expiryMs <= now) {
      return {
        status: "expired",
        token: payload,
        message: "License has expired — renew to keep Pro features.",
      };
    }
  }

  return { status: "valid", token: payload, message: "License active." };
}
