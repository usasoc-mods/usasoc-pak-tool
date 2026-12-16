# pak_list

Lists and unpacks the files inside Arma Reforger mods (`.pak` files).

**[Download pak_tool.zip](https://github.com/usasoc-mods/usasoc-pak-tool/releases/latest/download/pak_tool.zip)**

## You need

[Node.js](https://nodejs.org), the LTS version. It's free.

## Where your mods are

`Documents\My Games\ArmaReforger\addons`. Each mod has its own folder with one or more `.pak` files inside.

## How to use it

Open PowerShell in the folder where you unzipped `pak_list.mjs`.

List everything in a mod:

```powershell
node pak_list.mjs "C:\...\addons\<mod folder>"
```

List only the files whose path contains some text:

```powershell
node pak_list.mjs "C:\...\addons\<mod folder>" configs/entitycatalog
```

Unpack the matching files into a folder:

```powershell
$env:PAK_OUT = "C:\pak_out"
node pak_list.mjs "C:\...\addons\<mod folder>" configs/entitycatalog
Remove-Item Env:PAK_OUT
```

Files keep their folder paths under `PAK_OUT`. Leave out the text to unpack the whole mod. Unpack into an empty
folder, never into a mod or a Workbench project.

## Good to know

- It reads only the list of files, not the whole pak, so big mods are fine.
- Models come out as `.xob` and textures as `.edds`, the game's own formats.

## Rules

Reading a mod to learn how it's built is fine. Putting someone else's models or textures in your own mod needs their
permission, or a licence that allows it, and credit. Never use paid models.
