// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, createRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchField } from "./search-field";

afterEach(cleanup);

type Props = Parameters<typeof SearchField>[0];

/** The field as a page holds it: the text lives outside. A second control stands for the rest of the page. */
function Page(over: Partial<Props>) {
  const [value, setValue] = useState(over.value ?? "");
  return createElement(
    "div",
    null,
    createElement(SearchField, { label: "Search things", ...over, value, onChange: (v) => (setValue(v), over.onChange?.(v)), onClear: () => (setValue(""), over.onClear?.()) }),
    createElement("button", { type: "button" }, "Elsewhere"),
  );
}

const show = (over: Partial<Props> = {}) => render(createElement(Page, over));
const box = () => screen.getByRole<HTMLInputElement>("searchbox", { name: "Search things" });
const clear = () => screen.queryByRole("button", { name: "Clear search" });
const elsewhere = () => screen.getByRole("button", { name: "Elsewhere" });

describe("SearchField", () => {
  it("is a labelled search box with an icon, design D's wording and height", () => {
    const { container } = show();
    expect(box().type).toBe("search");
    expect(box().placeholder).toBe("Search by name");
    expect(box().className.split(" ")).toContain("h-9");
    expect(container.querySelector("svg.lucide-search")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("takes another placeholder and a length limit, and hands its input to the caller", () => {
    const inputRef = createRef<HTMLInputElement>();
    show({ placeholder: "Search by name or email", maxLength: 254, inputRef });
    expect(box().placeholder).toBe("Search by name or email");
    expect(box().maxLength).toBe(254);
    expect(inputRef.current).toBe(box());
  });

  it("reports what is typed, and offers to clear it only while there is text", () => {
    const onChange = vi.fn();
    const onClear = vi.fn();
    show({ onChange, onClear });
    expect(clear()).toBeNull();
    fireEvent.change(box(), { target: { value: "ab" } });
    expect(onChange.mock.calls).toEqual([["ab"]]);
    fireEvent.click(clear()!);
    expect(onClear).toHaveBeenCalledOnce();
    expect(box().value).toBe("");
    expect(clear()).toBeNull();
    // The button is gone, so focus is on the box again, ready for the next search.
    expect(document.activeElement).toBe(box());
  });

  it("keeps the focus in the box when the clear button is pressed with a mouse", () => {
    show({ value: "ab" });
    // A refused default on mousedown is what stops the box losing focus before the click.
    expect(fireEvent.mouseDown(clear()!)).toBe(false);
  });

  it("calls onEnter on Enter, but not while an input method is composing", () => {
    const onEnter = vi.fn();
    show({ onEnter });
    fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(box(), { key: "a" });
    expect(onEnter).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onEnter).toHaveBeenCalledOnce();
  });

  it("calls onBlur when focus leaves the field, not when it moves to the clear button", () => {
    const onBlur = vi.fn();
    show({ value: "ab", onBlur });
    box().focus();
    clear()!.focus();
    expect(onBlur).not.toHaveBeenCalled();
    elsewhere().focus();
    expect(onBlur).toHaveBeenCalledOnce();
  });
});
