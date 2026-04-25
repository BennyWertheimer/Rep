import { theme } from "@/constants/theme";
import { AT_COURT_RADIUS_M, Court, Game, distanceMeters } from "@/lib/play";
import { stashGameIdForNextGameScreen } from "@/lib/game-route-id";
import { supabase } from "@/lib/supabase";
import { ensureUser } from "@/lib/auth";
import * as Location from "expo-location";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type PlayerRow = { game_id: string; user_id: string };
const GAME_FORMATS = ["1v1", "2v2", "3v3", "4v4", "5v5"] as const;

export default function CourtGamesScreen() {
  const { courtId } = useLocalSearchParams<{ courtId: string }>();
  const [court, setCourt] = useState<Court | null>(null);
  const [games, setGames] = useState<Game[]>([]);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedFormat, setSelectedFormat] = useState<(typeof GAME_FORMATS)[number]>("4v4");
  const [userId, setUserId] = useState<string | null>(null);
  const [joiningGameId, setJoiningGameId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);

  const loadCourtData = useCallback(async () => {
    if (!courtId) return;
    const ensuredUser = await ensureUser();
    const [
      { data: courtData },
      { data: gameData, error: gameErr },
      locationPermission,
    ] = await Promise.all([
      supabase.from("courts").select("id,name,lat,lng").eq("id", courtId).maybeSingle(),
      supabase
        .from("games")
        .select("id,court_id,created_by,format,is_live,status")
        .eq("court_id", courtId)
        .in("status", ["lobby", "teams_formed", "in_progress"]),
      Location.requestForegroundPermissionsAsync(),
    ]);

    setUserId(ensuredUser.id);
    setCourt((courtData as Court) ?? null);
    if (locationPermission.status === "granted") {
      try {
        const currentLocation = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        setLocation(currentLocation);
      } catch {
        setLocationError("Could not read your location.");
      }
    } else {
      setLocationError("Location permission denied.");
    }

    if (gameErr) {
      console.warn("Games fetch error:", gameErr.message);
      setGames([]);
      setPlayers([]);
      setLoading(false);
      return;
    }

    const gamesSafe = (gameData as Game[]) ?? [];

    if (gamesSafe.length > 0) {
      const { data: playersData, error: playersErr } = await supabase
        .from("game_players")
        .select("game_id,user_id")
        .in(
          "game_id",
          gamesSafe.map((g) => g.id)
        );
      if (playersErr) {
        console.warn("Game players fetch error:", playersErr.message);
        setGames(gamesSafe);
        setPlayers([]);
        setLoading(false);
        return;
      }
      const playersRows = (playersData as PlayerRow[]) ?? [];
      const membersByGame = new Map<string, Set<string>>();
      for (const row of playersRows) {
        if (!membersByGame.has(row.game_id)) {
          membersByGame.set(row.game_id, new Set<string>());
        }
        membersByGame.get(row.game_id)?.add(row.user_id);
      }

      const deadGameIds = gamesSafe
        .filter((g) => {
          const members = membersByGame.get(g.id);
          const hasPlayers = Boolean(members && members.size > 0);
          if (!hasPlayers) return true;
          if (!g.created_by) return false;
          return !members?.has(g.created_by);
        })
        .map((g) => g.id);
      if (deadGameIds.length > 0) {
        console.warn("Filtered potential stale games from court list:", deadGameIds.length);
      }
      const keptGames = gamesSafe.filter((g) => !deadGameIds.includes(g.id));
      setGames(keptGames);
      setPlayers(playersRows.filter((p) => !deadGameIds.includes(p.game_id)));
    } else {
      setGames([]);
      setPlayers([]);
    }

    setLoading(false);
  }, [courtId]);

  useEffect(() => {
    if (!courtId) return;
    loadCourtData().catch((error) => {
      console.warn("Court load error:", error);
      setLoading(false);
    });
  }, [courtId, loadCourtData]);

  useFocusEffect(
    useCallback(() => {
      if (!courtId) return;
      loadCourtData().catch((error) => {
        console.warn("Court focus refresh error:", error);
      });
    }, [courtId, loadCourtData])
  );

  const playerCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of players) {
      map.set(p.game_id, (map.get(p.game_id) ?? 0) + 1);
    }
    return map;
  }, [players]);

  const joinedByGame = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const p of players) {
      if (!map.has(p.game_id)) {
        map.set(p.game_id, new Set<string>());
      }
      map.get(p.game_id)?.add(p.user_id);
    }
    return map;
  }, [players]);

  const refreshGames = async () => {
    if (refreshing) return;
    setRefreshing(true);
    await loadCourtData().catch((error) => {
      console.warn("Refresh error:", error);
    });
    setRefreshing(false);
  };

  const distanceToCourt = useMemo(() => {
    if (!location || !court) return Number.POSITIVE_INFINITY;
    return distanceMeters(location.coords.latitude, location.coords.longitude, court.lat, court.lng);
  }, [location, court]);

  const isAtCourt = Number.isFinite(distanceToCourt) && distanceToCourt <= AT_COURT_RADIUS_M;

  const joinGame = async (gameId: string) => {
    if (!userId || joiningGameId) return;
    if (!isAtCourt) {
      Alert.alert("You are not at this court", "You must be at this court to join a game.");
      return;
    }
    setJoiningGameId(gameId);
    const { error } = await supabase.from("game_players").insert({
      game_id: gameId,
      user_id: userId,
    });

    let joinedOk = false;
    if (error) {
      // duplicate key is okay; user is effectively already in this game
      if (error.message.toLowerCase().includes("duplicate")) {
        joinedOk = true;
      } else {
        Alert.alert("Join failed", error.message);
      }
    } else {
      joinedOk = true;
      setPlayers((prev) => [...prev, { game_id: gameId, user_id: userId }]);
    }

    setJoiningGameId(null);
    if (joinedOk) {
      stashGameIdForNextGameScreen(gameId);
      router.push({
        pathname: "/(tabs)/games/[gameId]",
        params: { gameId },
      });
    }
  };

  const createGame = async () => {
    if (!courtId || creating) return;
    if (!isAtCourt) {
      Alert.alert("You are not at this court", "You must be at this court to create a game.");
      return;
    }
    setCreating(true);
    let userId: string;
    try {
      const user = await ensureUser();
      userId = user.id;
    } catch (error) {
      console.warn("Auth error:", error);
      Alert.alert("Sign-in error", "Could not sign in anonymously.");
      setCreating(false);
      return;
    }

    const { data, error } = await supabase
      .from("games")
      .insert({
        court_id: courtId,
        created_by: userId,
        format: selectedFormat,
        is_live: false,
        status: "lobby",
      })
      .select("id,court_id,format,is_live,status")
      .single();

    if (error) {
      console.warn("Create game error:", error.message);
      Alert.alert("Create game failed", error.message);
      setCreating(false);
      return;
    }

    const { error: joinErr } = await supabase.from("game_players").insert({
      game_id: data.id,
      user_id: userId,
    });

    if (joinErr && !joinErr.message.toLowerCase().includes("duplicate")) {
      await supabase.from("games").delete().eq("id", data.id);
      console.warn("Creator join failed:", joinErr.message);
      Alert.alert(
        "Could not start lobby",
        "You must be added as a player (game_players insert failed). Check your Supabase RLS policies for game_players."
      );
      setCreating(false);
      return;
    }

    setPlayers((prev) => [...prev, { game_id: data.id, user_id: userId }]);
    setCreating(false);
    setShowCreateModal(false);
    setGames((prev) => [data as Game, ...prev]);
    stashGameIdForNextGameScreen(data.id);
    router.push({
      pathname: "/(tabs)/games/[gameId]",
      params: { gameId: data.id },
    });
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={theme.orange} />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container}>
        <Pressable onPress={() => router.replace("/(tabs)/courts" as never)} style={styles.backButton}>
          <Text style={styles.backText}>{"< Back"}</Text>
        </Pressable>
        <View style={styles.titleRow}>
          <Text style={styles.title}>Games</Text>
          <Pressable style={styles.refreshChip} onPress={refreshGames} disabled={refreshing}>
            <Text style={styles.refreshChipText}>{refreshing ? "Refreshing..." : "Refresh"}</Text>
          </Pressable>
        </View>
        <Text style={styles.courtName}>{court?.name ?? "Court"}</Text>
        {locationError ? <Text style={styles.warningText}>{locationError}</Text> : null}
        <Text style={[styles.warningText, isAtCourt ? styles.goodText : styles.badText]}>
          {isAtCourt
            ? "You are at this court."
            : Number.isFinite(distanceToCourt)
              ? `You are ${Math.round(distanceToCourt)}m away. Move closer to join/create.`
              : "Distance unavailable. Join/Create disabled."}
        </Text>

        {games.length === 0 ? (
          <Text style={styles.subtle}>No active games yet.</Text>
        ) : (
          games.map((g) => {
            const count = playerCounts.get(g.id) ?? 0;
            const joined = userId ? joinedByGame.get(g.id)?.has(userId) : false;
            return (
              <View key={g.id} style={styles.row}>
                <View style={styles.rowHeader}>
                  <Text style={styles.rowTitle}>{g.format ?? "Game"}</Text>
                  <Text style={[styles.statusPill, g.is_live ? styles.livePill : styles.waitingPill]}>
                    {g.is_live ? "Live" : "Waiting"}
                  </Text>
                </View>
                <Text style={styles.rowSub}>{count} players joined</Text>
                <Pressable
                  style={[styles.joinButton, joined ? styles.joinedButton : null]}
                  disabled={Boolean(joined) || joiningGameId === g.id || !isAtCourt}
                  onPress={() => joinGame(g.id)}
                >
                  <Text style={[styles.joinButtonText, joined ? styles.joinedButtonText : null]}>
                    {joined ? "Joined" : joiningGameId === g.id ? "Joining..." : "Join game"}
                  </Text>
                </Pressable>
                <Pressable
                  style={styles.openButton}
                  onPress={() => {
                    stashGameIdForNextGameScreen(g.id);
                    router.push({
                      pathname: "/(tabs)/games/[gameId]",
                      params: { gameId: g.id },
                    });
                  }}
                >
                  <Text style={styles.openButtonText}>Open game room</Text>
                </Pressable>
              </View>
            );
          })
        )}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable
          style={[styles.createButton, !isAtCourt ? styles.disabledButton : null]}
          onPress={() => setShowCreateModal(true)}
          disabled={!isAtCourt}
        >
          <Text style={styles.createText}>Create game</Text>
        </Pressable>
      </View>

      <Modal
        visible={showCreateModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowCreateModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Create game</Text>
            <Text style={styles.modalSub}>Select format</Text>
            <View style={styles.formatRow}>
              {GAME_FORMATS.map((format) => (
                <Pressable
                  key={format}
                  style={[
                    styles.formatChip,
                    selectedFormat === format ? styles.formatChipActive : null,
                  ]}
                  onPress={() => setSelectedFormat(format)}
                >
                  <Text
                    style={[
                      styles.formatChipText,
                      selectedFormat === format ? styles.formatChipTextActive : null,
                    ]}
                  >
                    {format}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalButton, styles.cancelButton]}
                onPress={() => setShowCreateModal(false)}
                disabled={creating}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalButton, styles.confirmButton]}
                onPress={createGame}
                disabled={creating}
              >
                <Text style={styles.confirmText}>{creating ? "Creating..." : "Create"}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  container: { padding: 20, paddingBottom: 24 },
  centered: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: theme.bg },
  backButton: { alignSelf: "flex-start", marginBottom: 8 },
  backText: { fontSize: 16, color: theme.textSecondary, fontWeight: "600" },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 32, fontWeight: "800", marginBottom: 4, color: theme.text },
  refreshChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  refreshChipText: { color: theme.orange, fontWeight: "700" },
  courtName: { fontSize: 16, color: theme.textSecondary, marginBottom: 14 },
  warningText: { marginBottom: 6, color: theme.textSecondary },
  goodText: { color: theme.success },
  badText: { color: theme.orange },
  subtle: { color: theme.textMuted },
  row: {
    borderWidth: 1,
    borderColor: theme.border,
    paddingVertical: 18,
    paddingHorizontal: 14,
    marginBottom: 14,
    borderRadius: 14,
    backgroundColor: theme.surface,
    minHeight: 92,
    justifyContent: "center",
  },
  rowHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  rowTitle: { fontSize: 22, fontWeight: "700", marginBottom: 8, color: theme.text },
  rowSub: { color: theme.textSecondary, fontSize: 15, lineHeight: 20 },
  joinButton: {
    marginTop: 12,
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: theme.orange,
  },
  joinButtonText: { color: theme.bg, fontWeight: "700" },
  joinedButton: {
    backgroundColor: theme.surface2,
    borderWidth: 1,
    borderColor: theme.border,
  },
  joinedButtonText: { color: theme.textSecondary },
  openButton: {
    marginTop: 8,
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: theme.surface2,
    borderWidth: 1,
    borderColor: theme.border,
  },
  openButtonText: { color: theme.orange, fontWeight: "700" },
  statusPill: { fontSize: 12, fontWeight: "700", paddingVertical: 4, paddingHorizontal: 8, borderRadius: 999 },
  livePill: { backgroundColor: "rgba(248, 113, 113, 0.2)", color: theme.danger },
  waitingPill: { backgroundColor: theme.surface2, color: theme.textMuted },
  footer: { padding: 20, paddingTop: 0 },
  createButton: {
    backgroundColor: theme.orange,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    borderWidth: 1,
    borderColor: theme.orangeDark,
  },
  disabledButton: { opacity: 0.45 },
  createText: { fontSize: 16, fontWeight: "800", color: theme.bg },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "center",
    padding: 24,
  },
  modalCard: {
    backgroundColor: theme.surface,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: theme.border,
  },
  modalTitle: { fontSize: 22, fontWeight: "800", marginBottom: 6, color: theme.text },
  modalSub: { fontSize: 14, color: theme.textSecondary, marginBottom: 12 },
  formatRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 },
  formatChip: {
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: theme.bgElevated,
  },
  formatChipActive: {
    backgroundColor: theme.orange,
    borderColor: theme.orange,
  },
  formatChipText: { color: theme.textSecondary, fontWeight: "600" },
  formatChipTextActive: { color: theme.bg },
  modalActions: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
  modalButton: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12 },
  cancelButton: { backgroundColor: theme.surface2, borderWidth: 1, borderColor: theme.border },
  confirmButton: { backgroundColor: theme.orange },
  cancelText: { color: theme.text, fontWeight: "700" },
  confirmText: { color: theme.bg, fontWeight: "700" },
});
