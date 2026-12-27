# Passkeys

Sign-in offers a passkey first. New owners can create a passkey with their private setup key. New family members can do the same from the invitation sent to their inbox, then choose **Join family**. Neither path requires a password. Existing passwords, two-factor challenges, sessions, invitations and email recovery continue to work. Accounts and the family's model connection stay separate.

The [Paper screens](https://app.paper.design/file/01M4GJ8G5KNDADJRVDDC3PQ6CT/p-5-0) extend the existing Pi security dialog, including mobile, dark mode, setup, removal and recovery states. Setup launches the browser's native device confirmation. Pi never receives a fingerprint, face image or device PIN.

## Authentication boundary

The pinned `@better-auth/passkey` plugin owns challenges, signed cookies, credential storage, verification, counters and sessions. Its relying party ID is the hostname of `APP_URL`; the allowed origin is that URL's exact origin. Keep the production hostname stable: keys enrolled for another relying party do not transfer automatically.

The [first-passkey flow](https://better-auth.com/docs/plugins/passkey) uses the plugin's sessionless registration only for a new identity. A dedicated challenge cookie separates it from signed-in enrollment. The server verifies the setup key and an empty account store, or an encrypted inbox proof bound to this origin, invitation and email plus a pending member invitation. The invitation ID alone is insufficient. Opening the link removes the proof from the URL and keeps it in memory. Reopen the email if needed. The server rechecks authority after device verification before creating the user. An existing account must sign in.

Adding another key requires a live family membership and the native plugin's fresh browser session. Key management uses live membership and the plugin's ownership checks. An admin cannot inspect or change another person's keys. Passkey sign-in proves identity. The existing family admission checks still control workspace access.

Both ceremonies require device verification through `authenticatorSelection.userVerification`. The pinned 1.7.25 plugin uses this setting in its browser options and server verification for registration and authentication. The older application callbacks and authentication-options rewrite are removed. Password sign-in retains its existing two-factor challenge; passkey sign-in requires verified device unlock.

The Vite server build bundles `@better-auth/passkey` with Better Auth so its errors share the same `APIError` constructor. The built-site browser suite checks native verification rejection codes and confirms that rejected assertions create no session and rejected registration creates no credential.

## Chat and recovery

`read_passkeys` returns only the caller's row IDs, names, creation dates and authenticated setup URL. `manage_passkeys` follows the existing mutation approval policy for setup instructions, rename and removal. The host derives identity from the private actor and uses the same native Better Auth management APIs as the screen. Tools receive no public keys, credential IDs, challenges, biometric data or session tokens.

Chat setup returns `device_confirmation_required`; it never enrolls a key. The person opens Account security and confirms on their device. Removing a key leaves existing browser sessions signed in. Use the existing browser-session controls separately when revoking an already signed-in device. An uncertain mutation asks for a fresh list before retrying.

Without a password, add a replacement before removing the newest passkey. This protects against concurrent requests removing every sign-in method. If device enrollment was interrupted after account creation, use **Forgot password?** with the same email address. A successful password reset revokes existing browser sessions and retains enrolled passkeys.

## Verification and rollout

First enrollment reuses the existing `20261017205155_passkeys` schema, Better Auth secret and mail binding. No extra migration or secret is required.

`tests/passkeys.test.ts` covers membership, freshness, private management, agent identity and one-use challenges. `tests/passkey-enrollment.test.ts` exercises clean and populated SQLite through the D1 adapter, enrollment authority, session continuity and recovery. The browser check also exercises passwordless owner setup and invitation enrollment with a virtual authenticator.

`scripts/check-passkeys.mjs` runs against the production website build with a disposable database and Chromium virtual authenticator. It creates a discoverable key, signs in without a password, renames and removes it, verifies focus and recovery, and rejects wrong-origin assertions, replay, missing device verification and stale enrollment. It also checks mobile overflow, dark action colors and 200% zoom. It does not enroll a production key or prove real iPhone/Android device behavior. Real-device acceptance requires the account holder after deployment.
