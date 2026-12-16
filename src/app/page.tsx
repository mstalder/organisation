import { redirect } from "next/navigation";
import Workspace from "@/components/Workspace";
import { getSessionUser } from "@/lib/auth";
import { loadState } from "@/lib/repo";

export default async function Home() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const state = await loadState(user);
  return (
    <Workspace
      user={{ id: user.id, username: user.username, displayName: user.displayName, role: user.role }}
      initialState={state}
    />
  );
}
