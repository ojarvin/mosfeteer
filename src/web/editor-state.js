/**
 * The editor's shared state, for main.js and the modules split out of it.
 *
 * State that main.js reads often is a variable of main.js, which adds an
 * accessor here for each one that another module reads or writes. So
 * `editor.circuit` is always the live document. The rest is here only.
 */

import { normalizePageGuide } from '../core/page-guide.js';
import { LOG_DRAWER_CLOSED } from './status-bar.js';

/** What `read(stored)` makes of a setting kept between visits; `stored` is
 *  null with no setting, or in a browser that keeps none. */
function kept(name, read) {
  try { return read(localStorage.getItem(`mosfeteer.${name}`)); } catch { return read(null); }
}
export const storedViewToggle = (name, fallback) => kept(name, (saved) => (saved === null ? fallback : saved === '1'));

export const editor = {
  // The view.
  zoom: 0.7, // px per world unit (a 40-unit cell renders as 28px)
  // The pane size the current view was laid out for. When the pane changes
  // (window resize, side panel drag, analysis dock) the view keeps its scale and
  // its top-left corner, so the drawing neither jumps nor rescales.
  viewPane: null,
  showGrid: storedViewToggle('grid', true),
  // Off by default: the placement guides say where an object lines up, and
  // a full-window crosshair on top of them is more ink than help.
  crosshairVisible: storedViewToggle('crosshair', false),
  guidesVisible: storedViewToggle('guides', true), // spacing and alignment guides, not the symmetry axis
  // The page guide (a preset or the custom one) or null; see core/page-guide.js.
  pageGuide: kept('pageGuide', (preset) => normalizePageGuide(preset === 'custom' ? { ...JSON.parse(localStorage.getItem('mosfeteer.pageGuideCustom') || 'null'), preset } : preset)),
  // 'mouse': the wheel zooms. 'trackpad': two-finger scroll pans, pinch zooms.
  // A per-machine preference, so it lives in browser storage, not the document.
  scrollScheme: kept('scrollScheme', (saved) => (saved === 'trackpad' ? 'trackpad' : 'mouse')),
  toolbarFitKey: '',

  // The canvas as last painted (renderCanvas in main.js).
  committedCanvasKey: '',
  panelStateKey: '',
  snapLayerEl: null,
  snapPulseKey: '',
  activePlacementGuides: [], // what the status line names in words
  activeSymmetryCells: null, // how far a mirrored pair stands from its axis, in cells
  netWarnings: [], // cross-net collinear overlaps: [{ key, otherKey, x0, y0, x1, y1 }]
  layoutPreviewRects: [],
  pendingFeedbackSnapshot: null, // what the "landed" flash compares with (commit-feedback.js)

  selectedVertices: null, // picked vertices of the selected lines and arrows: label id to a Set of indices

  // What the pointer is over (hover-preview.js).
  hoverTarget: null, // { kind:'net', ids } | { kind:'component', refdes }
  hoverFromPanel: false,
  hoverPinsRef: null, // component whose pins show drag handles in Select mode
  hoverAnnotationId: null, // arrow/line whose vertex handles show in Select mode

  // Tools and their menus.
  routeMode: 'orthogonal', // 'orthogonal' | 'diagonal'; applies when w starts
  boxShape: null, // the box tool's shape: null (a box) or 'circle'
  insertQuery: '', // insert-mode fuzzy-search string
  quickAdd: null, // { point, fromWire, query, index, el, input, list }
  contextMenuDismiss: null,
  lastLineClick: null,
  componentRangeAnchor: null, // last component row used as a range anchor
  netRangeAnchor: null, // last net row used as a range anchor
  clipboardNotice: '',
  logDrawerState: LOG_DRAWER_CLOSED,
  // The first-drawing tutorial when it runs: { startedAt, skipped, cheered, finishedAt }.
  tutorial: null,
  pendingNetNameChoice: null, // a "which net name survives" question (net-names.js)
  // Set when scripted commands run, so an agent or CLI edit never waits on a
  // menu; their merges keep the model's name and report the conflict in Check.
  suppressNetNameChoice: false,

  // Design check and the analyses.
  lastCheckReport: null,
  diagnosticSelection: { components: new Set(), nets: new Set(), labels: new Set() },
  // The devices that the locked or hovered term of an equation came from.
  equationEmphasis: [],
  latestSmallSignalModel: null,
  analysisPick: null,

  // Documents are files. A new, never-saved document has no path; saving it
  // by name puts it in the workspace folder.
  currentCircuitName: '',
  currentDocumentPath: null,
  currentDocumentDir: null,
  workspaceState: null, // { workspace, documents, recent } from the server
  lastSavedSnapshot: '',
  draftReady: false,
  draftTimer: null,
  restoredDraftPath: null,
  saveInFlight: false,
  deleteInFlight: false,
  remoteConflictLogged: false,
  lastSeenRevision: null,
  lastCircuitTag: null,
  syncInFlight: null,
  syncGeneration: 0,
  // An explicitly created/dropped unsaved document is a user-owned editing
  // session. Do not let the server's CLI active-document mirror replace it;
  // resume active syncing after it is saved or another document is opened.
  activeSyncSuspended: false,

  // Beats (core/beats.js, beats-ui.js). The beat on screen is editor state,
  // never saved: the document holds only the beats.
  activeBeatId: null,
  beatStripOpen: false, // Shift+B, More → Beats, or picking a beat opens it
  beatViewCache: null, // { circuit, key, view }
  beatViewsCache: null, // each beat, for the strip's visibility dots
  beatKnown: { circuit: null, objects: new WeakSet(), ids: new Set() },
  beatStripKey: '',
  // Beats picked in the strip (ids), for Delete; the anchor for Shift-ranges.
  // Delete acts on them when the strip was the last thing clicked.
  selectedBeatIds: new Set(),
  beatAnchorId: null,
  beatStripActive: false,
  presenter: null, // { index, blank, fullscreen }
};
