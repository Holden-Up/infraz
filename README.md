# Infraz

**Terraform, drawn.** Open a Terraform project and edit it as a diagram.
Changes flow both ways between the diagram and the code.

- **Bring your code:** a whole folder (subfolders and modules included), a `.zip`, or loose `.tf` files. Drag and drop works too.
- **Or point it at GitHub:** enter a public repository and Infraz finds its Terraform files.
- **Or write it here:** start a blank project or one with AWS, Google Cloud or Azure provider setup, or paste Terraform anywhere. The diagram draws itself as you type.
- **A light code editor:**
  - Explorer with nested folders. Create, rename, duplicate and delete files and folders inline. Drag a file into another folder to move it. Each folder is a module.
  - Tabs, breadcrumbs, an outline of the open file, and problem markers.
  - Suggestions as you type: block keywords, every resource type in the palette (type `aws_vpc`, press Enter, get a full block), references like `aws_vpc.main.id`, `var.`, `local.`, `module.` outputs, and functions.
  - Brackets and quotes close themselves. Line commands work like VS Code: comment, move, copy and delete lines.
- **See it:** AWS, Google Cloud and Azure resources become cards. References become arrows. VPCs, subnets, VNets and resource groups become frames, with their resources drawn inside.
- **Edit visually:**
  - Drag from a card's ● handle to another card to connect them. Infraz writes the right argument: `subnet_id`, `vpc_security_group_ids = [...]`, `network_interface { subnetwork = ... }`, and so on. When no argument fits, it falls back to `depends_on`.
  - Drop a resource into a VPC, subnet or resource group frame to place it there.
  - Add resources from the palette.
  - Rename a resource: every reference to it is updated.
  - Edit arguments, move blocks between files, duplicate, delete.
- **Documentation:** the book button (top right) shows samples for every resource in the palette and how to connect them, with a tab per cloud. It reopens on the last resource you viewed.
- **Layers:** every resource sits on a layer (Network, Compute, Data, Security…). Create your own layers, recolour them, hide or lock them.
- **Two sync modes:**
  - **Live:** diagram edits are written to the code immediately, and typing in the code redraws the diagram.
  - **Manual:** both sides run ahead independently. *Apply to code* writes the queued diagram edits; *Refresh diagram* redraws from the code.
- **Split screen:** diagram beside the code or stacked above it, with a draggable divider. Either pane can be maximized or minimized.
- **Save:** straight back to the folder you opened (Chromium browsers), or download a `.zip`. Files you deleted or renamed in the explorer are removed on disk too. Export the diagram as SVG or PNG.

Edits are surgical: Infraz changes only the text it needs to and keeps your formatting and comments.
Layout and layer choices are saved in `.infraz.json` next to your code. Terraform ignores that file.

## Run Infraz

Infraz is a static web app with a tiny Node server. It has no dependencies and no build step.

### 1. Requirements

- **Node.js 20 or newer.** Check with `node --version`. Get it from <https://nodejs.org> or with a version manager such as `nvm`.
- **A modern browser.** Chrome or Edge is recommended: they can save straight back to the folder you opened.
  Firefox and Safari work too, but save by downloading a `.zip`.

You don't need Terraform or cloud credentials. Infraz never runs Terraform and never contacts a cloud.
It works offline, except for opening a GitHub repository. The only other external request is for the Inter and JetBrains Mono fonts. Without them the app falls back to system fonts.

### 2. Get the code

```sh
git clone https://github.com/Holden-Up/infraz.git
cd infraz
```

There is nothing to install. `npm install` is not needed.

### 3. Start the server

```sh
npm start
```

You should see `Infraz running at http://127.0.0.1:5173`. Leave this terminal open and press `Ctrl C` to stop the server.

To use another port or listen on all interfaces:

```sh
PORT=8080 npm start                 # http://127.0.0.1:8080
HOST=0.0.0.0 PORT=8080 npm start    # reachable from other machines: only on a network you trust
```

On Windows PowerShell, use `$env:PORT=8080; npm start`.

### 4. Open the app

Go to <http://127.0.0.1:5173> and choose how to start:

| You want to… | Do this |
|---|---|
| Diagram an existing project | **Open folder** (subfolders become modules), **Open .zip or files**, or drag a folder or `.zip` onto the window |
| Diagram a public GitHub repository | Enter `owner/repo` or its URL, then **Open from GitHub**. A `/tree/<branch>/<folder>` URL opens just that folder |
| Write Terraform from scratch | **Write code**, then pick *Blank*, *AWS*, *Google Cloud* or *Azure*. Or paste Terraform with `Ctrl V` |
| Just look around | Pick one of the sample projects |

Samples open directly from the URL too: <http://127.0.0.1:5173/?sample=aws> (or `google`, `azurerm`).
Add `&view=diagram|split|code` and `&theme=light|dark` to choose the layout and theme.

