import "server-only";
import { z } from "zod";
import { httpCode, ProviderError } from "../provider";

const HOST = "https://api.stripe.com";
const VERSION = "2026-12-16.endive";
const TIMEOUT_MS = 10_000;

/** null: Stripe says that the thing doesn't exist (404 with `resource_missing`). */
export type StripeCall = <T>(
  method: "GET" | "POST",
  path: string,
  o: { params?: Record<string, string>; answer: z.ZodType<T>; idempotencyKey?: string },
) => Promise<T | null>;

// Of an error only this is read: its message can hold an address or a part of the key.
const MISSING = z.object({ error: z.object({ code: z.literal("resource_missing") }) });

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** One request to Stripe. It knows nothing of subscriptions. */
export function stripeHttp({ key, fetchFn = fetch }: { key: string; fetchFn?: typeof fetch }): StripeCall {
  async function send(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; body: unknown }> {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const res = await fetchFn(url, { ...init, signal, redirect: "error", cache: "no-store" });
      return { ok: res.ok, status: res.status, body: json(await res.text()) };
    } catch {
      throw new ProviderError(signal.aborted ? "timeout" : "network");
    }
  }

  return async (method, path, { params = {}, answer, idempotencyKey }) => {
    const form = new URLSearchParams(params);
    const query = method === "GET" && form.size > 0 ? `?${form}` : "";
    const { ok, status, body } = await send(`${HOST}${path}${query}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, "Stripe-Version": VERSION, ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }) },
      ...(method === "POST" && { body: form }),
    });
    if (status === 404 && MISSING.safeParse(body).success) return null;
    if (!ok) throw new ProviderError(httpCode(status));
    const result = answer.safeParse(body);
    if (!result.success) throw new ProviderError("bad-answer");
    return result.data;
  };
}
