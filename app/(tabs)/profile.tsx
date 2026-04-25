import { theme } from "@/constants/theme";
import { ensureUser } from "@/lib/auth";
import { useAuth } from "@/lib/auth-context";
import { Court, Game } from "@/lib/play";
import { supabase } from "@/lib/supabase";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type JoinedGame = Pick<Game, "id" | "court_id" | "format" | "status" | "is_live" | "winner_side">;
type MembershipRow = { game_id: string; team: string | null };
type JoinedGameRow = JoinedGame & { winning_team?: string | null };
type CourtRow = Pick<Court, "id" | "name">;
type HistoryRow = JoinedGame & { myTeam: string | null; outcome: "win" | "loss" | "—"; courtName: string | null };

export default function ProfileScreen() {
  const { signOut } = useAuth();
  const [userHint, setUserHint] = useState<string>("");
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [wins, setWins] = useState(0);
  const [losses, setLosses] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const isMissingColumnError = (message: string | undefined, column: string) => {
    if (!message) return false;
    const lower = message.toLowerCase();
    return lower.includes("column") && lower.includes(column.toLowerCase()) && lower.includes("does not exist");
  };

  const loadProfile = useCallback(async () => {
    const user = await ensureUser();
    setUserHint(`${user.id.slice(0, 8)}…`);

    const { data: memberships, error: mpErr } = await supabase
      .from("game_players")
      .select("game_id,team")
      .eq("user_id", user.id);
    if (mpErr) {
      console.warn("game_players load:", mpErr.message);
    }
    const memberRows = (memberships as MembershipRow[]) ?? [];
    const gameIds = memberRows.map((row) => row.game_id);
    const teamByGame = new Map(memberRows.map((m) => [m.game_id, m.team]));

    if (gameIds.length === 0) {
      setHistory([]);
      setWins(0);
      setLosses(0);
      return;
    }

    const gamesFirst = await supabase
      .from("games")
      .select("id,court_id,format,status,is_live,winning_team")
      .in("id", gameIds)
      .order("id", { ascending: false });
    let gamesData = gamesFirst.data as JoinedGameRow[] | null;
    let gErr = gamesFirst.error;
    if (isMissingColumnError(gErr?.message, "winning_team")) {
      const fallback = await supabase
        .from("games")
        .select("id,court_id,format,status,is_live,winner_side")
        .in("id", gameIds)
        .order("id", { ascending: false });
      gamesData = fallback.data as JoinedGameRow[] | null;
      gErr = fallback.error;
    }

    if (gErr) {
      console.warn("games load:", gErr.message);
    }
    const games: JoinedGame[] = ((gamesData as JoinedGameRow[]) ?? []).map((g) => ({
      ...g,
      winner_side: g.winner_side ?? g.winning_team ?? null,
    }));

    const courtIds = [...new Set(games.map((g) => g.court_id).filter(Boolean))];
    const courtNames = new Map<string, string>();
    if (courtIds.length > 0) {
      const { data: courtData, error: courtErr } = await supabase
        .from("courts")
        .select("id,name")
        .in("id", courtIds);
      if (courtErr) {
        console.warn("courts load:", courtErr.message);
      } else {
        for (const row of ((courtData as CourtRow[]) ?? [])) {
          courtNames.set(row.id, row.name);
        }
      }
    }

    let w = 0;
    let l = 0;
    const rows: HistoryRow[] = games.map((g) => {
      const myTeam = teamByGame.get(g.id) ?? null;
      let outcome: "win" | "loss" | "—" = "—";
      if (g.status === "completed" && g.winner_side && (myTeam === "A" || myTeam === "B")) {
        if (myTeam === g.winner_side) {
          outcome = "win";
          w += 1;
        } else {
          outcome = "loss";
          l += 1;
        }
      }
      return { ...g, myTeam, outcome, courtName: courtNames.get(g.court_id) ?? null };
    });

    setWins(w);
    setLosses(l);
    setHistory(rows);
  }, []);

  useEffect(() => {
    loadProfile()
      .catch((error) => {
        console.warn("Profile load error:", error);
      })
      .finally(() => {
        setLoading(false);
      });
  }, [loadProfile]);

  useFocusEffect(
    useCallback(() => {
      loadProfile().catch((error) => {
        console.warn("Profile focus refresh error:", error);
      });
    }, [loadProfile])
  );

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    await loadProfile().catch((error) => {
      console.warn("Profile refresh error:", error);
    });
    setRefreshing(false);
  };

  const onSignOut = () => {
    const title = "New guest session";
    const message = "Sign out clears this device’s session. Next open you get a fresh guest id.";
    const runSignOut = () => signOut().then(() => ensureUser().then(() => loadProfile()));

    if (Platform.OS === "web") {
      const confirmed = globalThis.confirm ? globalThis.confirm(`${title}\n\n${message}`) : false;
      if (confirmed) {
        void runSignOut();
      }
      return;
    }

    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Sign out",
        style: "destructive",
        onPress: () => void runSignOut(),
      },
    ]);
  };

  const inProgress = useMemo(() => history.filter((g) => g.status === "in_progress").length, [history]);
  const completedGames = useMemo(() => history.filter((g) => g.status === "completed").length, [history]);
  const handle = `@guest_${userHint.replace(/…/g, "").replace(/\./g, "")}`;

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={theme.orange} />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <View style={styles.topBar}>
        <View style={styles.topBarLeft} />
        <Text style={styles.topHandle} numberOfLines={1}>
          {handle}
        </Text>
        <View style={styles.topBarRight}>
          <Pressable onPress={onSignOut} hitSlop={12} style={styles.menuBtn}>
            <Ionicons name="menu-outline" size={26} color={theme.text} />
          </Pressable>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.orange} />}
      >
        <View style={styles.profileRow}>
          <View style={styles.avatarWrap}>
            <View style={styles.avatarInner}>
              <Ionicons name="person" size={42} color={theme.orange} />
            </View>
          </View>
          <View style={styles.statsBlock}>
            <View style={styles.statCell}>
              <Text style={styles.statNum}>{completedGames}</Text>
              <Text style={styles.statLbl}>games</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statNum}>{wins}</Text>
              <Text style={styles.statLbl}>wins</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statNum}>{losses}</Text>
              <Text style={styles.statLbl}>losses</Text>
            </View>
          </View>
        </View>

        <Text style={styles.displayName}>Guest</Text>
        <Text style={styles.bio}>
          Pickup runs on this device only. Session id {userHint}
          {inProgress > 0 ? ` · ${inProgress} active` : ""}
        </Text>
        <Text style={styles.sectionTitle}>Game history</Text>

        {history.length === 0 ? (
          <Text style={styles.emptyHistory}>No games yet. Tap Play and join a run.</Text>
        ) : (
          <View style={styles.historyList}>
            {history.map((g) => {
              const outcomeLabel =
                g.status === "completed"
                  ? g.outcome === "win"
                    ? "W"
                    : g.outcome === "loss"
                      ? "L"
                      : "—"
                  : g.status === "in_progress"
                    ? "LIVE"
                    : "LOBBY";
              return (
                <View key={g.id} style={styles.historyCard}>
                  <View style={styles.historyTopRow}>
                    <Text style={styles.historyFormat}>{g.format}</Text>
                    <View
                      style={[
                        styles.outcomePill,
                        outcomeLabel === "W"
                          ? styles.outcomeWin
                          : outcomeLabel === "L"
                            ? styles.outcomeLoss
                            : outcomeLabel === "LIVE"
                              ? styles.outcomeLive
                              : styles.outcomeNeutral,
                      ]}
                    >
                      <Text style={styles.outcomeText}>{outcomeLabel}</Text>
                    </View>
                  </View>
                  <Text style={styles.historySub}>
                    Court: {g.courtName ?? g.court_id.slice(0, 8)}
                  </Text>
                  <Text style={styles.historySub}>Status: {g.status.replace("_", " ")}</Text>
                </View>
              );
            })}
          </View>
        )}
        <View style={{ height: 32 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  centered: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: theme.bg },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.border,
  },
  topBarLeft: { width: 28 },
  topBarRight: { width: 28, alignItems: "flex-end" },
  menuBtn: { padding: 2 },
  topHandle: {
    flex: 1,
    textAlign: "center",
    fontWeight: "700",
    fontSize: 16,
    color: theme.text,
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 20,
  },
  avatarWrap: {
    width: 86,
    height: 86,
    borderRadius: 43,
    borderWidth: 2,
    borderColor: theme.orange,
    padding: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarInner: {
    flex: 1,
    width: "100%",
    borderRadius: 40,
    backgroundColor: theme.surface2,
    alignItems: "center",
    justifyContent: "center",
  },
  statsBlock: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
  },
  statCell: { alignItems: "center", minWidth: 56 },
  statNum: { fontSize: 18, fontWeight: "800", color: theme.text },
  statLbl: { fontSize: 12, color: theme.textSecondary, marginTop: 2 },
  displayName: {
    fontWeight: "700",
    fontSize: 15,
    color: theme.text,
    paddingHorizontal: 16,
    marginBottom: 4,
  },
  bio: {
    fontSize: 13,
    color: theme.textSecondary,
    paddingHorizontal: 16,
    lineHeight: 18,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "700",
    letterSpacing: 1,
    textTransform: "uppercase",
    color: theme.textMuted,
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  historyList: {
    paddingHorizontal: 16,
    gap: 10,
  },
  historyCard: {
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 14,
    padding: 12,
  },
  historyTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  historyFormat: {
    fontSize: 17,
    fontWeight: "800",
    color: theme.text,
  },
  outcomePill: {
    minWidth: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  outcomeWin: { backgroundColor: theme.successBg, borderWidth: 1, borderColor: theme.success },
  outcomeLoss: { backgroundColor: theme.dangerBg, borderWidth: 1, borderColor: theme.danger },
  outcomeLive: { backgroundColor: theme.orangeMuted, borderWidth: 1, borderColor: theme.orange },
  outcomeNeutral: { backgroundColor: theme.surface2, borderWidth: 1, borderColor: theme.border },
  outcomeText: { color: theme.text, fontWeight: "800", fontSize: 12 },
  historySub: {
    color: theme.textSecondary,
    fontSize: 13,
    marginTop: 2,
  },
  emptyHistory: {
    color: theme.textMuted,
    textAlign: "center",
    paddingVertical: 40,
    paddingHorizontal: 24,
    fontSize: 14,
  },
});
