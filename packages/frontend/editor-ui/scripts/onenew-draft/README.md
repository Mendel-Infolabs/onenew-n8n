# OneNew embedded draft layout

Use the files in `packages/frontend/editor-ui/public/onenew-draft/` as a directory of static assets. OneNew can mount this directory beneath its own origin. Serve `.mjs` files with a JavaScript MIME type. The entry is `index.html`. The embed needs scripts and the same origin in its iframe sandbox. An HTTP response header of `Content-Security-Policy: frame-ancestors 'self'` limits embedding to that origin.

The shipped assets run directly in the browser. To regenerate the canvas functions from this checkout, use Node 22.13 or later from the repository root.

```sh
node packages/frontend/editor-ui/scripts/onenew-draft/generate.mjs
node packages/frontend/editor-ui/scripts/onenew-draft/generate.mjs --check
node --test packages/frontend/editor-ui/scripts/onenew-draft/bridge.test.mjs
```

The generator reads `mapLegacyConnectionsToCanvasConnections` and its handle and ID helpers from `src/features/workflows/canvas/canvas.utils.ts`. It reads the edge geometry from `src/experiments/instanceAiWorkflowPreviewSuggestions/components/WorkflowPreviewCanvas.vue`. Both paths are relative to the n8n editor package. The upstream baseline is `n8n@2.42.5`, commit `99ebde97ae21d600ea99d29697c93b56b0e79341`. The root n8n license applies to this code.

Supply `workspaceSlug`, `flowId` and a fresh version-4 UUID `session` in the URL fragment. Each message has these keys plus `channel: "onenew.n8n.draft.v1"` and `type`. Use the exact origin and iframe window for every message. Send a single `load` with the validated inactive `workflow` after `ready`. The frame replies with `loaded` or `error`. It supports Manual Trigger, No Operation, Edit Fields, Split Out, and Limit. The frame projects each node onto its ID, name, type and coordinates.

“Use this layout” sends `layout` with all node positions as `[{id, position: [x, y]}]`. The host must check both the source window and origin, scope and session, unchanged draft revision, complete unique ID set, and coordinate range (±1,000,000). Apply positions to a new draft and run the host's existing validation and save flow. Recreate the frame when the draft revision changes. The frame keeps positions in memory and has no execution or save API.
