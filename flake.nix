{
  description = "Microsoft-Decision-1 demo via GitHub Copilot";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";

  outputs = { nixpkgs, ... }:
    let
      inherit (nixpkgs) lib;
      forSystems = lib.genAttrs [ "x86_64-linux" "aarch64-linux" ];
    in
    rec {
      packages = forSystems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          name = "microsoft-decision-demo";
          src = lib.fileset.toSource {
            root = ./.;
            fileset = lib.fileset.unions [ ./server.mjs ./index.html ];
          };
          app = pkgs.runCommand name {
            nativeBuildInputs = [ pkgs.makeWrapper ];
            meta.mainProgram = name;
          } ''
            mkdir -p "$out/bin" "$out/share/${name}"
            cp ${src}/{server.mjs,index.html} "$out/share/${name}/"
            makeWrapper ${pkgs.nodejs-slim}/bin/node "$out/bin/${name}" \
              --add-flags "$out/share/${name}/server.mjs"
          '';
        in
        {
          default = app;
          docker = pkgs.dockerTools.buildLayeredImage {
            name = "ghcr.io/duncanbeard/${name}";
            tag = "latest";
            contents = [ pkgs.nodejs-slim pkgs.dockerTools.caCertificates ];
            fakeRootCommands = ''
              mkdir -m 0700 data
              chown 10001:10001 data
            '';
            config = {
              Cmd = [ (lib.getExe app) ];
              User = "10001:10001";
              Env = [
                "PATH=/bin"
                "HOST=0.0.0.0"
                "TOKEN_FILE=/data/github-token"
                "SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt"
              ];
              Volumes."/data" = { };
              ExposedPorts."8787/tcp" = { };
              Labels."org.opencontainers.image.source" = "https://github.com/duncanbeard/${name}";
            };
          };
        });

      apps = forSystems (system: {
        default = {
          type = "app";
          program = lib.getExe packages.${system}.default;
        };
      });
    };
}
