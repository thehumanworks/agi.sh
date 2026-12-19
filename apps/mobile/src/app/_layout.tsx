import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "react-native";

const tabs = [
  {
    name: "index",
    label: "Inbox",
    icon: { default: "tray", selected: "tray.fill" },
  },
  {
    name: "account",
    label: "Account",
    icon: { default: "person.crop.circle", selected: "person.crop.circle.fill" },
  },
] as const;

export default function Layout() {
  const dark = useColorScheme() === "dark";

  return (
    <ThemeProvider value={dark ? DarkTheme : DefaultTheme}>
      <StatusBar style="auto" />
      <NativeTabs disableTransparentOnScrollEdge>
        {tabs.map(({ name, label, icon }) => (
          <NativeTabs.Trigger key={name} name={name}>
            <NativeTabs.Trigger.Icon sf={icon} />
            <NativeTabs.Trigger.Label>{label}</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
        ))}
      </NativeTabs>
    </ThemeProvider>
  );
}
