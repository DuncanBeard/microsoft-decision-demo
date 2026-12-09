# Microsoft-Decision-1 demo

This demo sends JSON state and questions to Microsoft-Decision-1 through GitHub Copilot's System One endpoint. A Node.js server sends the requests, and a browser page shows the classifier's answers. You need a GitHub Copilot plan that includes `microsoft-decision-1`.

## Run the demo

Keep the port on loopback. The local server has no access controls, so anyone who can reach it can send requests using your Copilot session.

With Docker, run:

```sh
docker run -p 127.0.0.1:8787:8787 -v mdd-data:/data ghcr.io/duncanbeard/microsoft-decision-demo
```

On Linux with Nix flakes enabled, run:

```sh
nix run github:duncanbeard/microsoft-decision-demo
```

With Node.js 22 or later, run this command from the repository directory:

```sh
node server.mjs
```

## Sign in to GitHub

1. Open [the demo](http://127.0.0.1:8787).
2. Follow the GitHub sign-in link on the page.
3. Enter the displayed code on GitHub and approve the device login.
4. Return to the demo and click **Classify** once the sign-in prompt disappears.

Docker saves the GitHub token at `/data/github-token` in the `mdd-data` volume. Nix and plain Node.js save the token at `$XDG_CONFIG_HOME/microsoft-decision-demo/github-token`, or `$HOME/.config/microsoft-decision-demo/github-token` if `XDG_CONFIG_HOME` is unset or empty. Set `TOKEN_FILE` to use a different path. If you supply `COPILOT_GITHUB_TOKEN`, the server uses that value instead of reading the token file.
