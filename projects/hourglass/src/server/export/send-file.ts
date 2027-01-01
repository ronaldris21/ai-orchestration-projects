import "server-only";
// Makes a CSV file and sends it in pieces, at the reader's pace (CLK-437). Both download routes answer through here. The
// file is whole, and its database work over, before the first byte is sent; each piece is let go once it is sent.
import { z } from "zod";
import { reportAnsweredError } from "@/instrumentation-node";
import { CSV_START, csvLine } from "@/lib/reports/csv";
import { refusedDigest, WORKSPACE_MISSING } from "@/lib/shown-workspace";

type Row = readonly string[];
/** Adds rows to the file. Throws, which ends the making, once the file is too large or nobody waits for it any more. */
export type AddRows = (rows: readonly Row[]) => void;
/** `error` is what the person reads instead of getting a file. */
export type Written = { ok: true; name: string } | { ok: false; error: string };

type FileRequest = {
  request: Request;
  /** From the session. */
  userId: string;
  /** What to do about a file that is too large: a sentence. */
  advice: string;
  write: (add: AddRows) => Promise<Written>;
};

/** 500 bytes for each of the 50,000 entries a file may hold. It waits in memory until it is read. */
const MAX_FILE_BYTES = 25_000_000;
/** Files being made or sent at once, by everyone together: four of the largest are 100 MB of a 768 MB container. */
const MAX_OPEN_FILES = 4;
/** How long a file may take to be read: 25 MB in 5 minutes is a slow phone connection (0.7 Mbit/s). */
const SEND_LIMIT_MS = 5 * 60_000;
/** A piece is sent once it holds this much, so it is at most one row longer. */
const PIECE_LENGTH = 64 * 1024;

/** Who has a file open. One for each person, so its size is also the number of open files. */
const open = new Set<string>();

class TooLarge extends Error {}
class NobodyWaits extends Error {}

/** A refusal in the person's words: the page shows it beside the button. */
export const refuse = (message: string, status: number) =>
  new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/** The `workspace` of a download's address: the one the page that linked to it shows. Null when it names none. */
export const linkedWorkspace = z.string().max(64).nullable().catch("not one");

/** For the catch around a download's `getContext(link)`: 409 with the route's own words. Anything else goes on up. */
export async function refuseLink(err: unknown, request: Request, routePath: string, words: { other: string; unnamed: string }): Promise<Response> {
  const digest = refusedDigest(err);
  if (!digest) throw err;
  await reportAnsweredError(err, request, routePath);
  return refuse(digest === WORKSPACE_MISSING ? words.unnamed : words.other, 409);
}

export async function sendFile(asked: FileRequest): Promise<Response> {
  const { request, userId } = asked;
  if (open.has(userId)) return refuse("Your last file is still being sent. Try again when it has finished.", 503);
  if (open.size >= MAX_OPEN_FILES) return refuse("Several files are being made right now. Try again in a moment.", 503);
  open.add(userId);
  let sending = false;
  try {
    const { written, pieces } = await makeFile(asked);
    if (!written.ok) return refuse(written.error, 400);
    if (request.signal.aborted) throw new NobodyWaits();
    const body = inPieces(pieces, request.signal, () => open.delete(userId));
    sending = true;
    return new Response(body, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${written.name}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof TooLarge) return refuse(`This file would be larger than ${MAX_FILE_BYTES / 1_000_000} MB, the most one file holds. ${asked.advice}`, 503);
    // The connection is closed: this answer reaches no one.
    if (err instanceof NobodyWaits) return refuse("", 503);
    throw err;
  } finally {
    // Not at the signal: until the making has stopped it still takes memory and a connection.
    if (!sending) open.delete(userId);
  }
}

async function makeFile({ request, write }: FileRequest): Promise<{ written: Written; pieces: Uint8Array[] }> {
  const pieces: Uint8Array[] = [];
  let bytes = 0;
  let text = CSV_START;
  const cut = () => {
    // A buffer of its own for each piece, so that a sent one is freed without the rest.
    const piece = new TextEncoder().encode(text);
    text = "";
    bytes += piece.byteLength;
    if (bytes > MAX_FILE_BYTES) throw new TooLarge();
    pieces.push(piece);
  };
  const written = await write((rows) => {
    if (request.signal.aborted) throw new NobodyWaits();
    for (const row of rows) {
      text += csvLine(row);
      if (text.length >= PIECE_LENGTH) cut();
    }
  });
  if (text) cut();
  return { written, pieces };
}

/**
 * The pieces as a body that hands one over each time the reader has taken the one before. `release` is called once: at the
 * last piece, or when the connection closes or the time is up. In those two the body breaks off, so that what arrived is
 * never taken for the whole file.
 */
function inPieces(pieces: Uint8Array[], signal: AbortSignal, release: () => void): ReadableStream<Uint8Array> {
  let end = () => {};
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const breakOff = (reason: unknown) => {
          end();
          controller.error(reason);
        };
        const closed = () => breakOff(signal.reason);
        const timer = setTimeout(() => breakOff(new Error("A download was not read in time.")), SEND_LIMIT_MS);
        signal.addEventListener("abort", closed);
        end = () => {
          end = () => {};
          clearTimeout(timer);
          signal.removeEventListener("abort", closed);
          pieces.length = 0;
          release();
        };
      },
      pull(controller) {
        controller.enqueue(pieces.shift()!);
        if (pieces.length > 0) return;
        end();
        controller.close();
      },
      cancel: () => end(),
    },
    { highWaterMark: 0 },
  );
}

/** For a download route's HEAD: Next would run its GET, make the file and never read it. */
export const headRefused = () => new Response(null, { status: 405, headers: { allow: "GET" } });
