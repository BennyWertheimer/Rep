import { ensureUser } from "@/lib/auth";
import { theme } from "@/constants/theme";
import {
  clearStashedGameId,
  parseGameIdFromGamesPath,
  parseGameIdFromSegments,
  peekStashedGameId,
  pickRouteParam,
} from "@/lib/game-route-id";
import { Game, teamSizeFromFormat } from "@/lib/play";
import { getDisplayNames } from "@/lib/profiles";
import { supabase } from "@/lib/supabase";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  router,
  useGlobalSearchParams,
  useLocalSearchParams,
  usePathname,
  useSegments,
} from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type PlayerRow = { user_id: string; team: string | null };
type GameRow = {
  id: string;
  court_id: string;
  created_by?: string;
  format: string;
  is_live: boolean;
  status: string;
  winner_side?: string | null;
  winning_team?: string | null;
};

function isMissingColumnError(message: string | undefined, column: string): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return lower.includes("column") && lower.includes(column.toLowerCase()) && lower.includes("does not exist");
}

function labelUser(id: string, selfId: string | null, displayNames: Map<string, string>) {
  const named = displayNames.get(id);
  if (named) return named;
  return id === selfId ? "You" : `${id.slice(0, 8)}…`;
}

function normalizeGameRow(row: GameRow | null): Game | null {
  if (!row) return null;
  const winner = row.winner_side ?? row.winning_team ?? null;
  return { ...row, winner_side: winner };
}

