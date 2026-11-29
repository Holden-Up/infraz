# Infraz

**Terraform, drawn.** Open a Terraform project and edit it as a diagram.
Changes flow both ways between the diagram and the code.

- **Bring your code:** a whole folder (subfolders and modules included), a `.zip`, or loose `.tf` files. Drag and drop works too.
- **See it:** AWS, Google Cloud and Azure resources become cards. References become arrows. VPCs, subnets, VNets and resource groups become frames, with their resources drawn inside.
- **Edit visually:**
  - Drag from a card's ● handle to another card to connect them. Infraz writes the right argument: `subnet_id`, `vpc_security_group_ids = [...]`, `network_interface { subnetwork = ... }`, and so on. When no argument fits, it falls back to `depends_on`.
  - Drop a resource into a VPC, subnet or resource group frame to place it there.
  - Add resources from the palette.
  - Rename a resource: every reference to it is updated.
  - Edit arguments, move blocks between files, duplicate, delete.
- **Layers:** every resource sits on a layer (Network, Compute, Data, Security…). Create your own layers, recolour them, hide or lock them.
- **Two sync modes:**
  - **Live:** diagram edits are written to the code immediately, and typing in the code redraws the diagram.
  - **Manual:** both sides run ahead independently. *Apply to code* writes the queued diagram edits; *Refresh diagram* redraws from the code.
- **Split screen:** diagram beside the code or stacked above it, with a draggable divider. Either pane can be maximized or minimized.
- **Save:** straight back to the folder you opened (Chromium browsers), or download a `.zip`. Export the diagram as SVG or PNG.

Edits are surgical: Infraz changes only the text it needs to and keeps your formatting and comments.
Layout and layer choices are saved in `.infraz.json` next to your code. Terraform ignores that file.

## Run it

No dependencies, no build step. You need Node 20+.

```sh
npm start          # http://127.0.0.1:5173
npm test           # parser, writer, zip and sync-engine tests
npm run check      # syntax and import check of all browser modules
```

Try a sample without your own code: <http://127.0.0.1:5173/?sample=aws> (or `google`, `azurerm`).
You can also add `&view=diagram|split|code` and `&theme=light|dark` to the URL.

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
  ui/               editor, sidebar, inspector, menus and dialogs
  io/               folder, zip and drag-and-drop import; save to disk; zip writer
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
