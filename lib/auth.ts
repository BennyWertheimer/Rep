import type { User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";

/** Anonymous session so the app works with zero login UI. */
export async function ensureUser(): Promise<User> {
  const current = await supabase.auth.getUser();
  if (current.data.user) {
    return current.data.user;
  }
  const signIn = await supabase.auth.signInAnonymously();
  if (signIn.error || !signIn.data.user) {
    throw new Error(signIn.error?.message ?? "Unable to sign in.");
  }
  return signIn.data.user;
}
