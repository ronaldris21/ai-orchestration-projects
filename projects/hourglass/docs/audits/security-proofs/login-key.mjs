// CLK-60 S4 proof: a 900 KB email reaches the login limiter and is kept as its key (the 11th try is throttled).
// Run only against a throwaway server: `pnpm run pipeline preview`, then `node docs/audits/security-proofs/login-key.mjs <preview URL>`.
const base = process.argv[2];
const html = await (await fetch(`${base}/login`)).text();
const dec = (s) => s.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const fields = [...html.matchAll(/<input type="hidden" name="([^"]+)"(?: value="([^"]*)")?\/>/g)].map((m) => [m[1], dec(m[2] ?? "")]);
const email = `probe-${Date.now()}-${"b".repeat(900_000)}@x.test`;
for (let i = 1; i <= 11; i++) {
  const fd = new FormData();
  for (const [k, v] of fields) fd.append(k, v);
  fd.append("email", email); fd.append("password", "wrong-password-123");
  const body = await (await fetch(`${base}/login`, { method: "POST", body: fd, redirect: "manual" })).text();
  const msg = body.includes("Too many failed attempts") ? "throttled" : body.includes("Invalid email or password") ? "invalid" : "other";
  console.log(`attempt ${i}: ${msg}`);
}
