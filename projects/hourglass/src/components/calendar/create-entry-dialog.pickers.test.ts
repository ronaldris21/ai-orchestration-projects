// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { PickerCatalogProvider } from "@/components/tracker/picker-catalog";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import { FormatProvider } from "@/lib/format/provider";
import { CreateEntryDialog } from "./create-entry-dialog";

// The pickers are the real ones: their search boxes sit in a portal, and React still hands their focus to the form.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/tracker/create-manual-entry", () => ({ createManualEntry: vi.fn() }));
vi.mock("@/app/(app)/tracker/picker-actions", () => ({ createPickerProjectAction: vi.fn(), createPickerTagAction: vi.fn() }));
afterEach(cleanup);

const PICKS = [
  { what: "a project", trigger: "project-picker", search: "Search projects", option: "Website redesign" },
  { what: "a tag", trigger: "tag-picker", search: "Search tags", option: "design" },
];
const WAYS = ["Escape", "Close", "Cancel"];

it.each(PICKS.flatMap((pick) => WAYS.map((way) => ({ ...pick, way }))))("after $what is picked, leaving the question asked by $way gives the focus back to the draft", async ({ trigger, search, option, way }) => {
  const dialog = createElement(CreateEntryDialog, { draft: { date: "2026-03-09", minute: 540 }, timeZone: "UTC", onClose: vi.fn(), onRefused: vi.fn() });
  const catalog = {
    projects: [{ id: "p1", name: "Website redesign", color: "#2563eb", clientId: null, clientName: null, billableByDefault: false }],
    tags: [{ id: "t1", name: "design" }],
    canCreateProject: false,
  };
  render(createElement(FormatProvider, { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } }, createElement(PickerCatalogProvider, catalog as ComponentProps<typeof PickerCatalogProvider>, dialog)));

  await act(async () => fireEvent.click(screen.getByTestId(trigger)));
  const box = await screen.findByRole("combobox", { name: search });
  await act(async () => box.focus());
  await act(async () => fireEvent.click(screen.getByRole("option", { name: new RegExp(option) })));
  // The tag list stays open for another one; Escape closes it.
  if (screen.queryByRole("combobox", { name: search })) await act(async () => fireEvent.keyDown(screen.getByRole("combobox", { name: search }), { key: "Escape" }));
  expect(screen.queryByRole("combobox", { name: search })).toBeNull();

  const add = screen.getByRole("dialog", { name: "Add entry" });
  await act(async () => (way === "Escape" ? fireEvent.keyDown(add, { key: "Escape" }) : fireEvent.click(screen.getByRole("button", { name: way }))));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Keep editing" })));

  expect(screen.queryByRole("group", { name: "Discard what you typed?" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText("Description"));
});
