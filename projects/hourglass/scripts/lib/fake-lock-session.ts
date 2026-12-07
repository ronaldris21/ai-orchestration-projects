import { type Mock, vi } from "vitest";
import type { LockSession } from "./lock";

export type FakeLockSession = {
  session: LockSession;
  isHeld: Mock<() => Promise<boolean>>;
  end: Mock<() => Promise<void>>;
  unlock: Mock<() => Promise<void>>;
  close: () => void;
};

export type FakeFactory = {
  factory: (name: string, onClose: () => void) => LockSession;
  made: () => FakeLockSession;
  factoryCalls: () => number;
};

/** A LockSession whose lock check is `isHeld` (unit tests only; pass `factory` to acquireLockForTest). */
export function fakeLockSession(isHeld: () => Promise<boolean>, unlock: () => Promise<void> = async () => {}): FakeFactory {
  let made: FakeLockSession | undefined;
  let calls = 0;
  return {
    factory: (_name, onClose) => {
      calls++;
      const heldFn = vi.fn(isHeld);
      const end = vi.fn(async () => {});
      const unlockFn = vi.fn(unlock);
      const session: LockSession = { tryLock: async () => true, holder: async () => null, isHeld: heldFn, unlock: unlockFn, end };
      made = { session, isHeld: heldFn, end, unlock: unlockFn, close: onClose };
      return session;
    },
    made: () => made as FakeLockSession,
    factoryCalls: () => calls,
  };
}

/** Resolves `value` `ms` after it is called. */
export const after = (ms: number, value: boolean) => () => new Promise<boolean>((resolve) => setTimeout(() => resolve(value), ms));

export const never = () => new Promise<boolean>(() => {});
