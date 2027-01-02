import type { Metadata } from "next";
import { cookies } from "next/headers";
import { DeletedWorkspaces } from "@/components/workspaces/deleted-workspaces";
import { PASSWORD_CHANGED_COOKIE } from "@/lib/password-changed";
import { getContext } from "@/server/context";
import { signIn } from "@/server/sign-in-methods";
import { listDeletedWorkspaces } from "@/server/workspace-deletion";
import { DownloadEntries } from "./download-entries";
import { OtherDevicesForm } from "./other-devices-form";
import { PasswordForm } from "./password-form";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage() {
  const { user, workspace } = await getContext();
  const changed = (await cookies()).get(PASSWORD_CHANGED_COOKIE)?.value === "1";
  const zones = Intl.supportedValuesOf("timeZone");
  if (!zones.includes(user.timezone)) zones.unshift(user.timezone);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
      <ProfileForm name={user.name} email={user.email} timezone={user.timezone} zones={zones} prefs={user.prefs} />
      {signIn().password.on && <PasswordForm changed={changed} />}
      <OtherDevicesForm />
      <DownloadEntries workspace={workspace} />
      <DeletedWorkspaces workspaces={await listDeletedWorkspaces({ user })} />
    </div>
  );
}
