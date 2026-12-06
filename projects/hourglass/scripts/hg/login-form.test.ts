import { describe, expect, it } from "vitest";
import { loginForm } from "./driver";

describe("loginForm", () => {
  it("reads the hidden fields of the form that has a password, decoding entities", () => {
    const html =
      '<form action="/search"><input type="hidden" name="other" value="x"/></form>' +
      '<form action=""><input type="hidden" name="$ACTION_REF_1"/><input type="hidden" name="$ACTION_1:1" value="[&quot;$undefined&quot;]"/>' +
      '<input type="hidden" name="next" value="/team"/><input id="email" name="email" type="email"/><input name="password" type="password"/></form>';
    expect(loginForm(html)).toEqual({ $ACTION_REF_1: "", "$ACTION_1:1": '["$undefined"]', next: "/team" });
  });

  it("is null when no form takes a password", () => {
    expect(loginForm("<form><input name=q></form>")).toBeNull();
  });
});
