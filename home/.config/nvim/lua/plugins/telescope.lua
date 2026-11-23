-- lua/plugins/telescope.lua
return {
  "nvim-telescope/telescope.nvim",
  branch = "master",
  dependencies = {
    "nvim-lua/plenary.nvim",
    { "nvim-telescope/telescope-fzf-native.nvim", build = "make" },
  },
  config = function()
    require("telescope").setup({
      defaults = {
        sorting_strategy = "ascending",  -- best results at the TOP
        layout_config = {
          prompt_position = "top",
        },
      },
      pickers = {
        find_files = {
          hidden = true,
          no_ignore = true,
          -- Show ignored scratch tickets, but avoid the largest dependency tree.
          find_command = { "fd", "--type", "f", "--hidden", "--no-ignore", "--exclude", ".git", "--exclude", "node_modules" },
        },
      },
    })

    require("telescope").load_extension("fzf")

    local builtin = require("telescope.builtin")
    local map = vim.keymap.set
    local function find_repo_files()
      local cwd = vim.fn.getcwd()
      local git_root = vim.fn.systemlist({ "git", "-C", cwd, "rev-parse", "--show-toplevel" })
      if vim.v.shell_error == 0 and git_root[1] then
        cwd = git_root[1]
      end
      builtin.find_files({ cwd = cwd })
    end
    map("n", "<leader>ff", find_repo_files, { desc = "Find files" })
    map("n", "<leader>fg", builtin.live_grep, { desc = "Live grep" })
    map("n", "<leader>fb", builtin.buffers, { desc = "Find buffers" })
    map("n", "<leader>fh", builtin.help_tags, { desc = "Help tags" })
  end,
}
