import type { Metadata } from "next";
import { PASSWORD_CHANGED_PARAM } from "@/lib/password-changed";
import { getContext } from "@/server/context";
import { OtherDevicesForm } from "./other-devices-form";
import { PasswordForm } from "./password-form";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ password?: string }> }) {
  const { user } = await getContext();
  const changed = (await searchParams).password === PASSWORD_CHANGED_PARAM;
  const zones = Intl.supportedValuesOf("timeZone");
  if (!zones.includes(user.timezone)) zones.unshift(user.timezone);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
      <ProfileForm name={user.name} email={user.email} timezone={user.timezone} zones={zones} />
      <PasswordForm changed={changed} />
      <OtherDevicesForm />
    </div>
  );
}
