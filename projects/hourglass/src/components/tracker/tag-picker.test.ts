// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPickerTagAction } from "@/app/(app)/tracker/picker-actions";
import { PickerCatalogProvider } from "./picker-catalog";
import type { TagRef } from "./picker-types";
import { TagPicker } from "./tag-picker";

vi.mock("@/app/(app)/tracker/picker-actions", () => ({ createPickerProjectAction: vi.fn(), createPickerTagAction: vi.fn() }));

const DESIGN: TagRef = { id: "t1", name: "Design" };
const NEW: TagRef = { id: "t2", name: "Review" };

const picker = (value: TagRef[], onChange: (tags: TagRef[]) => void) =>
  createElement(PickerCatalogProvider, { projects: [], tags: [DESIGN], canCreateProject: false, children: createElement(TagPicker, { value, onChange }) });

afterEach(cleanup);

describe("a tag created from the picker", () => {
  // CLK-433: what changed is read against the entry's newest tags, so one left out here would be sent as removed.
  it("is added to the tags the picker has when the create answers, not when it was pressed", async () => {
    let answer!: (r: Awaited<ReturnType<typeof createPickerTagAction>>) => void;
    vi.mocked(createPickerTagAction).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const [first, latest] = [vi.fn(), vi.fn()];
    const view = render(picker([], first));

    fireEvent.click(screen.getByTestId("tag-picker"));
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: NEW.name } });
    fireEvent.click(screen.getByRole("option", { name: /Create tag/ }));
    view.rerender(picker([DESIGN], latest)); // a tag added in another tab, read meanwhile
    await act(async () => answer({ ok: true, value: NEW }));

    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledExactlyOnceWith([DESIGN, NEW]);
  });
});
