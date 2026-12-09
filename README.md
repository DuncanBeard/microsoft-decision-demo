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
4. Return to the demo and click **Run request** once the sign-in prompt disappears.

Docker saves the GitHub token at `/data/github-token` in the `mdd-data` volume. Nix and plain Node.js save the token at `$XDG_CONFIG_HOME/microsoft-decision-demo/github-token`, or `$HOME/.config/microsoft-decision-demo/github-token` if `XDG_CONFIG_HOME` is unset or empty. Set `TOKEN_FILE` to use a different path. If you supply `COPILOT_GITHUB_TOKEN`, the server uses that value instead of reading the token file.

## Playground

The page is a playground for Microsoft-Decision-1. The State window takes plain text or JSON. The Questions window takes a JSON object of `choice`, `noul` and `score` questions, and the **+ Noul**, **+ Score** and **+ Choice** buttons insert a starter question. **Run request**, or Ctrl+Enter or Cmd+Enter, sends both to the model. Invalid input greys out Run and shows how many issues block it.

The Response window shows one row per question with its probabilities and the request time. Choice and score answers also show the model's confidence, and `noul` answers have none. A choice answer gets a stamp at 85% confidence or more, such as STOP for a `block` choice. A `noul` answer gets TRUE at 85% or more and FALSE at 15% or less. Score answers are never stamped. Switch to JSON to see the exact request and the raw response. Eight examples sit in the Examples window, and **Close examples** hides it.

**Share** writes a `#share/` link into the address bar and copies it when the browser allows. The payload is the same one TypeSafe's playground uses, so links work in both directions once you change the address in front of `#share/`. To open a TypeSafe link here, replace its address with this page's address. To open a link from here on TypeSafe's playground, replace the address with `https://console.typesafe.ai/playground`.

The page is styled after TypeSafe's site and the Nod explainer in NetworkChuck's video. It includes lz-string 1.5.0 (MIT) for the share links.
