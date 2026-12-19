import type { PropsWithChildren } from "react";
import { StyleSheet, useColorScheme, View } from "react-native";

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

const hills = StyleSheet.create({
  sun: { position: "absolute", top: "29%", left: "58%", width: 88, height: 88, borderRadius: 44 },
  far: {
    position: "absolute",
    top: "43%",
    left: "-19%",
    width: "246%",
    height: "140%",
    borderRadius: "50%",
  },
  middle: {
    position: "absolute",
    top: "46%",
    left: "-152%",
    width: "276%",
    height: "140%",
    borderRadius: "50%",
  },
  near: {
    position: "absolute",
    top: "79%",
    left: "-10%",
    width: "220%",
    height: "84%",
    borderRadius: "50%",
  },
});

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
        overflow: "hidden",
        backgroundColor: sky,
        backgroundImage: `linear-gradient(168deg, ${sky}, ${horizon} 52%)`,
      }}
    >
      <View style={[hills.sun, { backgroundColor: sun }]} />
      <View style={[hills.far, { backgroundColor: far }]} />
      <View style={[hills.middle, { backgroundColor: middle }]} />
      <View style={[hills.near, { backgroundColor: near }]} />
      {children}
    </View>
  );
}
