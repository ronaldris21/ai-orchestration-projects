import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { headRefused, sendFile, type AddRows, type Written } from "./send-file";

const NAMED: Written = { ok: true, name: "a.csv" };
const ROW = ["x".repeat(1021)]; // 1 KB with its line end and nothing else to quote
/** 200 KB: three full pieces and a rest. */
const large = async (add: AddRows) => {
  for (let i = 0; i < 200; i++) add([ROW]);
  return NAMED;
};

const ask = (write: (add: AddRows) => Promise<Written> = large, signal = new AbortController().signal, userId = "ann") =>
  sendFile({ request: new Request("http://localhost/file", { signal }), userId, advice: "Ask for less.", write });

/** The place is free: a small file is answered, and read so that it frees the place again. */
async function free() {
  const res = await ask(async (add) => (add([["again"]]), NAMED));
  expect(await res.text()).toBe("again\r\n");
}
const taken = async () => expect((await ask()).status).toBe(503);

describe("sendFile", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the file in pieces, and is free for the next one with the last piece", async () => {
    const reader = (await ask()).body!.getReader();
    const sizes: number[] = [];
    for (;;) {
      if (sizes.length < 4) await taken();
      else await free();
      const { done, value } = await reader.read();
      if (done) break;
      sizes.push(value.byteLength);
    }
    expect(sizes).toHaveLength(4);
    expect(Math.max(...sizes)).toBeLessThan(66 * 1024);
    expect(sizes.reduce((a, b) => a + b)).toBe(3 + 200 * 1023);
  });

  it("is free after a refusal, which is said as it is", async () => {
    const res = await ask(async () => ({ ok: false, error: "Too many entries." }));
    expect([res.status, await res.text()]).toEqual([400, "Too many entries."]);
    await free();
  });

  it("is free after the making failed", async () => {
    await expect(ask(() => Promise.reject(new Error("broke")))).rejects.toThrow("broke");
    await free();
  });

  it("is free after the reader stopped", async () => {
    const res = await ask();
    await res.body!.cancel();
    await free();
  });

  it("breaks the file off when the connection closes while it is sent", async () => {
    const connection = new AbortController();
    const reader = (await ask(large, connection.signal)).body!.getReader();
    await reader.read();
    connection.abort();
    await expect(reader.read()).rejects.toThrow("aborted");
    await free();
  });

  it("stops making the file when the connection closes, and keeps the place until it has stopped", async () => {
    const connection = new AbortController();
    let rows = 0;
    let resume = () => {};
    const held = new Promise<void>((resolve) => (resume = resolve));
    const answer = ask(async (add) => {
      add([ROW]);
      rows += 1;
      await held;
      add([ROW]);
      rows += 1;
      return NAMED;
    }, connection.signal);
    connection.abort();
    await taken();
    resume();
    expect((await answer).headers.get("content-disposition")).toBeNull();
    expect(rows).toBe(1);
    await free();
  });

  it("breaks the file off after 5 minutes, read or not", async () => {
    const unread = await ask();
    vi.advanceTimersByTime(5 * 60_000 - 1);
    await taken();
    vi.advanceTimersByTime(1);
    await free();
    await expect(unread.text()).rejects.toThrow("not read in time");
  });

  it("frees only its own place when it ends a second time", async () => {
    const connection = new AbortController();
    const first = await ask(large, connection.signal);
    await first.text();
    const second = await ask();
    connection.abort();
    vi.advanceTimersByTime(5 * 60_000 - 1);
    await taken();
    await second.body!.cancel();
    await free();
  });

  it("answers HEAD without a file", () => {
    expect([headRefused().status, headRefused().headers.get("allow")]).toEqual([405, "GET"]);
  });
});
