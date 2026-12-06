import { describe, expect, it } from "vitest";
import { READABLE_FIELDS, maskFieldValues, readableFieldsHelp, roleOf } from "./fields";

const readable = (...entries: [string, string, number][]) => new Map(entries.map(([role, name, n]) => [`${role}\u0000${name}`, n]));

describe("maskFieldValues: default-deny", () => {
  it("masks every inline value, whatever the field is called or whether it has a name", () => {
    const aria = [
      '- textbox "API token": tok123',
      "- textbox: described-by-token",
      '- textbox "Pw": hunter22',
      '- searchbox "Find": abc',
      '- spinbutton "Hours": "12"',
      '- slider "Vol": "3"',
      '- combobox "BaseCombo": Picked',
      '- textbox "Quote \\"x\\"" [disabled]: v1',
      '- textbox "TA": "l1 l2: x - l3"',
    ].join("\n");
    expect(maskFieldValues(aria, new Map())).toBe(
      [
        '- textbox "API token": ***',
        "- textbox: ***",
        '- textbox "Pw": ***',
        '- searchbox "Find": ***',
        '- spinbutton "Hours": ***',
        '- slider "Vol": ***',
        '- combobox "BaseCombo": ***',
        '- textbox "Quote \\"x\\"" [disabled]: ***',
        '- textbox "TA": ***',
      ].join("\n"),
    );
  });

  it("masks a value printed as a child (field with a placeholder), a block scalar, and a select's chosen option", () => {
    const aria = [
      '- textbox "P":',
      "  - /placeholder: e.g. Acme",
      "  - text: typed-secret",
      '- textbox "Long": |-',
      "    secret line one",
      "    secret line two",
      '- combobox "Role for Ann":',
      '  - option "Member"',
      '  - option "Admin" [selected]',
      '- paragraph: "after"',
    ].join("\n");
    expect(maskFieldValues(aria, new Map())).toBe(
      [
        '- textbox "P":',
        "  - /placeholder: e.g. Acme",
        "  - text: ***",
        '- textbox "Long": ***',
        '- combobox "Role for Ann":',
        '  - option "Member"',
        '  - option "Admin"',
        '- paragraph: "after"',
      ].join("\n"),
    );
  });

  it("prints an allowlisted field's value, and leaves non-field lines alone", () => {
    const aria = ['- searchbox "Search clients": Other', '- textbox "Name": Verify Owner', "- text: plain: value", '- combobox "Time zone":', '  - option "UTC" [selected]'].join("\n");
    const out = maskFieldValues(aria, readable(["searchbox", "Search clients", 1], ["textbox", "Name", 1], ["combobox", "Time zone", 1]));
    expect(out).toBe(aria);
  });

  it("masks every field with an allowlisted name when more of them show than passed the type check", () => {
    const aria = ['- textbox "Description": fine', '- textbox "Description": iframe-secret'].join("\n");
    expect(maskFieldValues(aria, readable(["textbox", "Description", 1]))).toBe('- textbox "Description": ***\n- textbox "Description": ***');
    expect(maskFieldValues(aria, readable(["textbox", "Description", 2]))).toBe(aria);
  });

  it("matches the role too: an allowlisted name under another role stays masked", () => {
    expect(maskFieldValues('- textbox "Search clients": x', readable(["searchbox", "Search clients", 1]))).toBe('- textbox "Search clients": ***');
  });
});

describe("READABLE_FIELDS", () => {
  it("stays short and names no password, token, key or secret field", () => {
    expect(READABLE_FIELDS.length).toBeLessThanOrEqual(20);
    for (const f of READABLE_FIELDS) expect(f.name).not.toMatch(/pass|token|secret|key|otp|code/i);
  });

  it("maps input types to the roles their snapshot lines use, and lists every entry in the help", () => {
    expect(roleOf("search")).toBe("searchbox");
    expect(roleOf("datetime-local")).toBe("textbox");
    expect(roleOf("select-one")).toBe("combobox");
    expect(readableFieldsHelp()).toContain('"Search clients" (search)');
    expect(readableFieldsHelp()).toHaveLength(READABLE_FIELDS.length);
  });
});
