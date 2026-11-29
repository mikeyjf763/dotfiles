{ config, pkgs, user, ... }:

let
  dotfiles = "${config.home.homeDirectory}/.dotfiles";
in

{
  home.username = user;
  home.homeDirectory = "/Users/${user}";
  home.stateVersion = "24.11";
  home.packages = with pkgs; [
    # cli i use constantly
    ripgrep   # fast search
    fd        # fast find
    jq        # json on the command line
    lazygit
    neovim
    nodejs    # needed by nvim's Mason to install most LSP servers (ts_ls, pyright, bashls, jsonls, cssls, html)
    eza       # ls/ll replacement
    zoxide    # smart cd
    # the font everything renders in
    nerd-fonts.hack
  ];
  fonts.fontconfig.enable = true;
  home.sessionVariables.EDITOR = "nvim";
  # claude installs itself here; home-manager owns .zshenv/.zshrc so this must
  # be declared, not hand-added, or it's lost on the next switch.
  home.sessionPath = [ "${config.home.homeDirectory}/.local/bin" ];

  programs.fzf = {
    enable = true;
    enableZshIntegration = true;  # key bindings + fuzzy completion
  };

  programs.zoxide = {
    enable = true;
    enableZshIntegration = true;
  };

  programs.zsh = {
    enable = true;
    autosuggestion.enable = true;      # ghost text from history
    syntaxHighlighting.enable = true;  # commands turn green when valid
    initContent = ''
      bindkey '^I' autosuggest-accept

      # When running inside a Herdr pane, start Neovim with a predictable RPC
      # socket so other panes can send it commands (e.g. neogit's Enter opens
      # a file in the right pane's Neovim without closing the status panel).
      # Socket path: /tmp/nvim-herdr-<pane-id>.sock
      function nvim() {
        if [[ -n "$HERDR_PANE_ID" && -z "$NVIM_LISTEN_ADDRESS" ]]; then
          local _sock="/tmp/nvim-herdr-''${HERDR_PANE_ID//:/_}.sock"
          command nvim --listen "$_sock" "$@"
        else
          command nvim "$@"
        fi
      }

      # nvim-editor marks this pane as the "editor target" that neogit (running
      # in a separate Herdr pane) will open files into when you press Enter on a
      # changed file. Run this once in the right pane instead of plain nvim.
      # The pane ID is written to a well-known file so the left pane can find it.
      function nvim-editor() {
        if [[ -n "$HERDR_PANE_ID" ]]; then
          echo "$HERDR_PANE_ID" > /tmp/nvim-herdr-editor-pane
        fi
        nvim "$@"
      }

      # Pi follows the terminal's light/dark report for the whole session.
      # WezTerm reports macOS appearance changes to terminal applications.
      function pi() {
        command pi --use-theme one-light/rose-pine-moon "$@"
      }

      # reasoning as claude in ~/.local/bin), so just source it if present.
      export NVM_DIR="$HOME/.nvm"
      [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
      [ -s "$NVM_DIR/bash_completion" ] && \. "$NVM_DIR/bash_completion"

      # bun is installed by its own upstream installer, same reasoning as nvm.
      export BUN_INSTALL="$HOME/.bun"
      export PATH="$BUN_INSTALL/bin:$PATH"
      [ -s "$HOME/.bun/_bun" ] && source "$HOME/.bun/_bun"

      # Corporate work proxy, kept out of ~/.claude so it never touches
      # personal Claude credentials/history. Explicit versioned model IDs are
      # required: the proxy 400s on the "sonnet"/"opus" shorthand aliases.

      # Start the copilot-api proxy with the Zscaler root CA trusted. The proxy
      # is a Node process that reaches the upstream API through Zscaler's TLS
      # interception, so without this it fails the handshake ("unable to get
      # local issuer certificate") whenever Zscaler is on.
      function proxy-start() {
        NODE_EXTRA_CA_CERTS="$HOME/.zscaler-ca-full.pem" copilot-api start "$@"
      }

      function claude-work() {
        CLAUDE_CONFIG_DIR="$HOME/.claude-work" \
        ANTHROPIC_BASE_URL=http://localhost:4141 \
        NODE_EXTRA_CA_CERTS="$HOME/.zscaler-ca-full.pem" \
        claude --model claude-sonnet-4.6 "$@"
      }

      function claude-work-opus() {
        CLAUDE_CONFIG_DIR="$HOME/.claude-work" \
        ANTHROPIC_BASE_URL=http://localhost:4141 \
        NODE_EXTRA_CA_CERTS="$HOME/.zscaler-ca-full.pem" \
        claude --model claude-opus-4.8 "$@"
      }

      # Machine-local secrets/overrides that must never enter this public
      # repo (e.g. MBDP_GITLAB_DEPLOY_TOKEN). Populate by hand per machine.
      [ -f "$HOME/.zshrc.local" ] && source "$HOME/.zshrc.local"
    '';
    shellAliases = {
      ".." = "cd ..";
      add = "git add .";
      push = "git push";
      pull = "git pull";
      m = "git switch main";
      cc = "claude --dangerously-skip-permissions";
      ls = "eza --icons";
      ll = "eza -la --icons --git";
      cat = "bat";
    };
  };

  programs.git = {
    enable = true;
    settings.user = {
      name = "Mike Furlong";
      email = "mikey4long@gmail.com";
    };
    settings.credential.helper = "!/opt/homebrew/bin/gh auth git-credential";
    # GitLab: route gitlab.com auth through glab's credential helper.
    settings.credential."https://gitlab.com".helper = "!/opt/homebrew/bin/glab auth git-credential";
  };

  programs.starship = {
    enable = true;
    settings = {
      add_newline = false;
      format = "$directory$git_branch$git_status$cmd_duration$line_break$character";
      character = {
        success_symbol = "[❯](purple)";
        error_symbol = "[❯](red)";
      };
      cmd_duration.format = "[$duration]($style) ";
    };
  };

  # Edit-in-place: the real file stays in my repo, ~/.config just points at it.
  home.file.".config/wezterm".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/wezterm";
  home.file.".config/nvim".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/nvim";
  home.file.".config/herdr".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr";

  # Keep the authored Herdr desktop mod in dotfiles and deploy it independently.
  home.file.".config/herdr-app/mods/md-files-search".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/md-files-search";

  # Deploy the custom layout that selects the md-files-search reader mod.
  home.file.".config/herdr-app/layouts/main-markdown.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/layouts/main-markdown.json";

  # Carry the old machine's Herdr appearance (Grove dark, Paper light).
  home.file.".config/herdr-app/settings.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/settings.json";

  home.file.".config/herdr-app/themes/grove.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/themes/grove.json";
  home.file.".config/herdr-app/layouts/herdr-skillshare.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/layouts/herdr-skillshare.json";
  home.file.".config/herdr-app/layouts/herdr-skillshare.png".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/layouts/herdr-skillshare.png";

  home.file.".config/herdr-app/mods/spaces-grove".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/spaces-grove";
  home.file.".config/herdr-app/mods/skillshare".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/skillshare";
  home.file.".config/herdr-app/mods/reader".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/reader";
  home.file.".config/herdr-app/mods/gitview".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/gitview";
  home.file.".config/herdr-app/mods/gitview-agents".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/gitview-agents";
  home.file.".config/herdr-app/mods/gitview-ask".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/gitview-ask";
  home.file.".config/herdr-app/mods/gitview-diff".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/gitview-diff";
  home.file.".config/herdr-app/mods/gitview-keys".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/gitview-keys";
  home.file.".config/herdr-app/mods/gitview-mark".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/gitview-mark";
  home.file.".config/herdr-app/mods/gitview-sidebar".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/gitview-sidebar";
  home.file.".config/herdr-app/mods/gitview-tab".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/gitview-tab";
  home.file.".config/herdr-app/mods/gitview-tracing".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/gitview-tracing";

  # These copied runtime engines target Apple Silicon macOS.
  home.file.".local/bin/herdr-gitview".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/gitview/bin/herdr-gitview";
  home.file.".local/bin/skillshare".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/herdr-app/mods/skillshare/bin/skillshare";


  home.activation.herdrRenderer = config.lib.dag.entryAfter [ "writeBoundary" "linkGeneration" ] ''
    export PATH="${pkgs.nodejs}/bin:$PATH"
    cd "${dotfiles}/home/.config/herdr-app/mods/reader/renderer"
    run env PUPPETEER_SKIP_DOWNLOAD=true ${pkgs.nodejs}/bin/npm ci --no-audit --no-fund
  '';
  home.file.".config/zed/settings.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/zed/settings.json";
  # Vorssaint reads this native settings snapshot at launch; private runtime state stays local.
  home.file.".config/vorssaint/settings.plist".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.config/vorssaint/settings.plist";
  home.file.".claude/settings.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.claude/settings.json";

  # Keep Pi's credential and runtime state local by linking only authored files and directories.
  home.file.".pi/agent/themes".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.pi/agent/themes";
  home.file.".pi/agent/extensions".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.pi/agent/extensions";
  home.file.".pi/agent/agents".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.pi/agent/agents";
  home.file.".pi/agent/workflows".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.pi/agent/workflows";
  home.file.".pi/agent/models.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.pi/agent/models.json";
  home.file.".pi/agent/settings.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.pi/agent/settings.json";
  home.file.".pi/agent/mcp.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.pi/agent/mcp.json";

  # Only authored OMP/Codex settings enter git; credentials and session state stay local.
  home.file.".omp/agent/config.yml".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.omp/agent/config.yml";
  home.file.".omp/agent/mcp.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.omp/agent/mcp.json";
  home.file.".codex/config.toml".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.codex/config.toml";
  home.file.".codex/hooks.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/.codex/hooks.json";

  # Keep full npm dependency trees: the AXI launchers import sibling modules.
  home.activation.axiHooks = config.lib.dag.entryAfter [ "writeBoundary" "linkGeneration" ] ''
    export PATH="${pkgs.nodejs}/bin:$PATH"
    run ${pkgs.nodejs}/bin/npm install --global --prefix "$HOME/.local" \
      gh-axi@0.1.30 chrome-devtools-axi@0.1.29 lavish-axi@0.1.52
  '';

  # Handy writes API keys into its native store, so only portable preferences are linked.
  home.file."Library/Application Support/com.pais.handy/settings_portable.json".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/Library/Application Support/com.pais.handy/settings_portable.json";
  home.activation.handySettings = config.lib.dag.entryAfter [ "writeBoundary" "linkGeneration" ] ''
    run ${pkgs.bash}/bin/bash -eu <<'HANDY_SETTINGS'
    settings_dir="$HOME/Library/Application Support/com.pais.handy"
    settings="$settings_dir/settings_store.json"
    portable="$settings_dir/settings_portable.json"
    temporary=$(${pkgs.coreutils}/bin/mktemp "$settings_dir/.settings_store.json.XXXXXX")
    trap '${pkgs.coreutils}/bin/rm -f "$temporary"' EXIT
    if [ -f "$settings" ]; then
      ${pkgs.jq}/bin/jq -s '.[0] * .[1]' "$settings" "$portable" > "$temporary"
    else
      ${pkgs.jq}/bin/jq '.settings.onboarding_completed = false | .settings.post_process_api_keys = {}' \
        "$portable" > "$temporary"
    fi
    ${pkgs.coreutils}/bin/chmod 600 "$temporary"
    ${pkgs.coreutils}/bin/mv "$temporary" "$settings"
    HANDY_SETTINGS
  '';

  home.file.".claude/CLAUDE.md".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/AGENTS.md";
  home.file.".codex/AGENTS.md".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/AGENTS.md";
  home.file.".config/opencode/AGENTS.md".source =
    config.lib.file.mkOutOfStoreSymlink "${dotfiles}/home/AGENTS.md";
}
