-- lua/plugins/colorscheme.lua
-- Gruvbox dark keeps Neovim aligned with the preferred terminal palette.
return {
  "ellisonleao/gruvbox.nvim",
  priority = 1000, -- load before other plugins
  config = function()
    vim.opt.background = "dark"
    require("gruvbox").setup({
      contrast = "hard",
      transparent_mode = false,
    })

    vim.cmd.colorscheme("gruvbox")
  end,
}
