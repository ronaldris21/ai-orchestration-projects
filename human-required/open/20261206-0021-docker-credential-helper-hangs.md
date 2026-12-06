# Docker's credential helper hangs, so image builds stall

- **What:** `docker-credential-desktop get` hangs on every call, probably because the macOS keychain is locked for Docker Desktop.
- **Why:** builds that pull `node:24-alpine` freeze, and a stuck build can hold the deploy lock. The agents work around it with a per-process `DOCKER_CONFIG` that has no credsStore. The always-on continuous deploy (CLK-45, launchd) would hit the hang.
- **Steps (pick one):**
  1. Open **Keychain Access**, then right-click the **login** keychain → **Unlock Keychain**, and enter your Mac password.
  2. Or quit and reopen **Docker Desktop**.
  3. Test it in a terminal: `echo https://index.docker.io/v1/ | docker-credential-desktop get`. It should answer right away, even with an error such as "credentials not found".
- **How we'll know it's done:** the test command in step 3 returns within a second, and `docker build` of the app no longer stalls at "load metadata for node:24-alpine".
