import type { PropsWithChildren } from "react";
import { useColorScheme, View } from "react-native";

const day = {
  sky: "#acdce7",
  horizon: "#ffe4c9",
  sun: "#fffbdf",
  far: "#8bcacb",
  middle: "#428ca0",
  near: "#235e79",
};

const night = {
  sky: "#101e34",
  horizon: "#446580",
  sun: "#d8eef1",
  far: "#245666",
  middle: "#163c52",
  near: "#102437",
};

export function Landscape({ children }: PropsWithChildren) {
  const dark = useColorScheme() === "dark";
  const { sky, horizon, sun, far, middle, near } = dark ? night : day;

  return (
    <View
      accessible={!children}
      accessibilityRole="image"
      accessibilityLabel={dark ? "Moon above rolling hills" : "Sun above rolling hills"}
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        backgroundColor: sky,
        backgroundImage: `
          radial-gradient(ellipse 110% 42% at 100% 128%, ${near} 99.8%, transparent 100%),
          radial-gradient(ellipse 138% 70% at -14% 116%, ${middle} 99.8%, transparent 100%),
          radial-gradient(ellipse 123% 70% at 104% 113%, ${far} 99.8%, transparent 100%),
          radial-gradient(circle 44px at 68% 34%, ${sun} 98%, transparent 100%),
          linear-gradient(168deg, ${sky}, ${horizon} 52%)`,
      }}
    >
      {children}
    </View>
  );
}
