# CDD Darkline model tools

Two small tools for Arma Reforger mods:

- **XOB to FBX** turns the game's `.xob` models back into `.fbx` files you can open in Blender.
- **pak_list** lists and unpacks the files inside a mod (`.pak` files).

**[Download CDD_Darkline_XOB_to_FBX.zip](https://github.com/usasoc-mods/usasoc-pak-tool/releases/latest/download/CDD_Darkline_XOB_to_FBX.zip)**

Both need [Node.js](https://nodejs.org), the LTS version. It's free.

---

# XOB to FBX

<img src="app/cdd_darkline.png" alt="CDD Darkline" width="420">

**Made for CptMuricah.**

## Read this first

- **Only convert models you made or have permission to use.** Never paid ones. Being able to open a model does not make
  it yours to edit, share or upload.
- **Your original project is still the best copy.** If you have the `.blend` or `.fbx` the model came from, use that.
  This is for when it's gone.
- **Keep a backup.** The tool never changes your `.xob` and never replaces an `.fbx` that is already there, but once
  you put the result back in a mod, you are replacing real work.
- **A game update can break it.** It reads the model format Arma Reforger uses today (`XOB9`). Some models may use a
  layout it doesn't know. If it can't read a file it says so and writes nothing.

| It brings back | It does not bring back |
| --- | --- |
| Every LOD, at the right size and the right way up | Textures (they are separate `.edds` files) |
| UVs, up to every UV set in the model | Collision (`UBX`, `UCX`, `UTM`) and fire geometry |
| Normals, so hard and soft edges look right | Animations |
| Material names, on the right faces | Material settings (they are in the `.emat` file) |
| Bones, weights and slot points | Quads: everything is triangles |

## How to use it

1. Install [Node.js](https://nodejs.org) (LTS) if you don't have it.
2. Unzip the download anywhere and double-click **XOB to FBX.bat**. A window opens.
3. Drop your `.xob` files, or a whole folder of them, on the window.
4. Click **Open in Blender**. Blender starts with the model loaded.

Every `.fbx` is saved in the `FBX` folder next to the tool. Close the window when you're done and the tool stops.

Windows may warn you the first time you run the `.bat`, because it came from the internet. The tool runs only on your
computer: it sends nothing anywhere.

If your model is still inside a `.pak` file, unpack it with pak_list first (below).

## In Blender

- The button needs [Blender](https://www.blender.org/download/), which is free. It was tested on Blender 5.2. If the
  button can't find Blender, use **File > Import > FBX (.fbx)** and pick the file. Leave the import settings alone.
- Every LOD sits in the same spot. The button shows only the detailed one, `_LOD0`. Click the eye next to another LOD in
  the list at the top right to see it. If you import by hand, hide the extra LODs the same way.
- Want quads back? Select the mesh, press **Tab**, then **A**, then **Alt+J**. It gets most of them.
- If a model has bones, move them in **Pose Mode** to check the weights.
- When you export for Workbench, make new collision (`UBX_...`, `UCX_...`), because the old collision is not in the file.

## Typing commands instead

```powershell
node xob_to_fbx.mjs "C:\my models\crate.xob" "C:\fbx_out"
```

The second path is the folder to write to. Leave it out and the `.fbx` goes next to the `.xob`. If that name is taken, the
new file is called `crate (2).fbx`. Give a folder instead of a file to convert
everything in it.

---

# pak_list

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
- Models come out as `.xob` (use XOB to FBX above) and textures as `.edds`, the game's own formats.

## Rules

Reading a mod to learn how it's built is fine. Putting someone else's models or textures in your own mod needs their
permission, or a licence that allows it, and credit. Never use paid models.
