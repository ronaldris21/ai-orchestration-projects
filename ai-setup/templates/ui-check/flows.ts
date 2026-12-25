import type { Page } from "@playwright/test";

export type KeyboardFlow = { name: string; control: string; key?: string; wait?: number; before?(page: Page): Promise<void>; settled?(page: Page): Promise<void> };
export type DraftFlow = { name: string; open: string; field: string; text: string; dialog?: string; wait?: number };
export type Flow = (KeyboardFlow | DraftFlow) & { path: string };

export async function keyboardFlow(page: Page, flow: KeyboardFlow): Promise<string[]> {
  return [];
}

export async function draftFlow(page: Page, flow: DraftFlow): Promise<string[]> {
  return [];
}

export async function runFlows(page: Page, flows: Flow[]): Promise<string[]> {
  return [];
}
