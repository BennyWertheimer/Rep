import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import Constants from "expo-constants";
import { Platform } from "react-native";

const supabaseUrl =
  Constants.expoConfig?.extra?.EXPO_PUBLIC_SUPABASE_URL ?? process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey =
  Constants.expoConfig?.extra?.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Missing Supabase env: set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in .env"
  );
}

/**
 * AsyncStorage touches `window` during Expo web static/SSR render and crashes.
 * Also guard native fallback for cases where AsyncStorage native module is unavailable.
 */
function createAuthStorage() {
  const memory = new Map<string, string>();

  const memoryStorage = {
    getItem: (key: string) => Promise.resolve(memory.get(key) ?? null),
    setItem: (key: string, value: string) => {
      memory.set(key, value);
      return Promise.resolve();
    },
    removeItem: (key: string) => {
      memory.delete(key);
      return Promise.resolve();
    },
  };

  if (Platform.OS !== "web") {
    return {
      getItem: async (key: string) => {
        try {
          return await AsyncStorage.getItem(key);
        } catch {
          return memoryStorage.getItem(key);
        }
      },
      setItem: async (key: string, value: string) => {
        try {
          await AsyncStorage.setItem(key, value);
        } catch {
          await memoryStorage.setItem(key, value);
        }
      },
      removeItem: async (key: string) => {
        try {
          await AsyncStorage.removeItem(key);
        } catch {
          await memoryStorage.removeItem(key);
        }
      },
    };
  }

  return {
    getItem: (key: string) => {
      if (typeof window === "undefined") {
        return memoryStorage.getItem(key);
      }
      try {
        return Promise.resolve(window.localStorage.getItem(key));
      } catch {
        return memoryStorage.getItem(key);
      }
    },
    setItem: (key: string, value: string) => {
      if (typeof window === "undefined") {
        return memoryStorage.setItem(key, value);
      }
      try {
        window.localStorage.setItem(key, value);
      } catch {
        return memoryStorage.setItem(key, value);
      }
      return Promise.resolve();
    },
    removeItem: (key: string) => {
      if (typeof window === "undefined") {
        return memoryStorage.removeItem(key);
      }
      try {
        window.localStorage.removeItem(key);
      } catch {
        return memoryStorage.removeItem(key);
      }
      return Promise.resolve();
    },
  };
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: createAuthStorage() as typeof AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});