export default function GameRoomScreen() {
  const localParams = useLocalSearchParams();
  const globalParams = useGlobalSearchParams();
  const pathname = usePathname();
  const segments = useSegments();

  const gameId = useMemo(() => {
    const lp = localParams as Record<string, string | string[] | undefined>;
    const gp = globalParams as Record<string, string | string[] | undefined>;
    const localId = pickRouteParam(lp.gameId);
    const stash = peekStashedGameId();
    const globalId = pickRouteParam(gp.gameId);
    const fromGamesPath = parseGameIdFromGamesPath(pathname);
    const fromGamesSeg = parseGameIdFromSegments([...segments]);
    // Order matters:
    // 1) Local param from this route (when Expo provides it).
    // 2) Stash — set synchronously before navigate; beats stale global params from a *previous* game.
    // 3) Global can still hold an old gameId after pushing a new game on a hidden tab.
    // 4) Path / segments (games-only parsers — never "first UUID" on /courts/...).
    return localId ?? stash ?? globalId ?? fromGamesPath ?? fromGamesSeg ?? undefined;
  }, [localParams, globalParams, pathname, segments]);

  useEffect(() => {
    const lp = localParams as Record<string, string | string[] | undefined>;
    const localId = pickRouteParam(lp.gameId);
    const fromGamesPath = parseGameIdFromGamesPath(pathname);
    const fromGamesSeg = parseGameIdFromSegments([...segments]);
    // Don't clear stash from global params alone — they can be a stale gameId from a previous visit.
    const authoritative = localId ?? fromGamesPath ?? fromGamesSeg;
    if (authoritative) {
      clearStashedGameId();
    }
  }, [localParams, pathname, segments]);

  const [game, setGame] = useState<Game | null>(null);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [fetchLoading, setFetchLoading] = useState(false);
  const [routeWaitExpired, setRouteWaitExpired] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [savingWinner, setSavingWinner] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [assigningUserId, setAssigningUserId] = useState<string | null>(null);
  const [showWinnerModal, setShowWinnerModal] = useState(false);
  const [displayNames, setDisplayNames] = useState<Map<string, string>>(new Map());

  const confirmDestructive = useCallback(
    (title: string, message: string, confirmText: string, onConfirm: () => void | Promise<void>) => {
      if (Platform.OS === "web") {
        const confirmed = globalThis.confirm ? globalThis.confirm(`${title}\n\n${message}`) : false;
        if (confirmed) {
          void onConfirm();
        }
        return;
      }

      Alert.alert(title, message, [
        { text: "Cancel", style: "cancel" },
        { text: confirmText, style: "destructive", onPress: () => void onConfirm() },
      ]);
    },
    []
  );

  useEffect(() => {
    if (gameId) {
      setRouteWaitExpired(false);
      return;
    }
    const t = setTimeout(() => setRouteWaitExpired(true), 4000);
    return () => clearTimeout(t);
  }, [gameId]);

  const loadGame = useCallback(async () => {
    if (!gameId) return;
    const ensured = await ensureUser();
    setUserId(ensured.id);

    const fetchGameRowWithWinningTeam = async () =>
      supabase
        .from("games")
        .select("id,court_id,created_by,format,is_live,status,winning_team")
        .eq("id", gameId)
        .maybeSingle();
    const fetchGameRowWithWinnerSide = async () =>
      supabase
        .from("games")
        .select("id,court_id,created_by,format,is_live,status,winner_side")
        .eq("id", gameId)
        .maybeSingle();

    const fetchGameRowWithoutWinner = async () =>
      supabase.from("games").select("id,court_id,created_by,format,is_live,status").eq("id", gameId).maybeSingle();

    type GameFetch = Awaited<ReturnType<typeof fetchGameRowWithWinningTeam>>;
    let gameResult: GameFetch = await fetchGameRowWithWinningTeam();
    if (isMissingColumnError(gameResult.error?.message, "winning_team")) {
      gameResult = (await fetchGameRowWithWinnerSide()) as GameFetch;
      if (isMissingColumnError(gameResult.error?.message, "winner_side")) {
        console.warn("games winner column missing; falling back to base game fetch");
        gameResult = (await fetchGameRowWithoutWinner()) as GameFetch;
      }
    }
    let gameData = normalizeGameRow((gameResult.data as GameRow) ?? null);
    if (gameResult.error) {
      console.warn("Game load (games):", gameResult.error.message);
    }
    if (!gameData && !gameResult.error) {
      await new Promise((r) => setTimeout(r, 350));
      gameResult = await fetchGameRowWithWinningTeam();
      if (isMissingColumnError(gameResult.error?.message, "winning_team")) {
        gameResult = (await fetchGameRowWithWinnerSide()) as GameFetch;
        if (isMissingColumnError(gameResult.error?.message, "winner_side")) {
          console.warn("games winner column missing on retry; falling back to base game fetch");
          gameResult = (await fetchGameRowWithoutWinner()) as GameFetch;
        }
      }
      gameData = normalizeGameRow((gameResult.data as GameRow) ?? null);
      if (gameResult.error) {
        console.warn("Game load retry (games):", gameResult.error.message);
      }
    }

    setGame(gameData);
    if (gameData) {
      clearStashedGameId();
      const { error: upsertErr } = await supabase.from("game_players").upsert(
        { game_id: gameData.id, user_id: ensured.id },
        { onConflict: "game_id,user_id", ignoreDuplicates: true }
      );
      if (upsertErr) {
        console.warn("Game room auto-join warning:", upsertErr.message);
      }
    }

    let { data: playersData, error: playersErr } = await supabase
      .from("game_players")
      .select("user_id,team")
      .eq("game_id", gameId);
    if (isMissingColumnError(playersErr?.message, "team")) {
      console.warn("game_players.team missing; falling back to user_id-only fetch");
      const fallbackPlayers = await supabase.from("game_players").select("user_id").eq("game_id", gameId);
      playersData = fallbackPlayers.data as typeof playersData;
      playersErr = fallbackPlayers.error;
    }

    if (playersErr) {
      console.warn("Players load:", playersErr.message);
    }
    const rows = ((playersData as PlayerRow[]) ?? []).slice().sort((a, b) => a.user_id.localeCompare(b.user_id));

    // Avoid destructive cross-device auto-cleanup; transient RLS/session gaps can hide members.
    if (gameData) {
      const hasPlayers = rows.length > 0;
      const hostMissing = !!gameData.created_by && !rows.some((p) => p.user_id === gameData.created_by);
      if (!hasPlayers || hostMissing) {
        console.warn("Game membership looks incomplete for this viewer; skipping auto-delete");
      }
    }

    setPlayers(rows);
    const names = await getDisplayNames(rows.map((r) => r.user_id));
    setDisplayNames(names);
  }, [gameId]);

  useEffect(() => {
    if (!gameId) return;
    setFetchLoading(true);
    loadGame()
      .catch((e) => console.warn("Game load error:", e))
      .finally(() => setFetchLoading(false));
  }, [gameId, loadGame]);

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    await loadGame().catch((e) => console.warn("Game refresh error:", e));
    setRefreshing(false);
  };

  const uniquePlayers = useMemo(() => players.map((p) => p.user_id), [players]);

  const teamAIds = useMemo(
    () => players.filter((p) => p.team === "A").map((p) => p.user_id),
    [players]
  );
  const teamBIds = useMemo(
    () => players.filter((p) => p.team === "B").map((p) => p.user_id),
    [players]
  );
  const lobbyIds = useMemo(
    () => players.filter((p) => p.team !== "A" && p.team !== "B").map((p) => p.user_id),
    [players]
  );

  const requiredPlayers = useMemo(() => {
    if (!game) return 0;
    return teamSizeFromFormat(game.format) * 2;
  }, [game]);

  const teamSize = useMemo(() => (game ? teamSizeFromFormat(game.format) : 0), [game]);

  const canStart = useMemo(() => {
    if (!game) return false;
    const preStart = game.status === "lobby" || game.status === "teams_formed";
    if (!preStart) return false;
    return (
      uniquePlayers.length === requiredPlayers &&
      teamAIds.length === teamSize &&
      teamBIds.length === teamSize &&
      lobbyIds.length === 0
    );
  }, [game, uniquePlayers.length, requiredPlayers, teamAIds.length, teamBIds.length, lobbyIds.length, teamSize]);

  const isCreator = useMemo(() => {
    if (!game?.created_by || !userId) return false;
    return game.created_by === userId;
  }, [game, userId]);

  const updatePlayerTeam = async (targetUserId: string, newTeam: "A" | "B" | null) => {
    if (!game || !isCreator || !gameId || assigningUserId) return;

    const row = players.find((p) => p.user_id === targetUserId);
    const wasA = row?.team === "A";
    const wasB = row?.team === "B";

    let nextA = teamAIds.length;
    let nextB = teamBIds.length;
    if (wasA) nextA -= 1;
    if (wasB) nextB -= 1;
    if (newTeam === "A") nextA += 1;
    if (newTeam === "B") nextB += 1;

    if (newTeam === "A" && nextA > teamSize) {
      Alert.alert("Team A is full", `This format allows ${teamSize} players per team.`);
      return;
    }
    if (newTeam === "B" && nextB > teamSize) {
      Alert.alert("Team B is full", `This format allows ${teamSize} players per team.`);
      return;
    }

    setAssigningUserId(targetUserId);
    const { error } = await supabase
      .from("game_players")
      .update({ team: newTeam })
      .eq("game_id", gameId)
      .eq("user_id", targetUserId);
    setAssigningUserId(null);

    if (error) {
      Alert.alert("Could not update team", error.message);
      return;
    }
    await loadGame();
  };

  const startGame = async () => {
    if (!game || starting || !canStart || !isCreator) return;
    setStarting(true);
    const { error } = await supabase
      .from("games")
      .update({ status: "in_progress", is_live: true })
      .eq("id", game.id);
    setStarting(false);
    if (error) {
      Alert.alert("Could not start game", error.message);
      return;
    }
    setGame((prev) => (prev ? { ...prev, status: "in_progress", is_live: true } : prev));
  };

  const confirmEndGame = () => {
    if (!game || !isCreator || savingWinner) return;
    setShowWinnerModal(true);
  };

  const submitWinner = async (side: "A" | "B") => {
    if (!game || savingWinner || !isCreator) return;
    setSavingWinner(true);
    let { error } = await supabase
      .from("games")
      .update({ status: "completed", is_live: false, winning_team: side })
      .eq("id", game.id);
    if (isMissingColumnError(error?.message, "winning_team")) {
      const fallback = await supabase
        .from("games")
        .update({ status: "completed", is_live: false, winner_side: side })
        .eq("id", game.id);
      error = fallback.error;
    }

    setSavingWinner(false);
    if (error) {
      Alert.alert("Could not save result", error.message);
      return;
    }
    setShowWinnerModal(false);
    setGame((prev) =>
      prev ? { ...prev, status: "completed", is_live: false, winner_side: side } : prev
    );
  };

  const runCancelGame = async () => {
    if (!game || !isCreator || canceling) return;
    setCanceling(true);
    try {
      // 1) Preferred path: hard-delete game.
      let { error: gameErr } = await supabase.from("games").delete().eq("id", game.id);
      if (!gameErr) {
        setCanceling(false);
        router.back();
        return;
      }

      // 2) If constrained by child rows, remove memberships then retry delete.
      const { error: gpErr } = await supabase.from("game_players").delete().eq("game_id", game.id);
      if (!gpErr) {
        const retry = await supabase.from("games").delete().eq("id", game.id);
        gameErr = retry.error;
        if (!gameErr) {
          setCanceling(false);
          router.back();
          return;
        }
      }

      // 3) Fallback: soft-cancel so it no longer appears as an active match.
      const { error: softErr } = await supabase
        .from("games")
        .update({ status: "completed", is_live: false })
        .eq("id", game.id);
      if (softErr) {
        const reason = gpErr?.message ?? gameErr?.message ?? softErr.message;
        Alert.alert("Could not cancel game", reason);
        setCanceling(false);
        return;
      }

      setCanceling(false);
      router.back();
    } catch (error) {
      setCanceling(false);
      Alert.alert("Could not cancel game", error instanceof Error ? error.message : "Unknown error");
    }
  };

  const cancelGame = () => {
    if (!game || !isCreator || canceling) return;
    confirmDestructive(
      "Cancel this game?",
      "The match will be removed from active lobbies.",
      "Cancel game",
      runCancelGame
    );
  };

  const scrubStuckLobbyGame = () => {
    if (!gameId || scrubbing) return;
    confirmDestructive(
      "Remove this lobby?",
      "Deletes the game and all player rows so it stops showing on the court.",
      "Remove",
      async () => {
        setScrubbing(true);
        await supabase.from("game_players").delete().eq("game_id", gameId);
        await supabase.from("games").delete().eq("id", gameId);
        setScrubbing(false);
        clearStashedGameId();
        router.back();
      }
    );
  };

  const waitingForRouteId = !gameId && !routeWaitExpired;
  if (waitingForRouteId) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={theme.orange} />
      </View>
    );
  }

  if (!gameId && routeWaitExpired) {
    return (
      <SafeAreaView style={styles.screen} edges={["top"]}>
        <View style={[styles.centered, { flex: 1, padding: 24 }]}>
          <Text style={styles.formatLine}>Could not read this game link.</Text>
          <Pressable style={[styles.primaryButton, { marginTop: 20, alignSelf: "stretch" }]} onPress={() => router.replace("/(tabs)" as never)}>
            <Text style={styles.primaryButtonText}>Back to Play</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (fetchLoading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={theme.orange} />
      </View>
    );
  }

  if (!game) {
    return (
      <SafeAreaView style={styles.screen} edges={["top"]}>
        <View style={[styles.centered, { flex: 1, padding: 24 }]}>
          <Text style={styles.formatLine}>Game not found.</Text>
          <Text style={styles.subtle}>
            If this lobby is stuck on the court list, you can remove it (needs permission to delete that game).
          </Text>
          <Pressable style={[styles.primaryButton, { marginTop: 20, alignSelf: "stretch" }]} onPress={() => router.back()}>
            <Text style={styles.primaryButtonText}>Go back</Text>
          </Pressable>
          <Pressable
            style={[styles.cancelButton, scrubbing ? styles.disabledButton : null, { marginTop: 12, alignSelf: "stretch" }]}
            disabled={scrubbing}
            onPress={scrubStuckLobbyGame}
          >
            <Text style={styles.cancelButtonText}>{scrubbing ? "Removing…" : "Remove stuck lobby"}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const status = game.status;
  const isLobby = status === "lobby" || status === "teams_formed";
  const isLive = status === "in_progress";
  const isDone = status === "completed";

  const lobbyFillPct = requiredPlayers > 0 ? Math.min(1, uniquePlayers.length / requiredPlayers) : 0;

  const renderSideRoster = (
    title: string,
    subtitle: string,
    ids: string[],
    panelStyle: object,
    editable: boolean,
    rival: "A" | "B",
    isAway: boolean
  ) => {
    const empty = Math.max(0, teamSize - ids.length);
    return (
      <View style={[styles.sidePanel, panelStyle]}>
        <Text style={styles.sideTitle}>{title}</Text>
        <Text style={styles.sideSubtitle}>{subtitle}</Text>
        <Text style={[styles.sideCount, isAway ? styles.sideCountAway : null]}>
          {ids.length}/{teamSize}
        </Text>
        {ids.map((id) => (
          <View key={id} style={styles.slotFilled}>
            <View style={styles.slotAvatar}>
              <Ionicons name="person" size={14} color={theme.bg} />
            </View>
            <Text style={styles.slotName}>{labelUser(id, userId, displayNames)}</Text>
            {editable ? (
              <View style={styles.assignRow}>
                <Pressable
                  style={styles.pillBtn}
                  onPress={() => updatePlayerTeam(id, null)}
                  disabled={assigningUserId === id}
                >
                  <Text style={styles.pillBtnText}>Bench</Text>
                </Pressable>
                <Pressable
                  style={[styles.pillBtn, styles.pillBtnSwap]}
                  onPress={() => updatePlayerTeam(id, rival)}
                  disabled={assigningUserId === id}
                >
                  <Text style={styles.pillBtnText}>Swap</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ))}
        {Array.from({ length: empty }).map((_, i) => (
          <View key={`open-${title}-${i}`} style={styles.slotEmpty}>
            <Text style={styles.slotEmptyText}>SLOT OPEN</Text>
          </View>
        ))}
      </View>
    );
  };

  const renderMatchup = (editable: boolean) => (
    <View style={styles.matchupRow}>
      {renderSideRoster("SQUAD A", "HOME", teamAIds, styles.panelHome, editable, "B", false)}
      <View style={styles.vsWrap}>
        <View style={styles.vsBadge}>
          <Text style={styles.vsText}>VS</Text>
        </View>
        <Ionicons name="basketball" size={20} color={theme.textMuted} style={{ marginTop: 8 }} />
      </View>
      {renderSideRoster("SQUAD B", "AWAY", teamBIds, styles.panelAway, editable, "A", true)}
    </View>
  );

  const renderBenchPool = (assignable: boolean) =>
    lobbyIds.length > 0 ? (
      <View style={styles.benchSection}>
        <Text style={styles.benchTitle}>FREE AGENTS</Text>
        <Text style={styles.benchHint}>
          Tap A or B to slot players into squads{assignable ? "" : " (host assigns)"}.
        </Text>
        <View style={styles.benchChips}>
          {lobbyIds.map((id) => (
            <View key={id} style={styles.benchChip}>
              <Ionicons name="person-circle-outline" size={22} color={theme.orange} />
              <Text style={styles.benchName}>{labelUser(id, userId, displayNames)}</Text>
              {assignable ? (
                <View style={styles.benchActions}>
                  <Pressable
                    style={styles.benchPick}
                    onPress={() => updatePlayerTeam(id, "A")}
                    disabled={assigningUserId === id}
                  >
                    <Text style={styles.benchPickText}>A</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.benchPick, styles.benchPickB]}
                    onPress={() => updatePlayerTeam(id, "B")}
                    disabled={assigningUserId === id}
                  >
                    <Text style={styles.benchPickText}>B</Text>
                  </Pressable>
                </View>
              ) : (
                <Text style={styles.benchWait}>Waiting</Text>
              )}
            </View>
          ))}
        </View>
      </View>
    ) : null;

  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.topStrip}>
          <Pressable onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={22} color={theme.text} />
          </Pressable>
          <Text style={styles.arenaTitle}>MATCH LOBBY</Text>
          <Pressable style={styles.iconChip} onPress={refresh} disabled={refreshing}>
            <Ionicons name="refresh" size={20} color={theme.orange} />
          </Pressable>
        </View>

        <View style={styles.matchBanner}>
          <View style={styles.matchBannerLeft}>
            <Text style={styles.formatBadge}>{game.format}</Text>
            <Text style={styles.matchSub}>Squad size {teamSize} · {uniquePlayers.length}/{requiredPlayers} locked in</Text>
          </View>
          {isLive ? (
            <View style={styles.livePill}>
              <Text style={styles.livePillText}>LIVE</Text>
            </View>
          ) : isDone ? (
            <View style={styles.finalPill}>
              <Text style={styles.finalPillText}>FINAL</Text>
            </View>
          ) : (
            <View style={styles.lobbyPill}>
              <Text style={styles.lobbyPillText}>LOBBY</Text>
            </View>
          )}
        </View>

        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${lobbyFillPct * 100}%` }]} />
        </View>

        {/* ——— Joiner: lobby ——— */}
        {!isCreator && isLobby ? (
          <View style={styles.arenaCard}>
            <Text style={styles.waitHost}>Waiting for host</Text>
            <Text style={styles.bodyText}>
              The host assigns squads. Lineups update automatically.
            </Text>
            {renderMatchup(false)}
            {renderBenchPool(false)}
          </View>
        ) : null}

        {/* ——— Creator: lobby ——— */}
        {isCreator && isLobby ? (
          <View style={styles.arenaCard}>
            <Text style={styles.cardTitle}>Captain tools</Text>
            <Text style={styles.bodyText}>
              Fill {teamSize} slots per squad before starting.
            </Text>
            {renderBenchPool(true)}
            {!lobbyIds.length ? (
              <Text style={styles.subtle}>All players are assigned.</Text>
            ) : null}
            {renderMatchup(true)}
            <Pressable
              style={[styles.kickoffBtn, !canStart ? styles.disabledButton : null]}
              disabled={!canStart || starting}
              onPress={startGame}
            >
              <Ionicons name="flash" size={20} color={theme.bg} style={{ marginRight: 8 }} />
              <Text style={styles.kickoffBtnText}>{starting ? "Starting…" : "Tip off"}</Text>
            </Pressable>
            {!canStart ? (
              <Text style={styles.hint}>
                Need full squads: {teamSize} on HOME, {teamSize} on AWAY, no players left on the bench.
              </Text>
            ) : null}
            <Pressable
              style={[styles.cancelOutline, canceling ? styles.disabledButton : null]}
              disabled={canceling}
              onPress={cancelGame}
            >
              <Text style={styles.cancelOutlineText}>{canceling ? "Canceling…" : "Cancel match"}</Text>
            </Pressable>
          </View>
        ) : null}

        {/* ——— Live (everyone) ——— */}
        {isLive ? (
          <View style={styles.liveArena}>
            <View style={styles.liveGlowRow}>
              <Ionicons name="radio-button-on" size={16} color="#4ade80" />
              <Text style={styles.liveArenaTitle}>Match in progress</Text>
            </View>
            <Text style={styles.bodyText}>Run your sets. Captain ends the match when you are done.</Text>
            {renderMatchup(false)}
            {isCreator ? (
              <Pressable style={styles.endGameButton} onPress={confirmEndGame}>
                <Text style={styles.endGameButtonText}>End match</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* ——— Completed (everyone) ——— */}
        {isDone ? (
          <View style={styles.arenaCard}>
            <Text style={styles.cardTitle}>Final scorecard</Text>
            {game.winner_side ? (
              <View style={styles.winnerStrip}>
                <Ionicons name="trophy" size={22} color={theme.bg} />
                <Text style={styles.winnerStripText}>Squad {game.winner_side} takes the W</Text>
              </View>
            ) : (
              <Text style={styles.subtle}>No winner recorded.</Text>
            )}
            {userId && game.winner_side ? (
              <Text style={styles.bodyText}>
                {(() => {
                  const my = players.find((p) => p.user_id === userId)?.team;
                  if (my !== "A" && my !== "B") return "You were not on a squad for this match.";
                  if (my === game.winner_side) return "You won.";
                  return "You lost.";
                })()}
              </Text>
            ) : null}
            {renderMatchup(false)}
          </View>
        ) : null}
      </ScrollView>

      <Modal visible={showWinnerModal} transparent animationType="fade" onRequestClose={() => {}}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Who won?</Text>
            <Text style={styles.modalSub}>Pick the squad that earned the dub.</Text>

            <View style={styles.modalRosterRow}>
              <View style={styles.modalCol}>
                <Text style={styles.modalTeamLabel}>Squad A</Text>
                {teamAIds.map((id) => (
                  <Text key={id} style={styles.modalPlayer}>
                    {labelUser(id, userId, displayNames)}
                  </Text>
                ))}
              </View>
              <View style={styles.modalCol}>
                <Text style={styles.modalTeamLabel}>Squad B</Text>
                {teamBIds.map((id) => (
                  <Text key={id} style={styles.modalPlayer}>
                    {labelUser(id, userId, displayNames)}
                  </Text>
                ))}
              </View>
            </View>

            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalPickButton, styles.modalPickA]}
                disabled={savingWinner}
                onPress={() => submitWinner("A")}
              >
                <Text style={styles.modalPickText}>{savingWinner ? "…" : "Squad A won"}</Text>
              </Pressable>
              <Pressable
                style={[styles.modalPickButton, styles.modalPickB]}
                disabled={savingWinner}
                onPress={() => submitWinner("B")}
              >
                <Text style={styles.modalPickText}>{savingWinner ? "…" : "Squad B won"}</Text>
              </Pressable>
            </View>
            <Pressable style={styles.modalDismiss} onPress={() => setShowWinnerModal(false)} disabled={savingWinner}>
              <Text style={styles.modalDismissText}>Back to live match</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  centered: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: theme.bg },
  container: { padding: 16, paddingBottom: 36 },
  formatLine: { fontSize: 16, fontWeight: "700", color: theme.text, marginBottom: 8, textAlign: "center" },
  subtle: { color: theme.textSecondary, marginTop: 8, fontSize: 14, textAlign: "center" },
  primaryButton: {
    backgroundColor: theme.orange,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  primaryButtonText: { color: theme.bg, fontWeight: "800", fontSize: 16 },
  cancelButton: {
    backgroundColor: theme.surface2,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: theme.border,
  },
  cancelButtonText: { color: theme.danger, fontWeight: "700" },
  disabledButton: { opacity: 0.45 },
  topStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: theme.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.border,
  },
  arenaTitle: { fontSize: 13, fontWeight: "900", letterSpacing: 2, color: theme.orange },
  iconChip: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: theme.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: theme.border,
  },
  matchBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: theme.surface,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: theme.border,
    marginBottom: 10,
  },
  matchBannerLeft: { flex: 1, paddingRight: 12 },
  formatBadge: {
    alignSelf: "flex-start",
    fontSize: 22,
    fontWeight: "900",
    color: theme.text,
    marginBottom: 4,
  },
  matchSub: { fontSize: 12, color: theme.textMuted, fontWeight: "600" },
  livePill: {
    backgroundColor: "rgba(74, 222, 128, 0.15)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.success,
  },
  livePillText: { color: theme.success, fontWeight: "900", fontSize: 11, letterSpacing: 1 },
  lobbyPill: {
    backgroundColor: theme.orangeMuted,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.orange,
  },
  lobbyPillText: { color: theme.orange, fontWeight: "900", fontSize: 11, letterSpacing: 1 },
  finalPill: {
    backgroundColor: theme.surface2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.border,
  },
  finalPillText: { color: theme.textSecondary, fontWeight: "900", fontSize: 11, letterSpacing: 1 },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    backgroundColor: theme.surface2,
    overflow: "hidden",
    marginBottom: 18,
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: theme.orange,
  },
  arenaCard: {
    marginTop: 4,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
  },
  waitHost: {
    fontSize: 20,
    fontWeight: "900",
    color: theme.text,
    marginBottom: 8,
    letterSpacing: 0.3,
  },
  cardTitle: { fontSize: 17, fontWeight: "900", color: theme.text, marginBottom: 8 },
  bodyText: { color: theme.textSecondary, fontSize: 14, lineHeight: 20, marginBottom: 12 },
  hint: { color: theme.textMuted, fontSize: 12, marginTop: 10, textAlign: "center" },
  matchupRow: { flexDirection: "row", gap: 8, marginTop: 12, alignItems: "stretch" },
  sidePanel: {
    flex: 1,
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    minHeight: 200,
  },
  panelHome: {
    backgroundColor: "rgba(255, 106, 0, 0.12)",
    borderColor: theme.orange,
  },
  panelAway: {
    backgroundColor: "rgba(30, 58, 95, 0.45)",
    borderColor: theme.awayBorder,
  },
  sideTitle: { fontSize: 13, fontWeight: "900", color: theme.text, letterSpacing: 1 },
  sideSubtitle: { fontSize: 10, fontWeight: "800", color: theme.textMuted, marginTop: 2, letterSpacing: 2 },
  sideCount: { fontSize: 11, fontWeight: "700", color: theme.orange, marginTop: 6, marginBottom: 8 },
  sideCountAway: { color: "#93c5fd" },
  vsWrap: { width: 44, alignItems: "center", justifyContent: "center" },
  vsBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.bgElevated,
    borderWidth: 2,
    borderColor: theme.text,
    alignItems: "center",
    justifyContent: "center",
  },
  vsText: { fontWeight: "900", color: theme.text, fontSize: 12 },
  slotFilled: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: theme.bgElevated,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: theme.border,
  },
  slotAvatar: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: theme.orange,
    alignItems: "center",
    justifyContent: "center",
  },
  slotName: { flex: 1, minWidth: 60, fontSize: 13, fontWeight: "700", color: theme.text },
  slotEmpty: {
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderStyle: "dashed",
    borderWidth: 1,
    borderColor: theme.textMuted,
    marginBottom: 6,
    alignItems: "center",
  },
  slotEmptyText: { fontSize: 10, fontWeight: "800", color: theme.textMuted, letterSpacing: 1 },
  assignRow: { flexDirection: "row", gap: 6, flexWrap: "wrap" },
  pillBtn: {
    backgroundColor: theme.surface2,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderWidth: 1,
    borderColor: theme.border,
  },
  pillBtnSwap: { backgroundColor: theme.orangeMuted, borderColor: theme.orange },
  pillBtnText: { color: theme.text, fontWeight: "800", fontSize: 11 },
  benchSection: {
    marginTop: 16,
    padding: 12,
    borderRadius: 12,
    backgroundColor: theme.bgElevated,
    borderWidth: 1,
    borderColor: theme.border,
  },
  benchTitle: { fontSize: 11, fontWeight: "900", color: theme.textMuted, letterSpacing: 2, marginBottom: 4 },
  benchHint: { fontSize: 12, color: theme.textSecondary, marginBottom: 10 },
  benchChips: { gap: 8 },
  benchChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: theme.surface,
    borderWidth: 1,
    borderColor: theme.border,
  },
  benchName: { flex: 1, fontWeight: "700", color: theme.text, fontSize: 14 },
  benchActions: { flexDirection: "row", gap: 6 },
  benchPick: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: theme.orange,
    alignItems: "center",
    justifyContent: "center",
  },
  benchPickB: { backgroundColor: theme.awayBorder },
  benchPickText: { fontWeight: "900", color: theme.bg, fontSize: 14 },
  benchWait: { fontSize: 12, fontWeight: "700", color: theme.textMuted },
  kickoffBtn: {
    marginTop: 18,
    backgroundColor: theme.orange,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    borderWidth: 1,
    borderColor: theme.orangeDark,
  },
  kickoffBtnText: { color: theme.bg, fontWeight: "900", fontSize: 17, letterSpacing: 0.5 },
  cancelOutline: {
    marginTop: 12,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: theme.danger,
    backgroundColor: theme.dangerBg,
  },
  cancelOutlineText: { color: theme.danger, fontWeight: "800" },
  liveArena: {
    marginTop: 8,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(74, 222, 128, 0.35)",
    backgroundColor: "rgba(74, 222, 128, 0.08)",
  },
  liveGlowRow: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 },
  liveArenaTitle: { fontSize: 18, fontWeight: "900", color: theme.success },
  endGameButton: {
    marginTop: 16,
    backgroundColor: theme.text,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
  },
  endGameButtonText: { color: theme.bg, fontWeight: "900", fontSize: 16 },
  winnerStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: theme.orange,
    padding: 12,
    borderRadius: 12,
    marginBottom: 10,
  },
  winnerStripText: { flex: 1, fontSize: 15, fontWeight: "900", color: theme.bg },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.75)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    backgroundColor: theme.surface,
    borderRadius: 16,
    padding: 18,
    maxHeight: "90%",
    borderWidth: 1,
    borderColor: theme.border,
  },
  modalTitle: { fontSize: 22, fontWeight: "900", marginBottom: 4, color: theme.text },
  modalSub: { color: theme.textSecondary, marginBottom: 14 },
  modalRosterRow: { flexDirection: "row", gap: 12 },
  modalCol: { flex: 1 },
  modalTeamLabel: { fontWeight: "900", fontSize: 12, color: theme.orange, marginBottom: 6, letterSpacing: 1 },
  modalPlayer: { color: theme.textSecondary, fontSize: 13, marginTop: 4 },
  modalActions: { flexDirection: "column", gap: 10, marginTop: 18 },
  modalPickButton: { borderRadius: 12, paddingVertical: 14, alignItems: "center" },
  modalPickA: { backgroundColor: theme.orange },
  modalPickB: { backgroundColor: theme.awayBorder },
  modalPickText: { color: theme.bg, fontWeight: "900", fontSize: 16 },
  modalDismiss: { marginTop: 12, paddingVertical: 10, alignItems: "center" },
  modalDismissText: { color: theme.textMuted, fontWeight: "600" },
});
