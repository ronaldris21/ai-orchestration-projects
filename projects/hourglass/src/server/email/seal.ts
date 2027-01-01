import "server-only";
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import type { Email } from "./message";

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type EmailKeys = {
  /** Encrypts a message for the row `id`. It opens only under the same id. */
  seal(id: string, e: Email): string;
  /** Throws when the text was changed, belongs to another row or was sealed under another secret. */
  open(id: string, sealed: string): Email;
  /** 43 characters that stand for an address, for counting. Without the secret nobody can match them to a list of addresses. */
  recipientKey(address: string): string;
};

/** Both keys come from one secret through HKDF, each with its own label, so neither tells anything about the other or the secret. */
export function emailKeys(secret: string): EmailKeys {
  if (secret === "") throw new Error("The email keys need a secret.");
  const derive = (label: string) => Buffer.from(hkdfSync("sha256", secret, "", label, 32));
  const sealing = derive("email/seal/v1");
  const addressing = derive("email/recipient/v1");
  return {
    seal(id, e) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, sealing, iv, { authTagLength: TAG_BYTES }).setAAD(Buffer.from(id));
      const body = Buffer.concat([cipher.update(JSON.stringify(e), "utf8"), cipher.final()]);
      return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
    },
    open(id, sealed) {
      const bytes = Buffer.from(sealed.slice(VERSION.length + 1), "base64url");
      // Decoding skips what is not base64url. Written back, the bytes show whether anything was added.
      const asWritten = `${VERSION}.${bytes.toString("base64url")}`;
      if (sealed !== asWritten || bytes.length < IV_BYTES + TAG_BYTES) throw new Error("This is not a sealed email.");
      const decipher = createDecipheriv(ALGORITHM, sealing, bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES })
        .setAAD(Buffer.from(id))
        .setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      const body = Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
      // `final()` proved that seal() wrote these bytes.
      return JSON.parse(body.toString("utf8")) as Email;
    },
    recipientKey: (address) => createHmac("sha256", addressing).update(address.trim().toLowerCase()).digest("base64url"),
  };
}
