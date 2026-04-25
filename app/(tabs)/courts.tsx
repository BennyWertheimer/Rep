import { theme } from "@/constants/theme";
import { Court, Game, distanceMeters, AT_COURT_RADIUS_M } from "@/lib/play";
import { supabase } from "@/lib/supabase";
import { ensureUser } from "@/lib/auth";
import * as Location from "expo-location";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type CourtWithMeta = Court & { distance: number; activeGames: number; inRange: boolean };
const WALK_METERS_PER_MIN = 80;

export default function CourtsScreen() {
  const [location, setLocation] = useState<Location.LocationObject | null>(null);
  const [courts, setCourts] = useState<Court[]>([]);
  const [games, setGames] = useState<Game[]>([]);
  const [loading, setLoading] = useState(true);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadCourts = useCallback(async () => {
    setLocationError(null);
    if (!refreshing) {
      setLoading(true);
    }
    try {
      await ensureUser();
    } catch (error) {
      console.warn("Auth bootstrap error:", error);
    }
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status === "granted") {
      try {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        setLocation(pos);
      } catch {
        setLocationError("Could not read your location.");
      }
    } else {
      setLocationError("Location permission denied.");
    }

    const [{ data: courtData, error: courtErr }, { data: gameData, error: gameErr }] =
      await Promise.all([
        supabase.from("courts").select("id,name,lat,lng"),
        supabase
          .from("games")
          .select("id,court_id,created_by,format,is_live,status")
          .in("status", ["lobby", "teams_formed", "in_progress"]),
      ]);

    if (courtErr) {
      console.warn("Courts fetch error:", courtErr.message);
    } else {
      setCourts((courtData as Court[]) ?? []);
    }

    if (gameErr) {
      console.warn("Games fetch error:", gameErr.message);
    } else {
      const gamesSafe = (gameData as Game[]) ?? [];
      if (gamesSafe.length === 0) {
        setGames([]);
      } else {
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
        } else {
          const playerRows = (playersData as { game_id: string; user_id?: string }[]) ?? [];
          const playersByGame = new Map<string, Set<string>>();
          for (const row of playerRows) {
            if (!playersByGame.has(row.game_id)) {
              playersByGame.set(row.game_id, new Set<string>());
            }
            if (row.user_id) {
              playersByGame.get(row.game_id)?.add(row.user_id);
            }
          }

          const deadGameIds = gamesSafe
            .filter((g) => {
              const members = playersByGame.get(g.id);
              const hasPlayers = Boolean(members && members.size > 0);
              if (!hasPlayers) return true;
              if (!g.created_by) return false;
              return !members?.has(g.created_by);
            })
            .map((g) => g.id);
          if (deadGameIds.length > 0) {
            console.warn("Filtered potential stale games from courts list:", deadGameIds.length);
          }
          setGames(gamesSafe.filter((g) => !deadGameIds.includes(g.id)));
        }
      }
    }

    setLoading(false);
    setRefreshing(false);
  }, [refreshing]);

  useEffect(() => {
    (async () => {
      await loadCourts();
    })();
  }, [loadCourts]);

  useFocusEffect(
    useCallback(() => {
      loadCourts().catch((error) => {
        console.warn("Courts focus refresh error:", error);
      });
    }, [loadCourts])
  );

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    await loadCourts();
  };

  const courtRows = useMemo<CourtWithMeta[]>(() => {
    const gameCounts = new Map<string, number>();
    for (const g of games) {
      gameCounts.set(g.court_id, (gameCounts.get(g.court_id) ?? 0) + 1);
    }

    const rows = courts.map((c) => {
      const distance = location
        ? distanceMeters(location.coords.latitude, location.coords.longitude, c.lat, c.lng)
        : Number.POSITIVE_INFINITY;
      return {
        ...c,
        distance,
        activeGames: gameCounts.get(c.id) ?? 0,
        inRange: Number.isFinite(distance) && distance <= AT_COURT_RADIUS_M,
      };
    });

    return rows.sort((a, b) => a.distance - b.distance);
  }, [courts, games, location]);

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
        <View style={styles.titleRow}>
          <Text style={styles.title}>Courts</Text>
          <Pressable style={styles.refreshChip} onPress={refresh} disabled={refreshing}>
            <Text style={styles.refreshChipText}>{refreshing ? "Refreshing..." : "Refresh"}</Text>
          </Pressable>
        </View>
        {locationError ? <Text style={styles.subtle}>{locationError}</Text> : null}
        {courtRows.length === 0 ? (
          <Text style={styles.subtle}>No courts found.</Text>
        ) : (
          courtRows.map((court) => (
            <Pressable
              key={court.id}
              style={[styles.row, court.inRange ? styles.inRange : null]}
              onPress={() => router.push(`/(tabs)/courts/${court.id}`)}
            >
              <Text style={styles.rowTitle}>{court.name}</Text>
              <Text style={styles.rowSub}>
                {court.inRange
                  ? "Here"
                  : Number.isFinite(court.distance)
                    ? `~${Math.max(1, Math.round(court.distance / WALK_METERS_PER_MIN))} min away`
                    : "Distance unavailable"}
                {"  •  "}
                {court.activeGames} active {court.activeGames === 1 ? "game" : "games"}
              </Text>
            </Pressable>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  container: { padding: 20, paddingBottom: 40 },
  centered: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: theme.bg },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  title: { fontSize: 32, fontWeight: "800", marginBottom: 10, color: theme.text },
  refreshChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  refreshChipText: { color: theme.orange, fontWeight: "700" },
  subtle: { color: theme.textSecondary, marginBottom: 10 },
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
  inRange: {
    backgroundColor: "rgba(74, 222, 128, 0.12)",
    borderColor: theme.success,
  },
  rowTitle: { fontSize: 22, fontWeight: "700", marginBottom: 8, color: theme.text },
  rowSub: { color: theme.textSecondary, fontSize: 15, lineHeight: 20 },
});