A repository opens from the URL as well: <http://127.0.0.1:5173/?repo=owner/repo>.

GitHub import reads public repositories only, up to 400 Terraform files. GitHub allows 60 API requests an hour without signing in, and opening a repository usually takes two.
Changes are not pushed back to GitHub: save them as a `.zip` or into a folder.

### 5. Save your work

- **Save** (`Ctrl S`) writes the changed files back to the folder you opened. Chrome and Edge ask for write permission the first time.
- **Save → Download as .zip** works in every browser.
- Layout and layers are stored in `.infraz.json` next to your code. Commit it if you want your team to see the same diagram. Terraform ignores it.

Infraz edits text only. Review the changes with `git diff` and run `terraform plan` yourself before applying anything.

### Troubleshooting

| Problem | Fix |
|---|---|
| `EADDRINUSE` when starting | Port 5173 is taken: `PORT=5174 npm start` |
| Blank page | Open it through `npm start`, not by double-clicking `index.html`: browsers block ES modules from `file://` |
| "Open folder" shows a file picker instead of a folder picker | Your browser lacks the File System Access API. Use Chrome or Edge, or open a `.zip` |
| A resource is missing from the diagram | Look for a red line number in the editor or *problems* in the status bar: that block doesn't parse yet |
| Running in WSL, opening from Windows | Use `http://localhost:5173`. If that doesn't connect, start with `HOST=0.0.0.0` |

### Develop

```sh
npm test           # parser, writer, zip, sync-engine and editor tests
npm run check      # syntax and import check of all browser modules
```

### End-to-end test

`scripts/e2e.mjs` drives the real UI through the Chrome DevTools Protocol: it drags connections, drops a resource into a frame, types in the editor and switches sync modes.

```sh
npm start
chrome --headless=new --remote-debugging-port=9333 &     # or msedge
node scripts/e2e.mjs --cdp http://127.0.0.1:9333 --app http://localhost:5173
```

## Keyboard

| Key | Action |
|---|---|
| `Del` | delete the selection (resources or a connection) |
| `F2` / double-click | rename |
| `F` / `L` | fit to screen / auto-layout |
| `1` `2` `3` | diagram / split / code |
| `/` | find a resource |
| arrows | nudge the selection (`Shift` for bigger steps) |
| `Ctrl Z`, `Ctrl Shift Z` | undo, redo |
| `Ctrl S` | save |
| `Ctrl Enter`, `Ctrl Shift Enter` | apply to code, refresh diagram (manual mode) |
| `Ctrl P` | go to a file or resource (`@` for resources only) |
| `Ctrl B` | show or hide the explorer |
| `Ctrl Alt N` | new file |

In the code editor:

| Key | Action |
|---|---|
| `Ctrl Space` | suggestions (they also open as you type) |
| `Ctrl /` | comment or uncomment lines |
| `Alt ↑` `Alt ↓` | move lines; add `Shift` to copy them |
| `Ctrl Shift K` | delete lines |
| `Tab`, `Shift Tab`, `Ctrl ]`, `Ctrl [` | indent, outdent |
| `F2`, `Del` (explorer) | rename, delete the focused file or folder |

Mouse: the wheel zooms and a trackpad pans. Drag the background to pan, `Shift`-drag to box-select, right-click for context menus.

## How it works

```
src/
  hcl/parser.js     tolerant HCL2 parser: records the source position of every block and argument
  hcl/model.js      files → graph: nodes, reference edges, container nesting, folders as modules
  hcl/writer.js     semantic edits (connect, rename, setAttr, delete, move…) applied as text splices
  catalog.js        providers, categories, frames, connection rules, palette templates
  state.js          the sync engine: code / diagramBase / pendingOps / draft, undo and redo, layers
  diagram/          SVG canvas (pan, zoom, drag, connect, frames) and auto-layout
  ui/               editor, explorer, completion, quick open, sidebar, inspector, documentation, menus and dialogs
  docs/             samples and connections shown by the documentation viewer, one file per cloud
  templates.js      starter projects for "New project"
  io/               folder, zip, drag-and-drop and GitHub import; save to disk; zip writer
```

The code is the source of truth. A diagram edit becomes an *operation* such as `{t: 'connect', from, to}`.
The writer applies it to the HCL text, and the diagram is rebuilt from the result.
In manual mode, operations queue up and the diagram previews them. They are applied in order when you press *Apply to code*.

## Limits (v0.1)

- References between folders (`module.x.output`) are drawn from the module card. The module's own resources live in their folder's region, under the *All folders* scope.
- Arguments in repeated nested blocks (two `ingress {}` blocks) and multi-line values are read-only in the inspector. Edit them in the code.
- `count`/`for_each` resources are shown once, with a badge.
- JSON-syntax Terraform (`.tf.json`) and ZIP64 archives are not supported.
- Saving straight back to a folder needs the File System Access API (Chrome, Edge). Other browsers download a `.zip`.
