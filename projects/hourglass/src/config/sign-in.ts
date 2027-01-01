// How people sign in to this product: the only file to edit for it. It says what the product offers. Keys and secrets stay
// in the environment, and a method whose settings are missing there is off there (docs/operations.md, "Sign-in methods").

type Methods = { password: boolean; google: boolean; emailLink: boolean };
type AtLeastOne = { password: true } | { google: true } | { emailLink: true };
export type SignInConfig = {
  /** A product without any does not compile. */
  methods: Methods & AtLeastOne;
  /** New accounts have to confirm their address. Counts only where email can be sent. */
  confirmEmail: boolean;
};

/** Not built yet, so nobody can switch them on: Google comes with CLK-469, the link by email with CLK-470. */
type NotBuilt = { methods: { google: false; emailLink: false } };

export const SIGN_IN: SignInConfig & NotBuilt = {
  methods: { password: true, google: false, emailLink: false },
  // Nothing asks for the confirmation yet: CLK-88 does.
  confirmEmail: true,
};
