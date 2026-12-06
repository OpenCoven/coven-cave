# Sign in to GitHub from Coding Desk

Coven Cave uses the registered OpenCoven app by default. For a self-hosted installation that needs its own GitHub application, register an OAuth app under the OpenCoven organization in GitHub’s **Settings → Developer settings → OAuth Apps**. Choose **New OAuth App** and enter these values.

| Field | Value |
| --- | --- |
| Application name | Coven Cave |
| Homepage URL | `https://github.com/OpenCoven/coven-cave` |
| Authorization callback URL | `http://127.0.0.1/` |
| Enable Device Flow | Checked |

GitHub requires the callback field on registration. Cave uses GitHub’s device flow so the approval works from either a local web tab or the desktop app. Only the public **Client ID** is required. [GitHub OAuth app registration](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)

For a custom registration, set `CAVE_GITHUB_OAUTH_CLIENT_ID` to that ID in the Cave server environment or its writable `.env.local`. Open **Coding Desk → GitHub → Sign in with GitHub**, request a code, then choose **Continue on GitHub**. Enter the displayed code and approve the requested repository, organization membership, and profile access. Cave confirms the account and saves the connection in its encrypted local vault. [GitHub device authorization](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow)

To remove the local connection, choose **Manage GitHub connection → Disconnect local account**. To revoke the app grant at GitHub, open **Settings → Applications → Authorized OAuth Apps**.
