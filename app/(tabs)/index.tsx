import { theme } from "@/constants/theme";
import { ensureUser } from "@/lib/auth";
import {
  getMyDisplayName,
  sanitizeDisplayName,
  upsertMyDisplayName,
} from "@/lib/profiles";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import {
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

export default function PlayEntryScreen() {
  const [showNameModal, setShowNameModal] = useState(false);
  const [pendingName, setPendingName] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const user = await ensureUser();
        setUserId(user.id);
        const existing = await getMyDisplayName(user.id);
        if (!sanitizeDisplayName(existing ?? "")) {
          setShowNameModal(true);
        }
      } catch (error) {
        console.warn("Play auth bootstrap error:", error);
      }
    })();
  }, []);

  const saveDisplayName = async () => {
    const clean = sanitizeDisplayName(pendingName);
    if (!clean || !userId || savingName) {
      if (!clean) {
        Alert.alert("Name required", "Please enter a display name.");
      }
      return;
    }
    setSavingName(true);
    const saved = await upsertMyDisplayName(userId, clean);
    setSavingName(false);
    if (!saved) {
      Alert.alert("Could not save name", "Please try again.");
      return;
    }
    setPendingName(saved);
    setShowNameModal(false);
  };

  return (
    <View style={styles.container}>
      <View style={styles.hero}>
        <View style={styles.logoRing}>
          <Ionicons name="basketball" size={44} color={theme.orange} />
        </View>
        <Text style={styles.brand}>Rep</Text>
        <Text style={styles.tagline}>
          Run pickup games. Track your progress.
        </Text>
        <Text style={styles.description}>
          Find courts, match up, track your record.
        </Text>
      </View>
      <Pressable
        style={styles.playButton}
        onPress={() => router.push("/(tabs)/courts" as never)}
      >
        <Ionicons
          name="play"
          size={26}
          color={theme.bg}
          style={styles.playIcon}
        />
        <Text style={styles.playButtonText}>Play</Text>
      </Pressable>

      <Modal
        visible={showNameModal}
        transparent
        animationType="fade"
        onRequestClose={() => {}}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Pick a name</Text>
            <Text style={styles.modalSub}>Viewable by other players.</Text>
            <TextInput
              style={styles.nameInput}
              placeholder="Your name"
              placeholderTextColor={theme.textMuted}
              value={pendingName}
              onChangeText={setPendingName}
              autoCapitalize="words"
              autoCorrect={false}
              maxLength={24}
              editable={!savingName}
            />
            <Pressable
              style={styles.saveButton}
              onPress={saveDisplayName}
              disabled={savingName}
            >
              <Text style={styles.saveButtonText}>
                {savingName ? "Saving..." : "Save name"}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    justifyContent: "flex-start",
    alignItems: "center",
    backgroundColor: theme.bg,
  },
  hero: {
    width: "100%",
    marginTop: 40,
    alignItems: "center",
    backgroundColor: theme.surface,
    borderRadius: 20,
    paddingVertical: 32,
    paddingHorizontal: 22,
    borderWidth: 1,
    borderColor: theme.border,
  },
  logoRing: {
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 3,
    borderColor: theme.orange,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
    backgroundColor: theme.bgElevated,
  },
  brand: {
    fontSize: 46,
    fontWeight: "900",
    color: theme.text,
    marginBottom: 8,
    letterSpacing: 1,
  },
  tagline: {
    fontSize: 17,
    fontWeight: "700",
    color: theme.orange,
    textAlign: "center",
    marginBottom: 10,
  },
  description: {
    fontSize: 14,
    color: theme.textSecondary,
    textAlign: "center",
    lineHeight: 21,
  },
  playButton: {
    width: "100%",
    maxWidth: 360,
    paddingVertical: 22,
    borderRadius: 16,
    backgroundColor: theme.orange,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 10,
    marginTop: 22,
    borderWidth: 1,
    borderColor: theme.orangeDark,
  },
  playIcon: { marginRight: 2 },
  playButtonText: {
    color: theme.bg,
    fontSize: 22,
    fontWeight: "900",
    letterSpacing: 0.8,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.75)",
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
  modalTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: theme.text,
    marginBottom: 6,
  },
  modalSub: {
    color: theme.textSecondary,
    marginBottom: 12,
  },
  nameInput: {
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bgElevated,
    borderRadius: 12,
    color: theme.text,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  saveButton: {
    backgroundColor: theme.orange,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: theme.orangeDark,
  },
  saveButtonText: {
    color: theme.bg,
    fontWeight: "800",
    fontSize: 16,
  },
});
