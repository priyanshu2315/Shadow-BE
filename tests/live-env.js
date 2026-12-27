// Import this first: settings are read when the app is loaded.
Object.assign(process.env, {
  BRIDGE_MODE: "live",
  BRIDGE_UI_FILE: "tests/bridge-ui.json",
  BRIDGE_ORIGIN: "https://bridge.example.com",
  BRIDGE_MEETING_LINKS: "https://bridge.example.com/room?roomId={code}",
  BRIDGE_MAX_CALLS: "2",
});
