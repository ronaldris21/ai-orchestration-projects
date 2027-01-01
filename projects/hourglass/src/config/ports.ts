// The ports of this product on this machine, in the one place they are written. They are constants in code and never come
// from the environment: the database guards judge by them, and a variable that could move a guard is what they guard
// against. Imports nothing, so any script or guard can read it. What Docker publishes must agree (tests/unit/ports.test.ts).
export const PORTS = {
  app: { development: 3000, devServer: 3001, testing: 3100, production: 3200 },
  db: { development: 54321, testing: 54322, production: 54323 },
  previews: { from: 3300, to: 3399 },
} as const;
