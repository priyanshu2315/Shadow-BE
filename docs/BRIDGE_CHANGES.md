# Connect Shadow to the existing Bridge browser UI

Shadow uses Playwright Chromium on the API host for token checks and on the worker host for calls. No password, OTP, Bridge code change, extra query parameter or separate Bridge API is used. The worker seeds local storage under `authToken` on the configured Bridge origin before the page loads. Each check or call gets a fresh browser. Closing it discards that browser's storage. For unattended scheduling, Shadow keeps the submitted token in the existing encrypted secret store until replacement or disconnection.

By default the browser sets `micEnabled` and `videoEnabled` to the string `"false"` in Bridge local storage before each page loads and restores both if they change. With a selected [photo gallery](PHOTO_AVATAR.md), only `videoEnabled` is `"true"` and a generated photo track supplies video. Physical device access remains denied. The worker checks the selected media state before joining and throughout the call.

Chromium has automated coverage against the local test site. On 28 December 2026 the user confirmed that Bridge displays the agent with its name. The current local controls are in `.tmp/bridge-ui.json`. Cloud scheduling, media and departure checks remain separate; see [release status](RELEASE_STATUS.md) and [deployment](DEPLOYMENT.md).

## 1. Preview the account and test room

Run this on a desktop with the normal Shadow development settings. Keep `BRIDGE_MODE=simulation` for these standalone checks.

```dotenv
BRIDGE_ORIGIN=https://bridge-beta.vayuz.com
BRIDGE_MEETING_LINKS=https://bridge-beta.vayuz.com/room?roomId={code}
```

Run `npx playwright install chromium` once, then `npm run bridge:preview`. Paste the dedicated agent JWT and an approved test room URL into the two hidden terminal prompts. Keep them out of chat, command arguments, screenshots and source control. The preview opens two tabs and never clicks Join. Close the room tab to end the preview. The browser closes automatically after ten minutes.

For the temporary development preview (`NODE_ENV=development`), paste your own test token. The prompt accepts a raw token, surrounding quotes or a `Bearer ` prefix. Bridge decides whether it is valid. If the page shows a guest prompt or asks you to sign in, stop and check your test session. The preview never clicks Join. Live checks and scheduled calls still require an agent JWT and visible agent identity.

## 2. Match the controls once per Bridge UI version

Use Inspect Element on the approved test pages. Record stable CSS selectors in a local JSON file, for example `.tmp/bridge-ui.json`. Set `BRIDGE_UI_FILE=.tmp/bridge-ui.json` for the check, API and worker. A deployed host can use an absolute path to a mounted file. The file contains only selectors and the account path. See [the test fixture](../tests/bridge-ui.json) for the format. Its selectors apply only to the offline test website.

Use each selector only when it matches one visible element in that state. A control that Bridge only fades out (opacity 0), as it does during a screen share, still counts as visible. Prefer stable IDs, roles with attributes, or state-specific accessible labels. Scope participant information to the current user. Avoid selectors derived from names, room IDs, tokens, chat content or other participants. Use comma-separated CSS alternatives if controls move between views.

| JSON field | What it should match |
| --- | --- |
| `accountPath` | Optional same-origin path for the signed-in account view. Defaults to `/`. Must not be a room. |
| `identifier` | Visible text of the current account identifier. It must be consistent on the account, pre-join, waiting and joined pages. |
| `agent` | The current participant's visible agent badge on those pages. |
| `signedOut` | A signed-out or guest-only indicator. |
| `microphoneOff`, `cameraOff` | Separate controls or indicators visible only when each device is off. |
| `muteMicrophone`, `turnCameraOff` | Optional controls visible only while that device is on. |
| `join`, `leave` | Actual buttons to request entry and to leave or cancel waiting. |
| `joined`, `waiting` | Distinct indicators of confirmed admission and waiting for the host. |
| `denied`, `removed`, `ended`, `notFound` | Separate indicators for refusal, removal, host end and an invalid room. |
| `reconnecting` | Optional indicator of interrupted connectivity. |

### Bridge without a Join button or agent badge

The current beta enters a public room as soon as its page opens, and shows an agent only by its name (for example "Agent - Name"). Use these fields until Bridge has a badge and a page before the meeting:

| JSON field | Meaning |
| --- | --- |
| `entersOnOpen` | `true`: opening the room is the entry. `join` is then only the button that asks the host of a private room. `denied`, `removed` and `ended` may be left out. |
| `joinedFlag` | A global value of the Bridge page that is `true` only after its server confirmed the entry, `CLIENT._joined` in the current beta. Bridge draws the room even when joining failed. |
| `participantName` | Replaces `agent`: the name on the assistant's **own** tile. It must contain the separate word "Agent". |
| `speakerSource` | Optional. A function of the Bridge page that lists its sound tracks as `{ track_id, display_name, audio_kind }`. Default: `CLIENT.developmentAudioSources`, as in the current beta. Without it the text of a call has no names. |

`identifier` may match an avatar; its `title` is read. In this mode the name and muted media can only be checked right **after** entering. Shadow leaves if they are not confirmed within about ten seconds, and at once if the name does not say "Agent". With `BRIDGE_REQUIRE_AGENT_NAME=false` it accepts any name: use this only after you saw the agent name from a second account. The worker logs `shownAs` when it enters: `assistant` means that the setting can be `true` again. The browser has no access to a real microphone or camera at any time. This Bridge does not join without a microphone, so it gets an artificial one that is always silent. When Bridge sends the assistant away from the room page, the call ends and Shadow does not return. It is then shown as removed by the host, even if the host ended the meeting.

`npm run bridge:preview` also enters such a room, because it opens the page. Use an empty test room.

Use a permitted manual test meeting to observe states that occur only after admission. If the agent role or muted media cannot be confirmed, stop. A generic Join button or a token claim alone is insufficient.

## 3. Run one attended test

Run `npm run bridge:check-live` with the verified selectors. This command **requests entry to a real test room** even while the main backend is in simulation mode. It uses the same hidden prompts as the preview. Have a second account observe the agent label, both muted devices, a single participant and timely departure. The test waits up to two minutes for admission, then stays for 30 seconds. Closing Chromium ends the session even if the Leave button fails.

## 4. Run scheduled calls in the cloud

Use a separate empty PostgreSQL database for live mode, an appropriate Redis instance, and matching configuration on the API and worker. On both hosts install dependencies and Chromium, generate the Prisma client and apply migrations. Run the browser as a dedicated unprivileged user. Keep test inputs off the cloud hosts.

```sh
npm ci
npx playwright install --with-deps chromium
npm run db:generate
npm run db:deploy
```

Set `BRIDGE_MODE=live` and `EXECUTION_ENABLED=true` after verification. Run `npm start` and `npm run worker` as persistent services. Connect through Shadow's Agent Token form and schedule a short test with the laptop off. Confirm the actual participant tile, start, departure and call history before wider use. Live summaries and mention alerts remain unavailable.

The worker rechecks identity, room and media before entry and monitors active calls. It never falls back to guest admission. A lost connection can be retried. Denial and removal are terminal. If Bridge rejects the token, reconnect manually with a new agent token.
