import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";
import { Color } from "expo-router";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Text, View } from "react-native";
import { Landscape } from "@/components/landscape";

const surface = {
  borderCurve: "continuous",
  borderRadius: 36,
  maxWidth: "100%",
  paddingHorizontal: 36,
  paddingVertical: 20,
} as const;

function useGlass() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (!isLiquidGlassAvailable() || !isGlassEffectAPIAvailable()) return;

    let awaitingInitialValue = true;
    const subscription = AccessibilityInfo.addEventListener(
      "reduceTransparencyChanged",
      (reduced) => {
        awaitingInitialValue = false;
        setEnabled(!reduced);
      },
    );
    AccessibilityInfo.isReduceTransparencyEnabled()
      .catch(() => true)
      .then((reduced) => {
        if (awaitingInitialValue) setEnabled(!reduced);
      });
    return () => {
      awaitingInitialValue = false;
      subscription.remove();
    };
  }, []);

  return enabled;
}

export default function Preview() {
  const glass = useGlass();
  const wordmark = (
    <Text
      adjustsFontSizeToFit
      numberOfLines={1}
      style={{ color: Color.ios.label, fontSize: 44, fontWeight: "600", letterSpacing: -1.5 }}
    >
      agi.sh
    </Text>
  );

  return (
    <Landscape>
      {glass ? (
        <GlassView glassEffectStyle="regular" style={surface}>
          {wordmark}
        </GlassView>
      ) : (
        <View style={[surface, { backgroundColor: Color.ios.systemBackground }]}>{wordmark}</View>
      )}
    </Landscape>
  );
}
