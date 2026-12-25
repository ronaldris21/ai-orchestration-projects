// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { CatalogToolbar } from "./catalog-toolbar";

afterEach(cleanup);

it("puts the search field before the status filter, as Projects does", () => {
  const filters = { query: "", setQuery: vi.fn(), setStatus: vi.fn(), setParams: vi.fn(), clearSearch: vi.fn(), clearAll: vi.fn(), show: vi.fn() };
  render(createElement(CatalogToolbar, { noun: "clients", status: "active", filters, searchRef: null }));
  const search = screen.getByRole("searchbox", { name: "Search clients" });
  const status = screen.getByRole("combobox", { name: "Filter clients by status" });
  expect(search.compareDocumentPosition(status)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});
