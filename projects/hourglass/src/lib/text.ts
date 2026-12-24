/**
 * Bidirectional embedding, override and isolate controls (U+202A-U+202E, U+2066-U+2069). They reorder the text around
 * them, so a stored description or name can read as something it is not. U+200E and U+200F (the LRM and RLM marks), the
 * ZWJ and the variation selectors are left out on purpose: right-to-left text and emoji sequences need them.
 */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

/** `text` without bidirectional override, embedding and isolate controls. */
export function stripBidiControls(text: string): string {
  return text.replace(BIDI_CONTROLS, "");
}

/** The longest entry description, in characters: the editor's `maxLength` and the server's check. */
export const MAX_DESCRIPTION_LENGTH = 3000;
