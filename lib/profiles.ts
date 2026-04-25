import { supabase } from "@/lib/supabase";

type ModernProfileRow = {
  id: string;
  display_name: string | null;
};

type LegacyProfileRow = {
  username: string | null;
  name: string | null;
};

function isMissingProfilesTable(message: string | undefined): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return lower.includes("relation") && lower.includes("profiles") && lower.includes("does not exist");
}

export function sanitizeDisplayName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, 24);
}

export async function getMyDisplayName(userId: string): Promise<string | null> {
  const modern = await supabase
    .from("profiles")
    .select("display_name")
    .eq("id", userId)
    .maybeSingle();
  if (!modern.error) {
    return (modern.data as { display_name?: string | null } | null)?.display_name ?? null;
  }
  if (isMissingProfilesTable(modern.error.message)) {
    return null;
  }

  // Legacy schema fallback: username (auth uid) + name (display name)
  const legacy = await supabase
    .from("profiles")
    .select("name")
    .eq("username", userId)
    .maybeSingle();
  if (legacy.error) {
    if (!isMissingProfilesTable(legacy.error.message)) {
      console.warn("profiles.getMyDisplayName error:", legacy.error.message);
    }
    return null;
  }
  return (legacy.data as { name?: string | null } | null)?.name ?? null;
}

export async function upsertMyDisplayName(userId: string, name: string): Promise<string | null> {
  const clean = sanitizeDisplayName(name);
  if (!clean) {
    return null;
  }

  const modern = await supabase.from("profiles").upsert(
    {
      id: userId,
      display_name: clean,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );
  if (!modern.error) {
    return clean;
  }
  if (isMissingProfilesTable(modern.error.message)) {
    return null;
  }

  // Legacy schema fallback: update existing username row, else insert.
  const legacyUpdate = await supabase
    .from("profiles")
    .update({ name: clean })
    .eq("username", userId)
    .select("username");

  if (legacyUpdate.error) {
    if (!isMissingProfilesTable(legacyUpdate.error.message)) {
      console.warn("profiles.upsertMyDisplayName error:", legacyUpdate.error.message);
    }
    return null;
  }

  const updatedRows = (legacyUpdate.data as { username?: string | null }[] | null) ?? [];
  if (updatedRows.length > 0) {
    return clean;
  }

  const legacyInsert = await supabase.from("profiles").insert({
    username: userId,
    name: clean,
  });
  if (legacyInsert.error) {
    if (!isMissingProfilesTable(legacyInsert.error.message)) {
      console.warn("profiles.upsertMyDisplayName error:", legacyInsert.error.message);
    }
    return null;
  }

  return clean;
}

export async function getDisplayNames(userIds: string[]): Promise<Map<string, string>> {
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (uniqueIds.length === 0) return new Map<string, string>();

  const modern = await supabase.from("profiles").select("id,display_name").in("id", uniqueIds);
  if (!modern.error) {
    const rows = (modern.data as ModernProfileRow[]) ?? [];
    const names = new Map<string, string>();
    for (const row of rows) {
      const clean = sanitizeDisplayName(row.display_name ?? "");
      if (clean) {
        names.set(row.id, clean);
      }
    }
    return names;
  }
  if (isMissingProfilesTable(modern.error.message)) {
    return new Map<string, string>();
  }

  // Legacy schema fallback: username (auth uid) + name
  const legacy = await supabase
    .from("profiles")
    .select("username,name")
    .in("username", uniqueIds);
  if (legacy.error) {
    if (!isMissingProfilesTable(legacy.error.message)) {
      console.warn("profiles.getDisplayNames error:", legacy.error.message);
    }
    return new Map<string, string>();
  }

  const rows = (legacy.data as LegacyProfileRow[]) ?? [];
  const names = new Map<string, string>();
  for (const row of rows) {
    const uid = row.username ?? "";
    const clean = sanitizeDisplayName(row.name ?? "");
    if (uid && clean) {
      names.set(uid, clean);
    }
  }
  return names;
}
