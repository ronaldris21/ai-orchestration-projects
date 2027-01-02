import { expect, test } from "./fixtures/account";

test("owner renames the workspace and the new name shows in the settings and the top bar after a reload", async ({ page, workspace }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);

  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Workspace name").fill("  Renamed Studio ");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText("Renamed Studio");
  await expect(page.getByTestId("workspace-name")).toHaveText("Renamed Studio");

  await page.reload();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText("Renamed Studio");
  await expect(page.getByTestId("workspace-name")).toHaveText("Renamed Studio");
});

test("a blank workspace name is rejected with an error and the name stays as it was", async ({ page, workspace }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Workspace name").fill("   ");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Workspace name must be 1–80 characters.")).toBeVisible();

  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);
  await page.reload();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);
});

test("a plain member sees the workspace name but has no way to edit it", async ({ page, db, workspace }) => {
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  await page.goto("/settings");
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);
  await expect(page.getByText("Only owners and admins can change workspace settings.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);
});

test("an owner sets an hourly rate, starts a new one later, corrects it and removes it", async ({ page }) => {
  await page.goto("/settings");
  const rate = page.getByLabel("Default hourly rate");
  const rates = page.getByRole("list", { name: "Rate history" }).getByRole("listitem");
  const update = page.getByRole("button", { name: "Save rate" });
  const saveChange = page.getByRole("button", { name: "Save change" });
  await expect(page.getByText("No rates yet.")).toBeVisible();

  // No time has an amount yet, so the first rate covers everything unless the owner picks a date.
  await expect(page.getByLabel("Starts")).toHaveValue("beginning");
  await rate.fill("50.555");
  await update.click();
  await expect(rate).toHaveAccessibleDescription(/^Use at most 2 decimals for USD\./);
  await expect(rate).toHaveAttribute("aria-invalid", "true");
  await expect(rate).toHaveValue("50.555");
  await rate.fill("50");
  await update.click();
  await expect(rates).toContainText(["50.00 USD per hour, from the beginning"]);
  await page.reload();
  await expect(rates).toContainText(["50.00 USD per hour, from the beginning"]);

  // Filled in, so a stray click can't store an empty rate, which means "no rate".
  await expect(rate).toHaveValue("50.00");
  await expect(page.getByLabel("Starts")).toHaveValue("date");
  await rate.fill("60");
  await page.getByLabel("Start date").fill("2026-06-01");
  await update.click();
  await expect(rates).toContainText(["60.00 USD per hour, from Jun 1, 2026", "50.00 USD per hour, until May 31, 2026"]);

  await page.getByRole("button", { name: "Change 50.00" }).click();
  await expect(rate).toBeFocused();
  await expect(page.getByText("You're changing the rate 50.00 USD per hour, until May 31, 2026. Your other rates keep their amounts and start dates.")).toBeVisible();
  await expect(update).toHaveCount(0);
  await page.getByLabel("Starts").selectOption("date");
  await page.getByLabel("Start date").fill("2026-06-01");
  await saveChange.click();
  await expect(page.getByLabel("Start date")).toHaveAccessibleDescription(/^Another rate already starts then\./);
  await expect(rate).not.toHaveAccessibleDescription(/Another rate/);
  await page.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Change 60.00" }).click();
  await page.getByLabel("Starts").selectOption("beginning");
  await saveChange.click();
  await expect(page.getByLabel("Starts")).toHaveAccessibleDescription(/^Another rate already starts then\./);

  await page.getByRole("button", { name: "Change 50.00" }).click();
  await rate.fill("55");
  await saveChange.click();
  await expect(rates).toContainText(["60.00 USD per hour, from Jun 1, 2026", "55.00 USD per hour, until May 31, 2026"]);

  await page.getByRole("button", { name: "Remove 60.00" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove this rate?" });
  await expect(dialog).toContainText("60.00 USD per hour, from Jun 1, 2026. Time in this period will then use 55.00 USD per hour. Your other rates stay the same. A past date changes amounts for time already tracked, so they may differ from reports you have sent.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(rates).toHaveCount(2);
  await page.getByRole("button", { name: "Remove 60.00" }).click();
  await dialog.getByRole("button", { name: "Remove rate" }).click();
  await expect(rates).toContainText(["55.00 USD per hour, from the beginning"]);
  await expect(rates).toHaveCount(1);
  await page.getByRole("button", { name: "Remove 55.00" }).click();
  await expect(dialog).toContainText("Time in this period will then have no rate.");
});

test("a settings page left open saves, removes and changes nothing after switching workspace in another tab", async ({ page, db, workspace }) => {
  const [other] = await db`insert into workspaces (name) values ('Other Studio') returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'owner')`;
  await db`insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values (${workspace.id}, 'USD', 4000, '2026-01-01Z')`;
  await page.goto("/settings");
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);

  const tab = await page.context().newPage();
  await tab.goto("/tracker");
  await tab.getByTestId("workspace-switcher").locator("summary").click();
  await tab.getByRole("menuitem", { name: "Other Studio" }).click();
  await expect(tab.getByTestId("workspace-name")).toHaveText("Other Studio");

  await page.getByLabel("Default hourly rate").fill("50");
  await page.getByRole("button", { name: "Save rate" }).click();
  const elsewhere = `nothing was saved: this page shows ${workspace.name}, but you are now in another workspace.`;
  await expect(page.getByTestId("form-error")).toContainText(`Couldn't save the rate, ${elsewhere}`);
  await expect(page.getByLabel("Default hourly rate")).toHaveValue("50");
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);

  await page.getByRole("button", { name: "Remove 40.00" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove this rate?" });
  await dialog.getByRole("button", { name: "Remove rate" }).click();
  await expect(dialog).toContainText(`Couldn't remove the rate, ${elsewhere}`);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  const currency = page.getByLabel("Currency", { exact: true });
  await currency.selectOption("EUR");
  await page.getByRole("button", { name: "Update currency" }).click();
  await expect(page.locator("#currency-error")).toContainText(`Couldn't change the currency, ${elsewhere}`);
  await expect(currency).toHaveValue("EUR");
  expect([...(await db`select currency from workspaces where id in (${workspace.id}, ${other!.id})`)]).toEqual([{ currency: "USD" }, { currency: "USD" }]);
  expect([...(await db`select 1 from workspace_currency_changes where workspace_id in (${workspace.id}, ${other!.id})`)]).toEqual([]);
  const rows = await db`select workspace_id, rate_minor, replaced_at from billable_rates where workspace_id in (${workspace.id}, ${other!.id})`;
  expect([...rows]).toEqual([{ workspace_id: workspace.id, rate_minor: 4000, replaced_at: null }]);
});

test("an owner cancels, then confirms a change to EUR, sees no EUR rates and the kept USD ones, and changes back", async ({ page, db, workspace }) => {
  await db`insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values (${workspace.id}, 'USD', 5000, '2000-01-01Z')`;
  const stored = async () => (await db`select currency from workspaces where id = ${workspace.id}`)[0]!.currency;
  await page.goto("/settings");
  const currency = page.getByLabel("Currency", { exact: true });
  const update = page.getByRole("button", { name: "Update currency" });
  const rates = page.getByRole("list", { name: "Rate history" }).getByRole("listitem");
  await expect(currency).toHaveValue("USD");

  await currency.selectOption("EUR");
  await update.click();
  const dialog = page.getByRole("dialog", { name: "Change the currency to EUR?" });
  await expect(dialog).toContainText(
    "1 rate in USD stops applying: 1 for the workspace. Time has no amount until you set a rate in EUR. Amounts on time already tracked change too, so they may differ from reports you have sent. Nothing is converted. Changing back to USD brings its rates back.",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(currency).toHaveValue("USD");
  await expect(rates).toContainText(["50.00 USD per hour, from the beginning"]);
  expect(await stored()).toBe("USD");

  await currency.selectOption("EUR");
  await update.click();
  await dialog.getByRole("button", { name: "Change to EUR" }).click();
  await expect(page.getByText("Currency updated to EUR.")).toBeVisible();
  await expect(currency).toHaveValue("EUR");
  await expect(page.getByLabel("Default hourly rate (EUR)")).toHaveValue("");
  await expect(page.getByText("No rates in EUR yet.")).toBeVisible();
  await expect(page.getByText("Rates in USD are kept, but don't apply while the currency is EUR.")).toBeVisible();
  await page.reload();
  await expect(currency).toHaveValue("EUR");

  await currency.selectOption("USD");
  await update.click();
  const back = page.getByRole("dialog", { name: "Change the currency to USD?" });
  await expect(back).toContainText("1 rate in USD applies again. Time without a USD rate has no amount.");
  await back.getByRole("button", { name: "Change to USD" }).click();
  await expect(rates).toContainText(["50.00 USD per hour, from the beginning"]);
  await expect(page.getByText("are kept, but")).toHaveCount(0);
  expect(await stored()).toBe("USD");
});

test("a half-typed rate is cleared when the currency changes", async ({ page, db, workspace }) => {
  await page.goto("/settings");
  await page.getByLabel("Default hourly rate (USD)").fill("50");
  await page.getByLabel("Currency", { exact: true }).selectOption("JPY");
  // Neither currency has a rate, so nothing is asked.
  await page.getByRole("button", { name: "Update currency" }).click();
  await expect(page.getByText("Currency updated to JPY.")).toBeVisible();
  await expect(page.getByLabel("Default hourly rate (JPY)")).toHaveValue("");
  const [rates] = await db`select count(*)::int as n from billable_rates where workspace_id = ${workspace.id}`;
  expect(rates!.n).toBe(0);
});

test("a member's settings page carries no rate and no currency", async ({ page, db, workspace }) => {
  await db`insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values (${workspace.id}, 'USD', 1234567, '2026-01-01Z')`;
  const html = async () => (await page.goto("/settings"))!.text();
  const owners = await html();
  expect(owners).toContain("12345.67");
  expect(owners).toContain("EUR · Euro");
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  const seen = await html();
  expect(seen).toContain(workspace.name);
  expect(seen).not.toMatch(/12345\.67|1234567|USD|Billing|hourly rate/i);
  // Case sensitive: a time zone named Europe is not a currency.
  expect(seen).not.toMatch(/EUR|Update currency|id="currency"/);
});
