/**
 * Mosfeteer — keyboard-driven schematic editor.
 *
 * Modes:
 *   NORMAL   arrows move (selected comp or cursor), l net label, Shift+L line annotation, r rotate, Shift+R mirror,
 *            Shift+Up/Down layer, dd delete, y/p copy-paste, Ctrl+Shift+V paste style, Ctrl+I/B
 *            toggle italic/bold on selected labels, w single managed wire mode, Tab cycle, Enter select-at-cursor,
 *   INSERT   type to fuzzy-search a component/label, Enter picks a ghost, arrows move cursor, Esc back.
 *   VISUAL   arrows grow a selection box, Enter commits it (like a marquee).
 *   WIRE     terminal letters pick/complete connections.
 */

import { installSignalFlowUi, signalFlowSettingsRestored } from './signal-flow-ui.js';
import { installSwitchedCapUi, switchedCapSettingsRestored } from './switched-cap-ui.js';
import { installLogicUi } from './logic-ui.js';
import { installLogicSynthesisUi } from './logic-synthesis-ui.js';
import { bodeSettingsRestored } from './bode-ui.js';
import { captureComponentTerminalPositions, captureNetTerminalPositions, componentTerminalMoves, netsTouching as netsTouchingIn, rerouteTouchedNets as rerouteTouchedNetsIn } from '../core/part-moves.js';
import { INTERFACE_PIN_TYPES, LABEL_FONT_SIZE, PLOT_LEGEND_ROLE, Circuit, containedWireSegments, diagonalDraftPath, extractWireFragments, isReferenceMarker, isShapeKind, netTerminalPositionKey, segmentStyles, transformComponentWorld, transformNetLabelPlacement, transformWorldPoints } from '../core/model.js';
import { getSymbol, seriesTerminalNames } from '../core/components/index.js';
import { pinJoinPoints } from './gestures.js';
import { runCommand, evaluate } from '../core/commands.js';
import { hiddenSupplyBarLabels, supplyBars } from '../core/supply-bars.js';
import { replacedNameLabels } from '../core/part-value.js';
import { addTerminalStubs, stubLabelPlacement } from '../core/stubs.js';
import { PIN_RAIL_TYPES, addPinRail, pinEscape, railRotation } from '../core/pin-rails.js';
import { tidySelection } from '../core/tidy.js';
import { addBoxAround } from '../core/wrap-box.js';
import { busBits, busWidth, isBusName, netNameMembers, netNamesConnect } from '../core/bus.js';
import { circuitPageGuideFrame, normalizePageGuide, pageGuideCaption } from '../core/page-guide.js';
import { netsOfPins } from '../core/cross-coupling.js';
import { drawnBusCounts, editorOverlay, setDrawingPreferences, svgString, wireHopsOn } from '../core/render.js';
import { timingBeatBands } from '../core/timing-diagram.js';
import { MATH_FONT_NAME, themeInkSvg } from '../core/style.js';
import { loadDocument } from '../core/document.js';
import { snapshotCircuit } from './snapshot-circuit.js';
import { snap, GRID } from '../core/grid.js';
import { applyTransform, distanceToSegment, rectsOverlap, transformRect } from '../core/geometry.js';
import { TRANSFER_FUNCTION_TYPES } from '../core/transfer-function.js';
import { centredRoute, pairRoute } from '../core/router.js';
import { wireRunAt } from '../core/wireedit.js';
import { managedEndpointMeta as coreManagedEndpointMeta, managedWireBreaks, moveManagedWireRun as coreMoveManagedWireRun } from '../core/wire-move.js';
import { crossNetOverlaps, pointOnPath } from '../core/wiring.js';
import { unroutedPins, unroutedText } from '../core/unrouted-pins.js';
import { wireDirection } from '../core/pin-arrowheads.js';
import { StrokeWiring, applyStrokePlan } from '../core/stroke-wiring.js';
import { selectedSetMoveSource, completeSelectedNetIds as selectedCompleteNetIds, chooseWireHitCandidate, labelTextHolds, labelsUnderPoint, nextStackedSelection, componentPressSelection, hitKeyOf, wireKeyOf } from './selection.js';
import { buildWireHitIndex, queryWireHitIndex } from './wire-index.js';
import { EDITOR_KEYS, layerActionForKey, layoutAlignKey, naturalCompare } from './toolbar.js';
import { alignedAnchorShift, attachedEdgeShift, compatibilityMoveFilter, constrainAxis, isKeyboardSurfaceTarget, isSelectionModifier, moveAnnotationEndpoint, nearestPoint, resizeRect, shouldForwardCanvasMove, symmetryOperation, worldAndCursorFromClient } from './interaction.js';
import { isPinDragCandidate, pinchOf, pinchedView, signalSpliceRotation, spliceCandidate, upstreamEnd, wheelIntent } from './gestures.js';
import { LOG_DRAWER_CLOSED, netSummary } from './status-bar.js';
import { installKeyText } from './key-text.js';
import { alignmentPlan, componentLayoutItem, distributionPlan, ghostLayoutItem, labelLayoutItem, placementGuides } from './layout.js';
import { editor } from './editor-state.js';
import {
  canvasEl,
  cmdInput,
  statusZoomEl,
  clearCheckButtonEl,
  helpDialog,
  helpSearch,
  paneEl,
} from './elements.js';
import { installIcons } from './icons.js';
import { noteTip, tutorialTargetRects, syncTutorial, installOnboarding } from './onboarding.js';
import { ALIGN_SOURCE_HINT, alignOverlay, keptAlignSelection, alignMouseDown, installAlignPanel } from './align-tool.js';
import { renderHelpSearch, showHelp, installHelp } from './help.js';
import { closeRadialMenu, moveRadialMenu, releaseRadialMenu } from './radial-menu.js';
import { openCanvasRing, openWireEndRing } from './radial-rings.js';
import { logLine, hintLine, clearHint, applyLogDrawerEvent, openCommandLine, logCommand, announce, noteActionPrevented, renderStatus, installStatusBar } from './status-bar-ui.js';
import { resetCheckState, clearCheckReport, clearDiagnosticFocus, renderCheckSummary, runCheck, installDesignCheckUi } from './design-check-ui.js';
import { partialVertexPicks, selectAllNetIds } from '../core/selection.js';
import { onSheetRoomChange } from './floating-window.js';
import { paneSize, worldPerPixel, viewFromCenter, resizeView, syncViewToPane, minViewW, maxViewW, followCursor, cancelViewAnimation, finishViewAnimation, holdViewMoving, fitView, fitSelection, fitSelectionOrAll, zoomToPercent, refitIfFitted, applyCanvasViewport, clientToWorld, worldToClient, worldRect, rectContained, zoomToWorldRect, PAN_MARGIN, frameLike, paintMarginNow, paintedFrame, placeLayer, setPaintMargin, slideLayers } from './canvas-view.js';
import { adoptDrawing, patchChildren, patchDrawing } from './svg-patch.js';
import { syncAnalysisDock, setAnalysisPick, completeAnalysisPick, installAnalysisUi, toggleAnalysisDock } from './analysis-ui.js';
import { createEdgePan } from './edge-pan.js';
import { closeComponentContextMenu, openContextMenuAt, installContextMenu } from './context-menu.js';
import { RIGHT_HOLD_MS, installRightPress, noteRightPress } from './right-press.js';
import { installDoubleTaps, touchSurface } from './touch-surface.js';
import { installTouchBar, selectingMore, syncTouchBar, usingTouch } from './touch-bar.js';
import { fingerDown, onFingersChange } from './finger-watch.js';
import { compactLayout, installCompactLayout, onCompactLayoutChange } from './compact-layout.js';
import { FINGER_PIN_REACH } from './touch-input.js';
import { hideLoupe, showLoupe } from './loupe.js';
import { installTouchTips } from './touch-tips.js';
import { installMarkupBar } from './markup-bar.js';
import { flipInputSign, isJunction, signedInputs } from './signal-inputs.js';
import { installScreenKeyboard } from './screen-keyboard.js';
import { installWebApp } from './web-app.js';
import { boxState, restoreBoxState, openComponentChildLabelEditor, inlineEditLabel } from './label-editor.js';
import { canUndoSketch, sketchCancel, installSketchUi, runSketchLine, setSketchVisible, sketchDown, sketchMove, sketchRevision, sketchShown, sketchUp, undoSketch } from './sketch-ui.js';
import { activeBeatIndex, activeBeatView, rememberBeatObjects, introduceNewBeatObjects, stepBeat, toggleBeatStrip, closeBeatStrip, addBeatHere, deleteBeats, selectedBeatIndices, toggleSelectionInBeat, flipSelectedSwitches, renderBeatStrip, openPresenter, toggleTimingDialog, onPresenterKey, installBeatsUi, syncTimingEditor } from './beats-ui.js';
import { formatModifiedTime, revisionTime } from './modified-time.js';
import { adoptMeasuredBaseline, documentIsClean, persistDraft, flushDraft, restoreDraft, restoreStartup, saveCircuit, openDocumentDialog, openDocumentPath, renderSaveState, syncActiveCircuit, startSessionHeartbeat, installDocumentSession } from './document-session.js';
import { copyAsImage, exportCircuit, installExportUi } from './export-ui.js';
import { queueCommitFeedback, flushPendingCommitFeedback, mountCommitFeedback } from './commit-flash.js';
import { renderComponents, renderNets, renderDetail, syncPanelSelection, toggleSidePanel, installSidePanel, installMarkupShortcuts } from './side-panel.js';
import { installFindReplace, openFind, openReplace, renderTextMatches } from './find-replace-ui.js';
import { installTagsField, renderTagsField } from './tags-ui.js';
import { installCommandLine } from './command-line-ui.js';
import { atlasOpen, installAtlas, onAtlasKey, openAtlas } from './atlas.js';
import { revealStartup } from './startup.js';
import { toggleSelectedLabelFont, updateStyleControls, installStyleControls } from './style-controls.js';
import { onInsertKey, rememberInsertType, updateInsertMenu, closeQuickAdd, openShapeSwapPicker, openSwapPicker } from './insert-menu.js';
import { editValues } from './value-edit.js';
import { beginPorts, installPortTool } from './port-tool.js';
import { noteSelectionForTips, openArrangePicker } from './arrange-ui.js';
import { toggleRouteMode, toggleTheme, setGrid, setCrosshair, setGuides, syncModeToolbarOverflow, installToolbarUi, closeRailFlyouts, closeToolbarMenu, closeToolbarMenus } from './toolbar-ui.js';
import { installNetBeams, mountNetBeams, syncNetBeams } from './net-beams.js';
import { installPowerOn } from './power-on.js';
import { installPictureTheme } from './picture-theme.js';
import { axisPlacement, cycleSymmetryAxis, mirrorRecordedEdit, mountSymmetryAxis, renderWaitsForMirror, syncSymmetryAxis } from './symmetry-axis.js';
import { acceptArrangeSuggestion, dismissArrangeSuggestion, installArrangeSuggestions, mountArrangeSuggestion, noteDrawingEdit, noteDrawingReplaced, syncArrangeSuggestion } from './arrange-suggest.js';
import { shortNetsAtPlacedSolder, askNameForNewNetNameConflict } from './net-names.js';
import { installRenumberUi } from './renumber-ui.js';
import { installAiDialog, tryAnswer } from './ai-dialog.js';
import { installDataPlotUi, openPlotSettings } from './data-plot-ui.js';
import { openPictureOptions } from './picture-options.js';
import { plotLegendStack, stackPlotLegend, takesFileTraces } from '../core/data-plot.js';
import { labelsCorner, stackLabels } from '../core/label-column.js';
import { hasPanes } from '../core/plot-panes.js';
import { installArrangeFigures } from './figure-annotate.js';
import { installCalculator, toggleCalculator } from './calculator-window.js';
import { installNotes, notesDocumentShown, renderNotesWindow, toggleNotes } from './notes-window.js';
import { historyDocumentShown, installHistory, renderHistoryWindow, toggleHistory } from './history-window.js';
import { installAccent } from './accent.js';
import { installSizing, renderSizingWindow, showSizing, sizingDocumentShown, toggleSizing } from './sizing-window.js';
import { partsTableRowAt } from '../core/parts-table.js';
import { togglePlots } from './plots-window.js';
import { renderedLabelTextBounds } from './label-measure.js';
import { syncChromeQuiet } from './chrome-quiet.js';
import { captureNetGeometry, captureRunNetGeometry, cloneWireStyles, translateNetGeometry } from './net-geometry.js';
import { copyHoveredReference, fitHoveredReference, installReferenceWindows, toggleReferenceWindows } from './reference-window.js';
import { enterLinkedDesign, leaveLinkedDesign, linkBubbleAt, linkBubbleFrame, moveLinkBubble, mountLinkBubbles, syncLinkBubbles, toggleAllLinkBubbles, toggleLinkBubbles } from './hierarchy.js';
import { askAnnotationText, askNetLabelNames, moveLabelSafely, placeAnnotationAt, placeEquationAt, placeTableAt, draftPointAt, commitLineAnnotation, commitArrowAnnotation, placeShapeAnnotation, highlightNetAt, removeAllNetHighlights, placeNetLabelAt, beginNetLabelPaste, clearNetLabelPaste, netLabelPastePreview, joinSelectedLines } from './annotation-tools.js';
import { refreshCopyGhostBase, copySelection, startCopyGhost, moveCopyGhost, dropCopyGhostMirror, commitCopyGhost, publishObjectClipboard, armObjectPaste, pasteClipboard, installCopyPaste } from './copy-paste.js';
import { endCanvasHover, hoverMoves, netMarkerRefs, updateCanvasHover } from './hover-preview.js';
import { syncSnapPulse, annotationReach, cutAlong, withGestureOverlay } from './gesture-overlay.js';
import { setHidden } from './dom.js';

// Accessors for the state the split-out modules share (see editor-state.js).
Object.defineProperties(editor, {
  activeBeatId: { get: () => activeBeatId, set: (value) => { activeBeatId = value; } },
  activePlacementGuides: { get: () => activePlacementGuides, set: (value) => { activePlacementGuides = value; } },
  activeSymmetryCells: { get: () => activeSymmetryCells, set: (value) => { activeSymmetryCells = value; } },
  activeSyncSuspended: { get: () => activeSyncSuspended, set: (value) => { activeSyncSuspended = value; } },
  alignTool: { get: () => alignTool, set: (value) => { alignTool = value; } },
  altHeld: { get: () => altHeld, set: (value) => { altHeld = value; } },
  analysisPick: { get: () => analysisPick, set: (value) => { analysisPick = value; } },
  annotationPoints: { get: () => annotationPoints, set: (value) => { annotationPoints = value; } },
  annotationStart: { get: () => annotationStart, set: (value) => { annotationStart = value; } },
  beatAnchorId: { get: () => beatAnchorId, set: (value) => { beatAnchorId = value; } },
  beatKnown: { get: () => beatKnown, set: (value) => { beatKnown = value; } },
  beatStripActive: { get: () => beatStripActive, set: (value) => { beatStripActive = value; } },
  beatStripKey: { get: () => beatStripKey, set: (value) => { beatStripKey = value; } },
  beatStripOpen: { get: () => beatStripOpen, set: (value) => { beatStripOpen = value; } },
  beatViewCache: { get: () => beatViewCache, set: (value) => { beatViewCache = value; } },
  beatViewsCache: { get: () => beatViewsCache, set: (value) => { beatViewsCache = value; } },
  canvasSvgEl: { get: () => canvasSvgEl, set: (value) => { canvasSvgEl = value; } },
  circuit: { get: () => circuit, set: (value) => { circuit = value; } },
  clipboard: { get: () => clipboard, set: (value) => { clipboard = value; } },
  clipboardNotice: { get: () => clipboardNotice, set: (value) => { clipboardNotice = value; } },
  committedCanvasKey: { get: () => committedCanvasKey, set: (value) => { committedCanvasKey = value; } },
  componentRangeAnchor: { get: () => componentRangeAnchor, set: (value) => { componentRangeAnchor = value; } },
  contextMenuDismiss: { get: () => contextMenuDismiss, set: (value) => { contextMenuDismiss = value; } },
  copyMode: { get: () => copyMode, set: (value) => { copyMode = value; } },
  copyPending: { get: () => copyPending, set: (value) => { copyPending = value; } },
  crosshairVisible: { get: () => crosshairVisible, set: (value) => { crosshairVisible = value; } },
  currentCircuitName: { get: () => currentCircuitName, set: (value) => { currentCircuitName = value; } },
  currentDocumentDir: { get: () => currentDocumentDir, set: (value) => { currentDocumentDir = value; } },
  currentDocumentPath: { get: () => currentDocumentPath, set: (value) => { currentDocumentPath = value; } },
  cursor: { get: () => cursor, set: (value) => { cursor = value; } },
  deleteInFlight: { get: () => deleteInFlight, set: (value) => { deleteInFlight = value; } },
  deleteMode: { get: () => deleteMode, set: (value) => { deleteMode = value; } },
  diagnosticSelection: { get: () => diagnosticSelection, set: (value) => { diagnosticSelection = value; } },
  draftReady: { get: () => draftReady, set: (value) => { draftReady = value; } },
  draftRestored: { get: () => draftRestored, set: (value) => { draftRestored = value; } },
  draftTimer: { get: () => draftTimer, set: (value) => { draftTimer = value; } },
  drag: { get: () => drag, set: (value) => { drag = value; } },
  equationEmphasis: { get: () => equationEmphasis, set: (value) => { equationEmphasis = value; } },
  future: { get: () => future, set: (value) => { future = value; } },
  guidesVisible: { get: () => guidesVisible, set: (value) => { guidesVisible = value; } },
  history: { get: () => history, set: (value) => { history = value; } },
  hoverAnnotationId: { get: () => hoverAnnotationId, set: (value) => { hoverAnnotationId = value; } },
  selectedVertices: { get: () => selectedVertices, set: (value) => { selectedVertices = value; } },
  hoverFromPanel: { get: () => hoverFromPanel, set: (value) => { hoverFromPanel = value; } },
  hoverPinsRef: { get: () => hoverPinsRef, set: (value) => { hoverPinsRef = value; } },
  hoverTarget: { get: () => hoverTarget, set: (value) => { hoverTarget = value; } },
  inlineInput: { get: () => inlineInput, set: (value) => { inlineInput = value; } },
  insertQuery: { get: () => insertQuery, set: (value) => { insertQuery = value; } },
  labelMode: { get: () => labelMode, set: (value) => { labelMode = value; } },
  boxShape: { get: () => boxShape },
  lastCheckReport: { get: () => lastCheckReport, set: (value) => { lastCheckReport = value; } },
  lastCircuitTag: { get: () => lastCircuitTag, set: (value) => { lastCircuitTag = value; } },
  lastComponentClick: { get: () => lastComponentClick, set: (value) => { lastComponentClick = value; } },
  lastLabelClick: { get: () => lastLabelClick, set: (value) => { lastLabelClick = value; } },
  lastLineClick: { get: () => lastLineClick, set: (value) => { lastLineClick = value; } },
  lastNetClick: { get: () => lastNetClick, set: (value) => { lastNetClick = value; } },
  lastSavedSnapshot: { get: () => lastSavedSnapshot, set: (value) => { lastSavedSnapshot = value; } },
  lastSeenRevision: { get: () => lastSeenRevision, set: (value) => { lastSeenRevision = value; } },
  latestSmallSignalModel: { get: () => latestSmallSignalModel, set: (value) => { latestSmallSignalModel = value; } },
  layoutPreviewRects: { get: () => layoutPreviewRects, set: (value) => { layoutPreviewRects = value; } },
  logDrawerState: { get: () => logDrawerState, set: (value) => { logDrawerState = value; } },
  mode: { get: () => mode, set: (value) => { mode = value; } },
  modelRevision: { get: () => modelRevision, set: (value) => { modelRevision = value; } },
  moveMode: { get: () => moveMode, set: (value) => { moveMode = value; } },
  movePending: { get: () => movePending, set: (value) => { movePending = value; } },
  multi: { get: () => multi, set: (value) => { multi = value; } },
  netRangeAnchor: { get: () => netRangeAnchor, set: (value) => { netRangeAnchor = value; } },
  unroutedPins: { get: () => unrouted, set: (value) => { unrouted = value; } },
  netWarnings: { get: () => netWarnings, set: (value) => { netWarnings = value; } },
  pageGuide: { get: () => pageGuide, set: (value) => { pageGuide = value; } },
  panelStateKey: { get: () => panelStateKey, set: (value) => { panelStateKey = value; } },
  pendingFeedbackSnapshot: { get: () => pendingFeedbackSnapshot, set: (value) => { pendingFeedbackSnapshot = value; } },
  pendingNetNameChoice: { get: () => pendingNetNameChoice, set: (value) => { pendingNetNameChoice = value; } },
  pendingPlace: { get: () => pendingPlace, set: (value) => { pendingPlace = value; } },
  presenter: { get: () => presenter, set: (value) => { presenter = value; } },
  previewRevision: { get: () => previewRevision, set: (value) => { previewRevision = value; } },
  previewTransaction: { get: () => previewTransaction, set: (value) => { previewTransaction = value; } },
  quickAdd: { get: () => quickAdd, set: (value) => { quickAdd = value; } },
  remoteConflictLogged: { get: () => remoteConflictLogged, set: (value) => { remoteConflictLogged = value; } },
  restoredDraftPath: { get: () => restoredDraftPath, set: (value) => { restoredDraftPath = value; } },
  routeChoiceExposed: { get: () => routeChoiceExposed, set: (value) => { routeChoiceExposed = value; } },
  routeMode: { get: () => routeMode, set: (value) => { routeMode = value; } },
  saveInFlight: { get: () => saveInFlight, set: (value) => { saveInFlight = value; } },
  scrollScheme: { get: () => scrollScheme, set: (value) => { scrollScheme = value; } },
  selLabels: { get: () => selLabels, set: (value) => { selLabels = value; } },
  selected: { get: () => selected, set: (value) => { selected = value; } },
  selectedBeatIds: { get: () => selectedBeatIds, set: (value) => { selectedBeatIds = value; } },
  selectedNets: { get: () => selectedNets, set: (value) => { selectedNets = value; } },
  selectedWire: { get: () => selectedWire, set: (value) => { selectedWire = value; } },
  selectedWires: { get: () => selectedWires, set: (value) => { selectedWires = value; } },
  showGrid: { get: () => showGrid, set: (value) => { showGrid = value; } },
  snapLayerEl: { get: () => snapLayerEl, set: (value) => { snapLayerEl = value; } },
  snapPulseKey: { get: () => snapPulseKey, set: (value) => { snapPulseKey = value; } },
  suppressNetNameChoice: { get: () => suppressNetNameChoice, set: (value) => { suppressNetNameChoice = value; } },
  symmetry: { get: () => symmetry, set: (value) => { symmetry = value; } },
  syncGeneration: { get: () => syncGeneration, set: (value) => { syncGeneration = value; } },
  syncInFlight: { get: () => syncInFlight, set: (value) => { syncInFlight = value; } },
  terminalSnap: { get: () => terminalSnap, set: (value) => { terminalSnap = value; } },
  toolbarFitKey: { get: () => toolbarFitKey, set: (value) => { toolbarFitKey = value; } },
  tutorial: { get: () => tutorial, set: (value) => { tutorial = value; } },
  view: { get: () => view, set: (value) => { view = value; } },
  viewPane: { get: () => viewPane, set: (value) => { viewPane = value; } },
  wire: { get: () => wire, set: (value) => { wire = value; } },
  workspaceState: { get: () => workspaceState, set: (value) => { workspaceState = value; } },
  zoom: { get: () => zoom, set: (value) => { zoom = value; } },
});

// ----- boot failure surface --------------------------------------
// If the module fails to load/parse/import, show the problem instead of a dead page.

const banner = () => document.getElementById('boot-banner');

window.addEventListener('error', (ev) => {
  const b = banner();
  if (b) {
    b.textContent = `The app cannot start: ${ev.message || 'unknown error'}. Use the browser-only release, or start the local server.`;
    b.classList.add('error');
  }
});

// ----- element references -----------------------------------------

let clipboardNotice = '';
installExportUi();
/**
 * Equation to schematic highlighting. Hovering a term lights the devices it
 * came from; clicking locks that highlight, and clicking the locked term again
 * widens the selection to the enclosing sub-expression, so a term buried inside
 * a fraction can still be grabbed whole.
 */
let equationEmphasis = [];

let latestSmallSignalModel = null;

let analysisPick = null;
// Windows that show something of the design (window-state.js) follow it:
// each is told after another document (or another version of it) is shown.
// A load counts (applyJson with `document: true`); undo, redo, and the
// working copies a drag makes do not.
const documentShownHandlers = [];
// What runs before a settings change counts (onSettingsChange).
const settingsJoins = [];
let documentGeneration = 0;
let shownGeneration = -1;

installAnalysisUi();
installSignalFlowUi();
installSwitchedCapUi();
installLogicUi();
installLogicSynthesisUi();

installIcons();
// The first-drawing tutorial when it runs: { startedAt, skipped, cheered, finishedAt }.
let tutorial = null;
installOnboarding();
// ----- editor state ----------------------------------------------

installDocumentSession();
let circuit = new Circuit();
let mode = 'normal'; // 'normal' | 'insert'
let labelMode = null; // null | 'net' | 'annotation' | 'equation' | 'table' | 'arrow' | 'box' | 'line'
// The box tool's shape: null (a box) or 'circle'.
let boxShape = null;
let annotationStart = null;
let annotationPoints = [];
let moveMode = null; // null | 'connected' | 'detached' (armed one-shot move)
let copyMode = false; // armed one-shot copy placement
let deleteMode = false; // persistent one-shot delete tool
let alignTool = null; // Align to: { source, hover } when the tool is active
let movePending = false;
let copyPending = false;
let routeMode = 'orthogonal'; // 'orthogonal' | 'diagonal'; applies when w starts
let routeChoiceExposed = false;
let lastCheckReport = null;
let diagnosticSelection = { components: new Set(), nets: new Set(), labels: new Set() };

installDesignCheckUi();
// Symmetric placement. When Alt is held with a component ghost armed, its
// origin becomes a mirror axis and a second, mirrored ghost follows on the
// far side of it, so a differential pair or any other mirrored structure is
// placed in one gesture. Releasing Alt drops the twin; nothing about the
// primary ghost changes when it is held.
let symmetry = null; // { pin:{x,y}, operation:'mirrorX'|'mirrorY'|null, settled }
// An axis a pair was actually placed about is an axis of the drawing, so it
// outlives the Alt press and is resumed by the next one. Dropping the ghost
// forgets it. Without this, stepping off Ctrl for one transform -- the only
// way to reach the vertical mirror when Alt is the hold key -- can lose
// the axis the structure is being built about.
let symmetryMemory = null; // { pin, operation } when the same ghost is armed
let pendingPlace = null; // insert-mode ghost: { kind:'component', type, rotation, mirrorX, mirrorY } | { kind:'label' }
let selected = null; // primary refdes
let multi = new Set(); // all selected component refdes (always includes selected)
let selLabel = null; // primary id of the selected label object (exclusive with component selection)
let selLabels = new Set(); // all selected label ids (always includes selLabel if any)
// Picked vertices of the one selected line or arrow: { labelId, indices }.
let selectedVertices = null;
let selectedNets = new Set(); // ids of highlighted nets
let componentRangeAnchor = null; // last component row used as a range anchor
let netRangeAnchor = null; // last net row used as a range anchor
let selectedNetSolders = new Set(); // solder components selected through net selection
let selectedWire = null; // primary {netId, branch, segment} of the selected wire segment(s)
let selectedWires = new Set(); // each selected wire segment, as "netId:branch:segment" keys (always includes selectedWire)
let layoutPreviewRects = [];
// The guides the last canvas paint drew, so the status line can name in words
// what the dimension lines measure. Set by renderCanvas, read by renderStatus.
let activePlacementGuides = [];
// How far the mirrored pair the last paint dimensioned stands from its axis,
// in grid cells. Set by renderCanvas beside the guides, read by renderStatus.
let activeSymmetryCells = null;
let cursor = { x: 0, y: 0 };
let cursorInCanvas = false;
// Whether the cursor has been put anywhere yet (by the pointer or a key): till
// then its ring can stand at the origin, where nothing put it.
let cursorPlaced = false;
// The grid, guides, and crosshair are kept between visits, as the other
// Settings are (toolbar-ui.js setGrid and the rest write them).
function storedViewToggle(name, fallback) {
  try {
    const saved = localStorage.getItem(`mosfeteer.${name}`);
    return saved === null ? fallback : saved === '1';
  } catch { return fallback; }
}
// Off by default: the placement guides now say where an object lines up, and
// a full-window crosshair on top of them is more ink than help. `C` brings it
// back for anyone who reads position off the rulers.
let crosshairVisible = storedViewToggle('crosshair', false);
// Spacing and alignment guides. On by default; `G` and #btn-guides turn them
// off for a drawing being laid out by hand, without touching the symmetry
// axis, which is armed deliberately rather than offered.
let guidesVisible = storedViewToggle('guides', true);
// The page guide (a preset or the custom one) or null; see core/page-guide.js.
let pageGuide = (() => {
  try {
    const preset = localStorage.getItem('mosfeteer.pageGuide');
    return normalizePageGuide(preset === 'custom' ? { ...JSON.parse(localStorage.getItem('mosfeteer.pageGuideCustom') || 'null'), preset } : preset);
  } catch { return null; }
})();
let insertQuery = ''; // insert-mode fuzzy-search string
let wire = null; // { source: {refdes, term} | null, points: [{x,y}] } — a wire being drawn in segments
let wirePreview = null;
let wirePreviewStale = false;
let terminalSnap = false; // Alt-held wiring cursor: snap to the nearest terminal
let spaceHeld = false; // Space turns a left drag into a pan
let stackedClick = null; // { candidates, pressKey } for the press in progress: a still click cycles
let spaceTap = false; // Space went down and nothing used it yet: its release stubs the selection
// 'mouse': the wheel zooms. 'trackpad': two-finger scroll pans, pinch zooms.
// A per-machine preference, so it lives in browser storage, not the document.
let scrollScheme = (() => {
  try { return localStorage.getItem('mosfeteer.scrollScheme') === 'trackpad' ? 'trackpad' : 'mouse'; } catch { return 'mouse'; }
})();
let altHeld = false;
let pendingKey = null; // { key, at } for dd chord
setDrawingPreferences({ wireHops: storedViewToggle('wireHops', false) });
let showGrid = storedViewToggle('grid', true); // '#' toggles the placement grid
let history = []; // undo stack (JSON blobs)
let future = []; // redo stack
let zoom = 0.7; // px per world unit (a 40-unit cell renders as 28px)
let view = { x: -640, y: -480, w: 1280, h: 960 }; // fixed world window (infinite canvas)
let currentCircuitName = '';
// Documents are files. A new, never-saved document has no path; saving it
// by name puts it in the workspace folder.
let currentDocumentPath = null;
let currentDocumentDir = null;
let workspaceState = null; // { workspace, documents, recent } from the server
let lastSavedSnapshot = '';
let draftReady = false;
let draftRestored = false;
let deleteInFlight = false;
let restoredDraftPath = null;
let remoteConflictLogged = false;
let lastSeenRevision = null;
let lastCircuitTag = null;
let syncInFlight = null;
let syncGeneration = 0;
// An explicitly created/dropped unsaved document is a user-owned editing
// session. Do not let the server's CLI active-document mirror replace it;
// resume active syncing after it is saved or another document is opened.
let activeSyncSuspended = false;
let saveInFlight = false;
let draftTimer = null;
let renderFrame = null;
let panelStateKey = '';
let panelSelectionKey = '';
let modelRevision = 0;
// Drag previews run against a disposable document clone. Keeping the
// committed instance here means a canceled/no-op gesture never persists a
// half-edited model or pollutes undo history.
let previewTransaction = null; // { baseCircuit, startSnapshot }
let previewRevision = 0;
let sortedCompsCache = null;
let visibleNetsCache = null;
let labelCache = null;
let wireHitIndex = null;
let wireHitIndexRevision = -1;
let committedCanvasKey = '';
let committedViewKey = '';
let canvasSvgEl = null;
let mountedDocumentPath; // the design the mounted drawing is of
let overlayEl = null;
let labelMetricsRenderPending = false;
// Cross-net collinear wire overlaps (B4): highlighted spans + status warning.
let unrouted = []; // the pins with no wire to their net (unrouted-pins.js)
let unroutedSettled = []; // the same, without the preview of a drag
let netWarnings = []; // [{ key, otherKey, x0, y0, x1, y1 }]
let wiresDirty = true; // set when wire geometry can have changed; recomputes netWarnings
// Beats (see core/beats.js and the beats section below). The beat on screen
// is editor state, never saved: the document holds only the beats.
let activeBeatId = null;
let beatStripOpen = false; // closed at start; Shift+B, More → Beats, or picking a beat opens it
let beatViewCache = null; // { circuit, key, view }
let beatViewsCache = null; // each beat, for the strip's visibility dots
let beatKnown = { circuit: null, objects: new WeakSet(), ids: new Set() };
let beatStripKey = '';
// Beats picked in the strip (ids), for Delete; the anchor for Shift-ranges.
// Delete acts on them when the strip was the last thing clicked.
let selectedBeatIds = new Set();
let beatAnchorId = null;
let beatStripActive = false;
let presenter = null; // { index, blank, fullscreen }

/**
 * Derive the one interaction state used by the toolbar, canvas, and status
 * line. Keeping this small and pure also makes the keyboard vocabulary usable
 * by alternate (Virtuoso-style) control surfaces without duplicating mode
 * precedence rules.
 */
function deriveInteractionState({ mode = 'normal', labelMode = null, wire = null, moveMode = null, copyMode = false, deleteMode = false, alignMode = false } = {}) {
  if (wire) return {
    key: 'wire',
    canvasClass: 'wire-mode',
    toolbar: 'wire',
    label: 'WIRE',
  };
  if (labelMode === 'net') return { key: 'net-label', canvasClass: 'mode-net-label', toolbar: 'net-label', label: 'NET LABEL' };
  if (labelMode === 'highlight') return { key: 'highlight', canvasClass: 'mode-highlight', toolbar: 'highlight', label: 'HIGHLIGHT' };
  if (labelMode === 'sketch') return { key: 'sketch', canvasClass: 'mode-sketch', toolbar: 'sketch', label: 'SKETCH' };
  if (labelMode === 'annotation') return { key: 'annotation', canvasClass: 'mode-annotation', toolbar: 'annotation', label: 'ANNOTATION' };
  if (labelMode === 'equation') return { key: 'equation', canvasClass: 'mode-annotation', toolbar: 'annotation', label: 'EQUATION' };
  if (labelMode === 'table') return { key: 'table', canvasClass: 'mode-annotation', toolbar: 'table', label: 'TABLE' };
  if (labelMode === 'line') return { key: 'line', canvasClass: 'mode-annotation', toolbar: 'line', label: 'LINE' };
  if (labelMode === 'arrow') return { key: 'arrow', canvasClass: 'mode-annotation', toolbar: 'arrow', label: 'ARROW' };
  if (labelMode === 'box') return boxShape === 'circle' ? { key: 'circle', canvasClass: 'mode-annotation', toolbar: 'circle', label: 'CIRCLE' } : { key: 'box', canvasClass: 'mode-annotation', toolbar: 'box', label: 'BOX' };
  if (mode === 'insert') return { key: 'place', canvasClass: 'mode-place', toolbar: 'place', label: 'INSERT' };
  if (copyMode) return { key: 'copy', canvasClass: 'mode-copy', toolbar: 'copy', label: 'COPY' };
  if (deleteMode) return { key: 'delete', canvasClass: 'mode-delete', toolbar: 'delete', label: 'DELETE' };
  if (alignMode) return { key: 'align', canvasClass: 'mode-align', toolbar: 'align', label: 'ALIGN' };
  if (moveMode === 'detached') return { key: 'detached-move', canvasClass: 'mode-detached-move', toolbar: 'move-detached', label: 'DETACHED MOVE' };
  if (moveMode === 'connected') return { key: 'move', canvasClass: 'mode-move', toolbar: 'move', label: 'MOVE' };
  return { key: 'normal', canvasClass: 'mode-normal', toolbar: 'normal', label: 'NORMAL' };
}

// The pane size the current view was laid out for. When the pane changes
// (window resize, side panel drag, analysis dock) the view keeps its scale and
// its top-left corner, so the drawing neither jumps nor rescales.
let viewPane = null;
// ----- status bar and log drawer ------------------------------------
// The log is an overlay drawer; the status bar's message chip always shows
// the latest line. Guidance that merely repeats the live status hint goes
// through hintLine() and never enters the log.

let logDrawerState = LOG_DRAWER_CLOSED;
installStatusBar();
installKeyText();

// ----- history --------------------------------------------------------

// Revisions that changed only a setting kept in the document (the analysis's
// slider values), not the drawing: what was derived before them still holds.
const settingsRevisions = new Set();
// The last model revision that changed more than the settings (render).
let drawingRevision = 0;

/** Call `join()` before a settings change counts: a window then puts the
 *  settings that it held aside into the design (signal-flow-ui.js). */
export function onSettingsChange(join) {
  settingsJoins.push(join);
}

/** A setting saved with the document changed (a coefficient, a Bode ratio):
 *  the document is edited -- saved, and marked unsaved until then -- but
 *  nothing derived from the drawing goes stale. The undo entry is the
 *  gesture's, not the tick's (beginSettingsEdit / endSettingsEdit). */
export function markSettingsChanged() {
  for (const join of settingsJoins) join();
  markModelChanged(false);
  if (settingsRevisions.size > 5000) settingsRevisions.clear();
  settingsRevisions.add(modelRevision);
}

// ----- settings edits: one undo step per gesture ------------------------------
// A slider dragged, a field typed, a button like Apply: the analysis window
// brackets each (analysis-ui.js) so the whole adjustment is one undo step,
// however many ticks it made. Only a change to the settings alone is
// recorded here; drawing edits make their own entries.

let settingsBefore = null;

/** The parts of the document that are settings: a settings edit changes
 *  nothing else. */
const SETTINGS_KEYS = new Set(['analysisValues', 'windows', 'sketch', 'notes', 'pictures']);

/** Whether two documents (their JSON data) differ in their settings alone.
 *  The settings are compared first. The comparison stops at the first
 *  part of the drawing that differs. */
function settingsOnly(a, b) {
  const same = (key) => JSON.stringify(a[key]) === JSON.stringify(b[key]);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  if (keys.filter((key) => SETTINGS_KEYS.has(key)).every(same)) return false;
  return keys.every((key) => SETTINGS_KEYS.has(key) || same(key));
}

/** Whether the documents (as text) differ in their settings alone, and undo
 *  can take the difference back: it keeps the windows and the sketch as they are. */
function settingsStep(after, before) {
  if (after === before) return false;
  const [a, b] = [JSON.parse(after), JSON.parse(before)];
  return settingsOnly(a, b) && [...SETTINGS_KEYS].some((key) => key !== 'windows' && key !== 'sketch' && JSON.stringify(a[key]) !== JSON.stringify(b[key]));
}

/** A settings adjustment can start: remember the document as it is. */
export function beginSettingsEdit() {
  if (!settingsBefore) settingsBefore = snapshot();
}

/** The adjustment is done: one undo entry if it changed the settings alone. */
export function endSettingsEdit() {
  const before = settingsBefore;
  settingsBefore = null;
  if (!before) return;
  const after = snapshot();
  if (!settingsStep(after, before)) return;
  rememberHistory(before);
  future.length = 0;
  syncUndoButtons();
}

/** Whether `revision` still describes the drawing: no edit after it but
 *  settings changes. */
export function revisionCurrent(revision) {
  if (revision === null || revision === undefined) return false;
  for (let r = revision + 1; r <= modelRevision; r++) if (!settingsRevisions.has(r)) return false;
  return true;
}

export function markModelChanged(wires = true) {
  if (previewTransaction) {
    previewRevision += 1;
    circuit.invalidateRoutingCache();
    if (wires) wiresDirty = true;
    return;
  }
  modelRevision += 1;
  circuit.invalidateRoutingCache();
  if (wires) wiresDirty = true;
  introduceNewBeatObjects();
  persistDraft();
}

export function commit(fn) {
  const before = snapshot();
  let result;
  try {
    result = fn();
  } catch (error) {
    // Model edits such as an unsafe reroute roll themselves back before
    // returning here.  Do not turn that rejected action into an undo entry.
    noteActionPrevented(error);
    return false;
  }
  if (snapshot() === before) return result;
  recordHistoryEntry(before, 'defer');
  markModelChanged();
  noteNewUnrouted();
  return result;
}

/** The document's data as undo keeps it, without the save history: undo
 *  never restores the history (applyJson keeps the open one), and the
 *  history can be most of a design's text. Saves write circuit.toJSON(). */
function undoData() {
  const { history, ...data } = circuit.toJSON();
  return data;
}

/** The open document read from `data`, a snapshot of it: undo's data has no
 *  save history, windows' state, or sketch, so they come from the circuit that
 *  this one replaces. So do the measured text sizes. The drawing is exactly
 *  the one of the snapshot: the tidying of a load is not a part of an undo. */
export function reloadedCircuit(data) {
  const next = loadDocument(typeof data === 'string' ? JSON.parse(data) : data, { settled: true });
  next.windows = circuit.windows;
  next.sketch = circuit.sketch;
  next.history = circuit.history;
  next.adoptTextMetrics(circuit);
  return next;
}

/** The document's text as undo keeps it (undoData). */
export function snapshot() {
  return JSON.stringify(undoData());
}

function beginPreviewTransaction(startSnapshot = snapshot()) {
  if (previewTransaction) return false;
  previewTransaction = {
    baseCircuit: circuit,
    startSnapshot,
  };
  circuit = reloadedCircuit(startSnapshot);
  previewRevision += 1;
  circuit.invalidateRoutingCache();
  return true;
}

function commitPreviewTransaction() {
  if (!previewTransaction) return false;
  previewTransaction = null;
  modelRevision += 1;
  previewRevision += 1;
  circuit.invalidateRoutingCache();
  wiresDirty = true;
  introduceNewBeatObjects();
  noteNewUnrouted();
  persistDraft();
  return true;
}

export function cancelPreviewTransaction() {
  if (!previewTransaction) return false;
  const tx = previewTransaction;
  circuit = tx.baseCircuit;
  // Preview diagnostics are computed against the clone. Recompute them for
  // the restored document even when the committed document was previously
  // clean, otherwise a canceled drag can leave stale overlap warnings.
  wiresDirty = true;
  previewTransaction = null;
  previewRevision += 1;
  return true;
}

const HISTORY_LIMIT = 200;

/** Each entry is a whole document, so no edit can add one past the limit. */
function rememberHistory(state) {
  history.push(state);
  if (history.length > HISTORY_LIMIT) history.shift();
}

// A pending "which net name survives" question (see askNetNameChoice).
let pendingNetNameChoice = null;
/** Set when scripted commands run, so an agent or CLI edit never waits on a
 * menu; their merges keep the model's name and report the conflict in Check. */
let suppressNetNameChoice = false;

/**
 * Record an undoable edit. `feedback` says when the committed result can be
 * compared with `startSnapshot`: 'now' for callers that record after mutating,
 * 'defer' for callers that record before the mutation or gesture finishes, and
 * 'none' for direct-manipulation wire drags, which get no flash.
 */
export function recordHistoryEntry(startSnapshot, feedback = 'now') {
  if (!startSnapshot) return;
  // A drawing edit ends any settings adjustment open beside it: notes typed
  // just before the edit are an undo step of their own.
  if (settingsBefore && settingsStep(startSnapshot, settingsBefore)) rememberHistory(settingsBefore);
  settingsBefore = null;
  rememberHistory(startSnapshot);
  future.length = 0;
  queueCommitFeedback(startSnapshot, feedback);
  askNameForNewNetNameConflict(startSnapshot);
  noteDrawingEdit();
  mirrorRecordedEdit(startSnapshot);
}

// ----- commit feedback ----------------------------------------------------
// A brief green "landed" flash over whatever an undoable edit added or
// changed (see commit-feedback.js). It lives in its own SVG layer so overlay
// redraws do not restart it; a canvas rebuild remounts it mid-animation.

let pendingFeedbackSnapshot = null;
// ----- a pan slides what is painted ------------------------------------------------
// When the view pans, the drawing is painted a margin beyond the pane
// (canvas-view.js PAN_MARGIN) and only slid as the pointer moves: no part of
// it painted again until the view nears the margin's edge, or zooms. Then it
// is painted round the view again, and the pan's end paints it as usual.

/** The view the drawing was last painted round, when a pan slides it. */
let paintedPan = null;

function beginPaintedPan() {
  holdViewMoving(true);
  paintedPan = { ...view };
  setPaintMargin(PAN_MARGIN);
  render();
}

/** The drawing painted round the view now: nothing slid. */
function settlePaintedPan() {
  paintedPan = { ...view };
  slideLayers(null);
}

/** Pan so the world point pressed is under client point (x, y): mapped
 *  against the press's view (startView), so the pan equals the pointer's
 *  movement, with no feedback from earlier moves. */
function panTo(pan, x, y) {
  const p = clientToWorld(x, y, pan.startView);
  view.x = pan.startView.x - (p.x - pan.startWorld.x);
  view.y = pan.startView.y - (p.y - pan.startWorld.y);
  slidePaintedPan();
}

function slidePaintedPan() {
  if (!paintedPan || !canvasSvgEl) {
    scheduleInteractionRender();
    return;
  }
  const reach = PAN_MARGIN * 0.8;
  const zoomed = view.w !== paintedPan.w || view.h !== paintedPan.h;
  if (zoomed || Math.abs(view.x - paintedPan.x) > reach * view.w || Math.abs(view.y - paintedPan.y) > reach * view.h) {
    scheduleInteractionRender();
    return;
  }
  const k = (paneSize()?.w || canvasEl.clientWidth) / view.w;
  slideLayers({ dx: (paintedPan.x - view.x) * k, dy: (paintedPan.y - view.y) * k });
}

function endPaintedPan() {
  holdViewMoving(false);
  paintedPan = null;
  setPaintMargin(0);
  slideLayers(null);
}

export function scheduleInteractionRender() {
  // Routing the draft is the costly part of a wire-mode repaint; do it one time
  // per painted frame rather than one time per input event.
  wirePreviewStale = true;
  if (renderFrame !== null) return;
  renderFrame = requestAnimationFrame(() => { renderFrame = null; render(); });
}

/** Copied selection. `nets` are complete electrical nets; `fragments` are
 * terminal-less geometric islands extracted from selected segments. A net label
 * selected on its own is stored in `labels` as a floating annotation. */
let clipboard = null;
installCopyPaste();
// ----- toolbar fitting -------------------------------------------------------------

let toolbarFitKey = '';

/** Replace the circuit with a snapshot. Undo, redo, and a canceled edit
 *  keep the windows' state (window-state.js) and the save history as they
 *  are; `document: true` is another document (or another version of it)
 *  shown, its own windows' and history with it. */
export function applyJson(blob, { document: replacesDocument = false, settled = !replacesDocument } = {}) {
  if (previewTransaction) cancelPreviewTransaction();
  // A ring acts on what was under its press, which goes with the old circuit.
  if (drag?.mode === 'radial') closeRadialMenu();
  // An adjustment of the document before this one is no step of this one.
  settingsBefore = null;
  // Loads, undo, and redo replace the document; they are not new commits.
  pendingFeedbackSnapshot = null;
  // A draft endpoint belongs to the currently visible circuit. Never carry it
  // across loads, undo/redo, or remote replacement.
  wire = null;
  terminalSnap = false;
  clearSymmetry();
  drag = null;
  disarmTools();
  if (alignTool) alignTool = { source: null, hover: null };
  mode = 'normal';
  resetCheckState();
  const previous = circuit;
  circuit = loadDocument(JSON.parse(blob), { settled });
  // The save history is the file's, never undone (core/save-history.js).
  if (!replacesDocument && previous) {
    circuit.windows = previous.windows;
    circuit.sketch = previous.sketch;
    circuit.history = previous.history;
  }
  if (replacesDocument) documentGeneration += 1;
  // Labels whose text is unchanged keep their measured size, instead of
  // each label being measured again (a forced layout each).
  circuit.adoptTextMetrics(previous);
  // Loads, undo, and redo bring objects back; none of them is newly drawn.
  rememberBeatObjects();
  markModelChanged(); // wire geometry can have changed under any wholesale load
  // A wholesale replacement has no compatible editor selection.
  selected = null;
  multi.clear();
  selLabel = null;
  selLabels.clear();
  selectedWire = null;
  selectedWires.clear();
  selectedNets.clear();
  componentRangeAnchor = null;
  netRangeAnchor = null;
}

/** The tool in hand, for undo and redo to give back: a slip undone in the
 *  place, wire, label, or any other tool leaves that tool active (placing
 *  the same part), without the draft that belonged to the undone state. */
function captureToolState() {
  return {
    insert: mode === 'insert' ? pendingPlace : null,
    labelMode,
    copyMode,
    moveMode,
    deleteMode,
    wire: wire ? { routeStyle: wire.routeStyle } : null,
  };
}

function restoreToolState(state) {
  if (!state) return;
  labelMode = state.labelMode;
  annotationPoints = [];
  drag = null;
  copyMode = !!state.copyMode;
  moveMode = state.moveMode || null;
  deleteMode = !!state.deleteMode;
  movePending = false;
  copyPending = false;
  if (state.insert) {
    mode = 'insert';
    pendingPlace = state.insert;
  }
  if (state.wire) {
    wire = { ...newWireDraft(), ...(state.wire.routeStyle === 'diagonal' ? { routeStyle: 'diagonal', allowDiagonal: true } : {}) };
    terminalSnap = !!altHeld;
  }
}

export function undo() {
  putBackDrag();
  // Notes typed a moment ago are the last step.
  endSettingsEdit();
  const toolState = captureToolState();
  if (!history.length) {
    hintLine('nothing to undo');
    return;
  }
  const kept = alignTool && keptAlignSelection();
  const currentData = undoData();
  future.push(JSON.stringify(currentData));
  const target = history.pop();
  applyJson(target);
  settingsRestored(currentData, target);
  restoreToolState(toolState);
  if (kept) kept();
  noteDrawingReplaced();
  render();
}

/** An undo or redo that changed the settings alone (a slider's numbers)
 *  leaves what was derived current, and shows the numbers again. `from`
 *  is the document's data before, `to` the snapshot text after. */
function settingsRestored(from, to) {
  if (!settingsOnly(from, JSON.parse(to))) return;
  settingsRevisions.add(modelRevision);
  signalFlowSettingsRestored();
  bodeSettingsRestored();
  switchedCapSettingsRestored();
}

export function redo() {
  putBackDrag();
  endSettingsEdit();
  const toolState = captureToolState();
  if (!future.length) {
    hintLine('nothing to redo');
    return;
  }
  const kept = alignTool && keptAlignSelection();
  const currentData = undoData();
  rememberHistory(JSON.stringify(currentData));
  const target = future.pop();
  applyJson(target);
  settingsRestored(currentData, target);
  restoreToolState(toolState);
  if (kept) kept();
  noteDrawingReplaced();
  render();
}

/** Undo as Ctrl+Z and the toolbar do: in the Sketch tool, undo steps back
 *  through the sketch alone. */
function undoStep() {
  if (labelMode === 'sketch') undoSketch();
  else undo();
}

const undoButtonEl = document.getElementById('btn-undo');
const redoButtonEl = document.getElementById('btn-redo');
undoButtonEl?.addEventListener('click', () => {
  if (usingTouch()) noteTip('touch-undo');
  undoStep();
});
redoButtonEl?.addEventListener('click', () => redo());

/** The toolbar's Undo and Redo are dim when there is nothing to take back. */
function syncUndoButtons() {
  const set = (el, off) => { if (el && el.disabled !== off) el.disabled = off; };
  set(undoButtonEl, labelMode === 'sketch' ? !canUndoSketch() : !history.length);
  set(redoButtonEl, !future.length);
}

// ----- helpers ---------------------------------------------------------

export function sortedComps() {
  if (!sortedCompsCache || sortedCompsCache.revision !== modelRevision) {
    sortedCompsCache = { revision: modelRevision, value: [...circuit.components.values()].sort((a, b) => naturalCompare(a.refdes, b.refdes)) };
  }
  return sortedCompsCache.value;
}

function transientCopyGhost() {
  return drag?.mode === 'copyghost' ? drag.ghost : null;
}

export function isTransientCopyGhostRef(refdes) {
  const ghost = transientCopyGhost();
  return !!ghost && (ghost.refs.includes(refdes) || ghost.mirror?.refs?.includes(refdes));
}

export function transientCopyGhostNetIds() {
  const ghost = transientCopyGhost();
  return new Set([...(ghost?.netIds || []), ...(ghost?.mirror?.netIds || [])]);
}

function isTransientCopyGhostNet(id) {
  const ghost = transientCopyGhost();
  return !!ghost && (ghost.netIds.includes(id) || ghost.mirror?.netIds?.includes(id));
}

function unnamedReferenceInfoForNet(net) {
  return net ? circuit.unnamedReferenceInfo(net) : null;
}

function referenceGroupNets(netOrInfo) {
  const info = netOrInfo?.globalName ? netOrInfo : unnamedReferenceInfoForNet(netOrInfo);
  if (!info) return netOrInfo?.id ? [netOrInfo] : [];
  return [...circuit.nets.values()].filter((candidate) => unnamedReferenceInfoForNet(candidate)?.globalName === info.globalName);
}

/** The net list's row for a net: its electrical group, except that the bits
 *  and names a bus (bus.js: a range or a list) reaches are listed under that
 *  bus, and ranges of one base share a row. */
function namedNetGroupKey(net) {
  const groups = netGroupIndex();
  const atom = busAtom(groups, net);
  return atom ? `bus:${groups.find(atom)}` : circuit.netGroupKey(net);
}

/** The first of a net's member names (bus.js netNameMembers) that a bus
 *  in the drawing reaches, or null. */
function busAtom(groups, net) {
  if (!groups.buses.length || !net?.name) return null;
  return netNameMembers(net.name).map((member) => `net:${member}`).find((atom) => groups.parent.has(atom)) || null;
}

/** The nets that go with `net` when it is hovered or picked: its group, and
 *  for a bus, a bit, or a name a bus lists each net it reaches by name -- a
 *  bus all its bits and names, a bit or name the bus (not the others). */
export function namedGroupNets(net) {
  if (!net?.id) return referenceGroupNets(net);
  let groups = netGroupIndex();
  // A net made after the index was built (within one revision) rebuilds it.
  if (!groups.keyOf.has(net)) {
    netGroupCache = null;
    groups = netGroupIndex();
  }
  const members = groups.keyOf.has(net) ? groups.byKey.get(groups.keyOf.get(net)) : [net];
  if (!isBusName(net.name) && !busAtom(groups, net)) return [...members];
  return [...circuit.nets.values()].filter((candidate) => members.includes(candidate) || netNamesConnect(candidate.name, net.name));
}

// Each net's group, built one time per model (or preview) revision: the net
// list asks for each net's group, and keying each net for each row was
// quadratic in the nets (and a label scan per key on top). The buses join
// what they reach (by member name, `net:D<1>`, and by base, `base:D`).
let netGroupCache = null;
function netGroupIndex() {
  const revision = `${modelRevision}:${previewRevision}`;
  if (netGroupCache?.revision === revision && netGroupCache.circuit === circuit) return netGroupCache;
  const byKey = new Map();
  const keyOf = new Map();
  const parent = new Map();
  const find = (atom) => {
    let root = atom;
    while (parent.get(root) !== root) root = parent.get(root);
    parent.set(atom, root);
    return root;
  };
  const buses = [];
  for (const candidate of circuit.nets.values()) {
    const key = circuit.netGroupKey(candidate);
    keyOf.set(candidate, key);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(candidate);
    if (!busWidth(candidate.name)) continue;
    buses.push(candidate);
    const members = netNameMembers(candidate.name);
    const atoms = [...members.map((member) => `net:${member}`), ...members.map((member) => busBits(member)).filter(Boolean).map((bit) => `base:${bit.base}`)];
    for (const atom of atoms) if (!parent.has(atom)) parent.set(atom, atom);
    for (const atom of atoms.slice(1)) {
      const [a, b] = [find(atoms[0]), find(atom)];
      if (a !== b) parent.set(b, a);
    }
  }
  netGroupCache = { revision, circuit, byKey, keyOf, parent, find, buses };
  return netGroupCache;
}

export function visibleNets() {
  if (!visibleNetsCache || visibleNetsCache.revision !== modelRevision) {
    const grouped = new Map();
    const nets = [...circuit.nets.values()]
      .filter((net) => !isTransientCopyGhostNet(net.id))
      .filter((net) => net.terminals.length || net.paths().some((path) => path.length >= 2));
    for (const net of nets) {
      const key = namedNetGroupKey(net);
      // A bus's row is its widest range, whose name and reach it shows.
      if (!grouped.has(key) || busWidth(net.name) > busWidth(grouped.get(key).name)) grouped.set(key, net);
    }
    visibleNetsCache = {
      revision: modelRevision,
      value: [...grouped.values()]
        .sort((a, b) => naturalCompare(a.name || a.id, b.name || b.id) || naturalCompare(a.id, b.id)),
    };
  }
  return visibleNetsCache.value;
}

function labels() {
  if (!labelCache || labelCache.revision !== modelRevision) {
    labelCache = { revision: modelRevision, value: [...circuit.labels.values()] };
  }
  return labelCache.value;
}

export function rangeValues(items, anchor, value, getValue) {
  const end = items.findIndex((item) => getValue(item) === value);
  const start = items.findIndex((item) => getValue(item) === anchor);
  if (end < 0) return [];
  const from = start < 0 ? end : Math.min(start, end);
  const to = start < 0 ? end : Math.max(start, end);
  return items.slice(from, to + 1).map(getValue);
}

/** Match a world point: exact terminal first, then containing bbox. */
function matchAt(x, y) {
  for (const c of sortedComps()) {
    for (const t of c.worldTerminals()) {
      if (t.x === x && t.y === y) return { refdes: c.refdes, term: t.name };
    }
  }
  for (const c of sortedComps()) {
    const r = c.bboxWorld();
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return { refdes: c.refdes };
  }
  return null;
}

/**
 * Nearest terminal within a click-tolerant radius of a world point. Wire-mode
 * clicks use this so a slightly-off click on (or near) a pin still starts/ends
 * a wire instead of selecting the component. Tolerance mirrors the wire hit
 * tolerance but at least half a grid cell, so genuine wire-interior clicks
 * (far from any pin) keep working for segment dragging.
 */
export function nearestTerminal(w, { anyDistance = false } = {}) {
  // A finger covers more of the screen than a mouse. At most one cell: a
  // press on a wire beside a pin stays on the wire.
  const tol = Math.max(GRID / 2, Math.min(GRID, (usingTouch() ? FINGER_PIN_REACH : WIRE_REACH_PX) * worldPerPixel()));
  const candidates = sortedComps().flatMap((c) => c.worldTerminals()
    .map((t) => ({ refdes: c.refdes, term: t.name, x: t.x, y: t.y })));
  const best = nearestPoint(w, candidates);
  return best && (anyDistance || best.distance <= tol) ? best : null;
}

/** Resolve a wire drop to one exact path/segment identity.  A snapped point
 * lying on two different paths is intentionally ambiguous: do not choose a
 * net merely because it happened to render first. */
function exactWireTargetAt(w, excludeNetId = null, sourceEndpoint = null) {
  const point = { x: snap(w.x), y: snap(w.y) };
  const tol = wireReach();
  const candidates = [];
  const onSegment = (a, b) => pointOnPath(point, [a, b]);
  for (const net of circuit.nets.values()) {
    if (net.id === excludeNetId) continue;
    for (let pathIndex = 0; pathIndex < net.paths().length; pathIndex++) {
      const path = net.paths()[pathIndex];
      const segments = [];
      for (let segmentIndex = 1; segmentIndex < path.length; segmentIndex++) {
        // A dragged endpoint stays incident to one segment of its own path.
        // That segment is not a drop target: otherwise an empty drop sees the
        // source wire as a target, and a real target becomes falsely ambiguous.
        if (sourceEndpoint && net.id === sourceEndpoint.netId && pathIndex === sourceEndpoint.pathIndex &&
            segmentIndex === (sourceEndpoint.endpointIndex === 0 ? 1 : path.length - 1)) continue;
        const a = path[segmentIndex - 1];
        const b = path[segmentIndex];
        if ((a.x === b.x && a.y === b.y) || !onSegment(a, b) || distanceToSegment(w, a, b) > tol) continue;
        segments.push(segmentIndex);
      }
      if (segments.length) candidates.push({ netId: net.id, pathIndex, segmentIndex: segments[0], point });
    }
  }
  const identities = new Set(candidates.map((candidate) => `${candidate.netId}:${candidate.pathIndex}`));
  if (identities.size !== 1) return candidates.length ? { ambiguous: true } : null;
  return candidates[0];
}

export function compUnderCursor() {
  const hit = matchAt(cursor.x, cursor.y);
  return hit && circuit.components.has(hit.refdes) ? circuit.components.get(hit.refdes) : null;
}

export function selectedComp() {
  return selected && circuit.components.has(selected) ? circuit.components.get(selected) : null;
}

/** Replace the selection. `primary` defaults to the first element. */
export function setSelection(refs, primary = refs[0], preserveMixed = false) {
  clearDiagnosticFocus();
  if (!preserveMixed) {
    selLabel = null;
    selLabels.clear();
    selectedWire = null;
    selectedWires.clear();
    selectedNets.clear();
  }
  multi = new Set(refs);
  selectedVertices = null;
  selected = refs.length ? (refs.includes(primary) ? primary : refs[0]) : null;
  if (selected && !circuit.components.has(selected)) selected = null;
}

/** Take what is gone out of the selection: an edit can remove more than it
 *  names, such as the solder dot of a wire. A drag can draw a dot again, so
 *  its selection waits for its end. */
function dropGoneSelection() {
  if (previewTransaction || drag) return;
  for (const ref of multi) if (!circuit.components.has(ref)) multi.delete(ref);
  if (selected && !circuit.components.has(selected)) selected = multi.size ? [...multi][0] : null;
  for (const id of selLabels) if (!circuit.labels.has(id)) selLabels.delete(id);
  if (selLabel && !circuit.labels.has(selLabel)) selLabel = selLabels.size ? [...selLabels][0] : null;
  for (const id of selectedNets) if (!circuit.nets.has(id)) selectedNets.delete(id);
}

/** Replace the label selection. `primary` defaults to the first element. */
export function setLabelSelection(ids, primary = ids[0], preserveMixed = false) {
  clearDiagnosticFocus();
  const selectableIds = ids.filter((id) => circuit.labels.get(id)?.selectable !== false);
  if (!preserveMixed) {
    selected = null;
    multi.clear();
    selectedWire = null;
    selectedWires.clear();
    selectedNets.clear();
  }
  selLabels = new Set(selectableIds);
  selectedVertices = null;
  selLabel = selectableIds.length
    ? (selectableIds.includes(primary) ? primary : selectableIds[0])
    : null;
}

/** The picked vertices, when their lines and arrows are the whole
 *  selection: [{ label, indices }] with indices in path order, or null. */
function vertexSelection() {
  if (!selectedVertices || multi.size || selectedNets.size || selectedWires.size) return null;
  if ([...selLabels].some((id) => !selectedVertices.has(id))) return null;
  const picks = [];
  for (const [id, set] of selectedVertices) {
    const label = circuit.labels.get(id);
    if (!label?.points || !selLabels.has(id)) continue;
    const indices = [...set].filter((i) => i < label.points.length).sort((a, b) => a - b);
    if (indices.length) picks.push({ label, indices });
  }
  return picks.length ? picks : null;
}

const vertexCount = (picks) => picks.reduce((sum, { indices }) => sum + indices.length, 0);

/** Select the lines `picks` (Map of label id to indices) name, with those
 *  vertices picked. */
function setVertexSelection(picks) {
  setSelection([]);
  setLabelSelection([...picks.keys()]);
  selectedVertices = picks.size ? new Map([...picks].map(([id, indices]) => [id, new Set(indices)])) : null;
}

/** Pick vertex `index` of `label` alone, or toggle it into the picks, which
 *  can span several lines. A line whose last pick goes stays selected. */
function pickVertex(label, index, toggle = false) {
  const picks = new Map(toggle ? (vertexSelection() || []).map((pick) => [pick.label.id, new Set(pick.indices)]) : []);
  const set = picks.get(label.id) || new Set();
  if (toggle && set.has(index)) set.delete(index);
  else set.add(index);
  if (set.size) picks.set(label.id, set);
  else picks.delete(label.id);
  if (picks.size) setVertexSelection(picks);
  else setLabelSelection([label.id]);
}

/** Deserialize a "netId:branch:segment" key into {netId, branch, segment}. */
export function keyToWire(key) {
  const [netId, branch, segment] = String(key).split(':');
  return { netId, branch: Number(branch), segment: Number(segment) };
}

/** The keys of the selected wire segments, the primary one with them. */
const selectedWireKeys = () => new Set([...selectedWires, ...(selectedWire ? [wireKeyOf(selectedWire)] : [])]);

/** The selection keys of each segment of a net. */
function netWireKeys(netId) {
  const keys = [];
  (circuit.nets.get(netId)?.paths() || []).forEach((path, branch) => {
    for (let segment = 1; segment < path.length; segment++) keys.push(`${netId}:${branch}:${segment}`);
  });
  return keys;
}

/** Toggle one wire segment in the selection. A net selected whole stands for
 *  all its segments: toggling one out leaves the others selected. */
function toggleWireKey(key) {
  const { netId } = keyToWire(key);
  if (selectedNets.has(netId)) for (const k of netWireKeys(netId)) selectedWires.add(k);
  selectedNets.delete(netId);
  if (selectedWires.has(key)) selectedWires.delete(key);
  else selectedWires.add(key);
  syncSelectedWire();
}

/** The segment a "netId:branch:segment" key names, as drawn now: { a, b }
 *  (its ends) with the key's parts, or null when it no longer exists. */
export function wireSegmentAt(key) {
  const w = keyToWire(key);
  const path = circuit.nets.get(w.netId)?.paths()?.[w.branch];
  if (!path || !(w.segment > 0 && w.segment < path.length)) return null;
  return { ...w, a: path[w.segment - 1], b: path[w.segment] };
}

/** Keep the primary segment pointer consistent with the selection set. */
export function syncSelectedWire() {
  const first = selectedWires.values().next().value;
  selectedWire = first ? keyToWire(first) : null;
}

/** One selection gesture for each document kind and selectable role.
 * A plain click replaces the complete mixed selection. Shift/Ctrl/Cmd toggles
 * only the clicked identity and preserves each other selected role. */
export function applyEditorSelection(target, extend = false) {
  clearDiagnosticFocus();
  if (!extend) {
    selected = null; multi.clear();
    selLabel = null; selLabels.clear();
    selectedWire = null; selectedWires.clear(); selectedNets.clear();
  }
  const toggle = (set, id) => {
    if (extend && set.has(id)) { set.delete(id); return false; }
    set.add(id); return true;
  };
  if (target.kind === 'component') {
    const added = toggle(multi, target.id);
    selected = added ? target.id : (selected === target.id ? multi.values().next().value || null : selected);
    // A part toggled out takes its own labels with it.
    if (!added) {
      for (const id of [...selLabels]) if (circuit.labels.get(id)?.owner === target.id) selLabels.delete(id);
      if (selLabel && !selLabels.has(selLabel)) selLabel = selLabels.values().next().value || null;
    }
  } else if (target.kind === 'label') {
    const added = toggle(selLabels, target.id);
    selLabel = added ? target.id : (selLabel === target.id ? selLabels.values().next().value || null : selLabel);
  } else if (target.kind === 'wire') {
    toggle(selectedWires, target.id);
    syncSelectedWire();
  }
}

/** Drop segment keys whose net/branch/segment no longer exists.  Topology
 * edits, undo/load, and MST reduction can all invalidate branch indices. */
export function validateSelectedWires() {
  const valid = new Set([...selectedWires].filter((key) => wireSegmentAt(key)));
  selectedWires = valid;
  if (selectedWire) {
    const key = wireKeyOf(selectedWire);
    if (!valid.has(key)) selectedWire = null;
  }
  if (!selectedWire) syncSelectedWire();
}

function isDiagonalWireKey(key) {
  const segment = wireSegmentAt(key);
  return !!segment && segment.a.x !== segment.b.x && segment.a.y !== segment.b.y;
}

/** Start a rigid drag of one diagonal segment (see Circuit#moveDiagonalSegment).
 * Returns false when the hit segment is not diagonal. */
function diagonalSegmentDragAt(hit, startWorld, startClient, ev, { modal = false, doubleWireClick = false } = {}) {
  const key = hitKeyOf(hit);
  if (!isDiagonalWireKey(key)) return false;
  const startSnapshot = snapshot();
  beginPreviewTransaction(startSnapshot);
  cursor = { x: snap(startWorld.x), y: snap(startWorld.y) };
  drag = {
    mode: 'diagonalseg', modal, key, netId: hit.net.id, branch: hit.branch, seg: hit.seg,
    startWorld, startClient, startSnapshot, shift: ev.shiftKey, moved: false, delta: { dx: 0, dy: 0 },
    tried: { dx: 0, dy: 0 }, doubleWireClick, rubber: null,
  };
  return true;
}

/** Re-apply the diagonal drag from the pre-drag document for the current delta. */
function updateDiagonalSegmentDrag(world) {
  const dx = snap(world.x) - snap(drag.startWorld.x);
  const dy = snap(world.y) - snap(drag.startWorld.y);
  if (dx === drag.tried?.dx && dy === drag.tried?.dy) return;
  drag.tried = { dx, dy };
  cursor = { x: snap(world.x), y: snap(world.y) };
  const previous = circuit;
  circuit = reloadedCircuit(drag.startSnapshot);
  if (circuit.moveDiagonalSegment(drag.netId, drag.branch, drag.seg, { dx, dy })) {
    drag.delta = { dx, dy };
  } else {
    // No safe route at this position: keep showing the last position that
    // worked, so the segment stops instead of jumping back to its origin.
    circuit = previous;
  }
  markModelChanged();
}

function finishDiagonalSegmentDrag() {
  const { key, doubleWireClick } = drag;
  if (!drag.moved || (!drag.delta.dx && !drag.delta.dy)) {
    cancelPreviewTransaction();
    drag = null;
    setSelection([]);
    if (doubleWireClick) selectedNets = new Set([keyToWire(key).netId]);
    else {
      selectedWires = new Set([key]);
      selectedWire = keyToWire(key);
    }
    render();
    return;
  }
  const collision = newCrossNetOverlap(drag.startSnapshot, new Set([drag.netId]));
  if (collision) {
    cancelPreviewTransaction();
    logLine(`Canceled the wire drag, because the wire overlaps net ${collision}.`, 'error');
  } else if (snapshot() !== drag.startSnapshot) {
    recordHistoryEntry(drag.startSnapshot, 'none');
    commitPreviewTransaction();
  } else {
    cancelPreviewTransaction();
  }
  drag = null;
  render();
}

export function selectedLabels() {
  return [...selLabels]
    .map((id) => circuit.labels.get(id))
    .filter((label) => label && label.selectable !== false);
}

export function selectedLabel() {
  return selLabel && circuit.labels.has(selLabel) ? circuit.labels.get(selLabel) : null;
}
/** Move each recorded label from its origin. The move of a parent carries its
 *  descendants, so those are left out. */
function moveLabelTree(origins, move) {
  const isMoved = (id) => origins.has(id) && circuit.labels.has(id);
  for (const [id, origin] of origins) {
    const label = circuit.labels.get(id);
    let above = label?.parent;
    while (above && !isMoved(above)) above = circuit.labels.get(above)?.parent;
    if (label && !above) move(label, origin);
  }
}

function moveLabelOriginsOnce(origins, dx, dy) {
  moveLabelTree(origins, (label, origin) => moveLabelSafely(label, origin.x + dx, origin.y + dy));
}
installStyleControls();

function syncSelectedNetSolders() {
  for (const ref of selectedNetSolders) multi.delete(ref);
  selectedNetSolders = new Set();
  if (selectedNets.size) {
    // The solder dots by where they stand, found one time.
    const soldersAt = new Map();
    for (const comp of circuit.components.values()) {
      if (comp.type !== 'solder') continue;
      const at = `${comp.transform.x},${comp.transform.y}`;
      soldersAt.set(at, [...(soldersAt.get(at) || []), comp.refdes]);
    }
    for (const id of selectedNets) {
      for (const junction of circuit.nets.get(id)?.junctions || []) {
        for (const ref of soldersAt.get(`${junction.x},${junction.y}`) || []) selectedNetSolders.add(ref);
      }
    }
  }
  for (const ref of selectedNetSolders) multi.add(ref);
  if (selectedNetSolders.size && !selected) selected = [...selectedNetSolders][0];
}

/** The bus bit count under a world point, if any (core/bus.js). */
function busCountAt(w) {
  const pad = 6;
  return drawnBusCounts(circuit).find(({ box }) => w.x >= box.x - pad && w.x <= box.x + box.w + pad
    && w.y >= box.y - pad && w.y <= box.y + box.h + pad) || null;
}

/** Match a world point against label bboxes (labels draw on top of everything). */
export function pickLabel(w) {
  return labelsAt(w)[0] || null;
}

/** Each text label whose box holds a point. A label whose visible text is
 * under the pointer comes first: an aligned label's box reaches past its text,
 * over a neighbor's text, and the text is what the user aims at. */
function labelsAt(w) {
  const hidden = hiddenSupplyBarLabels(circuit);
  for (const id of replacedNameLabels(circuit)) hidden.add(id);
  return labelsUnderPoint(labels(), w, { tolerance: labelTextTolerance(), hidden });
}

/** Four screen pixels in world units: the reach around a label's text. */
const labelTextTolerance = () => 4 * worldPerPixel();

/** A label under a point, where a wire there goes first: a wire next to a
 *  label's box, but not on its text, is what the click aims at. */
function labelBeforeWire(label, w) {
  return !label || labelTextHolds(label, w, labelTextTolerance()) || !pickWire(w);
}

export function annotationTextAt(world) {
  const p = { x: snap(world.x), y: snap(world.y) };
  for (const label of labels()) {
    if (!['arrow', 'box'].includes(label.kind)) continue;
    const w = Math.max(GRID, label.colWidth() * GRID) / 2;
    const h = Math.max(GRID, label.rowHeight() * GRID) / 2;
    if (Math.abs(p.x - label.textAnchor.x) <= w && Math.abs(p.y - label.textAnchor.y) <= h) return label;
  }
  return null;
}

export function annotationGeometryAt(world) {
  const p = { x: snap(world.x), y: snap(world.y) };
  const near = (a, b) => distanceToSegment(p, a, b) <= GRID / 2;
  for (const label of labels()) {
    if (['arrow', 'line'].includes(label.kind) && label.points?.length) {
      // Along what is drawn: a bent one's bow, not its three points.
      const route = label.isBent() ? label.shapePoints() : label.points;
      if (route.some((point, i) => i > 0 && near(route[i - 1], point))) return label;
    }
    if (label.kind === 'box') {
      if (label.table) label.syncTableBox();
      const a = label.anchor; const b = label.end;
      const x0 = Math.min(a.x, b.x); const x1 = Math.max(a.x, b.x);
      const y0 = Math.min(a.y, b.y); const y1 = Math.max(a.y, b.y);
      // A circle by its outline: half a cell either side of it.
      if (label.shape === 'circle') {
        const rx = (x1 - x0) / 2; const ry = (y1 - y0) / 2;
        const scaled = Math.hypot((world.x - x0 - rx) / rx, (world.y - y0 - ry) / ry);
        if (Math.abs(scaled - 1) * Math.min(rx, ry) <= GRID / 2) return label;
        continue;
      }
      if (near({ x: x0, y: y0 }, { x: x1, y: y0 }) || near({ x: x1, y: y0 }, { x: x1, y: y1 }) ||
          near({ x: x1, y: y1 }, { x: x0, y: y1 }) || near({ x: x0, y: y1 }, { x: x0, y: y0 })) return label;
      // A plot or a parts table is a picture: anywhere on it picks it.
      if ((label.plot || label.table || label.timing?.analog || label.timing?.busWave) && world.x >= x0 && world.x <= x1 && world.y >= y0 && world.y <= y1) return label;
    }
  }
  return null;
}

export function annotationEndpointAt(world) {
  const p = { x: snap(world.x), y: snap(world.y) };
  for (const label of labels()) {
    if (['arrow', 'line'].includes(label.kind)) {
      // A bent one's middle point is its bend (annotationBendAt), not a vertex.
      const index = label.points.findIndex((point, i) => !(label.isBent() && i === 1) && Math.abs(p.x - point.x) <= GRID / 2 && Math.abs(p.y - point.y) <= GRID / 2);
      if (index >= 0) return { label, endpoint: `vertex:${index}` };
    }
    if (label.kind !== 'arrow') continue;
    for (const endpoint of ['start', 'end']) {
      const q = endpoint === 'start' ? label.anchor : label.end;
      if (Math.abs(p.x - q.x) <= GRID / 2 && Math.abs(p.y - q.y) <= GRID / 2) return { label, endpoint };
    }
  }
  return null;
}

/** The selected arrow or line whose bend handle (bendHandle) is under
 *  `world`, or null: a straight two-point one's midpoint, a bent one's bow. */
function annotationBendAt(world) {
  for (const id of selLabels) {
    const handle = circuit.labels.get(id)?.bendHandle?.();
    if (handle && Math.abs(world.x - handle.x) <= GRID / 2 && Math.abs(world.y - handle.y) <= GRID / 2) return circuit.labels.get(id);
  }
  return null;
}

function annotationSegmentAt(world) {
  const p = { x: snap(world.x), y: snap(world.y) };
  const near = (a, b) => distanceToSegment(p, a, b) <= GRID / 2;
  for (const label of labels()) {
    // A bent one moves whole (annotationGeometryAt); it has no straight legs.
    if (!['arrow', 'line'].includes(label.kind) || label.isBent()) continue;
    for (let i = 1; i < label.points.length; i++) {
      if (near(label.points[i - 1], label.points[i])) return { label, segment: i };
    }
  }
  return null;
}

export function selectedComps() {
  const out = [];
  for (const r of multi) {
    const c = circuit.components.get(r);
    if (c) out.push(c);
  }
  return out;
}

/** The Align panel never silently drops a selected electrical object. Owned
 * labels ride their component; net labels and wires need different movement
 * semantics and therefore make the whole layout action unavailable. */
export function layoutSelection() {
  const components = selectedComps();
  const labels = selectedLabels().filter((label) => !label.owner || !multi.has(label.owner));
  // Free annotations and a box/arrow's own child labels line up like any
  // object; applyLayoutPlan keeps a child independent of its moving parent.
  const eligibleLabels = labels.filter((label) => !label.owner && !label.netId);
  const items = [
    ...components.map(componentLayoutItem),
    ...eligibleLabels.map(labelLayoutItem),
  ];
  const wireCount = selectedWires.size || (selectedWire ? 1 : 0);
  const count = components.length + labels.length + selectedNets.size + wireCount;
  const blocked = labels.length !== eligibleLabels.length || selectedNets.size > 0 || wireCount > 0;
  return { items, count, blocked };
}

export function layoutPlan(action, measure = 'gaps', selection = layoutSelection()) {
  if (selection.blocked) return { ok: false, reason: 'Select only components or free annotations; wires and net labels cannot be aligned this way.' };
  return action === 'x' || action === 'y'
    ? { ...distributionPlan(selection.items, action, measure), kind: 'distribute' }
    : { ...alignmentPlan(selection.items, action), kind: 'align' };
}

// What the Align panel showed last: it changes only with the drawing, the
// selection, or the measure, and each render asks.
let alignControlsKey = null;

export function updateAlignControls() {
  const panel = document.getElementById('align-panel');
  if (!panel) return;
  const measure = document.getElementById('align-measure')?.value || 'gaps';
  const wireKey = selectedWire ? wireKeyOf(selectedWire) : '';
  const key = { circuit, text: [modelRevision, previewRevision, selected, selLabel, [...multi], [...selLabels], [...selectedNets], [...selectedWires], wireKey, measure].join('|') };
  if (alignControlsKey?.circuit === key.circuit && alignControlsKey.text === key.text) return;
  alignControlsKey = key;
  const selection = layoutSelection();
  setHidden(panel, selection.count < 2);
  if (panel.hidden) { layoutPreviewRects = []; return; }
  document.getElementById('align-count').textContent = `${selection.count} selected`;
  const note = document.getElementById('align-note');
  note.textContent = selection.blocked
    ? 'Wires, net labels, and owned labels cannot be moved by these controls.'
    : selection.items.length < 3 ? 'Select three or more objects to distribute.'
      : 'Outer objects stay fixed when distributing.';
  for (const button of panel.querySelectorAll('[data-layout-align], [data-layout-distribute]')) {
    const plan = layoutPlan(button.dataset.layoutAlign || button.dataset.layoutDistribute, measure, selection);
    button.dataset.title ??= button.title;
    button.disabled = !plan.ok;
    button.title = plan.ok ? button.dataset.title : plan.reason;
  }
}

export function applyLayoutPlan(plan) {
  if (!plan.ok) { logLine(plan.reason, 'error'); return false; }
  const moves = plan.deltas.filter(({ dx, dy }) => dx || dy);
  if (!moves.length) { logLine('selection is already aligned'); return false; }
  const before = snapshot();
  const original = circuit;
  circuit = reloadedCircuit(before);
  try {
    const refs = moves.filter(({ id }) => circuit.components.has(id)).map(({ id }) => id);
    const touched = netsTouching(refs);
    // Each target is relative to where the object started. Moving a box or
    // arrow carries its child labels along, so place selected children after
    // their parents, from their original anchors -- including children that
    // must not move at all -- or a child can follow its parent.
    const isChild = ({ id }) => !!circuit.labels.get(id)?.parent;
    const children = plan.deltas.filter(isChild);
    const origins = new Map([...moves, ...children].map(({ id }) => [id, circuit.labels.get(id)?.anchorWorld()]));
    for (const { id, dx, dy } of [...moves.filter((move) => !isChild(move)), ...children]) {
      const component = circuit.components.get(id);
      if (component) {
        component.transform.x += dx;
        component.transform.y += dy;
      } else {
        const label = circuit.labels.get(id);
        const origin = origins.get(id);
        if (label && origin) label.moveTo(origin.x + dx, origin.y + dy);
      }
    }
    if (refs.length) {
      circuit.connectCoincident(refs);
      circuit.reconnectCoincidentNets();
      circuit.teeTerminalsOntoWires(refs);
      circuit.teeWireEndsOntoWires(touched);
      circuit.ensureUniqueTerminals(refs);
    }
    for (const id of netsTouching(refs)) touched.add(id);
    for (const id of touched) {
      const net = circuit.nets.get(id);
      if (net && circuit.rerouteNet(net, 'refresh') === false) throw new Error(`there is no clear route for net ${id}. Move a part to make room.`);
    }
    circuit.syncJunctionSolders();
    circuit.invalidateRoutingCache();
    recordHistoryEntry(before);
    markModelChanged();
    layoutPreviewRects = [];
    logLine(plan.exact !== false ? 'aligned selection'
      : plan.kind === 'distribute' ? 'spaced evenly on the grid; the gaps differ by one cell at most'
        : 'aligned to the nearest grid point; exact alignment falls between grid points');
    render();
    return true;
  } catch (err) {
    circuit = original;
    layoutPreviewRects = [];
    logLine(`alignment canceled: ${err.message}`, 'error');
    render();
    return false;
  }
}

/** Ctrl/Cmd+Shift+arrow: align the selected set's edges. After the set is
 * already aligned that way, the same key centers it on that axis instead. */
function alignSelectionByKey({ align, repeat }) {
  if (layoutSelection().count < 2) {
    hintLine('select two or more objects to align them');
    return;
  }
  let plan = layoutPlan(align);
  if (plan.ok && plan.deltas.every(({ dx, dy }) => !dx && !dy)) plan = layoutPlan(repeat);
  applyLayoutPlan(plan);
}

installAlignPanel();
function selectedDrawTargets() {
  const groups = [];
  const netIds = new Set(selectedNets);
  if (selectedWire) netIds.add(selectedWire.netId);
  const nets = [...netIds].map((id) => circuit.nets.get(id)).filter(Boolean);
  if (nets.length) groups.push({ objects: nets, peers: [...circuit.nets.values()] });

  const comps = selectedComps().filter((comp) => !selectedNetSolders.has(comp.refdes));
  if (comps.length) groups.push({ objects: comps, peers: [...circuit.components.values()] });

  const labels = selectedLabels();
  if (labels.length) {
    const objects = [...new Map(labels.map((label) => {
      const parent = label.parent ? circuit.labels.get(label.parent) : label;
      return [parent?.id, parent];
    }).filter(([, label]) => label)).values()];
    const isAnnotation = (label) => isShapeKind(label.kind);
    const allLabels = [...circuit.labels.values()];
    groups.push(...[
      {
        objects: objects.filter(isAnnotation),
        peers: allLabels.filter(isAnnotation),
      },
      {
        objects: objects.filter((label) => !isAnnotation(label)),
        peers: allLabels.filter((label) => !isAnnotation(label) && !label.parent),
      },
    ].filter(({ objects: group }) => group.length));
  }
  return groups.length ? { groups } : null;
}

export function restackSelected(direction) {
  pendingKey = null;
  const targets = selectedDrawTargets();
  if (!targets) {
    logLine('select an object to move it front or back');
    return;
  }
  commit(() => {
    for (const { objects, peers } of targets.groups) {
      const ordered = [...objects].sort((a, b) => a.drawOrder - b.drawOrder);
      const base = direction === 'front'
        ? Math.max(...peers.map((object) => object.drawOrder)) + 1
        : Math.min(...peers.map((object) => object.drawOrder)) - ordered.length;
      ordered.forEach((object, index) => { object.drawOrder = base + index; });
    }
  });
  render();
}

function applySingletonWorldTransform(comp, operation, pivot = null) {
  const center = pivot || { x: comp.transform.x, y: comp.transform.y };
  const next = transformComponentWorld(comp.transform, center, operation);
  if (pivot) {
    comp.transform = next;
    circuit.componentTurned(comp.refdes);
  } else {
    circuit.setTransform(comp.refdes, {
      rotation: next.rotation,
      mirrorX: next.mirrorX,
      mirrorY: next.mirrorY,
    });
  }
}

function applySingletonWorldMirror(comp, axis, pivot = null) {
  applySingletonWorldTransform(comp, axis === 'x' ? 'mirrorX' : 'mirrorY', pivot);
}

/**
 * Rotate a selection about the copy point or selected component origin.
 * Copy ghosts and mixed selections share transformMixedSelection so their
 * mirrored halves follow the same world-space operation.
 */
/** A modal move ghost, or a live mouse drag that has started moving: both
 * accept r / Shift+r / Ctrl+r about the cursor without dropping the drag. */
function moveGhostActive() {
  return drag?.mode === 'move' && (drag.modal || (drag.moved && drag.committed && !drag.duplicate));
}

function recordMoveGhostMutation() {
  // The move previews in its own document; its drop records the one entry.
  if (!drag || !moveGhostActive()) return;
  drag.moved = true;
  rebaseMoveGhost();
}

/**
 * Rebase a move ghost after a transform. The transformed object set is now
 * the origin for subsequent pointer deltas; the original snapshot remains the
 * one history entry for the whole gesture.
 */
function rebaseMoveGhost() {
  if (!moveGhostActive()) return;
  const point = { x: snap(cursor.x), y: snap(cursor.y) };
  drag.startWorld = point;
  drag.startCursor = { ...point };
  drag.origins = new Map([...drag.origins.keys()].map((refdes) => {
    const c = circuit.components.get(refdes);
    return c ? [refdes, { x: c.transform.x, y: c.transform.y }] : null;
  }).filter(Boolean));
  drag.labelOrigins = new Map([...drag.labelOrigins.keys()].map((id) => {
    const label = circuit.labels.get(id);
    const anchor = label?.anchorWorld();
    return anchor ? [id, { x: anchor.x, y: anchor.y, side: label.netSide }] : null;
  }).filter(Boolean));
  if (drag.riderLabelOrigins) {
    drag.riderLabelOrigins = new Map([...drag.riderLabelOrigins.keys()].map((id) => {
      const label = circuit.labels.get(id);
      return label ? [id, { ...label.anchorWorld(), side: label.netSide }] : null;
    }).filter(Boolean));
  }
  if (drag.detached) {
    for (const id of drag.detachedWireRoutes?.keys() || []) {
      const net = circuit.nets.get(id);
      if (net) drag.detachedWireRoutes.set(id, captureNetGeometry(net));
    }
    return;
  }
  drag.netRoutes = new Map();
  for (const id of netsTouching([...drag.origins.keys()])) {
    const net = circuit.nets.get(id);
    if (net) drag.netRoutes.set(id, captureNetGeometry(net));
  }
}

/** Whether the one selected part has wires of its own: a net with drawn
 *  wire and no other part's pin, such as a labeled stub. Those turn with the
 *  part, rigidly, instead of rerouting back to where their free ends were. */
function carriesOwnWires() {
  const comps = selectedComps();
  if (comps.length !== 1) return false;
  return [...netsTouching([comps[0].refdes])].some((id) => {
    const net = circuit.nets.get(id);
    return net?.paths().length && net.terminals.every((t) => t.comp === comps[0].refdes);
  });
}

/** The one selected part's origin, which a lone part turns about. */
function singletonOrigin() {
  const comps = selectedComps();
  return comps.length === 1 ? { x: comps[0].transform.x, y: comps[0].transform.y } : null;
}

/**
 * Rotate a singleton component about its own origin, or about the copy point
 * when a copy ghost is active. Multi-component and mixed selections are
 * transformed as one world-space set by transformMixedSelection.
 */
function rotateSelectionAbout(deg) {
  const turns = ((deg % 360) + 360) % 360;
  const operation = turns === 180 ? 'rotate180' : turns === 270 ? 'rotateCCW' : 'rotate';
  transformSelectionAbout(operation, (c, pivot) => {
    if (pivot) applySingletonWorldTransform(c, operation, pivot);
    else circuit.setTransform(c.refdes, { rotation: (((c.transform.rotation + deg) % 360) + 360) % 360 });
  });
}

/**
 * Mirror a selection about a world vertical (x) or horizontal (y) axis.
 * Copy ghosts and mixed selections share transformMixedSelection so their
 * mirrored halves follow the same world-space operation.
 */
function mirrorSelectionAbout(axis) {
  transformSelectionAbout(axis === 'x' ? 'mirrorX' : 'mirrorY', (c, pivot) => applySingletonWorldMirror(c, axis, pivot));
}

/** Rotate or mirror the selection: a copy ghost, several parts, or a mixed
 *  set as one world-space `operation`; parts alone each by `transformPart`
 *  (c, pivot), their nets following. A pivot is the cursor when a copy or
 *  move ghost is out. */
function transformSelectionAbout(operation, transformPart) {
  const inCopyGhost = drag?.mode === 'copyghost';
  const inMoveGhost = moveGhostActive();
  const pivot = inCopyGhost || inMoveGhost ? { x: snap(cursor.x), y: snap(cursor.y) } : null;
  if (inCopyGhost || multi.size > 1 || selectedWires.size || selectedWire || selectedNets.size || selectedLabels().some((l) => !l.owner) || carriesOwnWires()) {
    const changed = transformMixedSelection(
      operation,
      { recordHistory: !(inCopyGhost || inMoveGhost), center: pivot || singletonOrigin() },
    );
    if (changed && inCopyGhost) {
      refreshCopyGhostBase({ operation, pivot });
      cursor = pivot;
    } else if (changed && inMoveGhost) {
      cursor = pivot;
      recordMoveGhostMutation();
    }
    return;
  }
  const refs = selectedComps().map((c) => c.refdes);
  const beforeComponents = captureComponentTerminalPositions(circuit, refs);
  const beforeTerminals = captureNetTerminalPositions(circuit, refs);
  const apply = () => {
    for (const c of selectedComps()) transformPart(c, pivot);
    rerouteTouchedNets(refs, null, { fresh: true, beforeTerminals, terminalMoves: componentTerminalMoves(circuit, refs, beforeComponents) });
  };
  if (inMoveGhost) {
    apply();
    cursor = pivot;
    recordMoveGhostMutation();
  } else {
    commit(apply);
  }
}

/** World-space transform for a mixed component/label/wire selection. Attached
 * nets must be wholly selected (and all their terminals selected); otherwise a
 * transform can need unsafe detach/rubber-band semantics and is rejected. */
export function transformMixedSelection(operation, { recordHistory = true, center: pivot = null, translation = null } = {}) {
  const delta = translation && Number.isFinite(translation.dx) && Number.isFinite(translation.dy)
    ? { dx: snap(translation.dx), dy: snap(translation.dy) }
    : null;
  if (translation && (!delta || (delta.dx === 0 && delta.dy === 0))) return false;
  validateSelectedWires();
  // A component-set move ghost owns complete attached nets.
  const movingComponentSet = moveGhostActive() && selectedComps().length > 1;
  const keys = movingComponentSet ? new Set() : selectedWireKeys();
  const byNet = new Map();
  for (const key of keys) {
    const w = keyToWire(key);
    if (!byNet.has(w.netId)) byNet.set(w.netId, []);
    byNet.get(w.netId).push(w);
  }
  for (const [id, selectedParts] of byNet) {
    const net = circuit.nets.get(id);
    if (!net) continue;
    const all = net.paths().flatMap((p, branch) => p.slice(1).map((point, index) => ({
      point, key: `${id}:${branch}:${index + 1}`, previous: p[index],
    })).filter(({ point, previous }) => point.x !== previous.x || point.y !== previous.y).map(({ key }) => key));
    const complete = all.length === selectedParts.length && all.every((k) => keys.has(k));
    if (!complete || (net.terminals.length && !net.terminals.every((t) => multi.has(t.comp)))) {
      logLine(`Cannot turn or mirror only a part of net ${id}. Copy the part as a fragment first.`);
      return;
    }
  }
  const refs = selectedComps().map((c) => c.refdes);
  const selectedRefSet = new Set(refs);
  const beforeComponents = captureComponentTerminalPositions(circuit, refs);
  const beforeTerminals = captureNetTerminalPositions(circuit, refs);
  const geometryNetIds = new Set(byNet.keys());
  const canTransformNet = (net) => !net.terminals.length || net.terminals.every((t) => selectedRefSet.has(t.comp));
  for (const id of selectedNets) {
    const net = circuit.nets.get(id);
    if (!net) continue;
    if (!canTransformNet(net)) {
      logLine(`Cannot turn or mirror only a part of net ${id}. Select all of its components first.`);
      return;
    }
    if (net.paths().length) geometryNetIds.add(id);
  }
  // A complete net internal to a component set is part of that set even when
  // the user selected the components rather than clicking the wire itself.
  for (const id of netsTouching(refs)) {
    const net = circuit.nets.get(id);
    if (net && canTransformNet(net) && net.paths().length) geometryNetIds.add(id);
  }
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  const add = (r) => { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); };
  for (const c of selectedComps()) add(c.bboxWorld());
  for (const l of selectedLabels()) add(l.bbox());
  for (const id of geometryNetIds) {
    for (const p of circuit.nets.get(id)?.paths() || []) for (const point of p) add({ x: point.x, y: point.y, w: 0, h: 0 });
  }
  if (!Number.isFinite(x0)) return;
  const center = pivot || { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const before = snapshot();
  const savedSelection = {
    selected,
    multi: [...multi],
    selLabel,
    selLabels: [...selLabels],
    selectedNets: [...selectedNets],
    selectedWire: selectedWire ? { ...selectedWire } : null,
    selectedWires: [...selectedWires],
  };
  const restoreSelection = () => {
    const refs = savedSelection.multi.filter((ref) => circuit.components.has(ref));
    setSelection(refs, savedSelection.selected, true);
    const labels = savedSelection.selLabels.filter((id) => circuit.labels.has(id));
    setLabelSelection(labels, savedSelection.selLabel, true);
    selectedNets = new Set(savedSelection.selectedNets.filter((id) => circuit.nets.has(id)));
    selectedWires = new Set(savedSelection.selectedWires.filter((key) => wireSegmentAt(key)));
    selectedWire = savedSelection.selectedWire;
    validateSelectedWires();
    if (savedSelection.selectedWire && !selectedWire) syncSelectedWire();
  };
  try {
    const selectedAnnotationIds = new Set(selectedLabels().filter((l) => isShapeKind(l.kind)).map((l) => l.id));
    const deferredNetLabels = [];
    const turnedStubLabels = [];
    for (const c of selectedComps()) {
      c.transform = delta
        ? { ...c.transform, x: c.transform.x + delta.dx, y: c.transform.y + delta.dy }
        : transformComponentWorld(c.transform, center, operation);
      if (!delta) circuit.componentTurned(c.refdes);
    }
    const mapPoints = (points) => delta
      ? points.map((point) => ({ x: point.x + delta.dx, y: point.y + delta.dy }))
      : transformWorldPoints(points, center, operation);
    // A net label rides on its wire: each label of a net carried whole
    // goes with it, selected or not.
    const carriedLabels = new Set(selectedLabels());
    for (const l of circuit.labels.values()) if (l.netId && geometryNetIds.has(l.netId)) carriedLabels.add(l);
    for (const l of carriedLabels) {
      if (l.parent && selectedAnnotationIds.has(l.parent)) continue;
      if (l.owner && selectedRefSet.has(l.owner)) continue;
      const p = mapPoints([l.anchorWorld()])[0];
      if (l.netId) {
        if (delta && !geometryNetIds.has(l.netId)) {
          deferredNetLabels.push({ label: l, point: p, side: l.netSide });
        } else {
          // Net geometry is transformed above; assign the corresponding anchor
          // directly so moveTo cannot reject the valid transformed path.
          l.anchor = { x: snap(p.x), y: snap(p.y) };
          if (!delta && geometryNetIds.has(l.netId)) Object.assign(l, transformNetLabelPlacement(l, operation));
          if (!delta && operation.startsWith('rotate')) turnedStubLabels.push(l);
        }
      } else if (isShapeKind(l.kind)) {
        l.anchor = p;
        l.end = mapPoints([l.end])[0];
        if (l.points) l.points = mapPoints(l.points);
        l.textAnchor = mapPoints([l.textAnchor])[0];
        for (const child of circuit.labels.values()) {
          if (child.parent === l.id) child.anchor = mapPoints([child.anchor])[0];
        }
      } else {
        l.moveTo(p.x, p.y);
      }
    }
    for (const id of geometryNetIds) {
      const net = circuit.nets.get(id); if (!net) continue;
      const paths = net.paths().map((p) => mapPoints(p));
      net.branches = paths; net.route = paths[0] || null;
      net.junctions = net.junctions.map((p) => mapPoints([p])[0]);
    }
    if (delta && refs.length) {
      circuit.connectCoincident(refs);
    }
    // Complete net geometry inside the selection is part of the rigid set and
    // is never re-routed or reduced. Other touched nets are refreshed from
    // their terminals; a failed refresh aborts the entire transform.
    const transformed = geometryNetIds;
    for (const id of netsTouching(refs)) {
      const net = circuit.nets.get(id);
      if (net && !transformed.has(id)) {
        const terminalsChanged = !beforeTerminals.has(id)
          || beforeTerminals.get(id) !== netTerminalPositionKey(circuit, net);
        const routeArg = componentTerminalMoves(circuit, refs, beforeComponents);
        if (terminalsChanged && rerouteNet(net, routeArg) === false) {
          throw new Error(`there is no clear route for net ${id}. Move a part to make room.`);
        }
      }
    }
    if (delta) {
      const landed = [...geometryNetIds, ...netsTouching(refs)];
      circuit.reconnectCoincidentNets();
      circuit.teeTerminalsOntoWires(refs);
      circuit.teeWireEndsOntoWires(landed);
    }
    // A stub's label turned upright or back sits as a fresh stub's does:
    // above a level stub aligned toward its pin, beside an upright one.
    for (const label of turnedStubLabels) {
      const net = circuit.nets.get(label.netId);
      const path = net?.terminals.length === 1 ? net.paths() : null;
      if (path?.length !== 1 || path[0].length !== 2) continue;
      const pin = circuit.getComponent(net.terminals[0].comp).terminalWorld(net.terminals[0].term);
      const end = path[0].find((point) => point.x !== pin.x || point.y !== pin.y);
      const placement = end && stubLabelPlacement(circuit, net.terminals[0], end);
      if (placement && placement.anchor.x === label.anchor.x && placement.anchor.y === label.anchor.y) {
        label.netSide = placement.netSide;
        label.align = placement.align;
      }
    }
    for (const { label, point, side } of deferredNetLabels) {
      // The reroute above can have repaired the label onto the other side.
      if (side) label.netSide = side;
      if (!moveLabelSafely(label, point.x, point.y)) throw new Error(`unable to move net label ${label.id} safely`);
    }
    circuit.syncJunctionSolders();
    circuit.invalidateRoutingCache();
    if (recordHistory) recordHistoryEntry(before);
    markModelChanged();
    return true;
  } catch (err) {
    const keepMoveGhost = moveGhostActive() && !recordHistory;
    if (keepMoveGhost) {
      // Restore only the circuit payload so the move ghost can continue.
      circuit = reloadedCircuit(before);
      restoreSelection();
      rebaseMoveGhost();
    } else {
      applyJson(before);
      restoreSelection();
      // No half-completed drag or draft can retain references to the discarded
      // circuit instance. The normal key handler will render this restored state.
      drag = null;
    }
    markModelChanged();
    noteActionPrevented(err);
    return false;
  }
}

/** Reroute each net touching `refs` (part-moves.js), refusing the edit
 *  when one cannot follow. */
function rerouteTouchedNets(refs, moved, options = {}) {
  const id = rerouteTouchedNetsIn(circuit, refs, moved, options);
  if (id !== null) throw new Error(`there is no clear route for net ${id}. Move a part to make room.`);
}

/** A box that catches only some vertices of lines or arrows, and no whole
 *  object, picks those vertices, of any number of lines; Shift adds to the
 *  picks. Anything else is an ordinary selection box. */
function pickVerticesInBox(box, add) {
  const caught = boxSelectionContents(box.x0, box.y0, box.x1, box.y1);
  if (caught.refs.length || caught.labels.length || caught.nets.length || caught.wires.length) return false;
  const found = partialVertexPicks(circuit.labels.values(), box);
  if (!found.size) return false;
  const current = add ? vertexSelection() : null;
  // Shift keeps what was selected; vertices do not mix with whole objects,
  // except lines and arrows, whose vertices the picks then stand for.
  if (add && !current && (multi.size || selectedNets.size || selectedWires.size || [...selLabels].some((id) => !circuit.labels.get(id)?.points))) return false;
  const picks = new Map((current || []).map((pick) => [pick.label.id, new Set(pick.indices)]));
  for (const [id, indices] of found) picks.set(id, new Set([...(picks.get(id) || []), ...indices]));
  setVertexSelection(picks);
  const count = vertexCount(vertexSelection() || []);
  hintLine(`${count} ${count === 1 ? 'vertex' : 'vertices'} picked${picks.size > 1 ? ` on ${picks.size} lines` : ''} — drag one to move them together · Delete removes them · Shift+box adds more`);
  return true;
}

/** Delete all selected objects together in one undo step.  Selected whole nets
 *  are removed before segment cuts, so selecting both cannot leave fragments;
 *  touched-but-unselected nets are rerouted afterward. */
export function deleteSelection() {
  // A copy in hand goes, and its original stays. A move in hand goes back
  // first, so that undo gives the objects at their old place.
  const copying = ghostInHand()?.mode === 'copyghost';
  if (putBackGhost() && copying) return true;
  // Picked vertices go on their own; the line keeps the rest.
  const vertices = vertexSelection();
  if (vertices) {
    const stuck = vertices.find(({ label, indices }) => !label.canRemoveVertices(indices));
    if (stuck) {
      hintLine(`a ${stuck.label.kind} keeps at least two points — Escape, then Delete removes the whole ${stuck.label.kind}`);
      return false;
    }
    commit(() => { for (const { label, indices } of vertices) label.removeVertices(indices); });
    selectedVertices = null;
    const count = vertexCount(vertices);
    logLine(`removed ${count} ${count === 1 ? 'vertex' : 'vertices'}`);
    render();
    return true;
  }
  const comps = selectedComps();
  const labels = selectedLabels();
  const keys = selectedWireKeys();
  const netIds = [...selectedNets];
  if (!comps.length && !labels.length && !keys.size && !netIds.length) return false;
  const touched = netsTouching(comps.map((c) => c.refdes));
  commit(() => {
    // Remove whole nets first. This is important when Ctrl+A (or a mixed
    // selection) includes both a net and one of its wire segments: cutting
    // first can create split fragment nets that survive the whole-net delete.
    for (const id of netIds) if (circuit.nets.has(id)) circuit.removeNet(id);
    // Group cuts by net so each segment is applied against the same original
    // branch snapshot — indices never shift under one another.
    const byNet = new Map();
    for (const key of keys) {
      const w = keyToWire(key);
      if (!byNet.has(w.netId)) byNet.set(w.netId, []);
      byNet.get(w.netId).push({ branch: w.branch, segment: w.segment });
    }
    for (const [netId, segs] of byNet) {
      if (circuit.nets.get(netId)) circuit.deleteWireSegments(netId, segs);
    }
    for (const lab of labels) circuit.removeLabel(lab.id);
    // Net deletion can also remove captured junction solder components.
    for (const c of comps) {
      if (circuit.components.has(c.refdes)) circuit.removeComponent(c.refdes);
    }
    for (const id of touched) {
      if (netIds.includes(id)) continue;
      const net = circuit.nets.get(id);
      if (net) rerouteNet(net);
    }
    circuit.syncJunctionSolders();
  });
  clearCheckReport();
  selectedWire = null;
  selectedWires.clear();
  setSelection([]);
  setLabelSelection([]);
  selectedNets.clear();
  markModelChanged();
  return true;
}

/** A tap of Space: a labeled wire stub on each unconnected terminal of the
 * selected parts, skipping any that can short (core/stubs.js). */
export function stubSelection() {
  if (mode !== 'normal' || drag || hasWireDraft() || labelMode || moveMode || copyMode || deleteMode) return;
  const refs = selectedComps().map((c) => c.refdes);
  if (!refs.length) {
    hintLine('Space: select parts to add wire stubs to their unconnected terminals');
    return;
  }
  const out = commit(() => addTerminalStubs(circuit, refs));
  if (!out) return;
  const added = out.stubs.length ? `added ${out.stubs.length} wire stub${out.stubs.length === 1 ? '' : 's'}` : 'no unconnected terminals to stub';
  logLine(`${added}${out.skipped.length ? `; skipped ${out.skipped.join(', ')} (short circuit)` : ''}`);
  render();
}
/** How far a stroke catches a pin on screen, zoomed out, in pixels. */
const STROKE_REACH_PX = 40;

export function moveCursor(cellsX, cellsY) {
  edgePan.stop();
  cursorPlaced = true;
  const next = { x: snap(cursor.x + cellsX * GRID), y: snap(cursor.y + cellsY * GRID) };
  cursor = wire && terminalSnap ? terminalSnapWorld(next) : next;
  followCursor();
}

/** Fit the view to all contents (F), preserving the pane aspect ratio so the
 *  drawing always fills the space without distortion. */
// ----- view animation --------------------------------------------------------

function cycleSelection(dir) {
  const list = sortedComps();
  if (!list.length) {
    setSelection([]);
    render();
    return;
  }
  const idx = list.findIndex((c) => c.refdes === selected);
  const next = ((idx === -1 ? (dir > 0 ? -1 : 0) : idx) + dir + list.length) % list.length;
  selected = list[next].refdes;
  multi = new Set([selected]);
  const p = list[next].transform;
  cursor = { x: p.x, y: p.y };
  render();
}

export function cycleLabelSelection(dir, fromId = selectedLabel()?.id) {
  const labels = [...circuit.labels.values()].sort((a, b) => a.id.localeCompare(b.id));
  if (!labels.length) return;
  const idx = labels.findIndex((label) => label.id === fromId);
  const next = labels[((idx < 0 ? (dir > 0 ? -1 : 0) : idx) + dir + labels.length) % labels.length];
  setSelection([]);
  setLabelSelection([next.id]);
  const a = next.anchorWorld();
  cursor = { x: a.x, y: a.y };
  render();
}

// ----- beats ---------------------------------------------------------------------
// A beat is a view of the one drawing (core/beats.js). The editor shows one
// beat at a time: what it hides is faded but still selectable, and drawing
// edits still change the drawing, in each beat. View changes made on a beat
// -- h (show/hide), Shift+H (dim), s (switch position), the highlight tool --
// belong to that beat and carry on to the following beats that looked the same.

installBeatsUi();
installSketchUi();

/**
 * Commit the current insert-mode ghost at the cursor. Stays on the same
 * pendingPlace so the user can place several of the same component in a row.
 */
/** The world transform of the armed component ghost. */
const placementDefs = new Map();

/**
 * The symbol a new part of `type` will have after placed: its registry
 * definition, or for a part sized per instance (a transfer-function box
 * fitted to its default equation) that size, so the ghost, its splice, and
 * its pin joins are where the placed part's pins will be.
 */
function placementDef(type) {
  if (!placementDefs.has(type)) {
    const def = getSymbol(type);
    let placed = def;
    if (Object.hasOwn(TRANSFER_FUNCTION_TYPES, type)) {
      const { w, h } = new Circuit().addComponent(type).bodySize;
      if (w !== def.bbox.w || h !== def.bbox.h) {
        const box = { x: -w / 2, y: -h / 2, w, h };
        placed = {
          ...def,
          bbox: box,
          terminals: def.terminals.map((terminal) => ({ ...terminal, x: Math.sign(terminal.x) * w / 2 })),
          graphics: def.graphics.map((g) => (g.kind === 'rect' ? { ...g, ...box } : g)),
        };
      }
    }
    placementDefs.set(type, placed);
  }
  return placementDefs.get(type);
}

/** A signal-flow part's series pins, when they are an input and an output. */
function signalPins(def) {
  const pins = (seriesTerminalNames(def) || []).map((name) => def.terminals.find((t) => t.name === name));
  const input = pins.find((t) => t?.signalRole === 'input');
  const output = pins.find((t) => t?.signalRole === 'output');
  return input && output ? { in: input, out: output } : null;
}

/** What drives a net, as points: a signal-flow output pin or an input port. */
function signalDriverPoints(net) {
  return net.terminals.flatMap(({ comp, term }) => {
    const component = circuit.components.get(comp);
    const def = component?.terminalDefs.find((t) => t.name === term);
    return def?.signalRole === 'output' || component?.type === 'input' ? [component.terminalWorld(term)] : [];
  });
}

/**
 * A signal-flow part held over a wire, not yet turned by hand: the rotation
 * that splices it along the wire, its input toward the signal's source.
 */
function signalSpliceTransform(def) {
  const pins = signalPins(def);
  if (!pins) return null;
  const paths = managedWirePaths();
  const at = (rotation) => {
    const transform = { x: cursor.x, y: cursor.y, rotation, mirrorX: false, mirrorY: false };
    return { in: applyTransform(transform, pins.in.x, pins.in.y), out: applyTransform(transform, pins.out.x, pins.out.y) };
  };
  const upstream = (target) => {
    const net = circuit.nets.get(target.netId);
    return net ? upstreamEnd(target, net.paths(), signalDriverPoints(net)) : null;
  };
  const found = signalSpliceRotation(at, paths, upstream);
  return found ? { x: cursor.x, y: cursor.y, rotation: found.rotation, mirrorX: false, mirrorY: false } : null;
}

function pendingTransform() {
  if (pendingPlace?.kind !== 'component') return null;
  let def;
  try { def = placementDef(pendingPlace.type); } catch { return null; }
  // A rail marker dropped on a pin hangs the way the pin leads out, as one
  // wired to a pin does, until it is turned by hand.
  const untouched = !pendingPlace.rotation && pendingPlace.mirrorX === null && pendingPlace.mirrorY === null;
  if (untouched && PIN_RAIL_TYPES.includes(pendingPlace.type)) {
    const hit = matchAt(cursor.x, cursor.y);
    if (hit?.term) {
      const { dir } = pinEscape(circuit, { comp: hit.refdes, term: hit.term });
      return { x: cursor.x, y: cursor.y, rotation: railRotation(pendingPlace.type, dir), mirrorX: false, mirrorY: false };
    }
  }
  // A signal-flow part over a wire lies along it the way the signal goes.
  if (untouched) {
    const along = signalSpliceTransform(def);
    if (along) return along;
  }
  return {
    x: cursor.x,
    y: cursor.y,
    rotation: pendingPlace.rotation || 0,
    mirrorX: pendingPlace.mirrorX !== null ? !!pendingPlace.mirrorX : !!def.defaultMirrorX,
    mirrorY: pendingPlace.mirrorY !== null ? !!pendingPlace.mirrorY : !!def.defaultMirrorY,
  };
}

/**
 * The points where the parts being placed, moved, or copied will join
 * something on commit: another part's pin, or a free wire end. The commit
 * paths connect exactly these (connectCoincident, reconnectCoincidentNets);
 * the snap layer rings them first so the join is never a surprise.
 */
export function placementJoinPoints() {
  let carried = new Set();
  const pins = [];
  if (mode === 'insert' && pendingPlace?.kind === 'component') {
    let def;
    try { def = placementDef(pendingPlace.type); } catch { return []; }
    const base = pendingTransform();
    for (const transform of [base, symmetryTwin(base)].filter(Boolean)) {
      for (const t of def.terminals || []) pins.push({ ...applyTransform(transform, t.x, t.y), netId: null });
    }
  } else if (drag?.mode === 'move' || (drag?.mode === 'copyghost' && drag.ghost)) {
    carried = new Set(drag.mode === 'move'
      ? [...(drag.origins?.keys?.() || [])]
      : [...drag.ghost.refs, ...(drag.ghost.mirror?.refs || [])]);
    for (const refdes of carried) {
      const component = circuit.components.get(refdes);
      if (!component) continue;
      for (const t of component.worldTerminals()) {
        pins.push({ x: t.x, y: t.y, netId: circuit.netOfTerminal({ comp: refdes, term: t.name })?.id || null });
      }
    }
  }
  return pinJoinPoints(circuit, pins, carried);
}

/** The mirrored twin of one ghost transform, or null when symmetry is not
 *  armed, has no direction yet, or the ghost sits on the axis itself -- there
 *  is no pair to place when both halves can land on the same square. */
/** The axis in the drawing's own terms, for example `x=0`. */
export function symmetryAxisText() {
  if (!symmetry?.operation) return '';
  return symmetry.operation === 'mirrorX' ? `x=${symmetry.pin.x}` : `y=${symmetry.pin.y}`;
}

export function symmetryTwin(base = pendingTransform()) {
  if (!base || !symmetry?.operation) return null;
  const twin = transformComponentWorld(base, symmetry.pin, symmetry.operation);
  return twin.x === base.x && twin.y === base.y ? null : twin;
}

/** Copy ghosts preserve the pointer as their drag anchor, but symmetry must
 *  read from the copied component set: a single device uses its origin, and
 *  a multi-device copy uses the midpoint of its component origins. For a
 *  non-component selection there is no symbol origin, so keep the pointer
 *  anchor as the sensible fallback. */
function copyGhostSymmetryPin() {
  const components = (drag?.ghost?.refs || [])
    .map((ref) => circuit.components.get(ref))
    .filter(Boolean);
  if (components.length === 1) {
    return { x: components[0].transform.x, y: components[0].transform.y };
  }
  if (components.length > 1) {
    const x0 = Math.min(...components.map((component) => component.transform.x));
    const x1 = Math.max(...components.map((component) => component.transform.x));
    const y0 = Math.min(...components.map((component) => component.transform.y));
    const y1 = Math.max(...components.map((component) => component.transform.y));
    return { x: snap((x0 + x1) / 2), y: snap((y0 + y1) / 2) };
  }
  return { ...cursor };
}

/** Point the mirror at whichever way the cursor has traveled after Alt went
 *  down. Called from the render path, so it follows the cursor however it
 *  moved -- pointer, arrow keys, or a view change.
 *
 *  Placing a pair settles it: a symmetric circuit has one axis, and the next
 *  pair of a differential stage goes above or below the first -- which is
 *  movement along the axis, and can otherwise turn the mirror ninety
 *  degrees just as the second pair is being positioned. Until a pair is
 *  committed it still follows the cursor, so a first move in the wrong
 *  direction costs nothing. */
export function syncSymmetryOperation() {
  if (!symmetry || symmetry.settled) return;
  if (symmetry.waitingForMotion) return;
  // A copy can be armed from an arbitrary point in a multi-device selection.
  // Choose the axis from the post-Alt drag direction, not from that click's
  // offset to the selection center or first component.
  const directionPin = symmetry.armedCursor || symmetry.pin;
  symmetry.operation = symmetryOperation(directionPin, cursor, symmetry.operation);
  // A copy ghost is already committed, so the first move off the axis says
  // where the mirror goes; a later turn must not swing it.
  if (symmetry.operation && drag?.mode === 'copyghost') symmetry.settled = true;
}

/** Drop the mirrored ghost and forget the axis it was about. Releasing the
 *  modifier only does the first half; this is for a dropped ghost. */
export function clearSymmetry() {
  dropCopyGhostMirror();
  symmetry = null;
  symmetryMemory = null;
}

/** Arm or drop symmetric placement. It belongs to a component ghost only.
 *  Releasing the modifier takes the twin away but keeps a settled axis, so a
 *  transform between two pairs costs nothing: the next press resumes it. */
export function setSymmetry(on) {
  const armed = (mode === 'insert' && pendingPlace?.kind === 'component')
    || drag?.mode === 'copyghost';
  if (on && armed && !symmetry) {
    const pin = drag?.mode === 'copyghost' ? copyGhostSymmetryPin() : { ...cursor };
    symmetry = symmetryMemory
      ? { pin: { ...symmetryMemory.pin }, operation: symmetryMemory.operation, settled: true }
      : {
          pin,
          operation: null,
          waitingForMotion: drag?.mode === 'copyghost',
          armedCursor: drag?.mode === 'copyghost' ? { ...cursor } : null,
        };
    noteTip('symmetry');
    logLine(symmetryMemory
      ? `symmetry axis resumed about ${symmetryAxisText()}`
      : `symmetry axis at (${cursor.x},${cursor.y}) · move off it to mirror · release Alt to drop`);
  } else if (!on && symmetry) {
    dropCopyGhostMirror();
    symmetry = null;
  } else return false;
  render();
  return true;
}

/** When Alt is held in managed Wire mode, the pointer cursor follows the
 * nearest component terminal. It is a hold-only aid and never changes the
 * committed document. */
function setTerminalSnap(on) {
  const next = !!on && !!wire;
  if (terminalSnap === next) return false;
  terminalSnap = next;
  if (next) noteTip('terminal-snap');
  render();
  return true;
}

// ----- splice into wire -------------------------------------------------------
// A part whose two free series pins (both pins of a two-terminal part, or a
// transistor's drain/source or collector/emitter) land on one straight managed
// wire segment is inserted in series: the span between those pins is cut.

function managedWirePaths() {
  return [...circuit.nets.values()]
    .flatMap((net) => net.paths().map((pts, branch) => ({ netId: net.id, branch, pts })));
}

/** World points of a part's series pins under `transform`, or null.
 *  `terminals` are where they are on this part (a sized box moves them). */
function seriesPinPoints(def, transform, terminals = def.terminals) {
  const names = seriesTerminalNames(def);
  if (!names) return null;
  return terminals.filter((t) => names.includes(t.name)).map((t) => applyTransform(transform, t.x, t.y));
}

/** The segment a part's free series pins can splice into. For a placed part
 * (`refdes`), a series pin that is already connected rules the splice out. */
function spliceTargetFor(points, refdes = null) {
  if (points?.length !== 2) return null;
  if (refdes) {
    const names = seriesTerminalNames(circuit.components.get(refdes)?.def) || [];
    if (names.some((term) => circuit.netOfTerminal({ comp: refdes, term }))) return null;
  }
  return spliceCandidate(points, managedWirePaths());
}

export function spliceIfOnWire(comp) {
  if (!comp) return false;
  const points = seriesPinPoints(comp.def, comp.transform, comp.terminalDefs);
  const target = spliceTargetFor(points, comp.refdes);
  if (!target) return false;
  const name = circuit.nets.get(target.netId)?.name || target.netId;
  circuit.spliceIntoSegment(comp.refdes, target.netId, target.branch, target.segment);
  logLine(`spliced ${comp.refdes} into ${name}`);
  return true;
}

/** Highlight for the wire a ghost or a dragged part can splice into. */
export function splicePreviewTarget(ghost) {
  if (ghost?.def) {
    const t = { x: ghost.x, y: ghost.y, rotation: ghost.rotation, mirrorX: ghost.mirrorX, mirrorY: ghost.mirrorY };
    return spliceTargetFor(seriesPinPoints(ghost.def, t));
  }
  if (drag?.mode === 'move' && drag.moved && !drag.detached && drag.origins?.size === 1) {
    const refdes = [...drag.origins.keys()][0];
    const comp = circuit.components.get(refdes);
    if (!comp) return null;
    return spliceTargetFor(seriesPinPoints(comp.def, comp.transform, comp.terminalDefs), refdes);
  }
  // A lone part's copy ghost splices on commit (copy-paste.js commitCopyGhost).
  if (drag?.mode === 'copyghost' && drag.ghost?.refs?.length === 1 && !drag.ghost.mirror) {
    const comp = circuit.components.get(drag.ghost.refs[0]);
    if (comp) return spliceTargetFor(seriesPinPoints(comp.def, comp.transform, comp.terminalDefs), comp.refdes);
  }
  return null;
}

// What follows each placement, in its commit (`handler(parts)`): a port
// placed by p takes its name (port-tool.js).
const placedHandlers = [];
export function onPartsPlaced(handler) {
  placedHandlers.push(handler);
}

/** Refuse parts of `type` at `placements` whose body is on another part: a
 *  second click at one place put a hidden copy on the first. */
export function refuseStacked(type, placements) {
  if (type === 'solder') return;
  const { bbox } = placementDef(type);
  const bodies = placements.map((t) => transformRect(t, bbox));
  for (const body of bodies) {
    const under = circuit.partUnder(body);
    if (under) throw new Error(`the part is on ${under.refdes}. Move it to a free place`);
  }
  if (bodies.length === 2 && rectsOverlap(...bodies)) throw new Error('the part is on its mirrored twin. Move it from the axis');
}

export function placePending() {
  if (!pendingPlace) return;
  if (pendingPlace.kind === 'label') {
    const label = circuit.addLabel({ text: 'label', x: cursor.x, y: cursor.y, align: 'center' });
    setSelection([]);
    setLabelSelection([label.id]);
    logLine(`Added a label.`);
    rememberInsertType('label');
  } else {
    // One placement, or a mirrored pair when symmetry is armed. Both halves
    // land in the same commit, so the pair is one undo.
    const twin = symmetryTwin();
    const placements = [pendingTransform(), ...(twin ? [twin] : [])].filter(Boolean);
    refuseStacked(pendingPlace.type, placements);
    const repeatType = !twin && [...circuit.components.values()].some((c) => c.type === pendingPlace.type);
    const placed = placements.map((t) => circuit.addComponent(pendingPlace.type, {
      x: t.x,
      y: t.y,
      rotation: t.rotation,
      mirrorX: t.mirrorX,
      mirrorY: t.mirrorY,
      noLabel: false,
    }));
    // A lone part dropped with its series pins along a wire is spliced into it.
    if (placed.length === 1) spliceIfOnWire(placed[0]);
    // Treat a committed insertion exactly like a component move/copy that
    // lands on existing connectivity. `addComponent` joins coincident pins,
    // when the follow-up pass also attaches a new terminal to a wire endpoint
    // and repairs any split net pieces at the landing point.
    for (const comp of placed) circuit.connectCoincident(comp.refdes);
    circuit.reconnectCoincidentNets();
    // A pin dropped on the middle of a wire tees into it.
    circuit.teeTerminalsOntoWires(placed.map((comp) => comp.refdes));
    circuit.ensureUniqueTerminals(placed.map((comp) => comp.refdes));
    for (const handler of placedHandlers) handler(placed);
    // A solder dot placed on a crossing shorts the nets there. With several
    // given names the dot waits (unsynced) for the user's name choice.
    const awaitingName = placed.some((comp) => comp.type === 'solder' && shortNetsAtPlacedSolder(comp));
    if (!awaitingName) circuit.syncJunctionSolders();
    // A committed placement is acknowledged by the landing flash; it does not
    // take over the selection, so repeated placement never carries a halo.
    setSelection([]);
    if (placed.length > 1) {
      // Mirrored pairs placed one at a time, without the axis held: the
      // symmetry axis draws a whole side.
      if (!axisPlacement()) noteTip('mirrored-pair');
      symmetry.settled = true;
      symmetryMemory = { pin: { ...symmetry.pin }, operation: symmetry.operation };
    }
    logLine(placed.length > 1
      ? `placed ${placed.map((comp) => comp.refdes).join(' and ')} (${pendingPlace.type}) mirrored about ${symmetryAxisText()}`
      : `placed ${placed[0].refdes} (${pendingPlace.type}) @ (${cursor.x},${cursor.y})`);
    rememberInsertType(pendingPlace.type);
    // A second part of a kind is where a mirrored twin can have helped.
    if (repeatType && !isReferenceMarker(placed[0]) && !INTERFACE_PIN_TYPES.has(pendingPlace.type)
      && !['solder', 'block'].includes(pendingPlace.type)) noteTip('place-repeat');
  }
  if (pendingPlace) pendingPlace.startWorld = { ...cursor };
}

// ----- render -----------------------------------------------------------

/** Recompute collinear overlaps between different nets' wires (B4), and the
 *  pins that no wire of their net reaches. Runs only
 *  when `wiresDirty` says the wire geometry changed after the last frame. */
function updateNetWarnings() {
  const nets = [...circuit.nets.values()].map((n) => ({ id: n.id, paths: n.paths() }));
  netWarnings = crossNetOverlaps(nets);
  unrouted = unroutedPins(circuit);
  if (!previewTransaction) unroutedSettled = unrouted;
}

/** Say it one time when an edit leaves a pin with no wire. The ring and the
 *  status line then stay until the pin has its wire. */
function noteNewUnrouted() {
  const before = new Set(unroutedSettled.map(({ ref }) => ref));
  const pins = unroutedPins(circuit).filter(({ ref }) => !before.has(ref));
  if (pins.length) logLine(unroutedText(pins), 'status');
}

let documentSurfaceShown = false;

function syncDocumentSurface() {
  // Reveal the schematic surface one time. Later visibility belongs to each
  // control's owner: unhiding here on each repaint flip-flopped the align
  // panel against updateAlignControls, re-laying out the side panel per frame.
  if (!documentSurfaceShown) {
    documentSurfaceShown = true;
    for (const element of document.querySelectorAll('[data-doc-kind]')) {
      element.hidden = false;
    }
  }
  // Each repaint calls this. Write only real changes: rewriting the toolbar
  // heading's text is a DOM mutation, and the toolbar's overflow observer
  // answers each one with a forced layout.
  const heading = document.getElementById('mode-heading');
  if (heading && heading.textContent !== 'Schematic tools') heading.textContent = 'Schematic tools';
  const placeholder = 'Search actions or type a command (move R1 120 80)';
  if (cmdInput && cmdInput.placeholder !== placeholder) cmdInput.placeholder = placeholder;
  const netLabelButton = document.getElementById('btn-mode-net-label');
  if (netLabelButton && netLabelButton.title !== 'Net label (l)') {
    netLabelButton.title = 'Net label (l)';
    netLabelButton.setAttribute('aria-label', 'Place a label on a physical wire');
  }
}

function selectionCenterBounds() {
  let bounds = null;
  const includeRect = (rect) => {
    if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return;
    const x0 = rect.x;
    const y0 = rect.y;
    const x1 = rect.x + rect.w;
    const y1 = rect.y + rect.h;
    if (!bounds) bounds = { x: x0, y: y0, w: rect.w, h: rect.h };
    else {
      const bx1 = bounds.x + bounds.w;
      const by1 = bounds.y + bounds.h;
      bounds.x = Math.min(bounds.x, x0);
      bounds.y = Math.min(bounds.y, y0);
      bounds.w = Math.max(bx1, x1) - bounds.x;
      bounds.h = Math.max(by1, y1) - bounds.y;
    }
  };
  const includePoint = (point) => point && includeRect({ x: point.x, y: point.y, w: 0, h: 0 });

  const refs = new Set([...multi, ...(selected ? [selected] : [])]);
  for (const ref of refs) includeRect(circuit.components.get(ref)?.bboxWorld());
  for (const id of selLabels) includeRect(circuit.labels.get(id)?.bbox());

  for (const id of selectedNets) {
    const net = circuit.nets.get(id);
    if (!net) continue;
    const paths = net.paths();
    for (const path of paths) for (const point of path || []) includePoint(point);
    if (!paths.length) for (const point of net.terminalWorlds?.() || []) includePoint(point);
  }

  for (const key of selectedWireKeys()) {
    const wire = keyToWire(key);
    const path = circuit.nets.get(wire.netId)?.paths()?.[wire.branch];
    const a = path?.[wire.segment - 1];
    const b = path?.[wire.segment];
    if (!a || !b) continue;
    includeRect({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  }
  return bounds;
}

function syncEmptyState() {
  const card = document.getElementById('empty-state');
  if (!card) return;
  const empty = !circuit.components.size && !circuit.labels.size && !circuit.nets.size;
  setHidden(card, !empty || mode === 'insert' || !!wire || !!labelMode || !!tutorial);
  if (card.hidden) return;
  card.querySelector('.empty-state-title').textContent = 'Empty schematic';
  syncRecentDesigns(card);
  card.querySelector('[data-empty-action="wire"] .empty-state-text').textContent = 'Draw a wire';
  card.querySelector('[data-empty-action="place"] .empty-state-text').textContent = 'Insert a component';
}

const RECENT_SHOWN = 4;

/** The empty card's recent designs: the workspace's last saved, newest
 *  first, a click opening one. */
function syncRecentDesigns(card) {
  const list = card.querySelector('.empty-state-recent');
  if (!list) return;
  const designs = (editor.workspaceState?.documents || [])
    .filter((doc) => doc.kind === 'circuit' && doc.path !== editor.currentDocumentPath)
    .map((doc) => ({ doc, time: revisionTime(doc.revision) ?? 0 }))
    .sort((a, b) => b.time - a.time)
    .slice(0, RECENT_SHOWN);
  const key = designs.map(({ doc }) => doc.path).join('\n');
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.hidden = !designs.length;
  list.replaceChildren(
    ...(designs.length ? [Object.assign(document.createElement('p'), { className: 'empty-state-heading', textContent: 'Recent designs' })] : []),
    ...designs.map(({ doc, time }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.recentPath = doc.path;
      button.title = doc.path;
      const name = Object.assign(document.createElement('span'), { className: 'empty-state-text', textContent: doc.name });
      const when = Object.assign(document.createElement('span'), { className: 'empty-state-when', textContent: time ? formatModifiedTime(time) : '' });
      button.append(name, when);
      return button;
    }),
  );
}

/** Call `handler()` whenever another document is shown, after it is in place. */
export function onDocumentShown(handler) {
  documentShownHandlers.push(handler);
}

function syncShownDocument() {
  if (documentGeneration === shownGeneration) return;
  shownGeneration = documentGeneration;
  for (const handler of documentShownHandlers) handler();
}

// What follows the drawing after each render: afterRender.
const renderWatchers = new Set();

/** Run `watcher()` after each render (a floating window that follows the
 *  drawing: its plot undone or deleted). Returns a function that stops it. */
export function afterRender(watcher) {
  renderWatchers.add(watcher);
  return () => renderWatchers.delete(watcher);
}

/** Dim the toolbars when the hand is on the drawing (chrome-quiet.js). */
function syncQuiet() {
  syncChromeQuiet(drag, wire, usingTouch() && !fingerDown());
}

export function render() {
  // An edit mirrored about the symmetry axis is drawn one time, after the mirror.
  if (renderWaitsForMirror()) return;
  syncShownDocument();
  syncDocumentSurface();
  syncEmptyState();
  syncTutorial();
  syncViewToPane();
  syncQuiet();
  dropGoneSelection();
  // An open inline editor sits over its text at the current zoom and pan.
  inlineInput?.relayout?.();
  // A context menu is independent of canvas repainting. Closing it here made
  // it vanish on the first pointer move after opening it.
  syncSelectedNetSolders();
  updateStyleControls();
  updateAlignControls();
  validateSelectedWires();
  if (wiresDirty) {
    updateNetWarnings();
    wiresDirty = false;
  }
  // A change of the settings alone (notes typed, a slider moved) leaves the
  // drawing and the panel's lists as they were: they are not built again.
  if (!revisionCurrent(drawingRevision)) drawingRevision = modelRevision;
  const modelKey = drawingRevision;
  const canvasModelKey = previewTransaction ? `${modelKey}:preview:${previewRevision}` : modelKey;
  renderCanvas(canvasModelKey);
  // The panel's lists are built for the drawing; a change of the selection
  // alone marks their rows again. They show no places: a drag of a label or a
  // wire leaves them as they are until the drop.
  const nextPanelStateKey = drag?.moved && panelStateKey ? panelStateKey : String(modelKey);
  const nextPanelSelectionKey = `${selected || ''}|${selLabel || ''}|${[...multi].join(',')}|${[...selLabels].join(',')}|${[...selectedNets].join(',')}`;
  if (nextPanelStateKey !== panelStateKey) {
    panelStateKey = nextPanelStateKey;
    panelSelectionKey = nextPanelSelectionKey;
    renderTextMatches();
    renderComponents();
    renderNets();
    renderDetail();
  } else if (nextPanelSelectionKey !== panelSelectionKey) {
    panelSelectionKey = nextPanelSelectionKey;
    syncPanelSelection();
    renderDetail();
  }
  renderTagsField();
  renderNotesWindow();
  renderHistoryWindow();
  renderSizingWindow();
  renderCheckSummary();
  syncAnalysisDock();
  renderBeatStrip();
  syncTimingEditor();
  renderStatus();
  renderSaveState();
  updateInsertMenu();
  for (const watcher of renderWatchers) watcher();
  if (window.__app) {
    window.__app.renders.push({ t: performance.now(), view: { ...view } });
    if (window.__app.renders.length > 500) window.__app.renders.shift();
  }
}

export function draftRoutePath(draft, to = cursor) {
  if (!draft?.source) return undefined;
  const from = wireOrigin(draft.source);
  if (!from) return undefined;
  const endpoints = [from, ...(draft.points || []), to].map((p) => ({ x: snap(p.x), y: snap(p.y) }));
  const allowDiagonal = draft.routeStyle === 'diagonal';
  const sourceNetId = draft.source.netId ||
    (draft.source.refdes ? circuit.netOfTerminal(`${draft.source.refdes}.${draft.source.term}`)?.id : null);
  // The destination can already belong to a net when the source terminal is
  // still unconnected. Exclude both sides from the preview environment: a
  // same-net branch is allowed to meet its existing geometry, and the commit
  // path will splice it at the selected terminal/wire target. Without this,
  // the preview treats the destination net as an obstacle and rejects valid
  // terminal orders such as M3 -> M1 after M2 -> M1.
  // A free wire end is met at its tip, never along its wire, so a draft
  // from or to one keeps that wire as an obstacle.
  const openEnds = circuit.openWireEnds();
  const isOpenEnd = (p, netId) => openEnds.some((end) => end.netId === netId && end.point.x === p.x && end.point.y === p.y);
  const excludedNets = new Set(sourceNetId && !isOpenEnd(endpoints[0], sourceNetId) ? [sourceNetId] : []);
  for (const component of circuit.components.values()) {
    for (const terminal of component.worldTerminals()) {
      if (terminal.x !== endpoints.at(-1).x || terminal.y !== endpoints.at(-1).y) continue;
      const net = circuit.netOfTerminal({ comp: component.refdes, term: terminal.name });
      if (net) excludedNets.add(net.id);
    }
  }
  for (const net of circuit.nets.values()) {
    if (isOpenEnd(endpoints.at(-1), net.id)) continue;
    if (net.paths().some((path) => pointOnPath(endpoints.at(-1), path))) excludedNets.add(net.id);
  }
  const env = circuit._netEnv(excludedNets);
  const atPin = !!draft.source.refdes && env.pins.has(`${endpoints.at(-1).x},${endpoints.at(-1).y}`);
  // Diagonal drafts use the model's own geometry: literal legs between clicked
  // points, auto-routed legs at pins.
  if (allowDiagonal) return diagonalDraftPath(circuit, endpoints, env) || undefined;
  const path = [endpoints[0]];
  const route = (a, b) => centredRoute(a, b, { ...env, allowDiagonal: false });
  for (let i = 1; i < endpoints.length; i++) {
    // Keep the interactive suggestion centered when several safe orthogonal
    // channels are otherwise equivalent; Enter commits this same path.
    let leg = route(endpoints[i - 1], endpoints[i]) ?? (atPin && endpoints.length === 2 ? pairRoute(...endpoints, env) : null);
    if (!leg) return undefined;
    if (draft.flipCorner && i === endpoints.length - 1) leg = flippedCornerLeg(leg, route) || leg;
    for (const point of leg.slice(1)) path.push({ ...point });
  }
  return path;
}

/** The same leg turning the other way first: through the opposite corner of
 * its bounding box. Null when that corner cannot be routed safely. */
function flippedCornerLeg(leg, route) {
  const a = leg[0];
  const b = leg.at(-1);
  if (a.x === b.x || a.y === b.y || leg.length < 2) return null;
  const firstHorizontal = leg[1].y === a.y;
  const corner = firstHorizontal ? { x: a.x, y: b.y } : { x: b.x, y: a.y };
  const first = route(a, corner);
  const second = route(corner, b);
  return first && second ? [...first, ...second.slice(1)] : null;
}

function draftWirePreview(draft) {
  const pts = draftRoutePath(draft, cursor);
  if (!pts) return undefined;
  return { from: pts[0], to: pts[pts.length - 1], pts };
}

// Columns of left-aligned math labels placed from the model's estimate (a
// graph's legend): one time each label is measured, each is moved so their left
// edges line up at `left` and they stack down from `top`, a `gap` apart. A
// column settles one time and is forgotten, so moving its labels later sticks.
let labelColumns = [];

/** Line up `ids` (math labels) at `left`, stacking down from `top`, after
 *  measured -- or where `place(labels)` says then ({ x, y }: a figure
 *  packed again at its measured size). */
export function alignLabelColumn(ids, { left, top, gap = 0, place = null, settled = null, shift = {} }) {
  // Labels of one parent (a plot's legend) keep their place against it:
  // the plot moved before they are measured (Arrange), they go with it.
  const parents = new Set(ids.map((id) => circuit.labels.get(id)?.parent));
  const parent = parents.size === 1 ? circuit.labels.get([...parents][0]) : null;
  const from = parent ? { id: parent.id, x: parent.anchor.x, y: parent.anchor.y } : null;
  labelColumns.push({ ids: [...ids], left, top, gap, place, settled, shift, from });
}

/** A plot with rows of panes resized: its legend by its rows again. */
function restackPlotRows(label) {
  if (hasPanes(label.plot)) stackPlotLegend(circuit, label);
}

/** A plot's legend `labels` stacked after the browser has measured them,
 *  from `corner` (where they cover now when not given). */
export function alignLegendColumn(labels, corner = labelsCorner(labels)) {
  if (labels.length && corner) alignLabelColumn(labels.map((label) => label.id), { left: corner.x, top: corner.y });
}

function reflowLabelColumns() {
  if (!labelColumns.length) return false;
  let moved = false;
  labelColumns = labelColumns.filter((column) => {
    const labels = column.ids.map((id) => circuit.labels.get(id));
    if (labels.some((label) => !label)) return false;
    if (!labels.every((label) => label._renderedTextBounds?.w > 0)) return true;
    // Placing it can move other figures to make room (figures.js).
    const parent = column.from && circuit.labels.get(column.from.id);
    const shifted = parent ? { x: parent.anchor.x - column.from.x, y: parent.anchor.y - column.from.y } : { x: 0, y: 0 };
    const corner = column.place?.(labels) || { x: column.left + shifted.x, y: column.top + shifted.y };
    if (column.place) moved = true;
    // A plot's whole legend: each row of panes' entries by that row.
    const stack = parent?.plot && labels.length === circuit.plotLegend(parent).length
      ? plotLegendStack(circuit, parent, labels)
      : labels.map((label) => ({ label }));
    // `shift`: a label set off from the column's edge (a plot's note).
    const placed = stackLabels(stack.map((entry) => ({ ...entry, shift: column.shift[entry.label.id] || 0 })), corner, { gap: column.gap });
    if (placed.moved) moved = true;
    column.settled?.();
    return false;
  });
  // A layout correction, not an edit: the annotate it finishes is the undo entry.
  if (moved) markModelChanged(false);
  return moved;
}

// A math label is measured one time per text, and its size comes from the math
// font's metrics — so measuring before that webfont arrives locks in a box
// built from the fallback (or from the invisible `font-display: block`
// period), which then clips the glyphs for the rest of the session. Hold math
// measurement until the face is ready, then let each math label measure
// again. Without the Font Loading API, measure as before.
const MATH_FONT_PROBE = `${LABEL_FONT_SIZE}px "${MATH_FONT_NAME}"`;
let mathFontReady = !document.fonts || document.fonts.check(MATH_FONT_PROBE);

if (!mathFontReady) {
  const releaseMathMeasurement = () => {
    if (mathFontReady) return;
    mathFontReady = true;
    for (const label of circuit.labels.values()) if (label.math) label.clearMeasuredTextBounds();
    scheduleMeasuredLabelRender();
  };
  // Release on failure too: a fallback-metric box beats never measuring.
  document.fonts.load(MATH_FONT_PROBE).then(releaseMathMeasurement, releaseMathMeasurement);
}

/** What a double-click on a label opens: a plot's settings, a picture's
 *  options, a parts table the sizing window (on the part of the row at
 *  `world`), else its text in place. */
function editLabelOpened(label, world = null) {
  // A plot opens its settings (a Bode sketch has none): never its box's text.
  if (label.plot) {
    if (takesFileTraces(label)) openPlotSettings(label);
  } else if (label.image) openPictureOptions(label);
  else if (label.table) {
    label.syncTableBox();
    showSizing(world ? partsTableRowAt(circuit, label, world) : null);
  } else inlineEditLabel(label, world ? { at: worldToClient(world.x, world.y) } : {});
}

// A label's anchor is the center of its box, but for an aligned free
// annotation the meaning is its aligned edge: analysis annotations are placed
// flush with the figure's left edge. Re-measuring — a font change, new browser
// metrics — then slides that edge by half the width change, which is what
// makes a saved equation stack drift sideways when it is reopened. Box widths
// are even cell multiples, so half a change stays on the grid.
function keepAlignedEdge(label, before) {
  if (label.netId || label.owner) return; // anchored to a wire or a component
  // A plot's legend entry keeps its left edge, beside the plot.
  if (label.role === PLOT_LEGEND_ROLE) {
    const dx = before.x - label.bbox().x;
    if (dx) label.moveTo(label.anchorWorld().x + dx, label.anchorWorld().y);
    return;
  }
  const parent = label.parent ? circuit.labels.get(label.parent) : null;
  const reach = parent ? annotationReach(parent) : null;
  if (reach) {
    const { dx, dy } = attachedEdgeShift(before, label.bbox(), reach);
    if (dx || dy) label.moveTo(label.anchor.x + dx, label.anchor.y + dy);
    return;
  }
  const shift = alignedAnchorShift(label.align, before.w, label.bbox().w);
  if (!shift) return;
  const anchor = label.anchorWorld();
  label.moveTo(anchor.x + shift, anchor.y);
}

// Math labels are MathML in foreignObjects: slow to create and lay out. They
// live in their own SVG over the drawing, rebuilt only when their markup
// changes -- dragging a part redraws the drawing on each move, and without
// this each equation on the sheet was laid out again with it.
let mathLayerEl = null;
let mathLayerMarkup = null;

// A move cursor on a layer of its own under the overlay: set on the drawing's
// root, the cursor (inherited) made each element of a large drawing restyle.
const HOVER_MOVE_AREA = '<rect class="hover-move-area" x="-1e7" y="-1e7" width="2e7" height="2e7" fill="none" pointer-events="all"/>';

function syncMathLayer(parts) {
  // The ink pass runs over the whole layer: only when its source changed.
  const source = parts.join('\n');
  if (!mathLayerEl || mathLayerEl.parentNode !== canvasEl) {
    mathLayerEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    mathLayerEl.setAttribute('class', 'math-layer');
    mathLayerEl.setAttribute('aria-hidden', 'false');
    canvasEl.appendChild(mathLayerEl);
    mathLayerMarkup = null;
  }
  frameLike(mathLayerEl);
  if (source === mathLayerMarkup) return;
  const first = mathLayerMarkup === null;
  mathLayerMarkup = source;
  if (first) {
    mathLayerEl.innerHTML = themeInkSvg(source);
    return;
  }
  // Only the labels that changed are replaced, as in the drawing.
  const template = document.createElement('template');
  template.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg">${themeInkSvg(source)}</svg>`;
  patchChildren(mathLayerEl, template.content.firstChild);
}

/** Measure the labels whose text this browser has not measured yet, each
 *  label's box set to its glyphs one time. `beforeChange()` runs one time, before the
 *  first label's geometry changes. */
export function syncRenderedLabelMetrics({ beforeChange = null } = {}) {
  if (!canvasSvgEl) return false;
  let first = true;
  // A label that cannot be selected has its id in data-measure-label-id.
  const groups = new Map([...canvasEl.querySelectorAll('[data-label-id], [data-measure-label-id]')]
    .map((group) => [group.getAttribute('data-label-id') ?? group.getAttribute('data-measure-label-id'), group]));
  let changed = false;
  for (const label of circuit.labels.values()) {
    if (label.kind !== 'label') continue;
    // Generated symbol-sheet category labels are already placed against a
    // shared grid right edge. Their fallback boxes intentionally stay stable;
    // replacing them with browser glyph metrics can make labels whose text
    // crosses a cell boundary jump one square left on each reload.
    if (label.id.startsWith('category_')) continue;
    if (label.math && !mathFontReady) continue;
    // A measured bbox is a one-time model resize for the current text. Do not
    // feed a later container-size measurement back into the model or a
    // foreignObject can resize itself forever. Text edits clear this runtime
    // metric and allow one fresh pass. Checking first also spares the forced
    // layout that measuring costs on each rebuild.
    if (label._renderedTextBounds) continue;
    const group = groups.get(label.id);
    const bounds = renderedLabelTextBounds(group, canvasSvgEl);
    if (!bounds) continue;
    // A caption's edge against its parent was set by the box it had before
    // this text: the placement estimate for new text, the last measurement
    // after an edit. A new face on the same text keeps the last measured
    // edge for any label (clearRenderedTextBounds `restyle`).
    const before = ((label.parent || label._restyled) && label._boxBeforeEdit) || label.bbox();
    label._boxBeforeEdit = null;
    label._restyled = false;
    if (first && beforeChange) beforeChange();
    first = false;
    if (!label.setRenderedTextBounds(bounds.w, bounds.h)) continue;
    keepAlignedEdge(label, before);
    changed = true;
  }
  return reflowLabelColumns() || changed;
}

function scheduleMeasuredLabelRender() {
  if (labelMetricsRenderPending) return;
  labelMetricsRenderPending = true;
  requestAnimationFrame(() => {
    labelMetricsRenderPending = false;
    committedCanvasKey = '';
    // Measured labels can change the drawing's extent: a fitted view fits it again.
    refitIfFitted();
    render();
  });
}

/** The ends ({ a, b }) of the segments `keys` name that still exist. */
function segmentEnds(keys) {
  return keys.map(wireSegmentAt).filter(Boolean).map(({ a, b }) => ({ a, b }));
}

export function renderCanvas(modelKey) {
  const ghostRefs = new Set();
  const ghostLabels = new Set();
  const ghostNets = new Set();
  if (drag?.mode === 'copyghost' && drag.ghost) {
    for (const ref of drag.ghost.refs) ghostRefs.add(ref);
    for (const id of drag.ghost.labels) ghostLabels.add(id);
    for (const id of drag.ghost.netIds) ghostNets.add(id);
    for (const ref of drag.ghost.mirror?.refs || []) ghostRefs.add(ref);
    for (const id of drag.ghost.mirror?.labels || []) ghostLabels.add(id);
    for (const id of drag.ghost.mirror?.netIds || []) ghostNets.add(id);
  } else if (drag?.mode === 'move' && (drag.moved || drag.modal)) {
    // A press that has not moved draws nothing apart: a click that selects
    // does not build the drawing again.
    for (const ref of drag.origins?.keys?.() || []) ghostRefs.add(ref);
    for (const id of drag.labelOrigins?.keys?.() || []) ghostLabels.add(id);
    if (!drag.detached) {
      for (const id of netsTouching([...ghostRefs])) ghostNets.add(id);
    }
  } else if (drag?.mode === 'labelmove' && (drag.moved || drag.modal)) {
    for (const id of drag.startAnchors?.keys?.() || []) ghostLabels.add(id);
  }
  const editingLabelId = inlineInput?.dataset.labelId || '';
  const beatView = activeBeatView(modelKey);
  // The drawing is in world coordinates; only its frame depends on the view.
  // Pan and zoom therefore re-apply the frame and keep the drawing's DOM.
  const canvasKey = `${modelKey}|${showGrid}|${wireHopsOn()}|${editingLabelId}|${beatView ? beatView.index : ''}|${sketchShown() ? sketchRevision() : ''}|${[...ghostRefs].join(',')}|${[...ghostLabels].join(',')}|${[...ghostNets].join(',')}`;
  // A pan the pointer has let go of without a release (a lost capture): the
  // drawing is painted as usual again.
  if (paintMarginNow() && drag?.mode !== 'pan') endPaintedPan();
  const viewKey = `${view.x},${view.y},${view.w},${view.h},${paintMarginNow()}`;
  const canvasRebuilt = canvasKey !== committedCanvasKey || !canvasSvgEl;
  if (!canvasRebuilt && viewKey !== committedViewKey) {
    committedViewKey = viewKey;
    applyCanvasViewport();
    // Painted again round the view: nothing left to slide.
    if (paintedPan) settlePaintedPan();
  }
  if (canvasRebuilt) {
    committedCanvasKey = canvasKey;
    committedViewKey = viewKey;
    if (paintedPan) settlePaintedPan();
    const mathParts = [];
    const markup = svgString(circuit, {
      mathSink: mathParts,
      themeInk: true,
      underlay: true,
      grid: showGrid,
      terminals: false,
      junctions: false,
      background: true,
      emptyHint: false,
      viewport: paintedFrame(view),
      ghostRefs,
      ghostLabels,
      ghostNets,
      editingLabel: editingLabelId,
      sketch: sketchShown(),
      ...(beatView ? { beat: { view: beatView, fade: true, timing: timingBeatBands(circuit, beatView.index) } } : {}),
    });
    const template = document.createElement('template');
    template.innerHTML = markup;
    const nextSvg = template.content.querySelector('svg');
    // The same design, the drawing changes in place (svg-patch.js), its
    // other layers (the overlay, the beams, the rubber box) kept; another
    // design shares nothing to keep, and is put in whole.
    const previousSvg = canvasSvgEl?.parentNode === canvasEl ? canvasSvgEl : null;
    if (previousSvg && mountedDocumentPath === currentDocumentPath) patchDrawing(previousSvg, nextSvg);
    else {
      adoptDrawing(nextSvg);
      if (previousSvg) canvasEl.replaceChild(nextSvg, previousSvg);
      else canvasEl.replaceChildren(nextSvg);
      canvasSvgEl = nextSvg;
      mountedDocumentPath = currentDocumentPath;
    }
    placeLayer(canvasSvgEl);
    syncMathLayer(mathParts);
    // Measuring settles a label's box in this browser: no edit. A design
    // clean before it stays clean, so a command's next write reloads it
    // rather than meeting unsaved changes (document-session.js).
    let clean = false;
    if (syncRenderedLabelMetrics({ beforeChange: () => { clean = documentIsClean(); } })) {
      if (clean) adoptMeasuredBaseline();
      scheduleMeasuredLabelRender();
    }
  }
  if (canvasRebuilt && canvasSvgEl && !overlayEl?.isConnected) {
    overlayEl = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    overlayEl.setAttribute('class', 'editor-overlay');
    canvasSvgEl.appendChild(overlayEl);
    mountSymmetryAxis(canvasSvgEl);
    mountArrangeSuggestion(canvasSvgEl);
    mountNetBeams(canvasSvgEl);
    // The snap pulse lives outside the per-frame overlay so its animation
    // plays one time per new target instead of restarting on each repaint.
    snapLayerEl = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    snapLayerEl.setAttribute('class', 'snap-layer');
    snapLayerEl.setAttribute('pointer-events', 'none');
    canvasSvgEl.appendChild(snapLayerEl);
    snapPulseKey = '';
    rubberKey = '';
    mountLinkBubbles(canvasSvgEl, overlayEl);
  }
  // Design-check focus is drawn separately (error color); only real selection is blue.
  const nets = [...selectedNets].map((id) => circuit.nets.get(id)).filter(Boolean);
  // Solder dots sitting on a highlighted net's junction points get a halo so
  // wire junctions on the net stand out. Device bodies are not highlighted,
  // but the parts that stand for the net itself are: reference markers
  // (ground, supply, VCM) and interface ports on it glow with its wires.
  const netSolder = [];
  const netMarkers = netMarkerRefs(nets);
  const solders = new Map();
  for (const c of circuit.components.values()) {
    if (c.type === 'solder') solders.set(`${c.transform.x},${c.transform.y}`, c);
  }
  for (const net of nets) {
    for (const j of net.junctions) {
      if (solders.has(`${j.x},${j.y}`)) netSolder.push({ x: j.x, y: j.y });
    }
  }
  const ghost =
    mode === 'insert' && pendingPlace
      ? pendingPlace.kind === 'label'
        ? { label: true, x: cursor.x, y: cursor.y }
        : (() => {
            try {
              const def = placementDef(pendingPlace.type);
              return { def, ...pendingTransform() };
            } catch {
              return undefined;
            }
          })()
      : undefined;
  // A held symmetry axis is the axis a part being placed is mirrored about.
  if (!symmetry && mode === 'insert' && pendingPlace?.kind === 'component') symmetry = axisPlacement();
  syncSymmetryOperation();
  const ghostTwin = ghost?.def ? (() => {
    const twin = symmetryTwin();
    return twin ? { ...ghost, ...twin } : null;
  })() : null;
  const movingLayoutItem = ghost?.def ? ghostLayoutItem(ghost)
    : (drag?.mode === 'move' || drag?.mode === 'copyghost') && ghostRefs.size
      ? (() => {
          const ref = selected && ghostRefs.has(selected) ? selected : [...ghostRefs][0];
          const component = circuit.components.get(ref);
          return component ? componentLayoutItem(component) : null;
        })()
      : null;
  // The axis carries the point it is measuring away from, so the overlay can
  // dimension the pair when it is being pulled apart: a ghost measures from
  // its layout anchor (a device's conduction column, not its bbox), a wire
  // draft from the cursor, which is the end being mirrored.
  const symmetryAxis = symmetry && ghost?.def
    ? {
        operation: symmetry.operation,
        pin: symmetry.pin,
        from: ghost?.def ? movingLayoutItem?.anchor : { ...cursor },
      }
    : null;
  activeSymmetryCells = (() => {
    if (!symmetryAxis?.operation || !symmetryAxis.from) return null;
    const axis = symmetryAxis.operation === 'mirrorX' ? 'x' : 'y';
    const offset = Math.abs(symmetryAxis.from[axis] - symmetryAxis.pin[axis]);
    return offset > 1e-6 ? Math.round((offset / GRID) * 100) / 100 : null;
  })();
  const placementGuide = movingLayoutItem
    ? {
        moving: movingLayoutItem,
        guides: guidesVisible ? placementGuides([...circuit.components.values()]
          .filter((component) => !ghostRefs.has(component.refdes) && component.type !== 'solder')
          .map(componentLayoutItem), movingLayoutItem) : [],
      }
    : null;
  activePlacementGuides = placementGuide?.guides || [];
  let previewSelection;
  const marqueeDrag = drag?.mode === 'marquee' || drag?.mode === 'deletemarquee';
  const previewBox = marqueeDrag && drag.rubber ? drag.rubber : null;
  if (previewBox) {
    const found = boxSelectionContents(previewBox.x0, previewBox.y0, previewBox.x1, previewBox.y1);
    previewSelection = boxSelectionResult(found, drag.boxMode || 'replace');
  }
  const overlay = editorOverlay(circuit, {
    beatView: activeBeatView(previewTransaction ? `${modelRevision}:preview:${previewRevision}` : modelRevision),
    tutorialTargets: tutorialTargetRects(),
    pageGuide: pageGuide ? { frame: circuitPageGuideFrame(circuit, pageGuide), view, caption: pageGuideCaption(pageGuide) } : null,
    cursor: cursorPlaced || wire ? cursor : null,
    netLabelPaste: netLabelPastePreview(cursor),
    selection: [...multi],
    // Hovered, selected, or carried (a move's or copy's ghost) parts show their signals' directions.
    signalDirections: [...new Set([...multi, ...ghostRefs, hoverPinsRef, hoverTarget?.kind === 'component' ? hoverTarget.refdes : null])].filter(Boolean),
    emphasis: equationEmphasis,
    diagnostic: diagnosticSelection,
    alignTool: alignOverlay(),
    resizeBlocks: alignTool ? [] : [...multi].filter((ref) => {
      const component = circuit.components.get(ref);
      return component?.type === 'chopper'
        || (component?.type === 'block' && component.transform.rotation % 360 === 0 && !component.transform.mirrorX && !component.transform.mirrorY);
    }),
    resizeBoxes: alignTool ? [] : [...selLabels].filter((id) => circuit.labels.get(id)?.kind === 'box' && !circuit.labels.get(id).table && !circuit.labels.get(id).timing?.analog && !circuit.labels.get(id).timing?.busWave),
    hoverAnnotation: drag || alignTool ? null : hoverAnnotationId,
    selectedVertices: (() => {
      const picked = vertexSelection();
      return picked ? Object.fromEntries(picked.map(({ label, indices }) => [label.id, indices])) : null;
    })(),
    handleScale: worldPerPixel(),
    ghostTwin,
    symmetryAxis,
    centerGuides: placementGuide?.guides.length || alignTool ? null : selectionCenterBounds(),
    layoutPreviewRects,
    placementGuide,
    wireSegments: segmentEnds(selectedWires.size ? [...selectedWires]
      : selectedWire ? [wireKeyOf(selectedWire)] : []),
    previewWireSegments: segmentEnds(previewSelection?.wires || []),
    fixedDrag: drag && drag.mode === 'fixedwire'
      ? { x: cursor.x, y: cursor.y, junction: drag.junction >= 0 }
      : undefined,
    selLabel,
    selLabels: [...selLabels],
    nets,
    netSolder,
    netMarkers,
    previewSelection,
    // Keep the committed clicks visible when a line is being drafted.
    annotationPreview: labelMode === 'line' && (annotationPoints.length || drag?.mode === 'annotationlineplace')
      ? { kind: 'line', points: [...annotationPoints, ...(drag?.previewEnd ? [drag.previewEnd] : [cursor])] }
      : (drag?.mode === 'annotationplace' && (annotationStart || drag.previewEnd))
        || (['arrow', 'box'].includes(labelMode) && annotationStart)
        ? labelMode === 'arrow'
          ? { kind: 'arrow', points: [...annotationPoints, drag?.previewEnd || cursor] }
          : { kind: labelMode, a: annotationStart || drag?.startWorld, b: drag?.previewEnd || cursor, ...(labelMode === 'box' && boxShape ? { shape: boxShape } : {}) }
        : undefined,
    warnOverlaps: netWarnings,
    unroutedPins: unrouted,
    wirePreview: wire && !drag?.trim ? currentWirePreview() : null,
    wireMode: !!wire,
    wireSource: wire?.source ? { ...wire.source } : undefined,
    terminalSnapTarget: terminalSnap && drag?.mode !== 'wirestroke' ? nearestSnapTarget(cursor) : null,
    ghost,
    cursorCrosshair: crosshairVisible && cursorInCanvas ? view : null,
  });
  // Ghosts and previews use the same theme-aware ink as the committed drawing.
  // Only what changed is written (the cursor's ring, as the pointer moves):
  // rewritten whole, the overlay's whole area of the drawing -- under a
  // selection's glow, most of it -- is painted again each frame.
  const overlayMarkup = themeInkSvg((hoverMoves() ? HOVER_MOVE_AREA : '') + withGestureOverlay(overlay, ghost));
  if (overlayMarkup !== overlayWritten || !overlayEl.dataset.written) {
    if (!overlayEl.dataset.written) overlayEl.innerHTML = overlayMarkup;
    else {
      const template = document.createElement('template');
      template.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg">${overlayMarkup}</svg>`;
      patchChildren(overlayEl, template.content.firstChild);
    }
    overlayWritten = overlayMarkup;
    if (!overlayEl.dataset.written) overlayEl.dataset.written = '1';
  }
  drawRubber();
  syncLinkBubbles();
  syncSnapPulse();
  syncNetBeams();
  syncArrangeSuggestion();
  syncSymmetryAxis();
  noteSelectionForTips();
  flushPendingCommitFeedback();
  mountCommitFeedback(canvasRebuilt);
}

function currentWirePreview() {
  // A wire just committed (or cancelled) has no preview, from this paint on.
  if (!wire?.source) return (wirePreview = null);
  if (wirePreviewStale) {
    wirePreview = wire ? draftWirePreview(wire) : null;
    wirePreviewStale = false;
  }
  return wirePreview;
}

// ----- hover preview -------------------------------------------------------------
// Hovering a wire or pin tints its whole net, and the matching side-panel row
// lights up; hovering a panel row does the same on the canvas.
let hoverTarget = null; // { kind:'net', ids } | { kind:'component', refdes }

let hoverFromPanel = false;

let hoverPinsRef = null; // component whose pins show drag handles in Select mode

let hoverAnnotationId = null; // arrow/line whose vertex handles show in Select mode

// ----- snap pulse ------------------------------------------------------------------
let snapLayerEl = null;
let rubberEl = null;
let rubberKey = '';
/** The overlay's markup as last written. */
let overlayWritten = null;

/** Draw the marquee or zoom box where the drag has it now, or hide it. It
 *  follows the pointer on its own. It is drawn from the pointer event itself, not
 *  from the next frame's overlay (which works out what the box can
 *  select); and on a layer of its own over the drawing, so moving it paints
 *  nothing of the drawing again. */
function drawRubber() {
  const r = drag?.rubber;
  if (!r && !rubberEl) return;
  if (!rubberEl || rubberEl.parentNode !== canvasEl) {
    rubberEl = document.createElement('div');
    rubberEl.className = 'rubber-box';
    rubberEl.setAttribute('aria-hidden', 'true');
    // A rect, as the Atlas's zoom box is (#atlas-zoom-box): its dashes are
    // the same on each side and in each browser.
    rubberEl.innerHTML = '<svg class="rubber-line" aria-hidden="true"><rect x="0" y="0" width="100%" height="100%" stroke-width="1.4" stroke-dasharray="5 4"/></svg>';
    canvasEl.appendChild(rubberEl);
    rubberKey = '';
  }
  const key = r ? `${r.x0},${r.y0},${r.x1},${r.y1},${r.color || ''}|${view.x},${view.y},${view.w}` : '';
  if (key === rubberKey) return;
  rubberKey = key;
  if (!r) {
    rubberEl.hidden = true;
    return;
  }
  const pane = paneSize() || { w: canvasEl.clientWidth, h: canvasEl.clientHeight };
  const k = pane.w / view.w;
  const x = (Math.min(r.x0, r.x1) - view.x) * k;
  const y = (Math.min(r.y0, r.y1) - view.y) * k;
  rubberEl.hidden = false;
  rubberEl.classList.toggle('neutral', r.color === 'neutral');
  rubberEl.style.transform = `translate(${x}px, ${y}px)`;
  rubberEl.style.width = `${Math.abs(r.x1 - r.x0) * k}px`;
  rubberEl.style.height = `${Math.abs(r.y1 - r.y0) * k}px`;
}

let snapPulseKey = '';

// ----- mouse ------------------------------------------------------------

const DRAG_THRESH = 6; // px before a press becomes a drag
let drag = null;
let inlineInput = null; // the active inline-edit <input>, if any

let lastLabelClick = null; // { id, x, y, at } of the previous label click (for double-click fallback)
/** The edit that the second press of a double-click on a label opens after
 *  the click (a token). The dblclick that follows opens the edit itself and
 *  cancels this one: else a late timer opens a second edit after the first
 *  closes. */
let deferredLabelEdit = null;
/** Open the edit of `label` after the click, unless a dblclick opens it first. */
function deferLabelEdit(label, world) {
  const token = {};
  deferredLabelEdit = token;
  setTimeout(() => {
    if (deferredLabelEdit !== token) return;
    deferredLabelEdit = null;
    editLabelOpened(label, world);
  }, 0);
}
let lastLineClick = null;
let lastWireClick = null; // { key, x, y, at } of the previous wire click (for double-click fallback)
let lastNetClick = null; // { key, x, y, at } of the previous nets-list click (for double-click fallback)
let lastComponentClick = null; // { key, x, y, at } of the previous component-list click
let lastSchematicComponentClick = null; // { refdes, x, y, at } for canvas double-click fallback

/** A press becomes a drag after the pointer has moved BOTH more than the pixel
 *  threshold (a few px of click jitter is never a drag) AND more than half a
 *  grid cell in world units (zoom-independent — at any zoom a click that stays
 *  within a cell is a plain click, never a drag). */
function dragMoved(startWorld, startClient, w, ev) {
  const world = Math.hypot(w.x - startWorld.x, w.y - startWorld.y);
  const client = Math.hypot(ev.clientX - startClient.x, ev.clientY - startClient.y);
  return world > GRID / 2 && client > DRAG_THRESH;
}

/** Name of a net that `touchedNetIds` newly overlap (collinearly) compared
 * with the `beforeSnapshot` document, or null. Pre-existing overlaps are
 * reported by Design check and do not block unrelated edits. */
function newCrossNetOverlap(beforeSnapshot, touchedNetIds) {
  const pairs = (doc) => {
    const out = new Map();
    const nets = [...doc.nets.values()].map((net) => ({ id: net.id, paths: net.paths() }));
    for (const overlap of crossNetOverlaps(nets)) {
      const a = overlap.key.split(':')[0];
      const b = overlap.otherKey.split(':')[0];
      if (!touchedNetIds.has(a) && !touchedNetIds.has(b)) continue;
      out.set([a, b].sort().join('|'), touchedNetIds.has(a) ? b : a);
    }
    return out;
  };
  const before = pairs(snapshotCircuit(beforeSnapshot));
  for (const [pair, other] of pairs(circuit)) {
    if (!before.has(pair)) {
      const net = circuit.nets.get(other);
      return net?.name ? `${net.name} (${net.id})` : other;
    }
  }
  return null;
}

/** The part that a drag newly takes a wire of the changed nets through, or null.
 * Existing violations are tolerated so an unrelated pre-existing error does
 * not make this gesture impossible; a newly created geometry violation still
 * rejects the final drop. */
function newWireBodyViolation(beforeSnapshot, touchedNetIds) {
  const bodyIssues = (doc) => evaluate(doc).issues
    .filter((issue) => issue.kind === 'wire-through-body' && touchedNetIds.has(issue.netId));
  const issueKey = (issue) => JSON.stringify([issue.netId, issue.refs || [], issue.points || []]);
  const before = new Set(bodyIssues(snapshotCircuit(beforeSnapshot)).map(issueKey));
  return bodyIssues(circuit).find((issue) => !before.has(issueKey(issue)))?.refs[0] || null;
}

/** Drags that change the open circuit itself, with no preview copy: a cancel
 *  reads their start again. */
const RESTORED_DRAGS = new Set(['blockresize', 'labelmove', 'boxresize', 'annotationsegment', 'annotationendpoint', 'annotationvertices', 'annotationbend', 'annotationtextmove', 'buscountmove']);

/** The copy or the move that follows the pointer until a click puts it down,
 *  also when a pan or a zoom box is over it; or null. */
function ghostInHand() {
  const held = drag?.resume || drag;
  return held?.modal || held?.mode === 'copyghost' ? held : null;
}

/** A ghost is no edit until it is put down. Put it back before an edit, an
 *  undo, or a save, which must not see it. False when there is none. */
export function putBackGhost() {
  if (!ghostInHand()) return false;
  cancelDrag();
  return true;
}

/** The open document without the ghost or the preview of a drag. */
export function committedCircuit() {
  if (previewTransaction?.baseCircuit) return previewTransaction.baseCircuit;
  const before = ghostInHand()?.ghost?.beforeSnapshot;
  return before ? reloadedCircuit(before) : circuit;
}

/** Put back a ghost or a drag that is on its way. */
function putBackDrag() {
  if (drag && drag.mode !== 'radial') cancelDrag();
}

/** Abort an in-progress mouse drag. A canceled wire run is restored to its
 *  pre-drag polyline so nothing is left half-edited. */
function cancelDrag() {
  // A pan or a zoom box over a ghost in hand: both go.
  if (drag?.mode === 'pan' && paintedPan) endPaintedPan();
  if (drag?.resume) drag = drag.resume;
  if (drag?.mode === 'radialpending' || drag?.mode === 'radial') {
    window.clearTimeout(drag.holdTimer);
    closeRadialMenu();
    const { kind } = drag;
    drag = null;
    if (kind === 'drop') endGestureWire();
    render();
    return;
  }
  if (drag?.mode === 'pinwire' || drag?.mode === 'copygrab' || drag?.mode === 'knife') {
    if (drag.mode === 'pinwire') cancelPreviewTransaction();
    drag = null;
    endGestureWire();
    render();
    return;
  }
  if (drag?.startSnapshot && !previewTransaction && RESTORED_DRAGS.has(drag.mode)) {
    circuit = reloadedCircuit(drag.startSnapshot);
    markModelChanged();
    drag = null;
    render();
    return;
  }
  if (drag?.mode === 'copyghost') {
    circuit = reloadedCircuit(drag.ghost.beforeSnapshot);
    markModelChanged();
    drag = null;
    copyPending = false;
    copyMode = true;
    selected = null;
    multi.clear();
    selLabel = null;
    selLabels.clear();
    selectedWire = null;
    selectedWires.clear();
    selectedNets.clear();
    render();
    return;
  }
  if (previewTransaction || drag?.mode === 'move') {
    cancelPreviewTransaction();
    drag = null;
    movePending = false;
    copyPending = false;
    render();
    return;
  }
  if (drag?.modal) {
    if (drag.startSnapshot) applyJson(drag.startSnapshot);
    drag = null;
    movePending = false;
    copyPending = false;
    render();
    return;
  }
  if (drag && drag.mode === 'wireseg') {
    restoreManagedNetSnapshots(drag.netSnapshots);
    circuit.syncJunctionSolders();
    markModelChanged();
  }
  if (drag && drag.mode === 'floatingwire') {
    for (const f of drag.fragments || []) {
      if (f.net.branches?.[f.branch]) {
        f.net.branches[f.branch] = f.orig.map((p) => ({ ...p }));
        if (f.branch === 0) f.net.route = f.net.branches[0].map((p) => ({ ...p }));
      } else if (f.branch === 0) f.net.route = f.orig.map((p) => ({ ...p }));
    }
    circuit.syncJunctionSolders();
    markModelChanged();
  }
  // A canceled shape gesture abandons the whole two-point draft. The tool
  // remains armed, so the next click starts a fresh annotation.
  if (drag?.mode === 'annotationplace') annotationStart = null;
  if (drag?.mode === 'annotationlineplace') annotationPoints = [];
  drag = null;
  render();
}

/** How a marquee applies: Shift adds to the selection, Ctrl/Cmd takes the
 *  boxed objects out of it, a plain box replaces it. */
function marqueeModeOf(ev) {
  if (ev.shiftKey) return 'add';
  return ev.ctrlKey || ev.metaKey ? 'subtract' : 'replace';
}

/** The selection a box leaves: `found` (boxSelectionContents) applied to the
 *  current selection in `mode`. A part taken out takes its own labels, and a
 *  wire taken out leaves its net no longer whole. */
function boxSelectionResult(found, mode) {
  if (mode === 'add') {
    return {
      refs: [...new Set([...multi, ...found.refs])],
      labels: [...new Set([...selLabels, ...found.labels])],
      nets: [...new Set([...selectedNets, ...found.nets])],
      wires: [...new Set([...selectedWires, ...found.wires])],
    };
  }
  if (mode === 'subtract') {
    const refs = new Set(found.refs);
    const labels = new Set(found.labels);
    const wires = new Set(found.wires);
    const nets = new Set(found.nets);
    for (const id of selLabels) if (refs.has(circuit.labels.get(id)?.owner)) labels.add(id);
    for (const key of wires) nets.add(keyToWire(key).netId);
    // A net selected whole keeps the segments the box left.
    const kept = new Set(selectedWires);
    for (const id of selectedNets) if (nets.has(id)) for (const key of netWireKeys(id)) kept.add(key);
    return {
      refs: [...multi].filter((r) => !refs.has(r)),
      labels: [...selLabels].filter((id) => !labels.has(id)),
      nets: [...selectedNets].filter((id) => !nets.has(id)),
      wires: [...kept].filter((key) => !wires.has(key)),
    };
  }
  return found;
}

/** Select everything COMPLETELY inside a world box (components by bbox, labels
 *  by bbox, nets by route), in `mode` (marqueeModeOf). The mouse marquee's. */
function applyBoxSelection(x0, y0, x1, y1, mode = 'replace') {
  const result = boxSelectionResult(boxSelectionContents(x0, y0, x1, y1), mode);
  setSelection(result.refs, multi.has(selected) && result.refs.includes(selected) ? selected : undefined, true);
  setLabelSelection(result.labels, result.labels.includes(selLabel) ? selLabel : undefined, true);
  selectedWires = new Set(result.wires);
  syncSelectedWire();
  selectedNets = new Set(result.nets);
}

/** Purely compute the objects a contained marquee box can select. */
function boxSelectionContents(x0, y0, x1, y1) {
  const box = worldRect({ x: x0, y: y0 }, { x: x1, y: y1 });
  const refs = [];
  for (const c of circuit.components.values()) {
    if (rectContained(c.bboxWorld(), box)) refs.push(c.refdes);
  }
  const labels = [];
  for (const label of circuit.labels.values()) {
    if (label.selectable !== false && rectContained(label.bbox(), box)) labels.push(label.id);
  }
  const nets = [];
  const wires = [];
  for (const net of circuit.nets.values()) {
    if (netInBox(net, box)) nets.push(net.id);
    for (const s of containedWireSegments(net.paths(), box)) wires.push(`${net.id}:${s.branch}:${s.segment}`);
  }
  return { refs, labels, nets, wires };
}

export function beginMarqueeSelection(startWorld, startClient, ev) {
  cursor = { x: snap(startWorld.x), y: snap(startWorld.y) };
  const boxMode = marqueeModeOf(ev);
  if (boxMode === 'replace') setSelection([]);
  drag = {
    mode: 'marquee',
    startClient,
    startWorld,
    startSelection: new Set(multi),
    startLabelSelection: new Set(selLabels),
    shift: ev.shiftKey,
    boxMode,
    moved: false,
    rubber: null,
  };
  render();
}

function hasSelectableObjectAt(world) {
  return !!targetAt(world);
}

/** `matchAt` for an unsnapped world point. */
export function pickAt(w) {
  return matchAt(snap(w.x), snap(w.y));
}

/** A joined supply bar acts as one part: its supplies, or just `refdes`. */
export function supplyBarGroup(refdes) {
  if (circuit.components.get(refdes)?.type !== 'supply') return [refdes];
  return supplyBars(circuit).find((bar) => bar.refs.includes(refdes))?.refs || [refdes];
}

/** The joined bar under a pointer, as a hit on its first supply. The gap
 *  between two supplies belongs to no symbol, so it is tested separately
 *  (with the wire hit tolerance) rather than through `matchAt`. */
function supplyBarHit(w) {
  const tol = Math.max(GRID / 4, wireReach());
  const bar = supplyBars(circuit).find(({ rect: r }) => w.x >= r.x - tol && w.x <= r.x + r.w + tol
    && w.y >= r.y - tol && w.y <= r.y + r.h + tol);
  return bar ? { refdes: bar.refs[0] } : null;
}

const WIRE_REACH_PX = 12;

/** How far from a wire a click still takes it: the same distance on the screen
 *  at each zoom, but at most the half cell that the pointer snaps over. */
const wireReach = () => Math.min(GRID / 2, WIRE_REACH_PX * worldPerPixel());

/** Each wire segment within the screen-sized hit area of a point. */
function wireHitsAt(w) {
  if (wireHitIndexRevision !== modelRevision) {
    wireHitIndex = buildWireHitIndex(circuit.nets.values());
    wireHitIndexRevision = modelRevision;
  }
  return queryWireHitIndex(wireHitIndex, w, { x: snap(w.x), y: snap(w.y) }, wireReach());
}

// ----- click-to-cycle through stacked objects ----------------------------------
// Parts' boxes often meet along an edge where a wire or junction dot also
// sits. The first click there picks the topmost object as always; clicking
// the selected object again selects the next one under it.

/**
 * What lies under a point, topmost first: the one order that a click, a
 * double-click, a right-click, the radial menu, the hover, and the stacked
 * click all read.
 *
 * 1. An annotation's vertex or end, a straight leg of a line or arrow, a
 *    caption of an arrow or box, an outline (`annotation-*`, `annotation`).
 * 2. The text labels. A label goes after the wires when the pointer is
 *    in its box but not on its text, and a wire is there.
 * 3. The parts with a pin at the point (`pin`).
 * 4. The wires, one for each net, the nearest first (`wire`).
 * 5. A junction dot at the point, the labels from step 2 that gave way,
 *    the parts whose box holds the point, a supply bar (`part`, `label`).
 */
function* targetsAt(w) {
  const endpoint = annotationEndpointAt(w);
  if (endpoint) yield { kind: 'annotation-point', label: endpoint.label, endpoint: endpoint.endpoint };
  const segment = endpoint ? null : annotationSegmentAt(w);
  if (segment) yield { kind: 'annotation-segment', label: segment.label, segment: segment.segment };
  const text = annotationTextAt(w);
  if (text) yield { kind: 'annotation-text', label: text };
  const outline = annotationGeometryAt(w);
  if (outline) yield { kind: 'annotation', label: outline };
  const under = labelsAt(w);
  const yielded = [];
  for (const label of under) {
    if (!labelBeforeWire(label, w)) continue;
    yielded.push(label);
    yield { kind: 'label', label };
  }
  const p = { x: snap(w.x), y: snap(w.y) };
  for (const c of sortedComps()) {
    const t = c.worldTerminals().find((term) => term.x === p.x && term.y === p.y);
    if (t) yield { kind: 'pin', refdes: c.refdes, term: t.name };
  }
  const first = pickWire(w);
  const nets = new Set();
  for (const hit of first ? [first, ...wireHitsAt(w).sort((a, b) => a.distance - b.distance)] : []) {
    if (nets.has(hit.net.id)) continue;
    nets.add(hit.net.id);
    yield { kind: 'wire', hit };
  }
  for (const c of sortedComps()) {
    if (c.type === 'solder' && c.transform.x === p.x && c.transform.y === p.y) yield { kind: 'part', refdes: c.refdes };
  }
  for (const label of under) if (!yielded.includes(label)) yield { kind: 'label', label };
  let body = false;
  for (const c of sortedComps()) {
    const r = c.bboxWorld();
    if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) {
      body = true;
      yield { kind: 'part', refdes: c.refdes };
    }
  }
  const bar = body || first ? null : supplyBarHit(w);
  if (bar) yield { kind: 'part', refdes: bar.refdes };
}

/** The topmost target under a point (targetsAt), or null. */
export function targetAt(w) {
  for (const target of targetsAt(w)) return target;
  return null;
}

/** Whether a target is part of an annotation (a line, arrow, box, or circle). */
export const isAnnotationTarget = (target) => !!target && target.kind.startsWith('annotation');

/** A target's stacked-selection key: `label:`, `component:`, or `wire:`. */
function targetKey(target) {
  if (target.kind === 'label') return `label:${target.label.id}`;
  if (target.kind === 'pin' || target.kind === 'part') return `component:${target.refdes}`;
  if (target.kind === 'wire') return `wire:${hitKeyOf(target.hit)}`;
  return null;
}

/** Selection keys under a point in the order a click picks (targetsAt),
 *  annotations left out: they take the press before the stacked click. */
function stackedSelectionCandidates(w) {
  const keys = [];
  for (const target of targetsAt(w)) {
    const key = targetKey(target);
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** The selection as one stacked-selection key, or null when it is not a
 * single object (a joined supply bar counts as its clicked supply). */
function currentSelectionKey() {
  const wires = selectedWireKeys();
  if (multi.size && !selLabels.size && !wires.size) {
    const group = supplyBarGroup(selected);
    const single = multi.size === 1 || (group.length === multi.size && group.every((ref) => multi.has(ref)));
    return single && selected ? `component:${selected}` : null;
  }
  if (selLabels.size === 1 && !multi.size && !wires.size) return `label:${selLabel}`;
  if (wires.size === 1 && !multi.size && !selLabels.size) return `wire:${[...wires][0]}`;
  return null;
}

function stackedKeyName(key) {
  const [kind, id] = key.split(':');
  if (kind === 'label') {
    const label = circuit.labels.get(key.slice('label:'.length));
    return label ? `${label.owner ? `${label.owner} label` : label.netId ? 'net label' : 'label'} "${label.text}"` : 'label';
  }
  return kind === 'wire' ? `wire of net ${id}` : `component ${id}`;
}

function selectStackedKey(key) {
  const [kind, ...rest] = key.split(':');
  const id = rest.join(':');
  selectedNets.clear();
  if (kind === 'component') setSelection(supplyBarGroup(id), id);
  else applyEditorSelection({ kind, id });
}

/** Pick the nearest net route within a forgiving screen-sized hit area.
 *  Considers EACH drawn branch of a multi-way net, so a joined/connected wire
 *  is selectable and draggable anywhere along it. */
export function pickWire(w) {
  return chooseWireHitCandidate({
    candidates: wireHitsAt(w),
    selectedNets,
    diagnosticNets: diagnosticSelection.nets,
  });
}

/** Arm a rigid drag for complete branches of floating (zero-terminal) nets.
 * Detached moves split selected islands from attached nets first, then use
 * this path so each selected orthogonal or diagonal segment retains shape. */
function floatingWireDragAt(hit, startWorld, startClient, ev, moveKeys) {
  const startSnapshot = snapshot();
  beginPreviewTransaction(startSnapshot);
  const previewNet = circuit.nets.get(hit.net.id);
  if (!previewNet) {
    cancelPreviewTransaction();
    return false;
  }
  hit = { ...hit, net: previewNet };
  const fragments = [];
  for (const key of moveKeys) {
    const w = keyToWire(key);
    const net = circuit.nets.get(w.netId);
    if (!net || net.terminals.length || (!net.branches?.[w.branch] && !net.route)) continue;
    const live = net.branches?.[w.branch] || (w.branch === 0 ? net.route : null);
    if (!live || live.length < 2) continue;
    const selected = [...moveKeys].filter((k) => {
      const q = keyToWire(k); return q.netId === net.id && q.branch === w.branch;
    });
    const count = new Set(selected.map((k) => keyToWire(k).segment)).size;
    if (count !== live.length - 1) {
      cancelPreviewTransaction();
      return false; // Partial selection uses the regular drag path.
    }
    if (!fragments.some((f) => f.net === net && f.branch === w.branch)) {
      fragments.push({ net, branch: w.branch, orig: live.map((p) => ({ ...p })) });
    }
  }
  if (!fragments.length) {
    cancelPreviewTransaction();
    return false;
  }
  drag = {
    mode: 'floatingwire', fragments, startWorld, startClient, moved: false,
    committed: false, startSnapshot, shift: ev.shiftKey, extend: isSelectionModifier(ev),
    key: hitKeyOf(hit),
  };
  cursor = { x: snap(startWorld.x), y: snap(startWorld.y) };
  render();
  return true;
}

/** Does the net's ENTIRE route lie inside the box? (Marquee selection only
 *  captures nets whose each drawn branch point is inside.) */
function netInBox(net, box) {
  const inside = (x, y) => x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
  const paths = net.paths();
  if (paths.length === 0) return false;
  for (const pts of paths) {
    for (const p of pts) if (!inside(p.x, p.y)) return false;
  }
  return true;
}

// ----- wire segment editing (see src/core/wireedit.js) ----------------------
// wireRunAt, collapseCollinear, findRunLine, moveWireRun are pure polyline
// helpers imported from src/core/wireedit.js (unit tested there).

// ----- smart net routing ----------------------------------------------------

/** Recompute the explicit route of a net (pairwise through its terminals in order). */
function rerouteNet(net, moved) {
  return circuit.rerouteNet(net, moved);
}

/** The junctions a move carries, per net id: those at an end of a selected
 *  wire segment, or each one of a selected whole net. */
function carriedJunctions(netIds) {
  const carry = new Map();
  for (const id of netIds) {
    const net = circuit.nets.get(id);
    if (!net?.junctions.length) continue;
    const at = new Set(net.junctions.map((p) => `${p.x},${p.y}`));
    const keys = new Set();
    if (selectedNets.has(id)) for (const key of at) keys.add(key);
    for (const wireKey of selectedWires) {
      const segment = keyToWire(wireKey).netId === id ? wireSegmentAt(wireKey) : null;
      for (const p of segment ? [segment.a, segment.b] : []) {
        if (at.has(`${p.x},${p.y}`)) keys.add(`${p.x},${p.y}`);
      }
    }
    if (keys.size) carry.set(id, keys);
  }
  return carry;
}

/** Ids of each net that touches any of the given components. */
function netsTouching(refs) {
  return netsTouchingIn(circuit, refs);
}

/** What a managed path's end at `point` is (core/wire-move.js). */
function managedEndpointMeta(net, point) {
  return coreManagedEndpointMeta(circuit, net, point);
}
/** Restore a collapsed interior run from transient editor state. */
function editableManagedPath(net, branch, path) {
  const hint = net?._wireRunHint;
  if (!hint || hint.branch !== branch || !path || path.length !== 2 ||
      !hint.endpoints?.every((p, i) => p.x === path[i].x && p.y === path[i].y)) {
    return { path, interiorRun: false };
  }
  const axis = hint.orient;
  const line = axis === 'h' ? path[0].y : path[0].x;
  const last = hint.orig.length - 1;
  const restored = hint.orig.map((p, i) => {
    if (i === 0 || i === last) return { ...path[i === 0 ? 0 : 1] };
    return axis === 'h' ? { x: p.x, y: line } : { x: line, y: p.y };
  });
  if (net.branches?.[branch]) net.branches[branch] = restored;
  else if (branch === 0) net.route = restored;
  return { path: restored, interiorRun: true };
}

/** Apply a wire-run edit, keeping junction ends joined (core/wire-move.js). */
function moveManagedWireRun(run, target) {
  return coreMoveManagedWireRun(circuit, run, target);
}

/** Restore each managed net touched by a wire drag, including branches and
 * junction metadata. Run-level restoration is insufficient when a moved
 * junction is shared by branches that were not directly selected. */
function restoreManagedNetSnapshots(snapshots) {
  for (const saved of snapshots?.values?.() || []) {
    const net = circuit.nets.get(saved.id) || saved.net;
    if (!net) continue;
    net.route = saved.route ? saved.route.map((p) => ({ ...p })) : null;
    net.branches = saved.branches ? saved.branches.map((b) => b.map((p) => ({ ...p }))) : null;
    net.junctions = saved.junctions.map((p) => ({ ...p }));
  }
}

/** Keep the single-route view in sync with explicit managed branches. */
function syncManagedRoute(net) {
  if (!net.branches) return;
  net.route = net.branches[0] ? net.branches[0].map((p) => ({ ...p })) : null;
}

/** Connect two terminals, route only their new connection branch, and commit
 *  history one time. Hand-drawn orthogonal or diagonal waypoints are preserved by
 *  Circuit#wireTo; topology growth never refreshes the existing net. */
function wireRouteOptions(targetIdentity = null) {
  // A pin joining a net the router drew lays it out fresh (Circuit#wireTo).
  const options = wire?.routeStyle === 'diagonal'
    ? { routeStyle: 'diagonal', allowDiagonal: true }
    : { routeStyle: 'orthogonal', allowDiagonal: false, freshJoin: true };
  if (targetIdentity) options.targetIdentity = targetIdentity;
  return options;
}

function newWireDraft() {
  const style = wire?.routeStyle === 'diagonal' || routeMode === 'diagonal'
    ? 'diagonal'
    : 'orthogonal';
  return {
    source: null,
    points: [],
    routeStyle: style,
    allowDiagonal: style === 'diagonal',
  };
}

/** What the Alt-held wiring cursor snaps to: the nearest component terminal
 * or free wire end, so a floating wire or a stub continues like a pin. */
function nearestSnapTarget(point) {
  const ends = circuit.openWireEnds().map((end) => ({ x: end.point.x, y: end.point.y, wireEnd: end }));
  const terminal = nearestTerminal(point, { anyDistance: true });
  return nearestPoint(point, terminal ? [terminal, ...ends] : ends);
}

function terminalSnapWorld(point) {
  const hit = nearestSnapTarget(point);
  return hit ? { x: hit.x, y: hit.y } : snappedWorld(point);
}

function cursorWorld(point) {
  return wire && terminalSnap ? terminalSnapWorld(point) : snappedWorld(point);
}

/** Record the wire that `draw` commits. When it completes two mirrored wires
 *  that change sides, they become an X as an undo entry of its own: one Undo
 *  gives the square wires back, and no later edit draws that X again. A wire
 *  with corners that the user placed stays as it is. `summary` gives the log
 *  line of the net. */
function commitWire(before, draw, summary) {
  const placed = wire.points.length > 0;
  const nets = netsOfPins(circuit);
  const net = draw({ cross: false });
  markModelChanged();
  recordHistoryEntry(before);
  logLine(summary(net));
  if (placed || wire.routeStyle === 'diagonal') return;
  const square = snapshot();
  if (!circuit.drawCrossings(net, nets)) return;
  circuit.syncJunctionSolders();
  markModelChanged();
  recordHistoryEntry(square);
  logLine('Drew the two mirrored wires as an X. To make them square again, undo one time.');
}

function connectTwo(src, dst, points, before = snapshot()) {
  const meet = circuit.components.get(dst.refdes).terminalWorld(dst.term);
  const direct = wireDirection(circuit, `${src.refdes}.${src.term}`, `${dst.refdes}.${dst.term}`);
  commitWire(before, (options) => {
    const drawn = circuit.wireTo(`${src.refdes}.${src.term}`, meet, points, { ...wireRouteOptions(), ...options });
    direct();
    return drawn;
  }, netSummary);
  // Stay in wiring mode so the next click can start another connection.
  wire = newWireDraft();
  // Like each wire commit, nothing is selected after it: the new wire
  // draws itself in (commit-flash.js) with nothing over it.
  setSelection([]);
  selectedNets = new Set();
}

/** Wire the nets a finished stroke planned, as one undo entry. */
function finishWireStroke(stroke) {
  const plan = stroke.plan();
  const shorts = plan.links.filter((link) => link.reason === 'short');
  if (!plan.wires.length) {
    logLine(shorts.length ? 'The stroke added no wires, because they short two nets.' : 'The stroke added no wires. Start on a pin and cross a different pin.');
    return;
  }
  const before = snapshot();
  let nets;
  try {
    // Each link commits the route a click on one pin and then the other can.
    nets = applyStrokePlan(circuit, plan, (from, to) => {
      const end = { x: to.x, y: to.y };
      const path = draftRoutePath({ ...newWireDraft(), source: { refdes: from.comp, term: from.term } }, end);
      const direct = wireDirection(circuit, from, to);
      circuit.wireTo(`${from.comp}.${from.term}`, end, path?.length >= 2 ? path.slice(1, -1) : [], { ...wireRouteOptions(), cross: true });
      direct();
    });
  } catch (err) {
    circuit = reloadedCircuit(before);
    markModelChanged();
    logLine(`Cannot connect the stroke: ${err.message || err}`);
    return;
  }
  markModelChanged();
  recordHistoryEntry(before);
  noteTip('wire-stroke');
  wire = newWireDraft();
  setSelection([]);
  selectedNets = new Set();
  for (const net of nets) logLine(netSummary(net));
  for (const link of shorts) logLine(`The stroke did not connect ${link.from.comp}.${link.from.term} and ${link.to.comp}.${link.to.term}, because this connection shorts two nets.`);
}

/** World point of a wire source: a component terminal or a free point. */
function wireOrigin(src) {
  if (!src) return null;
  if (src.refdes) {
    const comp = circuit.components.get(src.refdes);
    return comp ? comp.terminalWorld(src.term) : null;
  }
  return { x: src.x, y: src.y };
}

/** Grid-snapped projection of `w` onto the nearest segment of `net`'s drawn
 *  route. Returns { P, k, route } — P the snapped projection, k the route
 *  segment index it falls on, route the net's drawn polyline. */
function projectOnNet(net, w, branch = 0) {
  const route = net.paths()[branch] || [];
  const snapped = { x: snap(w.x), y: snap(w.y) };
  let P = snapped;
  let k = -1;
  let bestD = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    const proj = a.x === b.x
      ? { x: a.x, y: Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), snapped.y)) }
      : { x: Math.max(Math.min(a.x, b.x), Math.min(Math.max(a.x, b.x), snapped.x)), y: a.y };
    const sp = { x: snap(proj.x), y: snap(proj.y) };
    const d = Math.hypot(sp.x - snapped.x, sp.y - snapped.y);
    if (d < bestD) {
      bestD = d;
      P = sp;
      k = i;
    }
  }
  return { P, k, route };
}

function doWireClick(x, y, terminalHit) {
  const hit = terminalHit || matchAt(x, y);
  if (hit && hit.term) {
    if (!wire.source) {
      wire.source = { refdes: hit.refdes, term: hit.term };
      wire.points = [];
      cursor = { x: hit.x ?? x, y: hit.y ?? y };
      hintLine(`WIRE: from ${hit.refdes}.${hit.term} · click a terminal to finish · Enter ends here`);
      noteWireToolStart();
    } else if (hit.refdes === wire.source.refdes && hit.term === wire.source.term) {
      logLine('The wire starts at this terminal. Click a different terminal.');
    } else {
      try {
        connectWireToTerminal(hit);
      } catch (err) {
        logLine(String(err.message || err));
      }
    }
  } else if (wire.source) {
    // A free wire end finishes the draft like a terminal: the wire joins it.
    if (joinOpenWireEnd({ x, y })) {
      render();
      return;
    }
    const wireHit = pickWire({ x, y });
    if (wire.routeStyle === 'diagonal' && wireHit && diagonalWireHit(wireHit)) {
      const target = exactWireTargetAt({ x, y });
      if (target?.ambiguous) {
        logLine('The diagonal wire can end at more than one point. Select one wire first.');
        render();
        return;
      }
      else if (target && target.netId === wireHit.net.id && target.pathIndex === wireHit.branch) {
        joinWireToNet(wireHit, target);
        render();
        return;
      }
    }
    // Build the wire in segments: each empty-space click appends a bend point.
    wire.points.push({ x, y });
    cursor = { x, y };
    hintLine(`WIRE: from the wire at (${x},${y}) · click points, then a target · Enter ends here`);
  } else {
    // Starting a wire needs no terminal: click any grid point (or a wire) and
    // the draft grows from there.
    startWireAt({ x, y });
    if (wire?.source) noteWireToolStart();
  }
  render();
}

/** Finish the draft on the free wire end at `point` (not the draft's own
 *  start), joining its wire there. Returns whether there was one. */
function joinOpenWireEnd(point) {
  const end = circuit.openWireEnds().find((e) => e.point.x === point.x && e.point.y === point.y);
  if (!end || (wire.source.x === point.x && wire.source.y === point.y)) return false;
  const net = circuit.nets.get(end.netId);
  const path = net.paths()[end.pathIndex];
  cursor = { ...point };
  joinWireToNet({ net, branch: end.pathIndex }, {
    netId: end.netId,
    pathIndex: end.pathIndex,
    segmentIndex: end.endpointIndex === 0 ? 1 : path.length - 1,
    point: { ...point },
  });
  return true;
}

/** The free end of `net`'s wire within half a cell of `w`, or null. */
function openWireEndNear(net, w) {
  return circuit.openWireEnds().find((end) => end.netId === net.id && Math.hypot(end.point.x - w.x, end.point.y - w.y) <= GRID / 2) || null;
}

/** Whether a wire hit is on a diagonal segment. Only diagonal wire is met at
 *  exact points in diagonal mode; an orthogonal segment is met as the
 *  orthogonal mode meets it, whichever mode drew it. */
function diagonalWireHit(hit) {
  const path = hit?.net?.paths()[hit.branch];
  const a = path?.[hit.seg - 1];
  const b = path?.[hit.seg];
  return !!a && !!b && a.x !== b.x && a.y !== b.y;
}

/** A wire begun by clicking in the Wire tool: the situation both the Alt-snap
 *  and the pin-drag tips are about. The first tip that is due wins. */
function noteWireToolStart() {
  if (terminalSnap) return;
  noteTip('wire-start');
  noteTip('wire-tool-start');
}

/** Begin a wire from a non-terminal point: empty space starts a free-floating
 *  draft; a point on an existing wire records that net as the origin (the
 *  junction + solder are materialized on commit so a canceled wire leaves no
 *  orphan dot). */
/** Wire mode with a wire starting at `w` (a pin, a wire, or a point). */
export function startWireFromPoint(w) {
  activateWire();
  startWireAt(w);
  render();
}

function startWireAt(w) {
  const wireHit = pickWire(w);
  if (wireHit) {
    let P;
    let k;
    if (wire.routeStyle === 'diagonal' && diagonalWireHit(wireHit)) {
      const target = exactWireTargetAt(w);
      if (target?.ambiguous || !target || target.netId !== wireHit.net.id || target.pathIndex !== wireHit.branch) {
        logLine('A diagonal wire must start at one point on the selected wire.');
        return;
      }
      P = target.point;
      k = target.segmentIndex - 1;
    } else ({ P, k } = projectOnNet(wireHit.net, w, wireHit.branch));
    if (k < 0) {
      logLine('A wire cannot connect at this point. Click a different point on the wire.');
      return;
    }
    wire.source = { x: P.x, y: P.y, netId: wireHit.net.id };
    wire.points = [];
    cursor = { x: P.x, y: P.y };
    hintLine(`WIRE: from net ${wireHit.net.id} · click points, then a target · Enter ends here`);
  } else {
    wire.source = { x: snap(w.x), y: snap(w.y) };
    wire.points = [];
    cursor = { x: snap(w.x), y: snap(w.y) };
    hintLine('WIRE: from a free point · click points, then a target · Enter ends here');
  }
}

/** Pressing Enter in wire mode commits the draft wire: onto a terminal,
 *  another wire, or as an open-ended managed branch in empty space. */
export function commitWireAtCursor() {
  if (!wire || !wire.source) {
    logLine('To start a wire, click a terminal or a point.');
    return;
  }
  const hit = nearestTerminal(cursor);
  if (hit) {
    try { connectWireToTerminal(hit); } catch (err) { logLine(String(err.message || err)); }
    render();
    return;
  }
  const wireHit = pickWire(cursor);
  if (wireHit) {
    joinWireToNet(wireHit);
    render();
    return;
  }
  const path = draftRoutePath(wire, cursor);
  if (!path || path.length < 2) {
    logLine('There is no clear route for the wire. Move a part to make room.');
    render();
    return;
  }
  const before = snapshot();
  try {
    const points = path.slice(1, -1);
    const net = wire.source.refdes
      ? circuit.wireTo(`${wire.source.refdes}.${wire.source.term}`, path[path.length - 1], points, wireRouteOptions())
      : circuit.wirePointTo(wire.source, path[path.length - 1], points, wire.source.netId, wireRouteOptions());
    markModelChanged();
    recordHistoryEntry(before);
    wire = newWireDraft();
    selectedNets = new Set();
    logLine(`Added a wire with an open end to net ${net.id}.`);
  } catch (err) {
    logLine(String(err.message || err));
  }
  render();
}

/** Commit the draft wire onto a component terminal. Terminal-origin wires go
 *  through connectTwo; free-point / on-wire-origin drafts splice into the
 *  target net without disturbing its existing wire. True when it connects. */
export function connectWireToTerminal(dst, before = null) {
  const src = wire.source;
  const end = circuit.components.get(dst.refdes).terminalWorld(dst.term);
  // Commit the same centered route shown in the preview, even when the user
  // did not click an explicit waypoint. Passing no waypoints can make
  // Circuit#wireTo autoroute the connection a second time with its defaults.
  const draftPath = draftRoutePath(wire, end);
  if (!draftPath || draftPath.length < 2) {
    logLine('There is no clear route for the wire. Move a part to make room.');
    return false;
  }
  const points = draftPath.slice(1, -1);
  noteTip('wire-commit');
  if (src.refdes) {
    connectTwo(src, dst, points, before || snapshot());
    return true;
  }
  const start = before || snapshot();
  const direct = wireDirection(circuit, null, `${dst.refdes}.${dst.term}`);
  commitWire(start, (options) => {
    const drawn = circuit.wirePointTo({ x: src.x, y: src.y }, end, points, src.netId, { ...wireRouteOptions(), ...options });
    direct();
    return drawn;
  }, (net) => `Connected the wire to net ${net.id} at ${dst.refdes}.${dst.term}.`);
  wire = newWireDraft();
  selectedNets = new Set();
  return true;
}

/** Join the draft wire into an existing net at the cursor's point on that net's
 *  route. Junction solder dots are derived from the resulting geometry. */
function joinWireToNet(wireHit, selectedTarget = null) {
  const src = wire.source;
  let targetIdentity = selectedTarget;
  let P;
  let k;
  if (targetIdentity) {
    if (targetIdentity.netId !== wireHit.net.id || targetIdentity.pathIndex !== wireHit.branch) {
      logLine('Click a point on the selected wire, or select a different wire first.');
      return;
    }
    P = targetIdentity.point;
    k = targetIdentity.segmentIndex - 1;
  } else if (wire.routeStyle === 'diagonal' && diagonalWireHit(wireHit)) {
    targetIdentity = exactWireTargetAt(cursor);
    if (targetIdentity?.ambiguous) {
      logLine('The diagonal wire can end at more than one point. Select one wire first.');
      return;
    }
    if (!targetIdentity || targetIdentity.netId !== wireHit.net.id || targetIdentity.pathIndex !== wireHit.branch) {
      logLine('A diagonal wire must end at one point on the selected wire.');
      return;
    }
    P = targetIdentity.point;
    k = targetIdentity.segmentIndex - 1;
  } else {
    ({ P, k } = projectOnNet(wireHit.net, cursor, wireHit.branch));
    if (k >= 0) targetIdentity = {
      netId: wireHit.net.id,
      pathIndex: wireHit.branch,
      segmentIndex: k + 1,
      point: { ...P },
    };
  }
  if (k < 0) {
    logLine('A wire cannot connect at this point. Click a different point on the wire.');
    return;
  }
  if (src.refdes) {
    const srcNet = circuit.netOfTerminal(`${src.refdes}.${src.term}`);
    if (srcNet && srcNet.id === wireHit.net.id) {
      logLine('These points are on the same net already.');
      return;
    }
  }
  const before = snapshot();
  const draftPath = draftRoutePath(wire, P);
  if (!draftPath || draftPath.length < 2) {
    logLine('There is no clear route for the wire. Move a part to make room.');
    return;
  }
  const points = draftPath.slice(1, -1);
  const direct = wireDirection(circuit, src.refdes ? `${src.refdes}.${src.term}` : null, null);
  commitWire(before, (cross) => {
    const options = { ...wireRouteOptions(targetIdentity), ...cross };
    const drawn = src.refdes
      ? circuit.wireTo(`${src.refdes}.${src.term}`, P, points, options)
      : circuit.wirePointTo(src, P, points, src.netId, options);
    direct();
    return drawn;
  }, (net) => `joined into net ${net.id} at (${P.x},${P.y})`);
  wire = newWireDraft();
  selectedNets = new Set();
}

/**
 * The runs a wire segment drag moves: each selected segment's bounded run,
 * one time, with what its ends are joined to. The pressed segment's run is read
 * from `hit` ({ netId, branch, pts }) when given (the preview's path).
 */
function collectWireRuns(moveKeys, hit = null) {
  const runs = [];
  const seenRun = new Set();
  for (const k of moveKeys) {
    const w = keyToWire(k);
    const n = circuit.nets.get(w.netId);
    if (!n) continue;
    let pts = n.branches && n.branches[w.branch] && n.branches[w.branch].length >= 2
      ? n.branches[w.branch]
      : n.route && n.route.length >= 2 ? n.route : n.points().slice();
    const breaks = managedWireBreaks(n);
    const selectedPath = hit && w.netId === hit.netId && w.branch === hit.branch ? hit.pts : pts;
    const selectedRun = wireRunAt(selectedPath, w.segment, breaks);
    const editable = editableManagedPath(n, w.branch, pts);
    pts = editable.path;
    const run = editable.interiorRun
      ? { orient: selectedRun.orient, val: selectedRun.val }
      : wireRunAt(pts, w.segment, breaks);
    const runBounds = editable.interiorRun
      ? { lo: 1, hi: pts.length - 2 }
      : { lo: run.lo, hi: run.hi };
    const runKey = `${n.id}:${w.branch}:${run.orient}:${run.val}:${runBounds.lo}:${runBounds.hi}`;
    if (seenRun.has(runKey)) continue; // same bounded run, don't move twice
    seenRun.add(runKey);
    const endpointMeta = {
      start: managedEndpointMeta(n, pts[runBounds.lo]),
      end: managedEndpointMeta(n, pts[runBounds.hi]),
      segment: w.segment,
      breaks,
      runBounds,
      interiorRun: editable.interiorRun,
      // This is a reversible preview.  The pointer must be able to carry
      // the run through intermediate overlaps; the final geometry is
      // checked when the gesture is released.
      allowPastNeighbors: true,
      preserveDiagonalNeighbors: true,
    };
    runs.push({
      net: n,
      branch: w.branch,
      seg: w.segment,
      pts,
      orig: pts.map((p) => ({ ...p })),
      orient: run.orient,
      line: run.val,
      startLine: run.val,
      hadRoute: !!(n.route && n.route.length >= 2),
      endpointMeta,
      junctionBridge: pts.length === 2 && endpointMeta.start.type === 'junction' && endpointMeta.end.type === 'junction',
    });
  }
  return runs;
}

/** Arm a wire segment drag of `runs` from the pressed one. Only runs
 *  perpendicular to the drag direction can move together (a drag shifts a
 *  run sideways): same-orientation runs move as a group, and selected runs
 *  of the other orientation stay put (still selected, still deletable).
 *  `extra` adds drag fields. Returns false when there is no run. */
function beginWireSegDrag(runs, net, wireHit, { startWorld, startClient, ev, key, startSnapshot, extra = {} }) {
  const primary = runs.find((r) => r.net === net && r.branch === wireHit.branch && r.seg === wireHit.seg) || runs[0];
  if (!primary) return false;
  const dragRuns = runs.filter((r) => r.orient === primary.orient);
  const netSnapshots = captureRunNetGeometry(dragRuns);
  cursor = { x: snap(startWorld.x), y: snap(startWorld.y) };
  drag = {
    mode: 'wireseg',
    net,
    branch: primary.branch,
    seg: primary.seg,
    pts: primary.pts,
    orig: primary.orig,
    runs: dragRuns,
    orient: primary.orient,
    line: primary.line,
    startAxis: primary.orient === 'h' ? startWorld.y : startWorld.x,
    startLine: primary.startLine,
    startClient,
    startWorld,
    shift: ev.shiftKey,
    extend: isSelectionModifier(ev),
    key,
    moved: false,
    committed: false,
    rubber: null,
    startSnapshot,
    netSnapshots,
    ...extra,
  };
  render();
  return true;
}

function managedWireDragAt(wireHit, startWorld, startClient, ev, modal = false) {
  // A diagonal segment moves rigidly on its own; orthogonal runs keep the
  // sideways run drag below and never carry selected diagonal segments.
  if (diagonalSegmentDragAt(wireHit, startWorld, startClient, ev, { modal })) return true;
  const startSnapshot = snapshot();
  const sourceNetId = wireHit.net.id;
  const key = `${sourceNetId}:${wireHit.branch}:${wireHit.seg}`;
  const moveKeys = ev.shiftKey || selectedWires.has(key)
    ? new Set([...selectedWires, key])
    : new Set([key]);
  for (const selectedKey of [...moveKeys]) if (isDiagonalWireKey(selectedKey)) moveKeys.delete(selectedKey);
  beginPreviewTransaction(startSnapshot);
  const net = circuit.nets.get(sourceNetId);
  if (!net) {
    cancelPreviewTransaction();
    return false;
  }
  const previewPath = net.paths()[wireHit.branch] || net.paths()[0];
  wireHit = { ...wireHit, net, pts: previewPath };
  const runs = collectWireRuns(moveKeys, { netId: net.id, branch: wireHit.branch, pts: wireHit.pts });
  if (!beginWireSegDrag(runs, net, wireHit, { startWorld, startClient, ev, key, startSnapshot, extra: { modal } })) {
    cancelPreviewTransaction();
    return false;
  }
  return true;
}

// ----- radial menu -------------------------------------------------------------
/** What a right press at `w` opens a radial menu for: a pin of a part with
 *  several, a part, a wire, a label or an annotation, or the empty paper.
 *  With a part on its way to its place, that part. */
function radialTarget(w) {
  if (mode === 'insert' && pendingPlace?.kind === 'component') return { kind: 'ghost' };
  const target = targetAt(w);
  if (!target) return { kind: 'paper' };
  if (target.kind === 'pin') {
    const component = circuit.components.get(target.refdes);
    return isPinDragCandidate(component?.def) ? { kind: 'pin', refdes: target.refdes, term: target.term } : { kind: 'part', refdes: target.refdes };
  }
  if (target.kind === 'part') return { kind: 'part', refdes: target.refdes };
  if (target.kind === 'wire') return { kind: 'wire', netId: target.hit.net.id, wireKey: hitKeyOf(target.hit) };
  return target.label ? { kind: 'label', labelId: target.label.id } : null;
}

/** The ring opens for the press `press`, and is the drag until it closes. */
function openRadial(press, show = openCanvasRing) {
  drag = Object.assign(press, { mode: 'radial', done: () => { if (drag === press) drag = null; } });
  show(press);
}

// ----- pin-drag wiring --------------------------------------------------------
// Dragging out of a pin draws a managed wire without entering Wire mode. The
// draft is the ordinary `wire` draft, so preview, routing, and commits are the
// Wire tool's own; the gesture only decides where the drop lands.

let gestureWire = false; // the current wire draft belongs to a pin drag

function beginPinWire(moveDrag, w) {
  cancelPreviewTransaction();
  setSelection([]);
  setLabelSelection([]);
  wire = newWireDraft();
  gestureWire = true;
  wire.source = { ...moveDrag.pinGrab };
  wire.points = [];
  drag = { mode: 'pinwire', startWorld: moveDrag.startWorld, startClient: moveDrag.startClient };
  noteTip('pin-drag');
  cursor = pinWireCursor(w);
  hintLine(`WIRE: from ${wire.source.refdes}.${wire.source.term} · drop on a pin or wire, or in space to add a part`);
  render();
}

/** Drops snap to a nearby pin first, so a near miss still connects. */
function pinWireCursor(w) {
  const target = nearestTerminal(w);
  const source = wire?.source;
  if (target && !(source && target.refdes === source.refdes && target.term === source.term)) {
    return { x: target.x, y: target.y };
  }
  return snappedWorld(w);
}

/** Ctrl/Cmd-drag from inside a wire: a new branch grows from the grab point.
 *  A drag from a free wire end grows the wire from that end, or shortens it
 *  back along itself (`trimWireEnd`). */
function beginBranchWire(segDrag, w) {
  cancelPreviewTransaction();
  setSelection([]);
  setLabelSelection([]);
  selectedWire = null;
  selectedWires.clear();
  wire = newWireDraft();
  gestureWire = true;
  startWireAt(segDrag.endGrab?.point || segDrag.startWorld);
  if (!wire.source) {
    endGestureWire();
    drag = null;
    render();
    return;
  }
  const fromEnd = !!segDrag.endGrab;
  drag = { mode: 'pinwire', startWorld: segDrag.startWorld, startClient: segDrag.startClient, fromEnd, ...(fromEnd ? { end: { ...segDrag.endGrab, path: circuit.nets.get(segDrag.endGrab.netId).paths()[segDrag.endGrab.pathIndex] }, startSnapshot: snapshot() } : {}) };
  noteTip('pin-drag');
  cursor = pinWireCursor(w);
  hintLine(fromEnd ? 'WIRE: from its free end · drop on a pin, a wire, or a free end to join · drag back along it to shorten · drop in space to end there' : 'WIRE: branch · drop on a pin or wire, or in space to add a part');
  render();
}

/** Ctrl/Cmd on a label arms a copy, as it does on a part: dragging copies
 * the label (with the rest of the selection it belongs to), and a click
 * without a drag toggles it in the selection. An owned label copies its part. */
function armLabelCopyGrab(label, startWorld, startClient, ev) {
  if (!(ev.ctrlKey || ev.metaKey) || ev.shiftKey) return false;
  cursor = { x: snap(startWorld.x), y: snap(startWorld.y) };
  const owner = label.owner ? circuit.components.get(label.owner) : null;
  drag = owner
    ? { mode: 'copygrab', hit: { refdes: owner.refdes }, startWorld, startClient }
    : { mode: 'copygrab', label: { id: label.id }, startWorld, startClient };
  return true;
}

function beginCopyDrag(grab, ev) {
  const { hit, startWorld, startClient } = grab;
  if (grab.label) {
    const member = selLabels.has(grab.label.id);
    // A net label copied on its own carries only its name: the drag drops it
    // on another wire, which that net then takes.
    const label = circuit.labels.get(grab.label.id);
    if (label?.netId && (!member || (!multi.size && [...selLabels].every((id) => circuit.labels.get(id)?.netId)))) {
      beginNetLabelPaste(label.text, { once: true });
      drag = { mode: 'netlabelpaste', startWorld, startClient, moved: true };
      canvasMouseMove(ev);
      return;
    }
    drag = null;
    beginObjectMove(member ? [...multi] : [], member ? [...selLabels] : [grab.label.id], startWorld, startClient, { duplicate: true });
    canvasMouseMove(ev);
    return;
  }
  // Selected wires go with the copy as the copy tool's ghost carries them:
  // a moved duplicate of the parts alone can leave the wire pieces behind.
  if (multi.has(hit.refdes) && (selectedWires.size || selectedWire || selectedNets.size)) {
    const savedClipboard = clipboard;
    if (copySelection({ quiet: true }) && startCopyGhost(startWorld, startClient)) {
      // The user's own copy buffer comes back after the copy is dropped.
      drag.releaseCommits = { clipboard: savedClipboard };
      canvasMouseMove(ev);
      return;
    }
  }
  // A joined supply bar moves (or copies) as one part.
  const refs = multi.has(hit.refdes) ? [...multi] : supplyBarGroup(hit.refdes);
  const labels = multi.has(hit.refdes) ? [...selLabels] : [];
  drag = null;
  setSelection(refs, hit.refdes, true);
  setLabelSelection(labels, labels[0], true);
  beginObjectMove(refs, labels, startWorld, startClient, { duplicate: true });
  canvasMouseMove(ev);
}

/** A free end dragged back along its own wire: the wire shown shortened to
 *  `point` (a preview from the drag's start), or as it was off its wire. */
function previewWireTrim(point) {
  const { netId, pathIndex, endpointIndex, point: end, path } = drag.end;
  if (drag.trim) cancelPreviewTransaction();
  drag.trim = null;
  if ((point.x === end.x && point.y === end.y) || !pointOnPath(point, path)) return;
  beginPreviewTransaction(drag.startSnapshot);
  if (circuit.trimWireEnd(netId, pathIndex, endpointIndex, point)) drag.trim = { ...point };
  else cancelPreviewTransaction();
}

export function endGestureWire() {
  if (!gestureWire) return;
  gestureWire = false;
  wire = null;
  terminalSnap = false;
}

function finishPinWire(w, ev, { fromEnd = false } = {}) {
  if (!wire?.source) {
    endGestureWire();
    render();
    return;
  }
  const source = wire.source;
  const target = nearestTerminal(w);
  if (target && !(target.refdes === source.refdes && target.term === source.term)) {
    cursor = { x: target.x, y: target.y };
    try { connectWireToTerminal(target); } catch (err) { logLine(String(err.message || err)); }
    endGestureWire();
    render();
    return;
  }
  if (joinOpenWireEnd(snappedWorld(w))) {
    endGestureWire();
    render();
    return;
  }
  const wireHit = pickWire(w);
  if (wireHit) {
    cursor = snappedWorld(w);
    joinWireToNet(wireHit);
    endGestureWire();
    render();
    return;
  }
  const origin = wireOrigin(source);
  cursor = snappedWorld(w);
  if (origin && origin.x === cursor.x && origin.y === cursor.y) {
    endGestureWire();
    render();
    return;
  }
  // A free end dragged into space: the wire ends there.
  if (fromEnd) {
    commitWireAtCursor();
    endGestureWire();
    render();
    return;
  }
  openRadial({ kind: 'drop', startClient: { x: ev.clientX, y: ev.clientY }, startWorld: { ...cursor }, point: { ...cursor } }, openWireEndRing);
}

/** A press with the Move tool on: arm the move of what is under it. */
function pressInMoveMode(ev, startWorld, startClient) {
  const moveWireHit = pickWire(startWorld);
  const moveLabelHit = pickLabel(startWorld) || annotationTextAt(startWorld) ||
    annotationGeometryAt(startWorld);
  const componentRef = [...multi].find((refdes) => {
    const box = circuit.components.get(refdes)?.bboxWorld();
    const source = { x: snap(startWorld.x), y: snap(startWorld.y) };
    return box && source.x >= box.x && source.x <= box.x + box.w &&
      source.y >= box.y && source.y <= box.y + box.h;
  }) || null;
  // A preselected component set owns the move gesture regardless of which
  // member was clicked. In particular, a wire in a selected net is a source
  // confirmation, not permission to fall into wire-only editing. Connected
  // and detached moves intentionally share this source decision.
  const refdes = selectedSetMoveSource({
    selectedRefs: multi,
    components: circuit.components,
    componentRef,
    wire: moveWireHit,
    label: moveLabelHit,
    selectedWireKeys: selectedWires,
    selectedNetIds: selectedNets,
    touchedNetIds: netsTouching([...multi]),
    selectedLabelIds: selLabels,
  });
  if (refdes) {
    cursor = { x: snap(startWorld.x), y: snap(startWorld.y) };
    armModalMove({ refdes }, startWorld, startClient);
    return;
  }
  if (moveMode === 'detached' && moveWireHit) {
    const before = snapshot();
    beginPreviewTransaction(before);
    const previewHitNet = circuit.nets.get(moveWireHit.net.id);
    if (!previewHitNet) {
      cancelPreviewTransaction();
      return;
    }
    const previewHit = { ...moveWireHit, net: previewHitNet };
    const key = hitKeyOf(moveWireHit);
    const selected = ev.shiftKey || selectedWires.has(key)
      ? new Set([...selectedWires, key])
      : new Set([key]);
    const byNet = new Map();
    for (const selectedKey of selected) {
      const wire = keyToWire(selectedKey);
      if (!byNet.has(wire.netId)) byNet.set(wire.netId, []);
      byNet.get(wire.netId).push({ branch: wire.branch, segment: wire.segment });
    }
    const detachedIds = new Set();
    for (const [id, segments] of byNet) {
      const net = circuit.nets.get(id);
      if (!net) continue;
      const result = splitDetachedWireNet(net, segments, new Set());
      for (const detachedId of result.selectedNetIds) detachedIds.add(detachedId);
    }
    const detachedKeys = new Set();
    for (const id of detachedIds) {
      const net = circuit.nets.get(id);
      for (const [branch, path] of (net?.paths() || []).entries()) {
        for (let segment = 1; segment < path.length; segment++) {
          detachedKeys.add(`${id}:${branch}:${segment}`);
        }
      }
    }
    if (detachedKeys.size && floatingWireDragAt(previewHit, startWorld, startClient, ev, detachedKeys)) {
      drag.startSnapshot = before;
      drag.modal = true;
      movePending = true;
      return;
    }
    cancelPreviewTransaction();
  }
  if (moveWireHit && moveWireHit.net.terminals.length === 0) {
    const key = hitKeyOf(moveWireHit);
    if (floatingWireDragAt(moveWireHit, startWorld, startClient, ev, new Set([key]))) {
      drag.modal = true;
      movePending = true;
      return;
    }
  }
  if (moveWireHit) {
    managedWireDragAt(moveWireHit, startWorld, startClient, ev, true);
    movePending = true;
    return;
  }
  const moveHit = pickAt(startWorld);
  if (moveHit?.refdes && circuit.components.has(moveHit.refdes)) {
    cursor = { x: snap(startWorld.x), y: snap(startWorld.y) };
    armModalMove(moveHit, startWorld, startClient);
    return;
  }
  const labelHit = pickLabel(startWorld) || annotationTextAt(startWorld);
  if (labelHit) {
    armModalLabelMove(labelHit, startWorld, startClient);
    return;
  }
  const annotationHit = annotationGeometryAt(startWorld) || annotationEndpointAt(startWorld)?.label;
  if (annotationHit) {
    armModalLabelMove(annotationHit, startWorld, startClient);
    return;
  }
  hintLine(`${moveMode === 'detached' ? 'detached move' : 'move'}: click a component, label, or wire`);
}

/** A press on a label: select it and start its drag, or edit it on a double-click. */
function pressOnLabel(labelHit, ev, startWorld, startClient) {
  const a = labelHit.anchorWorld();
  cursor = { x: snap(a.x), y: snap(a.y) };
  // Second click of a double-click: open the inline editor. It's deferred with
  // setTimeout so focus is set AFTER the mousedown->mouseup completes — opening
  // and focusing an <input> in the middle of the click sequence lets the
  // following mouseup (and its document blur) immediately close the editor.
  if (ev.detail >= 2) {
    lastLabelClick = null;
    setSelection([]);
    setLabelSelection([labelHit.id]);
    render();
    deferLabelEdit(labelHit, startWorld);
    return;
  }
  // Manual double-click detection (timing + position) as a fallback for
  // environments that don't set ev.detail (some headless drivers).
  const prev = lastLabelClick;
  lastLabelClick = { id: labelHit.id, x: startWorld.x, y: startWorld.y, at: Date.now() };
  if (
    prev &&
    prev.id === labelHit.id &&
    Date.now() - prev.at < 500 &&
    Math.abs(startWorld.x - prev.x) <= GRID &&
    Math.abs(startWorld.y - prev.y) <= GRID
  ) {
    lastLabelClick = null;
    setSelection([]);
    setLabelSelection([labelHit.id]);
    render();
    deferLabelEdit(labelHit, startWorld);
    return;
  }
  if (armLabelCopyGrab(labelHit, startWorld, startClient, ev)) return;
  if (isSelectionModifier(ev)) {
    applyEditorSelection({ kind: 'label', id: labelHit.id }, true);
    render();
    return;
  }
  const selectedMember = selLabels.has(labelHit.id);
  if (!selectedMember) {
    setSelection([]);
    setLabelSelection([labelHit.id]);
  }
  // A selected label is a confirmation of the whole mixed set, just like a
  // selected component. Do not narrow a multi-label drag to the hit label.
  if (selectedMember && multi.size) {
    beginObjectMove([...multi], [...selLabels], startWorld, startClient);
    return;
  }
  const startAnchors = new Map();
  for (const id of selLabels) {
    const l = circuit.labels.get(id);
    if (l) startAnchors.set(id, { x: l.anchorWorld().x, y: l.anchorWorld().y });
  }
  drag = {
    mode: 'labelmove',
    labelId: labelHit.id,
    startClient,
    startWorld,
    startAnchors,
    moved: false,
    committed: false,
    rubber: null,
    duplicate: false,
  };
  render();
}

/** A press on a wire: a click selects it, a drag edits its route. */
function pressOnWire(wireHit, ev, startWorld, startClient) {
  const net = wireHit.net;
  if (net.terminals.length === 0) {
    const floatingKey = hitKeyOf(wireHit);
    const floatingKeys = isSelectionModifier(ev) || selectedWires.has(floatingKey)
      ? new Set([...selectedWires, floatingKey]) : new Set([floatingKey]);
    if (floatingWireDragAt(wireHit, startWorld, startClient, ev, floatingKeys)) return;
  }
  // The run is found from the drawn polyline (a specific branch for joined
  // nets). They go into a local array so a plain click never mutates the
  // net — only an actual drag attaches a route (and Escape restores `orig`).
  const key = hitKeyOf(wireHit);
  // Double-click a wire selects its NET. Defer that selection until mouseup
  // so a second click can still become a real drag when the pointer moves.
  // Headless CDP never fires a native `dblclick`, so the time between clicks is the fallback.
  const now = Date.now();
  const prevWireClick = lastWireClick;
  lastWireClick = { key, x: startWorld.x, y: startWorld.y, at: now };
  const doubleWireClick = ev.detail >= 2 ||
    (prevWireClick &&
      prevWireClick.key === key &&
      now - prevWireClick.at < 500 &&
      Math.abs(startWorld.x - prevWireClick.x) <= GRID &&
      Math.abs(startWorld.y - prevWireClick.y) <= GRID);
  // Shift+click (or clicking a segment already in the selection) drags each
  // selected segment's run together; a plain click on an unselected segment
  // drags only that run (the selection resets on mouseup).
  if (!isSelectionModifier(ev) && diagonalSegmentDragAt(wireHit, startWorld, startClient, ev, { doubleWireClick })) return;
  const moveKeys = isSelectionModifier(ev) || selectedWires.has(key)
    ? new Set([...selectedWires, key])
    : new Set([key]);
  for (const selectedKey of [...moveKeys]) if (isDiagonalWireKey(selectedKey)) moveKeys.delete(selectedKey);
  if (!moveKeys.size) {
    // Shift-clicking a diagonal toggles it in the selection without a drag.
    toggleWireKey(key);
    render();
    return;
  }
  const runs = collectWireRuns(moveKeys);
  beginWireSegDrag(runs, net, wireHit, {
    startWorld, startClient, ev, key, startSnapshot: snapshot(),
    extra: {
      doubleWireClick,
      // Ctrl/Cmd-drag grows a new branch from this point instead of moving the run.
      branchGrab: (ev.ctrlKey || ev.metaKey) && !ev.shiftKey,
      // A drag from a free end grows the wire from that end, any way, or
      // back along it shortens it; a selected wire's end moves the wire.
      endGrab: isSelectionModifier(ev) || selectedWires.has(key) ? null : openWireEndNear(net, startWorld),
    },
  });
}

function canvasMouseDown(ev) {
  if (analysisPick && ev.button === 0) {
    ev.preventDefault();
    completeAnalysisPick(clientToWorld(ev.clientX, ev.clientY));
    return;
  }
  if (document.activeElement === cmdInput) cmdInput.blur();
  // A press puts the focus on the drawing, not on the object under it. The
  // object's own focus is for Tab, and Space on it selects it: the press
  // keeps Space for wire stubs.
  if (ev.target?.closest?.('[tabindex]') instanceof SVGElement) {
    ev.preventDefault();
    canvasEl.focus({ preventScroll: true });
  }
  const b = ev.button;
  const rawStartWorld = clientToWorld(ev.clientX, ev.clientY);
  const startWorld = b === 0 && wire && terminalSnap ? terminalSnapWorld(rawStartWorld) : rawStartWorld;
  const startClient = { x: ev.clientX, y: ev.clientY };
  spaceTap = false;

  if (b === 1 || (b === 0 && spaceHeld)) {
    ev.preventDefault();
    drag = {
      mode: 'pan',
      spacePan: b === 0,
      startClient,
      startWorld,
      startView: { ...view },
      rubber: null,
      resume: drag,
    };
    beginPaintedPan();
    return;
  }
  if (b === 2) {
    ev.preventDefault();
    noteRightPress();
    // A right press on a pin, part, wire, or the paper is a tap (the context
    // menu, on release), a hold (that target's radial menu), or a drag before
    // the hold (zoom to the box).
    const ghost = ghostInHand();
    const target = !hasWireDraft() && !ghost ? radialTarget(startWorld) : null;
    if (target) {
      closeComponentContextMenu();
      drag = { mode: 'radialpending', ...target, startClient, startWorld };
      drag.holdTimer = window.setTimeout(() => {
        if (drag?.mode === 'radialpending') openRadial(drag);
      }, RIGHT_HOLD_MS);
      return;
    }
    // Anywhere else (or when a wire is pending) a right press is a tap or a
    // zoom box: like the radial targets, the context menu waits for a release
    // that did not drag. A ghost has only the zoom box, and stays in hand.
    drag = { mode: 'zoom', startClient, startWorld, moved: false, rubber: null, contextOnRelease: !ghost, resume: ghost };
    return;
  }
  if (labelMode === 'sketch' && b === 0) {
    ev.preventDefault();
    drag = { mode: 'sketch', startClient, startWorld, rubber: null };
    sketchDown(rawStartWorld, { shiftKey: ev.shiftKey });
    return;
  }
  if (alignTool && b === 0) {
    alignMouseDown(startWorld, startClient, ev);
    return;
  }
  if (b !== 0) return;
  const handle = ev.target.closest?.('[data-resize-handle]');
  const handleOwner = handle?.closest?.('[data-resize-id]');
  if (handleOwner?.dataset.resizeKind === 'component') {
    const refdes = handleOwner.dataset.resizeId;
    const component = circuit.components.get(refdes);
    if (component?.type === 'block' || component?.type === 'chopper') {
      const origin = component.bboxWorld();
      setSelection([refdes]);
      setLabelSelection([]);
      drag = {
        mode: 'blockresize', refdes, handle: handle.dataset.resizeHandle,
        startWorld, startClient, origin, startSnapshot: snapshot(), moved: false,
      };
      try { canvasEl.setPointerCapture?.(ev.pointerId); } catch {}
      render();
      return;
    }
  }
  if (handleOwner?.dataset.resizeKind === 'annotation') {
    const label = circuit.labels.get(handleOwner.dataset.resizeId);
    if (label?.kind === 'box') {
      // Several boxes selected (plots side by side): one handle resizes them
      // all alike, each from its own corner.
      const together = selLabels.has(label.id)
        ? [...selLabels].map((id) => circuit.labels.get(id)).filter((other) => other && other !== label && other.kind === 'box')
        : [];
      if (!together.length) {
        setSelection([]);
        setLabelSelection([label.id]);
      }
      drag = {
        mode: 'boxresize', label, handle: handle.dataset.resizeHandle,
        startWorld, startClient, origin: label.bbox(), startBox: boxState(label), startSnapshot: snapshot(), moved: false,
        others: together.map((other) => ({ label: other, origin: other.bbox(), startBox: boxState(other) })),
      };
      try { canvasEl.setPointerCapture?.(ev.pointerId); } catch {}
      render();
      return;
    }
  }

  // A linked design's bubble is a picture: a click picks its parts, a drag
  // moves the bubble, a double-click opens the design.
  if (mode === 'normal' && !labelMode && !wire && !moveMode && !copyMode && !deleteMode && !pickAt(startWorld)) {
    const bubble = linkBubbleAt(startWorld);
    if (bubble) {
      if (ev.detail >= 2) {
        // The native dblclick that follows lands on the entered design's
        // paper; it must not open the insert menu there.
        bubbleDoubleClickAt = performance.now();
        void enterLinkedDesign(circuit.components.get(bubble.refdes));
      } else {
        setSelection(bubble.refdeses);
        drag = { mode: 'bubblemove', refdes: bubble.refdes, frame: linkBubbleFrame(bubble.refdes), startWorld, startClient, moved: false };
        try { canvasEl.setPointerCapture?.(ev.pointerId); } catch {}
        render();
      }
      return;
    }
  }

  if (deleteMode) {
    // Defer the click action until mouseup so a real drag can form a box.
    // A stationary click keeps the existing Delete-mode semantics.
    drag = {
      mode: 'deletemarquee',
      startClient,
      startWorld,
      startSelection: new Set(multi),
      startLabelSelection: new Set(selLabels),
      moved: false,
      rubber: null,
      // Shift-drag is a knife: it deletes everything the stroke cuts (see knifeTargets).
      knife: ev.shiftKey ? [{ x: startWorld.x, y: startWorld.y }] : null,
    };
    return;
  }
  if (drag?.mode === 'copyghost') {
    drag.shift = ev.shiftKey;
    const point = constrainedWorld(drag.startWorld, startWorld, ev.shiftKey);
    cursor = snappedWorld(point);
    moveCopyGhost(point);
    commitCopyGhost();
    return;
  }
  // Modal move/copy destination clicks must win over object picking. This
  // keeps a destination on a label, wire, or terminal from being treated as a
  // new source.
  if (drag?.modal && (movePending || copyPending)) {
    drag.commitPoint = { world: { ...startWorld }, client: { ...startClient } };
    drag.shift = ev.shiftKey;
    const point = constrainedWorld(drag.startWorld, startWorld, ev.shiftKey);
    drag.commitPoint.world = { ...point };
    cursor = snappedWorld(point);
    commitModalMove();
    return;
  }
  // Armed move/copy tools: with a selection, a click anywhere -- on paper or
  // on another object -- is the anchor the selection moves or copies from;
  // it never picks what it lands on. With nothing selected, a click on an
  // object picks it (and can start a ghost), and an empty-space drag boxes a
  // selection. A selection of wires alone moves from a click on one of them.
  if (!movePending && !copyPending && (moveMode || copyMode)) {
    const onObject = hasSelectableObjectAt(startWorld);
    const selected = copySelectionExists();
    if (copyMode && selected) {
      beginCopySource(startWorld, startClient);
      return;
    }
    if (moveMode && selected && armSelectionMove(startWorld, startClient)) return;
    if (!onObject) {
      if (moveMode && selected) hintLine(`${moveMode === 'detached' ? 'detached move' : 'move'}: click a selected wire to move it`);
      else beginMarqueeSelection(startWorld, startClient, ev);
      return;
    }
  }
  if (copyMode) {
    beginCopySource(startWorld, startClient);
    return;
  }

  // The placing tools stay armed when what they placed is being typed into:
  // a press then closes that editor, and places nothing.
  if (inlineInput && ['net', 'annotation', 'equation', 'table', 'line', 'arrow', 'box'].includes(labelMode)) return;
  if (labelMode === 'line') {
    cursor = draftPointAt(startWorld, ev.shiftKey);
    drag = { mode: 'annotationlineplace', startClient, startWorld, moved: false, previewEnd: { ...cursor }, rubber: null };
    return;
  }
  if (labelMode === 'arrow' || labelMode === 'box') {
    // Keep the cursor and preview anchored to the actual press. When a first
    // click has already established annotationStart, the next press begins
    // with its endpoint visible before any movement occurs.
    cursor = draftPointAt(startWorld, ev.shiftKey);
    drag = {
      mode: 'annotationplace',
      startClient,
      startWorld,
      moved: false,
      previewEnd: annotationStart ? { ...cursor } : null,
      rubber: null,
    };
    return;
  }
  if (labelMode) {
    drag = { mode: 'labelplace', startClient, startWorld, moved: false, rubber: null };
    return;
  }

  if (wire && ev.altKey && !wire.source) {
    // Alt-drag draws a stroke that wires the pins it passes (stroke-wiring.js);
    // Alt-click without a drag stays the snapped click.
    // Pins are caught within 1.75 cells, or STROKE_REACH_PX zoomed out where
    // pins have room; each point's time tells where the stroke slowed down.
    const stroke = new StrokeWiring(circuit, { radius: Math.max(1.75 * GRID, STROKE_REACH_PX * worldPerPixel()) });
    stroke.add({ ...rawStartWorld, t: ev.timeStamp });
    drag = { mode: 'wirestroke', startClient, startWorld, rubber: null, terminalHit: nearestTerminal(startWorld), stroke, moved: false };
    return;
  }
  if (wire) {
    // In persistent wiring mode, terminal/empty-space clicks pick wire ends;
    // an interior wire click must remain available for segment dragging.
    // Terminal proximity (not just an exact grid hit) always wins, so a slightly
    // off click on a pin starts/ends the wire instead of selecting the body.
    const terminalHit = nearestTerminal(startWorld);
    const wireHit = pickWire(startWorld);
    // With an active managed draft, an interior-wire click is another route
    // point. Without a draft, leave it to normal picking so wire clicks still
    // select and drag editable segments.
    if (wire.source && !terminalHit && wireHit) {
      drag = { mode: 'wirepick', startClient, startWorld, rubber: null };
      return;
    }
    // Defer a managed interior-wire click until mouseup. A stationary click
    // starts a draft on that wire; a real drag falls through to segment editing.
    if (!wire.source && !terminalHit && wireHit) {
      drag = { mode: 'wirepick', startClient, startWorld, rubber: null, wireHit };
      return;
    }
    drag = { mode: 'wirepick', startClient, startWorld, rubber: null, terminalHit };
    return;
  }

  if (moveMode) {
    pressInMoveMode(ev, startWorld, startClient);
    return;
  }
  // A bus's bit count drags on its own, and follows its slash from there on.
  const countHit = !isSelectionModifier(ev) && mode === 'normal' ? busCountAt(startWorld) : null;
  if (countHit) {
    drag = {
      mode: 'buscountmove', count: countHit, startClient, startWorld, moved: false, startSnapshot: snapshot(),
      startOffset: { x: countHit.x - countHit.slash.x, y: countHit.y - countHit.slash.y },
    };
    return;
  }
  // A selected arrow's or line's bend handle bends it.
  const bendHit = !isSelectionModifier(ev) && mode === 'normal' ? annotationBendAt(startWorld) : null;
  if (bendHit) {
    drag = { mode: 'annotationbend', label: bendHit, startPoints: bendHit.points.map((point) => ({ ...point })), startBent: bendHit.bent, startClient, startWorld, startSnapshot: snapshot(), moved: false };
    return;
  }
  // What the press lands on, in the one order (targetsAt).
  const top = targetAt(startWorld);
  const endpointHit = top?.kind === 'annotation-point' ? top : null;
  const annotationSegment = top?.kind === 'annotation-segment' ? top : null;
  const pickedLine = endpointHit?.label || annotationSegment?.label;
  const vertexIndex = endpointHit?.endpoint.startsWith('vertex:') ? Number(endpointHit.endpoint.slice(7)) : -1;
  // Shift or Ctrl/Cmd on a vertex of the line already selected, or of any
  // line when vertices are picked, picks that vertex too (or lets it go),
  // for a group drag or Delete.
  const picked = vertexSelection();
  if (vertexIndex >= 0 && isSelectionModifier(ev) && (picked || (selLabels.size === 1 && selLabels.has(endpointHit.label.id) && !multi.size))) {
    pickVertex(endpointHit.label, vertexIndex, true);
    render();
    return;
  }
  // A press on one of several picked vertices drags them all.
  if (vertexIndex >= 0 && !isSelectionModifier(ev) && picked && vertexCount(picked) > 1
    && picked.some(({ label, indices }) => label === endpointHit.label && indices.includes(vertexIndex))) {
    drag = {
      mode: 'annotationvertices',
      picks: picked.map(({ label, indices }) => ({ label, indices, startPoints: label.points.map((point) => ({ ...point })) })),
      startClient, startWorld, startSnapshot: snapshot(), moved: false,
    };
    return;
  }
  if (pickedLine && armLabelCopyGrab(pickedLine, startWorld, startClient, ev)) return;
  if (pickedLine && isSelectionModifier(ev)) {
    applyEditorSelection({ kind: 'label', id: pickedLine.id }, true);
    render();
    return;
  }
  if (endpointHit) {
    setSelection([]);
    setLabelSelection([endpointHit.label.id]);
    // The vertex is picked on its own, so a click then Delete removes it.
    if (vertexIndex >= 0) pickVertex(endpointHit.label, vertexIndex);
    drag = { mode: 'annotationendpoint', label: endpointHit.label, endpoint: endpointHit.endpoint, startClient, startWorld, startSnapshot: snapshot(), moved: false };
    return;
  }
  const annotationText = top?.kind === 'annotation-text' ? top.label : null;
  if (annotationText) {
    if (armLabelCopyGrab(annotationText, startWorld, startClient, ev)) return;
    if (!isSelectionModifier(ev)) {
      setSelection([]);
      setLabelSelection([annotationText.id]);
    }
    if (isSelectionModifier(ev)) {
      applyEditorSelection({ kind: 'label', id: annotationText.id }, true);
      render();
      return;
    }
    if (ev.detail >= 2) {
      setTimeout(() => editLabelOpened(annotationText, startWorld), 0);
      return;
    }
    drag = { mode: 'annotationtextmove', label: annotationText, startClient, startWorld, startText: { ...annotationText.textAnchor }, startSnapshot: snapshot(), moved: false };
    render();
    return;
  }
  if (annotationSegment) {
    setSelection([]);
    setLabelSelection([annotationSegment.label.id]);
    drag = {
      mode: 'annotationsegment',
      label: annotationSegment.label,
      segment: annotationSegment.segment,
      startClient,
      startWorld,
      startPoints: annotationSegment.label.points.map((point) => ({ ...point })),
      startSnapshot: snapshot(),
      moved: false,
    };
    render();
    return;
  }
  const annotationGeometry = top?.kind === 'annotation' ? top.label : null;
  if (annotationGeometry) {
    if (armLabelCopyGrab(annotationGeometry, startWorld, startClient, ev)) return;
    if (isSelectionModifier(ev)) {
      applyEditorSelection({ kind: 'label', id: annotationGeometry.id }, true);
      render();
      return;
    }
    setSelection([]);
    setLabelSelection([annotationGeometry.id]);
    // A plot opens its settings on a double-click, a picture its options,
    // a parts table the sizing window.
    if (ev.detail >= 2 && (annotationGeometry.plot || annotationGeometry.image || annotationGeometry.table)) {
      render();
      setTimeout(() => editLabelOpened(annotationGeometry, startWorld), 0);
      return;
    }
    drag = { mode: 'labelmove', labelId: annotationGeometry.id, startClient, startWorld, startAnchors: new Map([[annotationGeometry.id, { x: annotationGeometry.anchor.x, y: annotationGeometry.anchor.y }]]), moved: false, committed: false, duplicate: false };
    render();
    return;
  }
  // Insert mode with a ghost selected: a left-click places the ghost at the
  // snapped cursor and stays on the same component so more can be placed.
  if (mode === 'insert' && pendingPlace) {
    cursor = snappedWorld(placementWorld(startWorld, ev.shiftKey));
    commit(() => placePending());
    render();
    return;
  }

  // A press on a selected object under the topmost one acts on the selected
  // object; a click that does not move then cycles to the next (canvasMouseUp).
  const stacked = stackedSelectionCandidates(startWorld);
  const pressKey = currentSelectionKey();
  stackedClick = !isSelectionModifier(ev) && ev.detail < 2 && stacked.length > 1
    ? { candidates: stacked, pressKey }
    : null;
  const preferred = stackedClick && stacked.indexOf(pressKey) > 0 ? pressKey : null;
  if (preferred?.startsWith('component:')) {
    lastLabelClick = null;
    lastWireClick = null;
    lastSchematicComponentClick = null;
    beginComponentDrag({ refdes: preferred.slice('component:'.length) }, startWorld, startClient, ev);
    return;
  }
  const preferredWire = preferred?.startsWith('wire:')
    ? wireHitsAt(startWorld).find((hit) => `wire:${hitKeyOf(hit)}` === preferred) || null
    : null;

  // Past the annotations, the press picks what targetsAt puts first: a
  // label, a pin, a wire, then a part's body. A stacked click can prefer a
  // wire under it.
  const pick = preferredWire ? { kind: 'wire', hit: preferredWire } : top;
  const labelHit = pick?.kind === 'label' ? pick.label : null;
  if (labelHit) {
    pressOnLabel(labelHit, ev, startWorld, startClient);
    return;
  }

  // Clicking anywhere that isn't a label resets any pending double-click state.
  lastLabelClick = null;
  lastWireClick = null;

  // Wires draw behind part bodies, but a wire inside or along a body is
  // picked before the body.
  const hit = pick?.kind === 'pin' ? { refdes: pick.refdes, term: pick.term } : pick?.kind === 'part' ? { refdes: pick.refdes } : null;
  const termHit = hit && hit.term ? hit : null;
  const componentHit = hit?.refdes ? circuit.components.get(hit.refdes) : null;
  if (componentHit && !termHit) {
    const now = Date.now();
    const previous = lastSchematicComponentClick;
    const doubleClick = ev.detail >= 2 || (previous && previous.refdes === componentHit.refdes &&
      now - previous.at < 500 && Math.abs(startWorld.x - previous.x) <= GRID &&
      Math.abs(startWorld.y - previous.y) <= GRID);
    lastSchematicComponentClick = { refdes: componentHit.refdes, x: startWorld.x, y: startWorld.y, at: now };
    if (doubleClick) {
      lastSchematicComponentClick = null;
      setSelection(supplyBarGroup(componentHit.refdes), componentHit.refdes);
      setLabelSelection([]);
      render();
      // The canvas SVG is regenerated during the click sequence, so defer the
      // editor until mouseup has finished. This fallback also covers drivers
      // that do not dispatch a native `dblclick` after the SVG replacement.
      setTimeout(() => openComponentChildLabelEditor(componentHit), 0);
      return;
    }
  } else {
    lastSchematicComponentClick = null;
  }
  if (termHit) {
    beginComponentDrag(hit, startWorld, startClient, ev);
    // A drag that leaves a multi-terminal part's pin draws a wire from it
    // instead of moving the part; a plain click still selects.
    if (drag?.mode === 'move' && !isSelectionModifier(ev) && isPinDragCandidate(componentHit?.def)) {
      drag.pinGrab = { refdes: termHit.refdes, term: termHit.term };
    }
    return;
  }

  // Click/drag a wire: clicking selects its net, dragging edits a route run.
  const wireHit = pick?.kind === 'wire' ? pick.hit : null;
  if (wireHit) {
    pressOnWire(wireHit, ev, startWorld, startClient);
    return;
  }

  // A component bbox hit (no exact terminal, no wire over it): select/drag it.
  if (hit && circuit.components.has(hit.refdes)) {
    beginComponentDrag(hit, startWorld, startClient, ev);
    return;
  }

  // Empty space: clear selection, then a drag marquee-selects.
  beginMarqueeSelection(startWorld, startClient, ev);
}

/** Arm one translation drag for any selected object combination. Keeping
 * this collection in one place makes component, label, and mixed drags share
 * the same relative-anchor and wire behavior. */
export function beginObjectMove(refs, labelIds, startWorld, startClient, options = {}) {
  const startSnapshot = snapshot();
  // Moves and Ctrl/Cmd-drag copies preview in an isolated document, so a
  // canceled drag leaves nothing behind and a drop is one undo entry. A
  // modal move starts it now; a mouse drag starts it when the pointer moves,
  // so a click that only selects does not copy the document.
  if (options.modal) beginPreviewTransaction(startSnapshot);
  const componentRefs = [...new Set(refs)].filter((refdes) => circuit.components.has(refdes));
  const labels = [...new Set(labelIds)].filter((id) => circuit.labels.has(id));
  setSelection(componentRefs, componentRefs[0], true);
  setLabelSelection(labels, labels[0], true);
  const origins = new Map(componentRefs.map((refdes) => {
    const c = circuit.components.get(refdes);
    return [refdes, { x: c.transform.x, y: c.transform.y }];
  }));
  const labelOrigins = new Map(labels.map((id) => {
    const l = circuit.labels.get(id);
    // A net label keeps the side it had when the drag began: rerouting its
    // wire each frame can repair it onto whichever side its last frame's
    // anchor lay, which flips it when the drag turns back.
    return [id, { x: l.anchorWorld().x, y: l.anchorWorld().y, side: l.netSide }];
  }));
  drag = {
    mode: 'move', modal: !!options.modal, startClient, startWorld,
    startCursor: { ...cursor }, origins, labelOrigins,
    netRoutes: null, detachedWireRoutes: null, touchedNetIds: null, selectedNetIds: null,
    moved: false, committed: false, rubber: null,
    duplicate: !!options.duplicate, detached: !!options.detached,
    startSnapshot,
  };
  movePending = !!options.modal;
  render();
}

/** Select the component (or shift-toggle the multi-selection) and arm a move
 *  drag. Shared by exact-terminal hits and bbox fallback picks. */
function beginComponentDrag(hit, startWorld, startClient, ev, options = {}) {
  cursor = { x: snap(startWorld.x), y: snap(startWorld.y) };
  if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !options.detached) {
    drag = { mode: 'copygrab', hit, startWorld, startClient };
    return;
  }
  if (isSelectionModifier(ev)) {
    applyEditorSelection({ kind: 'component', id: hit.refdes }, true);
    render();
    return;
  }
  // A joined supply bar moves (or copies) as one part.
  const press = componentPressSelection({
    refdes: hit.refdes, selectedRefs: multi, selectedLabelIds: selLabels, group: supplyBarGroup(hit.refdes),
  });
  if (!press.keepMixed) setSelection([]);
  beginObjectMove(press.refs, press.labelIds, startWorld, startClient, { duplicate: false, detached: options.detached });
}
/** Split selected wire runs before a detached component move.  The selected
 * islands become independent nets; unselected islands retain their exact
 * geometry and terminal membership. */
function splitDetachedWireNet(net, selected, movedRefs) {
  const paths = net.paths();
  const all = [];
  for (let branch = 0; branch < paths.length; branch++) {
    for (let segment = 1; segment < paths[branch].length; segment++) all.push({ branch, segment });
  }
  const selectedSet = new Set(selected.map((s) => `${s.branch}:${s.segment}`));
  const selectedRecords = all.filter((s) => selectedSet.has(`${s.branch}:${s.segment}`));
  if (!selectedRecords.length) return { selectedNetIds: new Set(), attached: new Set() };
  const unselectedRecords = all.filter((s) => !selectedSet.has(`${s.branch}:${s.segment}`));
  const groups = [
    ...extractWireFragments(paths, selectedRecords, net.junctions).map((g) => ({ ...g, selected: true })),
    ...extractWireFragments(paths, unselectedRecords, net.junctions).map((g) => ({ ...g, selected: false })),
  ];
  if (!groups.length) return { selectedNetIds: new Set(), attached: new Set() };

  const pointInGroup = (group, point) => group.paths.some((path) => pointOnPath(point, path));
  const terminalGroups = new Map();
  const attached = new Set();
  for (const terminal of net.terminals) {
    const comp = circuit.components.get(terminal.comp);
    const point = comp?.terminalWorld(terminal.term);
    if (!point) continue;
    const candidates = groups.filter((group) => pointInGroup(group, point));
    const preferred = movedRefs.has(terminal.comp)
      ? candidates.find((group) => group.selected)
      : candidates.find((group) => !group.selected);
    if (!preferred) continue;
    if (movedRefs.has(terminal.comp) && preferred.selected) attached.add(`${terminal.comp}.${terminal.term}`);
    if (!terminalGroups.has(preferred)) terminalGroups.set(preferred, []);
    terminalGroups.get(preferred).push({ comp: terminal.comp, term: terminal.term });
  }

  // Each piece keeps the look of its wires: its branches have new numbers.
  const styled = circuit._styledSegments(net, paths);
  const targets = groups.map((group, index) => index === 0 ? net : circuit.createWireNet({
    name: net.name,
    style: { ...net.style },
    allowDiagonal: net.allowDiagonal,
    drawOrder: net.drawOrder,
    preserveEmpty: true,
  }));
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const target = targets[i];
    const terminals = terminalGroups.get(group) || [];
    target.preserveEmpty = true;
    target.terminals = terminals;
    target.junctions = group.junctions.map((p) => ({ ...p }));
    target.branches = group.paths.map((path) => path.map((p) => ({ ...p })));
    target.route = target.branches[0] || null;
    target.wireStyles = segmentStyles(target.branches, styled);
  }
  circuit._redistributeNetLabels(net, targets);
  return {
    selectedNetIds: new Set(targets.filter((target, i) => groups[i].selected).map((target) => target.id)),
    attached,
  };
}

/** Electrically detach a moved set before its first transform mutation.
 * Selected wire islands split into independent nets; all other wire geometry
 * remains in place as floating geometry. */
function detachMoveComponents(drag) {
  const selectedByNet = new Map();
  for (const key of selectedWires) {
    const wire = keyToWire(key);
    if (!selectedByNet.has(wire.netId)) selectedByNet.set(wire.netId, []);
    selectedByNet.get(wire.netId).push({ branch: wire.branch, segment: wire.segment });
  }
  const movedComponents = new Set(drag.origins.keys());
  const movedRefs = new Set();
  for (const refdes of movedComponents) {
    const comp = circuit.components.get(refdes);
    for (const terminal of comp?.worldTerminals() || []) movedRefs.add(`${refdes}.${terminal.name}`);
  }
  const selectedNetIds = new Set();
  const attached = new Set();
  const affectedNetIds = new Set(selectedByNet.keys());
  for (const [id, selected] of selectedByNet) {
    const net = circuit.nets.get(id);
    if (!net) continue;
    const result = splitDetachedWireNet(net, selected, movedComponents);
    for (const netId of result.selectedNetIds) selectedNetIds.add(netId);
    for (const ref of result.attached) attached.add(ref);
  }
  for (const ref of movedRefs) {
    const net = circuit.netOfTerminal(ref);
    if (net && !attached.has(ref)) {
      net.preserveEmpty = true;
      affectedNetIds.add(net.id);
      circuit.disconnect(ref);
    }
  }
  for (const id of affectedNetIds) {
    const net = circuit.nets.get(id);
    if (net) circuit._repairNetLabels(net);
  }
  circuit.syncJunctionSolders();
  return selectedNetIds;
}

function snappedDragDelta(startWorld, currentWorld) {
  return {
    dx: snap(currentWorld.x - startWorld.x),
    dy: snap(currentWorld.y - startWorld.y),
  };
}

function armModalLabelMove(label, startWorld, startClient) {
  const startSnapshot = snapshot();
  beginPreviewTransaction(startSnapshot);
  label = circuit.labels.get(label.id) || label;
  const ids = selLabels.has(label.id) ? [...selLabels] : [label.id];
  setSelection([], undefined, true);
  setLabelSelection(ids, label.id, true);
  const startAnchors = new Map();
  for (const id of ids) {
    const item = circuit.labels.get(id);
    if (item) startAnchors.set(id, { x: item.anchorWorld().x, y: item.anchorWorld().y });
  }
  drag = {
    mode: 'labelmove',
    modal: true,
    labelId: label.id,
    startClient,
    startWorld,
    startAnchors,
    moved: false,
    committed: false,
    rubber: null,
    duplicate: false,
    startSnapshot,
  };
  movePending = true;
  render();
}

/** Arm the move tool on the whole selection from `startWorld`, a point on no
 *  object: its parts carry the rest, or its labels move on their own. False
 *  when the selection is only wires, which move from a press on one. */
function armSelectionMove(startWorld, startClient) {
  const refdes = [...multi].find((ref) => circuit.components.get(ref)?.type !== 'solder');
  if (refdes) {
    cursor = { x: snap(startWorld.x), y: snap(startWorld.y) };
    armModalMove({ refdes }, startWorld, startClient);
    return true;
  }
  const label = [...selLabels].map((id) => circuit.labels.get(id)).find(Boolean);
  if (label && !multi.size) {
    armModalLabelMove(label, startWorld, startClient);
    return true;
  }
  return false;
}

export function armModalMove(hit, startWorld, startClient) {
  // Preserve a preselected component set when the source click lands on one
  // of its members. A mixed component/label selection remains mixed.
  const refs = multi.has(hit.refdes) ? [...multi] : [hit.refdes];
  const labelIds = multi.has(hit.refdes) ? [...selLabels] : [];
  beginObjectMove(refs, labelIds, startWorld, startClient, {
    modal: true,
    detached: moveMode === 'detached',
  });
}

/** Move the selection: it follows the pointer from `world` to the next click. */
export function moveSelection(world, client) {
  activateMove('connected');
  cursor = snappedWorld(world);
  if (multi.size) armModalMove({ refdes: selected || [...multi][0] }, world, client);
  else if (selectedLabel()) armModalLabelMove(selectedLabel(), world, client);
}

function finishMoveMutation(moveDrag) {
  if (!moveDrag.moved) return;
  const refs = [...moveDrag.origins.keys()];
  // The nets carried with the parts, whose wire ends can land on a wire.
  const landed = netsTouching(refs);
  const previewed = moveDrag.netRoutes instanceof Map;
  // A lone part lands in series on a wire, detached or not: a part with its
  // pins still connected never splices (spliceTargetFor).
  if (refs.length === 1) spliceIfOnWire(circuit.components.get(refs[0]));
  if (moveDrag.detached) {
    circuit.reconnectCoincidentNets();
    circuit.teeTerminalsOntoWires(refs);
    circuit.teeWireEndsOntoWires(landed);
    markModelChanged();
    return;
  }
  const moved = new Map();
  for (const [refdes, origin] of moveDrag.origins) {
    const comp = circuit.components.get(refdes);
    if (comp) moved.set(refdes, {
      dx: comp.transform.x - origin.x,
      dy: comp.transform.y - origin.y,
    });
  }
  circuit.connectCoincident(refs);
  if (!previewed) {
    for (const id of netsTouching(refs)) {
      const net = circuit.nets.get(id);
      if (net) rerouteNet(net, moved);
    }
  }
  circuit.syncJunctionSolders();
  if (!previewed) {
    for (const id of netsTouching(refs)) {
      const net = circuit.nets.get(id);
      if (net) circuit._reduceNet(net);
    }
  }
  circuit.reconnectCoincidentNets();
  circuit.teeTerminalsOntoWires(refs);
  circuit.teeWireEndsOntoWires(landed);
  markModelChanged();
}

function commitModalMove() {
  if (!drag?.modal) return false;
  if (drag.mode === 'labelmove') {
    if (drag.moved && previewTransaction && snapshot() !== drag.startSnapshot) {
      recordHistoryEntry(drag.startSnapshot);
      commitPreviewTransaction();
    } else if (previewTransaction) {
      cancelPreviewTransaction();
    }
    drag = null;
    movePending = false;
    render();
    return true;
  }
  const point = drag.commitPoint || (() => {
    const world = constrainedWorld(drag.startWorld, cursor, drag.shift);
    return { world, client: worldToClient(world.x, world.y) };
  })();
  if (drag.mode === 'diagonalseg') {
    canvasMouseMove({ clientX: point.client.x, clientY: point.client.y, shiftKey: drag.shift });
    drag.modal = false;
    drag.moved = true;
    finishDiagonalSegmentDrag();
    movePending = false;
    return true;
  }
  if (drag.mode === 'wireseg' || drag.mode === 'fixedwire' || drag.mode === 'floatingwire') {
    drag.modal = false;
    canvasMouseUp({
      clientX: point.client.x,
      clientY: point.client.y,
      button: 0,
      shiftKey: drag.shift,
    });
    movePending = false;
    return true;
  }
  // A modal source click can be followed by a destination click or Enter
  // without an intermediate mousemove event. Run the same preview mutation as
  // a real drag before committing, using the cursor when Enter supplied no
  // mousedown commit point.
  canvasMouseMove({
    clientX: point.client.x,
    clientY: point.client.y,
    shiftKey: drag.shift,
  });
  if (drag.moved) {
    finishMoveMutation(drag);
    if (previewTransaction) {
      if (snapshot() !== drag.startSnapshot) recordHistoryEntry(drag.startSnapshot, 'none');
      commitPreviewTransaction();
    }
  } else {
    cancelPreviewTransaction();
  }
  drag = null;
  movePending = false;
  copyPending = false;
  render();
  return true;
}

function copySelectionExists() {
  return multi.size > 0 || selLabels.size > 0 || selectedWires.size > 0 ||
    !!selectedWire || selectedNets.size > 0;
}
export function beginCopySource(startWorld, startClient) {
  // An existing selection is the source, not the object under the cursor.
  // This matters for mixed Ctrl+A/marquee selections and makes the source
  // click a confirmation gesture rather than an accidental selection change.
  // A part picked by this click is copied alone: not the wires it holds
  // whole, which a selection made first can carry.
  let alone = false;
  if (!copySelectionExists()) {
    const label = pickLabel(startWorld);
    const annotation = annotationGeometryAt(startWorld);
    const wireHit = pickWire(startWorld);
    const hit = pickAt(startWorld);
    if (annotation) {
      setLabelSelection([annotation.id]);
    } else if (label?.netId) {
      setLabelSelection([label.id]);
    } else if (label?.owner && circuit.components.has(label.owner)) {
      setSelection([label.owner]);
      alone = true;
    } else if (label) {
      setLabelSelection([label.id]);
    } else if (wireHit) {
      const key = hitKeyOf(wireHit);
      selectedWire = keyToWire(key);
      selectedWires = new Set([key]);
      selectedNets.clear();
    } else if (hit?.refdes) {
      setSelection([hit.refdes]);
      alone = true;
    } else {
      hintLine('COPY: click a component, label, or wire source');
      return false;
    }
  }
  if (!copySelection({ alone })) return false;
  return startCopyGhost(startWorld, startClient);
}
/** A line or arrow vertex under `world` that Delete can remove on its own,
 * leaving the rest of the annotation: { label, index } or null. */
export function removableVertexAt(world) {
  const hit = annotationEndpointAt(world);
  const index = hit?.endpoint.startsWith('vertex:') ? Number(hit.endpoint.slice(7)) : -1;
  return index >= 0 && hit.label.canRemoveVertex(index) ? { label: hit.label, index } : null;
}

function deleteAtPoint(world) {
  noteTip('delete-click');
  const vertex = removableVertexAt(world);
  if (vertex) {
    commit(() => vertex.label.removeVertex(vertex.index));
    clearCheckReport();
    render();
    return true;
  }
  const label = pickLabel(world) || annotationGeometryAt(world);
  const hitWire = pickWire(world);
  const hitComp = pickAt(world);
  if (label) {
    commit(() => circuit.removeLabel(label.id));
    clearCheckReport();
    if (selLabels.has(label.id)) setLabelSelection([]);
    render();
    return true;
  }
  if (hitWire) {
    commit(() => circuit.deleteWireSegments(hitWire.net.id, [{ branch: hitWire.branch, segment: hitWire.seg }]));
    clearCheckReport();
    selectedWire = null;
    selectedWires.clear();
    markModelChanged();
    render();
    return true;
  }
  if (hitComp?.refdes && circuit.components.has(hitComp.refdes)) {
    const touched = netsTouching([hitComp.refdes]);
    commit(() => {
      circuit.removeComponent(hitComp.refdes);
      for (const id of touched) {
        const net = circuit.nets.get(id);
        if (net) rerouteNet(net);
      }
    });
    clearCheckReport();
    multi.delete(hitComp.refdes);
    if (selected === hitComp.refdes) selected = multi.size ? [...multi][0] : null;
    render();
    return true;
  }
  logLine('There is no component, label, or wire segment here to delete.');
  return false;
}

function updateCursorFromEvent(ev) {
  const pane = document.querySelector('.canvas-pane');
  const { world: w } = worldAndCursorFromClient(
    ev.clientX, ev.clientY, pane.getBoundingClientRect(), view,
  );
  const nextCursor = cursorWorld(w);
  const cursorChanged = nextCursor.x !== cursor.x || nextCursor.y !== cursor.y;
  cursor = nextCursor;
  return { w, cursorChanged };
}

function constrainedWorld(start, current, shiftKey) {
  return constrainAxis(start, current, shiftKey);
}

export function snappedWorld(point) {
  return { x: snap(point.x), y: snap(point.y) };
}

function placementWorld(current, shiftKey) {
  return pendingPlace?.startWorld
    ? constrainedWorld(pendingPlace.startWorld, current, shiftKey)
    : current;
}

/** One frame of a block's or chopper's resize. */
function dragBlockResize(ev, w, movedOut) {
  if (!movedOut) return;
  drag.moved = true;
  drag.lastPointer = { clientX: ev.clientX, clientY: ev.clientY };
  const rect = resizeRect(drag.origin, drag.handle, w, { symmetric: ev.ctrlKey || ev.metaKey, square: ev.shiftKey, step: 2 * GRID });
  const rectKey = `${rect.x},${rect.y},${rect.w},${rect.h}`;
  if (drag.appliedRect === rectKey) return; // same snapped rectangle as the last preview
  drag.appliedRect = rectKey;
  try {
    // Rebuild each preview from the immutable pointer-down snapshot. This
    // keeps corner drags reversible and avoids accumulating grid rounding.
    circuit = reloadedCircuit(drag.startSnapshot);
    circuit.resizeBlock(drag.refdes, rect);
    drag.invalid = false;
    drag.previewRevision = (drag.previewRevision || 0) + 1;
    renderCanvas(`${modelRevision}:blockresize:${drag.previewRevision}`);
  } catch (error) {
    circuit = reloadedCircuit(drag.startSnapshot);
    drag.invalid = true;
    drag.invalidReason = error.message;
    drag.previewRevision = (drag.previewRevision || 0) + 1;
    renderCanvas(`${modelRevision}:blockresize:${drag.previewRevision}`);
  }
}

/** Move a box annotation and its child labels by (dx, dy). */
function shiftBoxGroup(box, dx, dy) {
  const by = (p) => (p ? { x: p.x + dx, y: p.y + dy } : p);
  box.anchor = by(box.anchor);
  box.end = by(box.end);
  if (box.textAnchor) box.textAnchor = by(box.textAnchor);
  for (const label of circuit.labels.values()) if (label.parent === box.id) label.anchor = by(label.anchor);
}

/** One frame of a box's resize, with the other selected boxes alike. */
function dragBoxResize(ev, w, movedOut) {
  if (!movedOut && !drag.moved) return;
  drag.moved = true;
  // Resize from the pointer-down state each frame, so child labels follow
  // the box without accumulating grid rounding.
  restoreBoxState(drag.label, drag.startBox);
  drag.lastPointer = { clientX: ev.clientX, clientY: ev.clientY };
  const rect = resizeRect(drag.origin, drag.handle, w, { symmetric: ev.ctrlKey || ev.metaKey, square: ev.shiftKey, min: GRID });
  drag.label.resizeBox(rect);
  restackPlotRows(drag.label);
  // The others' edges move as this one's did; a box below (or right of)
  // another selected one moves on by its growth, so a column (or row) of
  // plots keeps its spacing. The dragged box stays where it is.
  const o = drag.origin;
  const d = { x0: rect.x - o.x, y0: rect.y - o.y, x1: rect.x + rect.w - o.x - o.w, y1: rect.y + rect.h - o.y - o.h };
  const grow = { w: d.x1 - d.x0, h: d.y1 - d.y0 };
  const all = [{ origin: o }, ...(drag.others || [])];
  const before = (b) => ({
    above: all.filter((a) => a.origin !== b && a.origin.y + a.origin.h <= b.y && a.origin.x < b.x + b.w && b.x < a.origin.x + a.origin.w).length,
    left: all.filter((a) => a.origin !== b && a.origin.x + a.origin.w <= b.x && a.origin.y < b.y + b.h && b.y < a.origin.y + a.origin.h).length,
  });
  const mine = before(o);
  for (const other of drag.others || []) {
    restoreBoxState(other.label, other.startBox);
    const b = other.origin;
    const theirs = before(b);
    const sx = (theirs.left - mine.left) * grow.w;
    const sy = (theirs.above - mine.above) * grow.h;
    const x0 = b.x + d.x0 + sx; const y0 = b.y + d.y0 + sy;
    const x1 = Math.max(x0 + GRID, b.x + b.w + d.x1 + sx); const y1 = Math.max(y0 + GRID, b.y + b.h + d.y1 + sy);
    // Shift it (and its legend) first, then size it from there.
    if (sx || sy) shiftBoxGroup(other.label, sx, sy);
    other.label.resizeBox({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    restackPlotRows(other.label);
  }
  markModelChanged(false);
  scheduleInteractionRender();
}

/** One frame of a wire run drag. */
function dragWireRuns(movedWorld, movedOut) {
  if (movedOut) drag.moved = true;
  if (drag.moved) {
    cursor = snappedWorld(movedWorld);
    if (!drag.committed) {
      drag.committed = true;
      // The drag owns each run's polyline: attach copies to their nets so the
      // live edit renders; branch/route arrays are already live in the model.
      for (const r of drag.runs) {
        if (r.net.branches && r.net.branches[r.branch]) r.net.branches[r.branch] = r.pts;
        else r.net.route = r.pts;
      }
    }
    const axis = drag.orient === 'h' ? movedWorld.y : movedWorld.x;
    const delta = axis - drag.startAxis;
    // Runs sit on grid lines and moveWireRun snaps its target, so a delta
    // within the same cell reproduces the previous frame exactly.
    if (drag.appliedDelta === snap(delta)) {
      scheduleInteractionRender();
      return;
    }
    drag.appliedDelta = snap(delta);
    // Rebuild from the drag-start topology before each frame. Without this,
    // moving a run onto an adjacent run collapses the two terminal legs into
    // one straight segment, making the original run impossible to drag back.
    restoreManagedNetSnapshots(drag.netSnapshots);
    for (const r of drag.runs) {
      const paths = r.net.branches?.length
        ? r.net.branches
        : r.net.route && r.net.route.length >= 2
          ? [r.net.route]
          : [r.net.points()];
      r.pts = paths[r.branch] || paths[0];
      r.line = r.startLine;
    }
    for (const r of drag.runs) {
      const target = r.startLine + delta;
      moveManagedWireRun(r, target);
    }
    markModelChanged(); // live re-route changes wire geometry each frame
    scheduleInteractionRender();
  }
}

/** One frame of the drag of wire with no pins. */
function dragFloatingWire(movedWorld, movedOut) {
  if (movedOut) drag.moved = true;
  if (drag.moved) {
    const dx = snap(movedWorld.x) - snap(drag.startWorld.x);
    const dy = snap(movedWorld.y) - snap(drag.startWorld.y);
    for (const f of drag.fragments) {
      const points = f.orig.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      if (f.net.branches?.[f.branch]) f.net.branches[f.branch] = points;
      if (f.branch === 0) f.net.route = points;
    }
    cursor = snappedWorld(movedWorld);
    markModelChanged();
  }
  scheduleInteractionRender();
}

/** One frame of a label drag. */
function dragLabels(movedWorld, movedOut) {
  if (movedOut) drag.moved = true;
  if (drag.moved) {
    if (!drag.committed) {
      if (drag.duplicate) {
        copySelection();
        const anchor = clipboard?.anchor;
        if (anchor) {
          cursor = { ...anchor };
          pasteClipboard();
        }
        drag.startAnchors = new Map(selectedLabels().map((l) => [l.id, { x: l.anchorWorld().x, y: l.anchorWorld().y }]));
        drag.labelId = selLabel;
        hintLine('duplicated selection — dragging the copy');
      } else drag.startSnapshot ||= snapshot(); // the drop records it, and Escape goes back to it
      drag.committed = true;
    }
    const delta = snappedDragDelta(drag.startWorld, movedWorld);
    moveLabelOriginsOnce(drag.startAnchors, delta.dx, delta.dy);
    const primary = circuit.labels.get(drag.labelId);
    if (primary) {
      const a = primary.anchorWorld();
      cursor = { x: a.x, y: a.y };
    }
    markModelChanged(false);
  }
  scheduleInteractionRender();
}

/** A test of a wire path: true when it stays more than a cell away from
 *  each part that is not in `moved`. */
function restingBodies(moved) {
  const near = [...circuit.components.values()]
    .filter((c) => c.type !== 'solder' && !moved.has(c.refdes))
    .map((c) => { const b = c.bboxWorld(); return { x0: b.x - GRID, y0: b.y - GRID, x1: b.x + b.w + GRID, y1: b.y + b.h + GRID }; });
  return (path) => path.every((p, i) => {
    const q = path[i - 1] || p;
    const [x0, x1, y0, y1] = [Math.min(p.x, q.x), Math.max(p.x, q.x), Math.min(p.y, q.y), Math.max(p.y, q.y)];
    return !near.some((r) => x0 <= r.x1 && x1 >= r.x0 && y0 <= r.y1 && y1 >= r.y0);
  });
}

/** One frame of a part move, its wires and labels with it. */
function dragParts(movedWorld, movedOut) {
  if (movedOut) drag.moved = true;
  if (drag.moved) {
    if (!previewTransaction) beginPreviewTransaction(drag.startSnapshot);
    const moved = new Map();
    if (!drag.committed) {
      if (drag.duplicate) {
        // Paste at the selection anchor inside the preview document, so the
        // whole gesture stays one atomic, cancellable edit. The user's own
        // clipboard is left as it was.
        const savedClipboard = clipboard;
        if (copySelection({ quiet: true })) {
          const anchor = clipboard?.anchor;
          if (anchor) {
            cursor = { ...anchor };
            pasteClipboard({ recordHistory: false, connect: false });
          }
        }
        clipboard = savedClipboard;
        drag.origins = new Map(selectedComps().map((c) => [c.refdes, { x: c.transform.x, y: c.transform.y }]));
        drag.labelOrigins = new Map(selectedLabels().map((l) => [l.id, { x: l.anchorWorld().x, y: l.anchorWorld().y, side: l.netSide }]));
        hintLine('duplicated selection — dragging the copy');
      }
      if (drag.detached) {
        const selectedNetIds = detachMoveComponents(drag);
        drag.detachedWireRoutes = new Map(
          [...selectedNetIds]
            .map((id) => [id, captureNetGeometry(circuit.nets.get(id))])
            .filter(([, saved]) => saved),
        );
      }
      // Capture the touched and explicitly selected complete nets' wire
      // geometry one time. Each subsequent frame re-anchors from this snapshot
      // with the cumulative drag delta, so a long, circular drag can never
      // accumulate new segments.
      drag.netRoutes = new Map();
      drag.touchedNetIds = netsTouching([...drag.origins.keys()]);
      drag.selectedNetIds = selectedCompleteNetIds({
        selectedNetIds: selectedNets,
        nets: circuit.nets,
        selectedRefs: [...drag.origins.keys()],
      });
      const capturedNetIds = new Set([...drag.touchedNetIds, ...drag.selectedNetIds]);
      for (const id of drag.detached ? [] : capturedNetIds) {
        const net = circuit.nets.get(id);
        if (net) drag.netRoutes.set(id, captureNetGeometry(net));
      }
      // Junctions on wire selected with the parts go with them (a diode
      // loop boxed with its transistor), where on their own they can
      // stay and let the arms stretch: per net, their "x,y" keys.
      drag.carry = carriedJunctions(capturedNetIds);
      // A net whose each pin moves goes along rigidly, and so do its
      // labels, selected or not: left to themselves they are put
      // back on the wire wherever is nearest.
      const movingRefs = new Set(drag.origins.keys());
      drag.riderLabelOrigins = new Map();
      for (const id of drag.netRoutes.keys()) {
        const net = circuit.nets.get(id);
        const rigid = net && (net.terminals.length
          ? net.terminals.every((t) => movingRefs.has(t.comp))
          : drag.selectedNetIds.has(id));
        if (!rigid) continue;
        for (const label of circuit.netLabels(net)) {
          if (drag.labelOrigins?.has(label.id)) continue;
          const anchor = label.anchorWorld();
          drag.riderLabelOrigins.set(label.id, { x: anchor.x, y: anchor.y, side: label.netSide });
        }
      }
      drag.committed = true;
    }
    const delta = snappedDragDelta(drag.startWorld, movedWorld);
    // Most pointer events land in the same grid cell as the last one; the
    // re-anchored preview is identical, so skip the reroute. A rebase
    // (rotate/mirror mid-drag) installs new origins and invalidates this.
    if (drag.appliedDelta?.origins === drag.origins &&
        drag.appliedDelta.dx === delta.dx && drag.appliedDelta.dy === delta.dy) return;
    drag.appliedDelta = { origins: drag.origins, dx: delta.dx, dy: delta.dy };
    // One frame at `step`: false when a net cannot follow, which rolls the
    // parts back but not the nets and labels already moved this frame.
    const applyDragStep = (delta) => {
      let ok = true;
      moved.clear();
      for (const [r, o] of drag.origins) {
        const c = circuit.components.get(r);
        if (!c) continue;
        const nx = o.x + delta.dx;
        const ny = o.y + delta.dy;
        // Both move variants preview by assigning the transform directly.
        // Connected moves re-route from moved terminal positions; detached
        // moves keep the pre-existing wire paths as floating geometry.
        c.transform.x = nx;
        c.transform.y = ny;
        moved.set(r, { dx: nx - o.x, dy: ny - o.y });
      }
      // Labels share the same drag delta as all the other selected objects.
      // Owned labels follow their component; net labels wait until their net
      // has been re-anchored below so the new attachment remains valid.
      if (drag.labelOrigins) {
        moveLabelOriginsOnce(new Map([...drag.labelOrigins].filter(([id]) => {
          const label = circuit.labels.get(id);
          return label && !label.owner && !label.netId;
        })), delta.dx, delta.dy);
      }
      // Restore the pre-drag wire geometry and re-anchor from it with the total
      // delta, so wires follow the component without accumulating or detaching.
      const clearOfRest = restingBodies(moved);
      for (const [id, saved] of drag.netRoutes || []) {
        const net = circuit.nets.get(id);
        if (!net) continue;
        // A net with all its pins in the move goes along as it is drawn. The
        // router sees it only when it comes near a part that does not move.
        if ((net.branches?.length || net.route?.length) && net.terminals.length && net.terminals.every((t) => moved.has(t.comp))) {
          translateNetGeometry(net, saved, delta.dx, delta.dy);
          if (net.paths().every(clearOfRest)) continue;
        }
        translateNetGeometry(net, saved, 0, 0);
        const selectedOnly = drag.selectedNetIds?.has(id) && !drag.touchedNetIds?.has(id);
        if (selectedOnly && !net.terminals.length) {
          translateNetGeometry(net, saved, delta.dx, delta.dy);
        } else {
          const carry = drag.carry?.get(id);
          const netMoved = carry ? Object.assign(new Map(moved), { carry }) : moved;
          if (rerouteNet(net, netMoved) === false) ok = false;
        }
      }
      // Only a wire that is now on the wire of a different net needs a new way.
      if (ok) {
        const overlapping = new Set(crossNetOverlaps([...circuit.nets.values()].map((net) => ({ id: net.id, paths: net.paths() })))
          .flatMap(({ key, otherKey }) => [key, otherKey].map((name) => name.split(':')[0])));
        circuit.separateMovedNets([...(drag.netRoutes || new Map()).keys()].filter((id) => overlapping.has(id)));
      }
      for (const [id, saved] of drag.detachedWireRoutes || []) {
        const net = circuit.nets.get(id);
        if (net) translateNetGeometry(net, saved, delta.dx, delta.dy);
      }
      for (const [id, o] of [...drag.labelOrigins || [], ...drag.riderLabelOrigins || []]) {
        const l = circuit.labels.get(id);
        if (!l?.netId) continue;
        if (o.side) l.netSide = o.side;
        moveLabelSafely(l, o.x + delta.dx, o.y + delta.dy);
      }
      return ok;
    };
    // A frame no net can follow stays at the last one that worked, whole:
    // parts, wires, and labels together.
    let shown = delta;
    if (!applyDragStep(delta)) {
      shown = drag.goodDelta?.origins === drag.origins ? drag.goodDelta : { dx: 0, dy: 0 };
      applyDragStep(shown);
    } else drag.goodDelta = { origins: drag.origins, dx: delta.dx, dy: delta.dy };
    if (drag.detached) circuit.syncJunctionSolders();
    cursor = { x: drag.startCursor.x + shown.dx, y: drag.startCursor.y + shown.dy };
    markModelChanged();
  }
  scheduleInteractionRender();
}

export function canvasMouseMove(ev) {
  // The quick-add menu is anchored at the drop point; the wire preview stays there.
  if (quickAdd) return;
  // A ring keeps the wire or the part on its way where it is.
  if (drag?.mode === 'radial') {
    if (drag.kind !== 'ghost' && drag.kind !== 'drop') updateCursorFromEvent(ev);
    moveRadialMenu(drag, { x: ev.clientX, y: ev.clientY });
    return;
  }
  const { w, cursorChanged } = updateCursorFromEvent(ev);

  if (!drag) {
    updateCanvasHover(w);
    // The cursor follows the mouse, always snapped to the nearest grid point.
    // Near an edge, a ghost moves the view slowly (edgePan).
    const point = mode === 'insert' && pendingPlace ? placementWorld(w, ev.shiftKey)
      : labelMode === 'line' || labelMode === 'arrow' ? draftPointAt(w, ev.shiftKey) : w;
    const nextCursor = cursorWorld(point);
    const changed = nextCursor.x !== cursor.x || nextCursor.y !== cursor.y;
    cursor = nextCursor;
    if (cursorChanged || changed) scheduleInteractionRender();
    return;
  }
  if (drag.mode === 'sketch') {
    sketchMove(clientToWorld(ev.clientX, ev.clientY));
    return;
  }

  const movedOut = dragMoved(drag.startWorld, drag.startClient, w, ev);
  const movedWorld = constrainedWorld(drag.startWorld, w, ev.shiftKey);
  if (drag.modal) drag.shift = ev.shiftKey;
  if (drag.mode === 'radialpending') {
    const dx = ev.clientX - drag.startClient.x;
    const dy = ev.clientY - drag.startClient.y;
    // A drag before the hold is a zoom box, whatever it started on.
    if (Math.hypot(dx, dy) > 10) {
      window.clearTimeout(drag.holdTimer);
      drag = { mode: 'zoom', startClient: drag.startClient, startWorld: drag.startWorld, moved: true, rubber: null };
      canvasMouseMove(ev);
    }
    return;
  }
  if (drag.mode === 'move' && drag.pinGrab && !drag.moved && movedOut) {
    beginPinWire(drag, w);
    return;
  }
  if (drag.mode === 'pinwire') {
    // Repaint only when the snapped end moves, so the snap pulse can play.
    const next = pinWireCursor(w);
    cursor = next;
    const key = `${next.x},${next.y}`;
    if (drag.drawnEnd === key) return;
    drag.drawnEnd = key;
    if (drag.end) previewWireTrim(next);
    scheduleInteractionRender();
    return;
  }
  if (drag.mode === 'wireseg' && (drag.branchGrab || drag.endGrab) && !drag.moved && movedOut) {
    beginBranchWire(drag, w);
    return;
  }
  if (drag.mode === 'copygrab') {
    if (movedOut) beginCopyDrag(drag, ev);
    return;
  }
  if (drag.mode === 'netlabelpaste') {
    cursor = cursorWorld(w);
    scheduleInteractionRender();
    return;
  }
  if (movedOut) lastSchematicComponentClick = null;
  if (drag.mode === 'blockresize') {
    dragBlockResize(ev, w, movedOut);
    return;
  }
  if (drag.mode === 'bubblemove') {
    if (!movedOut && !drag.moved) return;
    drag.moved = true;
    if (drag.frame) moveLinkBubble(drag.refdes, { x: drag.frame.x + w.x - drag.startWorld.x, y: drag.frame.y + w.y - drag.startWorld.y }, { remember: false });
    return;
  }
  if (drag.mode === 'boxresize') {
    dragBoxResize(ev, w, movedOut);
    return;
  }
  if (drag.mode === 'diagonalseg') {
    if (movedOut || drag.modal) drag.moved = drag.moved || movedOut;
    if (drag.moved) updateDiagonalSegmentDrag(movedWorld);
    scheduleInteractionRender();
    return;
  }
  if (drag.mode === 'wirepick' && drag.wireHit && movedOut) {
    const hit = drag.wireHit;
    if (hit.net.terminals.length === 0 && floatingWireDragAt(hit, drag.startWorld, drag.startClient, ev, new Set([hitKeyOf(hit)]))) {
      canvasMouseMove(ev);
    } else if (managedWireDragAt(hit, drag.startWorld, drag.startClient, ev, false)) {
      canvasMouseMove(ev);
    } else {
      drag = null;
    }
    return;
  }
  if (drag.mode === 'annotationlineplace') {
    if (movedOut) drag.moved = true;
    drag.previewEnd = draftPointAt(w, ev.shiftKey);
    cursor = { ...drag.previewEnd };
    scheduleInteractionRender();
    return;
  }
  if (drag.mode === 'annotationplace') {
    if (movedOut) drag.moved = true;
    if (annotationStart || drag.moved) {
      drag.previewEnd = labelMode === 'box' ? snappedWorld(movedWorld) : draftPointAt(w, ev.shiftKey);
      cursor = { ...drag.previewEnd };
      scheduleInteractionRender();
    }
    return;
  }
  if (drag.mode === 'buscountmove') {
    if (movedOut) drag.moved = true;
    if (drag.moved) {
      const { netId, key } = drag.count;
      circuit.moveBusCountLabel(netId, key, {
        x: drag.startOffset.x + movedWorld.x - drag.startWorld.x,
        y: drag.startOffset.y + movedWorld.y - drag.startWorld.y,
      });
      markModelChanged(false);
      scheduleInteractionRender();
    }
    return;
  }
  if (drag.mode === 'annotationtextmove') {
    if (movedOut) drag.moved = true;
    if (drag.moved) {
      const dx = snap(movedWorld.x) - snap(drag.startWorld.x);
      const dy = snap(movedWorld.y) - snap(drag.startWorld.y);
      drag.label.textAnchor = { x: drag.startText.x + dx, y: drag.startText.y + dy };
      cursor = { ...drag.label.textAnchor };
      markModelChanged(false);
      scheduleInteractionRender();
    }
    return;
  }
  if (drag.mode === 'annotationsegment') {
    if (movedOut) drag.moved = true;
    if (drag.moved) {
      const dx = snap(movedWorld.x) - snap(drag.startWorld.x);
      const dy = snap(movedWorld.y) - snap(drag.startWorld.y);
      drag.label.points = drag.startPoints.map((point) => ({ ...point }));
      drag.label.moveSegment(drag.segment, dx, dy);
      cursor = { ...cursor };
      markModelChanged(false);
      scheduleInteractionRender();
    }
    return;
  }
  if (drag.mode === 'annotationbend') {
    if (movedOut) drag.moved = true;
    if (drag.moved) {
      drag.label.points = drag.startPoints.map((point) => ({ ...point }));
      drag.label.bent = drag.startBent;
      drag.label.bendTo(movedWorld.x, movedWorld.y);
      cursor = snappedWorld(movedWorld);
      markModelChanged(false);
      scheduleInteractionRender();
    }
    return;
  }
  if (drag.mode === 'annotationvertices') {
    if (movedOut) drag.moved = true;
    if (drag.moved) {
      const dx = snap(movedWorld.x) - snap(drag.startWorld.x);
      const dy = snap(movedWorld.y) - snap(drag.startWorld.y);
      for (const { label, indices, startPoints } of drag.picks) {
        label.points = startPoints.map((point) => ({ ...point }));
        label.moveVertices(indices, dx, dy);
      }
      cursor = snappedWorld(movedWorld);
      markModelChanged(false);
      scheduleInteractionRender();
    }
    return;
  }
  if (drag.mode === 'annotationendpoint') {
    if (movedOut) drag.moved = true;
    if (drag.moved) {
      // Shift squares an end leg against its neighbor; an inner vertex has two
      // legs, so it keeps the move's axis lock instead.
      const index = Number(drag.endpoint.slice(7));
      const points = drag.label.points || [];
      const neighbor = drag.endpoint.startsWith('vertex:') && points.length > 1
        ? index === 0 ? points[1] : index === points.length - 1 ? points[index - 1] : null
        : null;
      const point = ev.shiftKey && neighbor ? constrainAxis(neighbor, snappedWorld(w)) : snappedWorld(movedWorld);
      moveAnnotationEndpoint(drag.label, drag.endpoint, point);
      cursor = point;
      markModelChanged(false);
      scheduleInteractionRender();
    }
    return;
  }
  if (drag.mode === 'copyghost') {
    drag.moved = movedOut || drag.moved;
    drag.shift = ev.shiftKey;
    moveCopyGhost(movedWorld);
    scheduleInteractionRender();
    return;
  }

  if (drag.mode === 'pan') {
    panTo(drag, ev.clientX, ev.clientY);
    return;
  }

  if (drag.mode === 'wirestroke') {
    if (movedOut) drag.moved = true;
    drag.last = { ...w, t: ev.timeStamp };
    if (altHeld) drag.stroke.add(drag.last);
    scheduleInteractionRender();
    return;
  }
  if (drag.mode === 'deletemarquee' && drag.knife) {
    if (movedOut) drag.moved = true;
    const last = drag.knife.at(-1);
    if (Math.hypot(w.x - last.x, w.y - last.y) > GRID / 8) drag.knife.push({ x: w.x, y: w.y });
    scheduleInteractionRender();
    return;
  }
  if (drag.mode === 'zoom' || drag.mode === 'marquee' || drag.mode === 'deletemarquee') {
    if (movedOut) drag.moved = true;
    const r = worldRect(drag.startWorld, w);
    drag.rubber = { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1, color: drag.mode === 'zoom' ? 'neutral' : undefined };
    if (!movedOut) drag.rubber = null;
    // The box immediately; what it can select with the next frame.
    drawRubber();
    scheduleInteractionRender();
    return;
  }

  if (drag.mode === 'wireseg') {
    dragWireRuns(movedWorld, movedOut);
    return;
  }

  if (drag.mode === 'floatingwire') {
    dragFloatingWire(movedWorld, movedOut);
    return;
  }

  if (drag.mode === 'labelmove') {
    dragLabels(movedWorld, movedOut);
    return;
  }
  if (drag.mode === 'move') {
    dragParts(movedWorld, movedOut);
  }
}

export function canvasMouseUp(ev) {
  const click = stackedClick;
  stackedClick = null;
  const still = !!drag && !dragMoved(drag.startWorld, drag.startClient, clientToWorld(ev.clientX, ev.clientY), ev);
  finishCanvasMouseUp(ev);
  if (!click || !still || ev.button !== 0 || drag) return;
  const next = nextStackedSelection(click.candidates, click.pressKey);
  if (!next) return;
  selectStackedKey(next);
  hintLine(`selected ${stackedKeyName(next)} (${click.candidates.indexOf(next) + 1}/${click.candidates.length}) · click again for the next`);
  render();
}

/** Commit a wire run drag, or select on a click. Returns true when the
 *  release is complete: the drag then stays as this function left it. */
function dropWireRuns() {
  if (drag.modal) {
    render();
    return true;
  }
  const anyMoved = drag.runs.some((r) => JSON.stringify(r.pts) !== JSON.stringify(r.orig));
  if (!drag.moved || !anyMoved) {
    cancelPreviewTransaction();
    // A plain click (or a jittery gesture that never actually moved a run)
    // selects the segment; with Shift or Ctrl/Cmd it toggles it in the
    // selection, and its net is no longer selected whole.
    if (drag.extend) {
      toggleWireKey(drag.key);
    } else {
      selectedNets.clear();
      setSelection([]);
      selectedWires = new Set([drag.key]);
      selectedWire = keyToWire(drag.key);
    }
    if (drag.doubleWireClick) {
      setSelection([]);
      selectedWire = null;
      selectedWires.clear();
      selectedNets = new Set([drag.net.id]);
      cursor = { x: snap(drag.startWorld.x), y: snap(drag.startWorld.y) };
      drag = null;
      render();
      return true;
    }
    drag = null; // a click never leaves a drag armed (a bare mousemove then drags the run again)
    render();
    return true;
  }
  try {
    // The drag edited local run arrays live. Persist each run back to its
    // net before validating/reducing; incident branches were already kept in
    // sync by moveManagedJunction.
    for (const r of drag.runs) {
      if (r.branch !== undefined && r.net.branches && r.net.branches[r.branch]) {
        r.net.branches[r.branch] = r.pts.map((p) => ({ ...p }));
        if (r.branch === 0) r.net.route = r.net.branches[0].map((p) => ({ ...p }));
      } else {
        r.net.route = r.pts.map((p) => ({ ...p }));
      }
    }
    for (const r of drag.runs) {
      const collapsedInterior = r.orig.length > r.pts.length &&
        r.pts.length === 2 &&
        r.endpointMeta?.start?.type === 'terminal' &&
        r.endpointMeta?.end?.type === 'terminal';
      if (collapsedInterior) {
        r.net._wireRunHint = {
          branch: r.branch,
          orient: r.orient,
          orig: r.orig.map((p) => ({ ...p })),
          endpoints: r.pts.map((p) => ({ ...p })),
        };
      } else if (r.net._wireRunHint?.branch === r.branch) {
        r.net._wireRunHint = null;
      }
    }
    const touchedNets = new Set(drag.runs.map((r) => r.net.id));
    const literalNets = new Set(drag.runs.filter((r) => r.junctionBridge).map((r) => r.net.id));
    const expectedJunctions = new Map();
    for (const r of drag.runs) {
      if (!r.junctionBridge) continue;
      if (!expectedJunctions.has(r.net.id)) expectedJunctions.set(r.net.id, []);
      expectedJunctions.get(r.net.id).push(
        { from: { ...r.endpointMeta.start.point }, point: { ...r.pts[0] } },
        { from: { ...r.endpointMeta.end.point }, point: { ...r.pts[r.pts.length - 1] } },
      );
    }
    for (const id of touchedNets) {
      const net = circuit.nets.get(id);
      if (!net) continue;
      // A segment drag can collapse a corner, changing the segment indexes
      // that carry endpoint arrowheads. Re-anchor from the pointer-down
      // geometry before rerouting/reducing the edited path, otherwise the
      // head can remain on a removed segment and disappear.
      const saved = drag.netSnapshots?.get(id);
      if (saved?.wireStyles) {
        net.wireStyles = cloneWireStyles(saved.wireStyles);
        const previousPaths = saved.branches || (saved.route ? [saved.route] : []);
        circuit._reanchorWireArrowheads(net, previousPaths, net.paths(), saved.wireStyles);
      }
      if (!literalNets.has(id)) {
        rerouteNet(net); // re-anchor ordinary terminal legs
      }
      circuit._reduceNet(net); // merge any run dragged onto a same-net wire
      if (literalNets.has(id)) syncManagedRoute(net);
      for (const expected of expectedJunctions.get(id) || []) {
        const point = expected.point;
        const moved = point.x !== expected.from.x || point.y !== expected.from.y;
        if (!moved) continue;
        // moveManagedJunction can insert a conformity elbow, so the edited
        // endpoint is not necessarily the final junction coordinate. The
        // helper owns that topology update; only reject a pin collision.
        if ([...circuit.components.values()].some((c) => c.worldTerminals().some((t) => t.x === point.x && t.y === point.y))) {
          throw new Error(`a junction of net ${id} lands on a pin`);
        }
      }
    }
    circuit.syncJunctionSolders();
    // Cross-net collinear overlap is an electrical violation that is never
    // merged: a drop that creates one is rejected, not committed.
    const collision = newCrossNetOverlap(drag.startSnapshot, touchedNets);
    if (collision) throw new Error(`the wire overlaps net ${collision}`);
    const body = newWireBodyViolation(drag.startSnapshot, touchedNets);
    if (body) throw new Error(`the wire goes through ${body}`);
    if (snapshot() !== drag.startSnapshot) {
      markModelChanged(); // committed wire drag changed net geometry
      recordHistoryEntry(drag.startSnapshot, 'none');
      commitPreviewTransaction();
    } else {
      cancelPreviewTransaction();
    }
  } catch (err) {
    // Plain wire drags edit the live document (no preview clone), so
    // discarding a preview alone can keep the rejected geometry.
    if (previewTransaction) cancelPreviewTransaction();
    else {
      circuit = reloadedCircuit(drag.startSnapshot);
      markModelChanged();
    }
    logLine(`wire drag canceled: ${err.message}`, 'error');
    drag = null;
    render();
    return true;
  }
  return false;
}

/** Commit the drag of wire with no pins, its ends joined where they land, or
 *  select on a click. Returns true when the release is complete. */
function dropFloatingWire() {
  if (drag.modal) {
    render();
    return true;
  }
  if (!drag.moved) {
    cancelPreviewTransaction();
    if (drag.extend) {
      toggleWireKey(drag.key);
    } else {
      setSelection([]);
      selectedWires = new Set([drag.key]);
      syncSelectedWire();
    }
  } else {
    // Attach each landed endpoint.  A detached island can reconnect both
    // ends in one drop; stopping after the first endpoint leaves the second
    // terminal electrically dangling.
    const attachments = (drag.fragments || []).map((f) => ({
      f,
      points: (f.net.branches?.[f.branch] || (f.branch === 0 ? f.net.route : null))?.map((p) => ({ ...p })),
    }));
    const activeById = new Map();
    for (const { f, points: original } of attachments) {
      let activeNet = activeById.get(f.net.id) || f.net;
      if (!original || original.length < 2) continue;
      for (const point of [original[0], original.at(-1)]) {
        const paths = activeNet.paths();
        const branch = paths.findIndex((candidate) =>
          candidate[0]?.x === point.x && candidate[0]?.y === point.y ||
          candidate.at(-1)?.x === point.x && candidate.at(-1)?.y === point.y);
        if (branch < 0) continue;
        const endpoint = paths[branch][0]?.x === point.x && paths[branch][0]?.y === point.y ? 0 : paths[branch].length - 1;
        const term = [...circuit.components.values()].flatMap((c) => c.worldTerminals().map((t) => ({ ...t, refdes: c.refdes })))
          .find((t) => t.x === point.x && t.y === point.y);
        if (term) {
          try {
            activeNet = circuit.attachWireEndpoint(activeNet, branch, endpoint, `${term.refdes}.${term.name}`);
            activeById.set(f.net.id, activeNet);
          } catch (err) { logLine(err.message); }
          continue;
        }
        const other = exactWireTargetAt(point, activeNet.id);
        if (other && !other.ambiguous) {
          try {
            activeNet = circuit.attachWireEndpoint(activeNet, branch, endpoint, other);
            activeById.set(f.net.id, activeNet);
          } catch (err) { logLine(err.message); }
        } else if (other?.ambiguous) {
          logLine('The wire end is on a crossing, and wires that cross do not connect. Click one wire.');
        }
      }
    }
    circuit.syncJunctionSolders();
    if (snapshot() !== drag.startSnapshot) {
      markModelChanged();
      recordHistoryEntry(drag.startSnapshot, 'none');
      commitPreviewTransaction();
    } else {
      cancelPreviewTransaction();
    }
  }
  return false;
}

/** A release of the arrow or box tool: place a point, or pick what to box. */
function placeShapeAtRelease(ev, w, movedWorld) {
  // Box tool: a click on an object picks it to be boxed; paper starts a box.
  const pick = labelMode === 'box' && !drag.moved && !annotationStart ? stackedSelectionCandidates(w)[0] : null;
  if (pick) {
    const [kind, ...rest] = pick.split(':');
    applyEditorSelection({ kind, id: rest.join(':') }, true);
    if (kind === 'wire') syncSelectedNetSolders();
    hintLine('BOX: click objects to add them · Enter boxes them · click paper for a free box');
    render();
  } else if (drag.moved) {
    if (!annotationStart) annotationStart = { x: snap(drag.startWorld.x), y: snap(drag.startWorld.y) };
    placeShapeAnnotation(movedWorld, labelMode === 'box' ? snappedWorld(movedWorld) : draftPointAt(w, ev.shiftKey));
  } else {
    placeShapeAnnotation(w, labelMode === 'box' ? null : draftPointAt(w, ev.shiftKey));
  }
}

function finishCanvasMouseUp(ev) {
  if (!drag) return;
  if (drag.mode === 'sketch') {
    sketchMove(clientToWorld(ev.clientX, ev.clientY));
    sketchUp();
    drag = null;
    render();
    return;
  }
  const releaseWorld = clientToWorld(ev.clientX, ev.clientY);
  const movedOut = dragMoved(drag.startWorld, drag.startClient, releaseWorld, ev);
  const w = wire && terminalSnap ? terminalSnapWorld(releaseWorld) : releaseWorld;
  const movedWorld = constrainedWorld(drag.startWorld, w, ev.shiftKey);
  if (drag.mode === 'blockresize') {
    if (drag.invalid) circuit = reloadedCircuit(drag.startSnapshot);
    if (snapshot() !== drag.startSnapshot) {
      recordHistoryEntry(drag.startSnapshot);
      logLine(`resized ${drag.refdes}`);
    }
    // Each frame of the drag replaced the document.
    if (drag.moved) markModelChanged();
    drag = null;
    render();
    return;
  }
  if (drag.mode === 'pinwire') {
    const { fromEnd, trim, startSnapshot } = drag;
    drag = null;
    if (trim && previewTransaction) {
      markModelChanged();
      recordHistoryEntry(startSnapshot, 'none');
      commitPreviewTransaction();
      endGestureWire();
      render();
      return;
    }
    finishPinWire(releaseWorld, ev, { fromEnd });
    return;
  }
  if (drag.mode === 'wirestroke') {
    const stroke = drag;
    drag = null;
    if (altHeld) stroke.stroke.add({ ...releaseWorld, t: ev.timeStamp });
    if (stroke.moved) finishWireStroke(stroke.stroke);
    else doWireClick(snap(w.x), snap(w.y), stroke.terminalHit);
    render();
    return;
  }
  if (drag.mode === 'bubblemove') {
    if (drag.moved && drag.frame) moveLinkBubble(drag.refdes, { x: drag.frame.x + releaseWorld.x - drag.startWorld.x, y: drag.frame.y + releaseWorld.y - drag.startWorld.y });
    drag = null;
    render();
    return;
  }
  if (drag.mode === 'copygrab') {
    applyEditorSelection(drag.label ? { kind: 'label', id: drag.label.id } : { kind: 'component', id: drag.hit.refdes }, true);
    drag = null;
    render();
    return;
  }
  if (drag.mode === 'radialpending') {
    window.clearTimeout(drag.holdTimer);
    drag = null;
    openContextMenuAt(ev.clientX, ev.clientY);
    return;
  }
  if (drag.mode === 'radial') {
    releaseRadialMenu(drag, { x: ev.clientX, y: ev.clientY });
    render();
    return;
  }
  if (drag.mode === 'pan') {
    if (ev.button !== 1 && !(ev.button === 0 && drag.spacePan) && drag.pointerId !== ev.pointerId && ev.pointerType === 'mouse') return;
    drag = drag.resume || null;
    endPaintedPan();
    render();
    return;
  }
  if (drag.mode === 'copyghost') {
    // A Ctrl-drag copy drops where it is released.
    if (drag.releaseCommits) {
      const { clipboard: saved } = drag.releaseCommits;
      moveCopyGhost(movedWorld);
      commitCopyGhost({ again: false });
      clipboard = saved;
    }
    render();
    return;
  }

  if (drag.mode === 'diagonalseg') {
    if (drag.modal) {
      render();
      return;
    }
    finishDiagonalSegmentDrag();
    return;
  }
  // Repaints replace the SVG beneath the pointer when a wire is being
  // dragged, so the final mousemove can be missed. Apply the release point
  // again before validating; otherwise a legal drop beyond an obstacle
  // can be rejected using the last intermediate overlap instead.
  if (drag.mode === 'wireseg' && !drag.modal && movedOut) canvasMouseMove(ev);
  if (drag.mode === 'zoom') {
    if (drag.moved) zoomToWorldRect(worldRect(drag.startWorld, w));
    else if (drag.contextOnRelease) {
      drag = null;
      openContextMenuAt(ev.clientX, ev.clientY);
      return;
    }
  } else if (drag.mode === 'wireseg') {
    if (dropWireRuns()) return;
  } else if (drag.mode === 'floatingwire') {
    if (dropFloatingWire()) return;
  } else if (drag.mode === 'netlabelpaste') {
    placeNetLabelAt(w);
  } else if (drag.mode === 'labelmove') {
    if (drag.modal) {
      if (!drag.moved) {
        render();
        return;
      }
      drag.modal = false;
    }
    if (drag.moved && drag.startSnapshot && snapshot() !== drag.startSnapshot) {
      recordHistoryEntry(drag.startSnapshot);
      if (previewTransaction) commitPreviewTransaction();
    } else if (previewTransaction) {
      cancelPreviewTransaction();
    }
  } else if (drag.mode === 'annotationlineplace') {
    if (!movedOut) {
      const point = draftPointAt(w, ev.shiftKey);
      if (!annotationPoints.length || point.x !== annotationPoints.at(-1).x || point.y !== annotationPoints.at(-1).y) annotationPoints.push(point);
      const now = Date.now();
      const previous = lastLineClick;
      const doubleClick = ev.detail >= 2 || (previous && now - previous.at < 500 &&
        Math.abs(point.x - previous.x) <= GRID && Math.abs(point.y - previous.y) <= GRID);
      lastLineClick = { x: point.x, y: point.y, at: now };
      if (doubleClick) commitLineAnnotation(false);
    }
  } else if (drag.mode === 'annotationtextmove' || drag.mode === 'buscountmove') {
    if (drag.moved && snapshot() !== drag.startSnapshot) {
      recordHistoryEntry(drag.startSnapshot);
    }
  } else if (drag.mode === 'deletemarquee' && drag.knife && drag.moved) {
    cutAlong([...drag.knife, { x: releaseWorld.x, y: releaseWorld.y }]);
  } else if (drag.mode === 'marquee' || drag.mode === 'deletemarquee') {
    if (drag.moved) {
      const box = worldRect(drag.startWorld, w);
      const boxMode = drag.boxMode || (drag.shift ? 'add' : 'replace');
      if (drag.mode !== 'marquee' || boxMode === 'subtract' || !pickVerticesInBox(box, drag.shift)) applyBoxSelection(box.x0, box.y0, box.x1, box.y1, boxMode);
      if (drag.mode === 'deletemarquee' && copySelectionExists()) deleteSelection();
    } else if (drag.mode === 'deletemarquee') {
      if (copySelectionExists()) deleteSelection();
      else deleteAtPoint(w);
    }
  } else if (drag.mode === 'annotationsegment' || drag.mode === 'annotationendpoint' || drag.mode === 'annotationvertices' || drag.mode === 'annotationbend' || drag.mode === 'boxresize') {
    if (drag.moved && snapshot() !== drag.startSnapshot) {
      recordHistoryEntry(drag.startSnapshot);
    }
  } else if (drag.mode === 'wirepick') {
    if (!movedOut) {
      const clicked = { x: snap(w.x), y: snap(w.y) };
      doWireClick(clicked.x, clicked.y, drag.terminalHit);
    }
  } else if (drag.mode === 'annotationplace') {
    placeShapeAtRelease(ev, w, movedWorld);
  } else if (drag.mode === 'labelplace') {
    if (!movedOut) {
      if (labelMode === 'net') placeNetLabelAt(w);
      else if (labelMode === 'highlight') highlightNetAt(w);
      else if (labelMode === 'annotation') placeAnnotationAt(w);
      else if (labelMode === 'equation') placeEquationAt(w);
      else if (labelMode === 'table') placeTableAt(w);
    }
  } else if (drag.mode === 'move') {
    if (drag.modal) {
      // The source click stays armed, but a real drag commits on mouseup.
      // Click+click commits through commitModalMove; both paths share the same
      // preview and finalization.
      if (!drag.moved) {
        render();
        return;
      }
      drag.modal = false;
    }
    if (drag.moved) {
      finishMoveMutation(drag);
      if (previewTransaction) {
        if (snapshot() !== drag.startSnapshot) recordHistoryEntry(drag.startSnapshot);
        commitPreviewTransaction();
      }
    } else {
      cancelPreviewTransaction();
    }
  }
  drag = drag?.resume || null;
  render();
}
// A drag belongs to the button that began it. A press of a second button does
// nothing until its release, but the middle button pans.
let idleButton = null;
canvasEl.addEventListener('mousedown', (ev) => {
  const others = ev.buttons & ~({ 0: 1, 1: 4, 2: 2 }[ev.button] || 0) & 7;
  idleButton = drag && others && ev.button !== 1 ? ev.button : null;
  if (idleButton === null) {
    canvasMouseDown(ev);
    return;
  }
  ev.preventDefault();
  if (ev.button === 2) noteRightPress();
});
const isCompatibilityMove = compatibilityMoveFilter();
/** Drags with nothing on its way to a place: they never move the view at an edge. */
const STILL_DRAGS = new Set(['pan', 'zoom', 'marquee', 'deletemarquee', 'radial', 'radialpending', 'wirepick', 'copygrab', 'labelplace', 'bubblemove', 'sketch']);

/** Something follows the pointer to its place: a part to put, a move, a copy,
 *  a label, or a wire or an annotation that is being drawn. */
function ghostFollowsPointer() {
  if (quickAdd || inlineInput) return false;
  if (mode === 'insert') return !!pendingPlace;
  if (drag) return !STILL_DRAGS.has(drag.mode) && !!(drag.modal || drag.moved || ['copyghost', 'netlabelpaste'].includes(drag.mode));
  return !!wire?.source || annotationPoints.length > 0 || !!annotationStart || ['net', 'annotation', 'equation', 'table'].includes(labelMode);
}

/** The canvas in client px, without the tool rail or the bars at its edges.
 *  A finger that drags goes over a bar that is short, such as the touch bar. */
function clearCanvasArea(ev) {
  const { left, top, right, bottom } = document.querySelector('.canvas-pane').getBoundingClientRect();
  const area = { left, top, right, bottom };
  for (const bar of document.querySelectorAll('.canvas-pane > .mode-toolbar')) {
    const r = bar.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (ev.pointerType === 'touch' && r.width < (right - left) / 2 && r.height < (bottom - top) / 2) continue;
    if (r.height > r.width) {
      if (r.left + r.width / 2 < (left + right) / 2) area.left = Math.max(area.left, r.right);
      else area.right = Math.min(area.right, r.left);
    } else if (r.top + r.height / 2 < (top + bottom) / 2) area.top = Math.max(area.top, r.bottom);
    else area.bottom = Math.min(area.bottom, r.top);
  }
  return area;
}

/** The view that a ghost near an edge moves (edge-pan.js). */
const edgePan = createEdgePan({
  // A finger or a pen that is no longer down holds nothing. With a second
  // finger the hand turns the ghost or zooms: the view stays.
  active: (ev) => ghostFollowsPointer() && (ev.pointerType === 'mouse' || !ev.pointerType || !ev.buttons || touchInput.count() === 1),
  area: clearCanvasArea,
  move(dx, dy, ev) {
    cancelViewAnimation();
    const scale = worldPerPixel();
    view.x += dx * scale;
    view.y += dy * scale;
    canvasMouseMove(ev);
    if (ev.pointerType === 'touch') syncTouchLoupe(ev);
    scheduleInteractionRender();
  },
});

/** The mouse moved: over the rail or a window it only pans with a button down. */
function followEdgePan(ev) {
  if (ev.buttons || canvasEl.contains(ev.target)) edgePan.follow(ev);
  else edgePan.stop();
}

function canvasPointerMove(ev) {
  // A press of a finger or a pen goes to touch-input.js (touch-surface.js).
  if (touchInput.owns(ev)) return;
  // A finger has no hover, and a palm beside the pen is not a pointer.
  if (ev.pointerType === 'touch') return;
  // After a tap on a button, the browser sends a mouse move with no pointer.
  // A real mouse sends its pointer move first.
  if (ev.type === 'mousemove' && usingTouch()) return;
  cursorPlaced = true;
  if (isCompatibilityMove(ev)) return;
  canvasMouseMove(ev);
  followEdgePan(ev);
}
canvasEl.addEventListener('mousemove', canvasPointerMove);
canvasEl.addEventListener('pointermove', canvasPointerMove);

// SVG objects are keyboard-addressable even though the committed scene is
// regenerated during edits.  The semantic hit is resolved from data-* attrs,
// then routed through the same role-aware selection state as pointer clicks.
canvasEl.addEventListener('keydown', (ev) => {
  if (!['Enter', ' '].includes(ev.key)) return;
  const target = ev.target?.closest?.('[data-ref],[data-label-id],[data-net-id]');
  if (!target) return;
  const refdes = target.dataset.ref;
  const labelId = target.dataset.labelId;
  const netId = target.dataset.netId;
  if (refdes && circuit.components.has(refdes)) {
    setSelection([refdes]);
    setLabelSelection([]);
    const component = circuit.components.get(refdes);
    cursor = { x: component.transform.x, y: component.transform.y };
    announce(`Selected component ${refdes}, ${component.type}`);
  } else if (labelId && circuit.labels.has(labelId)) {
    setSelection([]);
    setLabelSelection([labelId]);
    const label = circuit.labels.get(labelId);
    cursor = label.anchorWorld();
    announce(`Selected ${label.owner ? 'instance label' : label.netId ? 'net label' : 'annotation'} ${label.text}`);
  } else if (netId && circuit.nets.has(netId)) {
    setSelection([]);
    setLabelSelection([]);
    selectedNets = new Set([netId]);
    const net = circuit.nets.get(netId);
    const point = net.points()[0];
    if (point) cursor = { ...point };
    announce(`Selected net ${net.name || netId}`);
  }
  render();
  ev.preventDefault();
  ev.stopPropagation();
});

// ----- fingers and pens -----------------------------------------------------
// touch-input.js tells the taps, holds, drags, and pinches apart. Here is what
// each does: the same as the mouse's press, through the same functions.

/** A finger's or a pen's event as the left mouse button's. With Select more
 *  on, it is a Shift-click. */
function touchPress(ev, more = selectingMore()) {
  return {
    type: ev.type, button: 0, buttons: 1, detail: 1, clientX: ev.clientX, clientY: ev.clientY,
    pointerId: ev.pointerId, pointerType: ev.pointerType, timeStamp: ev.timeStamp,
    shiftKey: ev.shiftKey || more, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, altKey: ev.altKey,
    target: ev.target, preventDefault() {},
  };
}

/** How far above a finger a ghost that it drags goes, in px: the finger does
 *  not hide the ghost's pose and place. */
const GHOST_LIFT_PX = 80;
let ghostLifted = false; // the finger in use drags a ghost

/** The event of a finger that drags a ghost, moved up to the ghost. A pen
 *  stays where it is: it hides nothing. The ghost stays in the drawing. */
function liftedPress(ev) {
  const event = touchPress(ev);
  if (!ghostLifted || ev.pointerType === 'pen') return event;
  const top = canvasEl.getBoundingClientRect().top;
  return { ...event, clientY: Math.max(top, ev.clientY - GHOST_LIFT_PX), fingerY: ev.clientY };
}

/** The drags of a wire or of its point: in the touch layout, a loupe shows them. */
const LOUPE_DRAGS = new Set(['pinwire', 'wirestroke', 'wirepick', 'wireseg', 'floatingwire', 'annotationendpoint', 'annotationbend']);

/** Show the loupe above a finger that draws or drags a wire in the touch layout. */
function syncTouchLoupe(ev) {
  if (compactLayout() && ev.pointerType === 'touch' && (wire || LOUPE_DRAGS.has(drag?.mode))) showLoupe(ev.clientX, ev.clientY);
  else hideLoupe();
}

/** No tool is armed and nothing is in progress. */
function editorIdle() {
  return mode === 'normal' && !wire && !labelMode && !moveMode && !copyMode && !deleteMode && !alignTool && !analysisPick && !drag && !quickAdd;
}

/** Tools whose drag shows where the release acts: a ghost, a wire's next
 *  point, a label. */
function aimsAtRelease() {
  if (mode === 'insert') return !!pendingPlace;
  if (drag) return !!drag.modal || ['copyghost', 'netlabelpaste'].includes(drag.mode);
  return !!wire?.source || ['net', 'highlight', 'annotation', 'equation', 'table', 'line'].includes(labelMode);
}

/** A ghost that turns and flips: a part, a copy, or a move on its way to its
 *  place. */
function turnableGhost() {
  return (mode === 'insert' && pendingPlace?.kind === 'component') || drag?.mode === 'copyghost' || moveGhostActive();
}

/** Turn or flip the ghost about the finger that holds it. `operation` is of
 *  transformComponentWorld, `action` of selectedTransform. */
function transformGhost(operation, action) {
  if (mode === 'insert') {
    transformPendingComponent(operation);
    render();
  } else selectedTransform(action);
}

/** The resize handle near a finger, which is larger than the handle. */
function resizeHandleNear(ev) {
  const REACH_PX = 22;
  const own = ev.target?.closest?.('[data-resize-handle]');
  if (own) return own;
  let best = null;
  let reach = REACH_PX;
  for (const el of canvasEl.querySelectorAll('[data-resize-handle]')) {
    const r = el.getBoundingClientRect();
    const distance = Math.hypot(r.left + r.width / 2 - ev.clientX, r.top + r.height / 2 - ev.clientY);
    if (distance < reach) [best, reach] = [el, distance];
  }
  return best;
}

/** A finger moves a part, a label, or an annotation only after a tap selects
 *  it: a drag on an object that is not selected moves the view. A wire, and
 *  a pin that starts a wire, take the drag immediately. */
function mustSelectBeforeDrag(target) {
  if (target.kind === 'wire') return false;
  if (target.kind === 'pin' || target.kind === 'part') {
    if (target.kind === 'pin' && isPinDragCandidate(circuit.components.get(target.refdes)?.def)) return false;
    return !multi.has(target.refdes);
  }
  return !(target.label && selLabels.has(target.label.id));
}

/** Whether the object under a finger is in the selection. */
function targetSelected(target) {
  if (target.kind === 'wire') return selectedNets.has(target.hit.net.id) || selectedWires.has(targetKey(target).slice('wire:'.length));
  return target.label ? selLabels.has(target.label.id) : multi.has(target.refdes);
}

/** A point of the drawing on the selected object, where its menu opens:
 *  the middle of the main part or label, else of the main wire segment. */
function selectionMenuPoint() {
  const middle = (r) => r && { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  if (selected && multi.has(selected)) return middle(circuit.components.get(selected)?.bboxWorld());
  if (selLabel && selLabels.has(selLabel)) return middle(circuit.labels.get(selLabel)?.bbox());
  if (selectedWire) {
    const path = circuit.nets.get(selectedWire.netId)?.paths()[selectedWire.branch];
    const a = path?.[selectedWire.segment - 1];
    const b = path?.[selectedWire.segment];
    if (a && b) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  return null;
}

/** Open the menu of the selection, as a double tap on it does. */
function openSelectionMenu() {
  const point = selectionMenuPoint();
  if (!point) return;
  const at = worldToClient(point.x, point.y);
  openContextMenuAt(at.x, at.y);
}

/** Forget the last clicks: two slow taps are not a double-click. */
function forgetClicks() {
  lastLabelClick = null;
  lastWireClick = null;
  lastSchematicComponentClick = null;
}

let pinch = null; // the start of the pinch in progress (gestures.js pinchOf)

canvasEl.addEventListener('pointerdown', () => {
  // A press acts on the view it lands on, never on one still moving.
  finishViewAnimation();
  beatStripActive = false;
});
const touchInput = touchSurface(canvasEl, {
  idle: editorIdle,
  /** True when the press only closes what is open: a text field, a tool strip, a menu of the touch layout. */
  down() {
    cancelViewAnimation();
    cursorPlaced = true;
    const editing = !!inlineInput;
    // The browser moves no focus for these presses (see touchstart below).
    if (document.activeElement !== canvasEl) canvasEl.focus({ preventScroll: true });
    ghostLifted = false;
    const flyoutClosed = closeRailFlyouts();
    // The touch layout dims the drawing behind an open menu: that tap closes only the menu.
    const menuClosed = closeToolbarMenus() || !document.getElementById('component-context-menu').hidden;
    return flyoutClosed || editing || (menuClosed && compactLayout());
  },
  dragKind(ev) {
    if (aimsAtRelease()) {
      ghostLifted = turnableGhost();
      return 'aim';
    }
    if (wire) return 'draw';
    if (labelMode || moveMode || copyMode || deleteMode || alignTool || analysisPick || drag) return 'press';
    if (selectingMore()) return 'box';
    const w = clientToWorld(ev.clientX, ev.clientY);
    if (ev.pointerType === 'pen' || resizeHandleNear(ev) || linkBubbleAt(w)) return 'press';
    const target = targetAt(w);
    return target && !mustSelectBeforeDrag(target) ? 'press' : 'pan';
  },
  tap(ev) {
    forgetClicks();
    hideLoupe();
    edgePan.stop();
    // A tap on the drawing closes the parts list.
    if (mode === 'insert' && !pendingPlace) {
      activateSelect();
      return;
    }
    // A ghost that the finger dragged lands where it shows, above the finger.
    const event = liftedPress(ev);
    ghostLifted = false;
    if (aimsAtRelease()) canvasMouseMove(event);
    canvasMouseDown(event);
    canvasMouseUp(event);
    endCanvasHover();
    if (editorIdle() && copySelectionExists()) noteTip('touch-select');
  },
  press(ev) {
    forgetClicks();
    canvasMouseDown({ ...touchPress(ev), target: resizeHandleNear(ev) || ev.target });
    if (drag?.mode === 'move' && drag.origins?.size) noteTip('touch-drag');
  },
  box(ev) {
    beginMarqueeSelection(clientToWorld(ev.clientX, ev.clientY), { x: ev.clientX, y: ev.clientY }, { shiftKey: true });
  },
  /** A finger that stays on an object: a second one picks more. */
  holds: (ev) => (editorIdle() || drag?.mode === 'radial' || drag?.mode === 'radialpending') && hasSelectableObjectAt(clientToWorld(ev.clientX, ev.clientY)),
  pick(held, ev) {
    noteTip('touch-pick');
    const click = (event) => {
      forgetClicks();
      canvasMouseDown(event);
      canvasMouseUp(event);
    };
    const target = targetAt(clientToWorld(held.clientX, held.clientY));
    if (target && !targetSelected(target)) click(touchPress(held));
    click(touchPress(ev, true));
    forgetClicks();
  },
  aim: (ev) => {
    const event = liftedPress(ev);
    canvasMouseMove(event);
    edgePan.follow(event);
    syncTouchLoupe(ev);
  },
  /** The aim ended with no release: a pinch began, or the browser took the
   *  finger. The tool stays armed, and what shows at the finger goes. */
  aimEnd() {
    edgePan.stop();
    hideLoupe();
    endCanvasHover();
  },
  move: (ev) => {
    const event = touchPress(ev);
    canvasMouseMove(event);
    edgePan.follow(event);
    syncTouchLoupe(ev);
  },
  release: (ev) => {
    edgePan.stop();
    hideLoupe();
    canvasMouseUp(touchPress(ev));
    // The drag that picks up a copy also puts it down, as the drag of a move does.
    if (drag?.mode === 'copyghost' && drag.moved) {
      commitCopyGhost();
      render();
    }
    endCanvasHover();
  },
  ghost: turnableGhost,
  turn: (direction) => {
    noteTip('touch-turn');
    return direction > 0 ? transformGhost('rotate', 'rotate') : transformGhost('rotateCCW', 'rotate-ccw');
  },
  flip: (axis) => (axis === 'x' ? transformGhost('mirrorX', 'mirror-x') : transformGhost('mirrorY', 'mirror-y')),
  cancel() {
    edgePan.stop();
    ghostLifted = false;
    hideLoupe();
    if (drag?.mode === 'sketch') sketchCancel();
    cancelDrag();
    endCanvasHover();
  },
  doubleTap(ev) {
    const w = clientToWorld(ev.clientX, ev.clientY);
    // A part or a text opens its text as a double-click does. The keyboard
    // opens only from the tap itself: the edit does not wait. A sum or a
    // multiply junction shows no text: its menu opens, with its input signs.
    const target = targetAt(w);
    if (!linkBubbleAt(w) && editorIdle() && !isJunction(circuit.components.get(target?.refdes)) && editTextOf(target, w)) return;
    if (hasSelectableObjectAt(w) || linkBubbleAt(w)) {
      openContextMenuAt(ev.clientX, ev.clientY);
      return;
    }
    cursor = snappedWorld(w);
    activatePlace();
  },
  /** The phase that the hold starts, or null when nothing opens. */
  hold(ev) {
    // A finger that stays on the paper takes the ghost, ready for a second one.
    if (turnableGhost()) {
      ghostLifted = true;
      canvasMouseMove(liftedPress(ev));
      return 'aim';
    }
    if (!editorIdle()) return null;
    const startWorld = clientToWorld(ev.clientX, ev.clientY);
    const target = radialTarget(startWorld);
    if (!target) {
      openContextMenuAt(ev.clientX, ev.clientY);
      return 'spent';
    }
    closeComponentContextMenu();
    openRadial({ ...target, startClient: { x: ev.clientX, y: ev.clientY }, startWorld });
    return 'radial';
  },
  radialEnd(ev) {
    if (drag?.mode !== 'radial') return;
    releaseRadialMenu(drag, { x: ev.clientX, y: ev.clientY }, { stay: true });
    render();
  },
  panStart(ev) {
    const startClient = { x: ev.clientX, y: ev.clientY };
    drag = { mode: 'pan', pointerId: ev.pointerId, startClient, startWorld: clientToWorld(ev.clientX, ev.clientY), startView: { ...view }, rubber: null, resume: drag?.mode === 'pan' ? drag.resume : drag };
    beginPaintedPan();
  },
  pan(ev) {
    if (drag?.mode === 'pan') panTo(drag, ev.clientX, ev.clientY);
  },
  panEnd() {
    // The painted pan ends also when a different drag took the place of the pan.
    if (paintedPan) endPaintedPan();
    if (drag?.mode !== 'pan') return;
    drag = drag.resume || null;
    render();
  },
  pinchStart(points) {
    edgePan.stop();
    cancelViewAnimation();
    pinch = pinchOf(points, view);
  },
  pinch(points) {
    const pane = document.querySelector('.canvas-pane').getBoundingClientRect();
    Object.assign(view, pinchedView(pinch, points, pane, { min: minViewW(), max: maxViewW() }));
    scheduleInteractionRender();
  },
  pinchEnd() {
    pinch = null;
  },
  /** Two fingers undo and three redo: the toolbar's buttons. */
  fingersTap(count) {
    noteTip('fingers-undo');
    if (count === 2) undoStep();
    else redo();
  },
});

installCompactLayout();
installTouchTips();
installDoubleTaps();
installScreenKeyboard();
installTouchBar({ remove: () => { if (copySelectionExists()) deleteSelection(); }, menu: openSelectionMenu, finish: finishDraft, render });
document.getElementById('btn-fit').addEventListener('click', () => {
  canvasEl.focus({ preventScroll: true });
  fitSelectionOrAll({ animate: true });
});
afterRender(() => {
  const ghost = turnableGhost() || !!drag?.modal;
  const selection = copySelectionExists();
  syncTouchBar({
    transform: ghost || (editorIdle() && (multi.size > 0 || selLabels.size > 0)),
    remove: selection && editorIdle(),
    menu: editorIdle() && !!selectionMenuPoint(),
    finish: !!wire?.points?.length || annotationPoints.length > 1 || (labelMode === 'box' && !annotationStart && selection),
    cancel: selection || !editorIdle(),
    wireCorner: !!wire?.source,
    wireBack: !!wire?.points?.length,
    clearHighlights: labelMode === 'highlight',
  });
  syncUndoButtons();
});
// The chrome comes back however a drag or a wire ends, repainted or not.
for (const type of ['pointerup', 'pointercancel', 'touchend', 'touchcancel', 'keyup', 'blur']) {
  window.addEventListener(type, () => requestAnimationFrame(syncQuiet));
}
// A finger that the tablet lost goes after its events: the chrome comes back then.
onFingersChange(syncQuiet);
// Replacing the SVG during a repaint can move the pointer off the old target
// before the bubbling event reaches the canvas. Feed that event through the
// same cursor/preview path used by both document kinds.
function forwardCanvasMove(ev) {
  // A ring follows the pointer where it reaches: over the panel or a toolbar.
  if (drag?.mode === 'radial' && !canvasEl.contains(ev.target)) {
    canvasPointerMove(ev);
    return;
  }
  if (canvasEl.contains(ev.target)) return;
  if (!shouldForwardCanvasMove(ev.target, canvasEl)) { edgePan.stop(); return; }
  const r = document.querySelector('.canvas-pane')?.getBoundingClientRect();
  if (!r || ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) { edgePan.stop(); return; }
  canvasPointerMove(ev);
}
window.addEventListener('pointermove', forwardCanvasMove, true);
window.addEventListener('mousemove', forwardCanvasMove, true);
// The pointer left the page, or the page lost the keys: the view stops.
document.documentElement.addEventListener('mouseleave', () => edgePan.stop());
window.addEventListener('blur', () => edgePan.stop());
canvasEl.addEventListener('mouseenter', () => {
  cursorInCanvas = true;
  scheduleInteractionRender();
});
canvasEl.addEventListener('mouseleave', () => {
  cursorInCanvas = false;
  endCanvasHover();
  scheduleInteractionRender();
});
// A right press is a tap, a hold, or a drag (right-press.js); its menus open
// on release.
installRightPress();
installContextMenu();
installReferenceWindows();
installCalculator();
installPortTool();
installNotes();
installAccent();
onDocumentShown(notesDocumentShown);
installSizing();
onDocumentShown(sizingDocumentShown);
installHistory();
onDocumentShown(historyDocumentShown);
installRenumberUi();
installAiDialog();
installDataPlotUi();
installArrangeFigures();
canvasEl.addEventListener('dragstart', (ev) => ev.preventDefault());
window.addEventListener('mouseup', (ev) => {
  if (ev.button === idleButton) idleButton = null;
  else canvasMouseUp(ev);
});
// Releasing Alt drops the mirrored ghost or terminal-snap aid; so does losing the window, because no
// keyup arrives then and the twin can otherwise be stuck on screen.
// Shift (square) and Ctrl (keep the center) change a resize drag immediately,
// without a pointer move.
function replayResizeModifiers(ev) {
  if (!['Shift', 'Control', 'Meta'].includes(ev.key) || !drag?.lastPointer) return;
  if (drag.mode !== 'blockresize' && drag.mode !== 'boxresize') return;
  canvasMouseMove({ ...drag.lastPointer, shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, altKey: ev.altKey });
}
window.addEventListener('keydown', replayResizeModifiers);
window.addEventListener('keyup', (ev) => {
  replayResizeModifiers(ev);
  if (ev.key === ' ') {
    spaceHeld = false;
    canvasEl.classList.remove('space-pan');
    if (spaceTap) {
      spaceTap = false;
      stubSelection();
    }
    return;
  }
  if (ev.key !== 'Alt') return;
  altHeld = false;
  // Letting go of Alt mid-stroke lifts the pen: the stroke moves on without
  // wiring until Alt is held again.
  if (drag?.mode === 'wirestroke') drag.stroke.lift();
  setSymmetry(false);
  if (terminalSnap) {
    terminalSnap = false;
    render();
  }
});
window.addEventListener('blur', () => {
  spaceHeld = false;
  spaceTap = false;
  canvasEl.classList.remove('space-pan');
  altHeld = false;
  setSymmetry(false);
  if (terminalSnap) {
    terminalSnap = false;
    render();
  }
});

// Double-click edits the active document's object. Components edit their owned
// child label; reference markers create the same provisional child label when
// one is missing.
let bubbleDoubleClickAt = -Infinity;
/** A double-click or a double-tap on a part or a text: edit its text (the
 *  name, the value, a block's function). False when the target has none. */
function editTextOf(target, w) {
  if (isAnnotationTarget(target)) return false;
  if (target?.kind === 'label') {
    editLabelOpened(target.label, w);
    return true;
  }
  const component = target?.kind === 'pin' || target?.kind === 'part' ? circuit.components.get(target.refdes) : null;
  if (!component) return false;
  openComponentChildLabelEditor(component);
  return true;
}

canvasEl.addEventListener('dblclick', (ev) => {
  if (performance.now() - bubbleDoubleClickAt < 1000) return;
  if (linkBubbleAt(clientToWorld(ev.clientX, ev.clientY))) return;
  const w = clientToWorld(ev.clientX, ev.clientY);
  const target = targetAt(w);
  // An annotation's double-click acts on the press (canvasMouseDown).
  if (isAnnotationTarget(target)) return;
  // The press scheduled the edit of a label: this opens it now, one time.
  if (target?.kind === 'label') deferredLabelEdit = null;
  if (editTextOf(target, w)) return;
  if (target?.kind === 'wire') {
    selectedWire = null;
    selectedWires.clear();
    selectedNets = new Set([target.hit.net.id]);
    render();
  } else if (mode === 'normal' && !hasWireDraft() && !labelMode && !moveMode && !copyMode && !deleteMode
      && !hasSelectableObjectAt(w)) {
    // Double-clicking empty paper opens the insert menu right there.
    cursor = snappedWorld(w);
    activatePlace();
  }
});

// ----- mouse wheel
canvasEl.addEventListener(
  'wheel',
  (ev) => {
    ev.preventDefault();
    cancelViewAnimation();
    const scale = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
    if (wheelIntent(ev, scrollScheme) === 'pan') {
      const unitsPerPx = worldPerPixel();
      view.x += ev.deltaX * scale * unitsPerPx;
      view.y += ev.deltaY * scale * unitsPerPx;
      scheduleInteractionRender();
      return;
    }
    // Pinch arrives as a ctrl-wheel with small deltas; give it a finer base.
    const f = Math.pow(ev.ctrlKey && scrollScheme === 'trackpad' ? 1.01 : 1.0016, ev.deltaY * scale);
    const nw = Math.min(Math.max(view.w * f, minViewW()), maxViewW());
    const factor = nw / view.w;
    const w = clientToWorld(ev.clientX, ev.clientY);
    view.x = w.x - (w.x - view.x) * factor;
    view.y = w.y - (w.y - view.y) * factor;
    view.w = nw;
    view.h *= factor;
    scheduleInteractionRender();
  },
  { passive: false }
);

installSidePanel();
installFindReplace();
installTagsField();
const TERM_LETTERS = new Set(['a', 'b', 'c', 'd', 'e', 'g', 'p', 's']);

function onWireKey(key) {
  if (key === 'Escape') {
    wire = null;
    gestureWire = false;
    terminalSnap = false;
    selectedWire = null;
    selectedWires.clear();
    selectedNets.clear();
    hintLine('wiring canceled');
  } else if (key === 'Backspace') {
    if (wire?.points?.length) {
      wire.points.pop();
      const last = wire.points[wire.points.length - 1] || wire.source;
      if (last && Number.isFinite(last.x) && Number.isFinite(last.y)) {
        cursor = { x: snap(last.x), y: snap(last.y) };
      }
      hintLine('removed last wire vertex');
    }
  } else if (key === 'Enter') {
    commitWireAtCursor();
  } else if (key === 'u' || key === 'U') {
    // Undo and redo keep the Wire tool, as each tool keeps itself.
    if (key === 'u') undo();
    else redo();
    return;
  } else if (key === '/') {
    // Flip which way the corner of the leg under the cursor turns.
    if (wire) {
      wire.flipCorner = !wire.flipCorner;
      wirePreviewStale = true;
    }
    hintLine(wire?.flipCorner ? 'corner flipped' : 'corner restored');
  } else if (key === 'Tab') {
    // Wires and wire highlights are never part of Tab cycling.
    return;
  } else if (TERM_LETTERS.has(key)) {
    const comp = compUnderCursor() || selectedComp();
    if (!comp) {
      logLine('Click a terminal, or put the cursor on a component.');
    } else if (!comp.terminalDefs.some((terminal) => terminal.name === key)) {
      logLine(`${comp.refdes} has no terminal "${key}" (${comp.terminalDefs.map((terminal) => terminal.name).join(',')})`);
    } else if (!wire.source) {
      wire.source = { refdes: comp.refdes, term: key };
      wire.points = [];
      hintLine(`WIRE: from ${comp.refdes}.${key} · click or type the target terminal`);
    } else if (comp.refdes === wire.source.refdes && key === wire.source.term) {
      logLine('The wire starts at this terminal. Type a different terminal.');
    } else {
      try {
        connectWireToTerminal({ refdes: comp.refdes, term: key });
      } catch (err) {
        logLine(String(err.message || err));
      }
    }
  }
  render();
}

let quickAdd = null; // { point, fromWire, query, index, el, input, list }
/** Rank a component/label name against a fuzzy query (subsequence match).
 *  Returns a score >= 0 for a match (higher = better) or -1 for no match.
 *  Prefix hits beat substring hits, which beat pure subsequences; shorter
 *  names win ties. */
export function transformPendingComponent(operation) {
  if (!pendingPlace || pendingPlace.kind !== 'component') return false;
  const def = getSymbol(pendingPlace.type);
  const base = {
    x: cursor.x,
    y: cursor.y,
    rotation: pendingPlace.rotation || 0,
    mirrorX: pendingPlace.mirrorX === null ? !!def.defaultMirrorX : !!pendingPlace.mirrorX,
    mirrorY: pendingPlace.mirrorY === null ? !!def.defaultMirrorY : !!pendingPlace.mirrorY,
  };
  const next = transformComponentWorld(base, { x: cursor.x, y: cursor.y }, operation);
  pendingPlace.rotation = next.rotation;
  pendingPlace.mirrorX = next.mirrorX;
  pendingPlace.mirrorY = next.mirrorY;
  return true;
}

/** Looking at the drawing is not a mode. The grid, guides, crosshair, theme,
 *  fit and help change what is on screen rather than what is in the document,
 *  so they answer when a ghost is armed, a wire is half drawn, or a marquee
 *  is open -- the editor must never make someone finish an edit to turn a
 *  toggle. The one place they must not is insert mode before a ghost exists,
 *  where each printable key is search text. Returns true when handled. */
function viewKey(key, shiftKey = false) {
  if (mode === 'insert' && !pendingPlace) return false;
  // Over a reference window, f fits its design instead.
  if (key === 'F' || (key === 'f' && shiftKey)) fitSelection({ animate: true });
  else if (key === 'f') { if (!fitHoveredReference()) fitView({ animate: true }); }
  else if (key === '#') setGrid(!showGrid);
  else if (key === 'C' || (key === 'c' && shiftKey)) setCrosshair(!crosshairVisible);
  else if (key === 'G' || (key === 'g' && shiftKey)) setGuides(!guidesVisible);
  else if (key === 'D') toggleTheme();
  else if (key === 'P') toggleSidePanel();
  // The canvas keeps focus, so a second Shift+S closes the dock again.
  else if (key === 'S') toggleAnalysisDock({ focus: false });
  else if (key === 'V') toggleReferenceWindows();
  else if (key === '?') showHelp();
  else return false;
  return true;
}

/** t / = / F2: edit the text of what is selected -- a label, a part's name
 *  (a switch's phase, a rail's name), a net's label -- else of what the
 *  cursor points at. Several switches or rails take the same edit. */
export function editSelectionText() {
  const editPart = (part) => {
    if (part.type === 'solder') hintLine('a junction dot has no text to edit');
    else openComponentChildLabelEditor(part);
  };
  const label = selectedLabel() || selectedLabels()[0];
  if (label) return inlineEditLabel(label);
  const part = selectedComp() || selectedComps()[0];
  if (part) return editPart(part);
  const netId = [...selectedNets][0] || selectedWire?.netId;
  if (netId) {
    const netLabel = circuit.nets.has(netId) && circuit.netLabels(netId)[0];
    if (netLabel) return inlineEditLabel(netLabel);
    hintLine('this net has no label to edit; l places one to name it');
    return;
  }
  const pointed = pickLabel(cursor);
  if (pointed) return inlineEditLabel(pointed);
  const hovered = compUnderCursor();
  if (hovered) return editPart(hovered);
  hintLine('nothing selected to edit');
}

/** Shift+T: re-lay the selection's nets fresh and move its crowded labels
 *  clear (core/tidy.js), as one undo entry. */
export function tidyNow() {
  const refs = selectedComps().map((c) => c.refdes);
  const netIds = [...selectedNets, ...(selectedWire ? [selectedWire.netId] : []), ...[...selectedWires].map((key) => keyToWire(key).netId)];
  const labelIds = selectedLabels().map((label) => label.id);
  if (!refs.length && !netIds.length && !labelIds.length) {
    hintLine('Shift+T tidies the selection: select parts, wires, or labels first');
    return;
  }
  const out = commit(() => tidySelection(circuit, { refs, netIds, labelIds }));
  if (!out) return;
  const { rerouted, moved } = out;
  logLine(rerouted.length || moved.length
    ? `tidied: ${rerouted.length} net${rerouted.length === 1 ? '' : 's'} re-laid, ${moved.length} label${moved.length === 1 ? '' : 's'} moved clear`
    : 'already tidy');
  render();
}

/** Select the whole drawing (Ctrl/Cmd+A). */
export function selectAll() {
  // Preserve the component selection when adding labels: the selection
  // setters are exclusive by default, so Ctrl+A must explicitly request a
  // mixed selection. Wire segments are not separately selected here;
  // non-empty nets cover the complete drawing for delete/copy operations.
  setSelection([...circuit.components.keys()], undefined, true);
  setLabelSelection([...circuit.labels.keys()], undefined, true);
  selectedWire = null;
  selectedWires.clear();
  // Select each non-empty net too, so Ctrl+A grabs the whole drawing.
  selectedNets = new Set(selectAllNetIds(circuit));
  render();
}

/** A plain box or circle that z can draw as the other shape. */
const isPlainBox = (label) => label?.kind === 'box' && !label.plot && !label.image && !label.table && !label.timing;

/** What z changes: the selected parts, else the selected plain boxes and
 *  circles, else the part or the plain box under the cursor. */
function swapTargets() {
  const comps = selectedComps();
  if (comps.length) return { parts: comps, shapes: [] };
  const shapes = [...selLabels].map((id) => circuit.labels.get(id)).filter(isPlainBox);
  if (shapes.length) return { parts: [], shapes };
  const hovered = compUnderCursor();
  if (hovered) return { parts: [hovered], shapes: [] };
  const box = annotationGeometryAt(cursor);
  return { parts: [], shapes: isPlainBox(box) ? [box] : [] };
}

/** z: the type picker for parts, or the shape picker for boxes and circles. */
export function openSwap() {
  const { parts, shapes } = swapTargets();
  return shapes.length ? openShapeSwapPicker(shapes) : openSwapPicker(parts);
}

function pinUnderCursor() {
  const hit = matchAt(cursor.x, cursor.y);
  return hit?.term ? hit : null;
}

/** What the footer's key strip needs to know that the editor state does not
 *  say directly: what the pointer rests on. */
export function keyHintContext() {
  const pin = pinUnderCursor();
  const part = pin ? null : compUnderCursor();
  return {
    hover: {
      pin: pin ? { connected: !!circuit.netOfTerminal({ comp: pin.refdes, term: pin.term }) } : null,
      part: part && part.type !== 'solder' ? part.type : null,
    },
  };
}

/** g / v: a ground or supply wired one cell out from the pin under the
 *  cursor (core/pin-rails.js). */
function railAtPointedPin(type) {
  const key = type === 'ground' ? 'g' : 'v';
  const hit = pinUnderCursor();
  if (!hit) {
    hintLine(`${key}: point at an unconnected pin to wire a ${type} to it`);
    return;
  }
  const ref = { comp: hit.refdes, term: hit.term };
  if (circuit.netOfTerminal(ref)) {
    logLine(`${hit.refdes}.${hit.term} is already connected. ${key} adds a ${type} only to a pin that is not connected.`);
    return;
  }
  const before = snapshot();
  try {
    const marker = addPinRail(circuit, ref, type);
    recordHistoryEntry(before);
    markModelChanged();
    logLine(`${marker.refdes} (${type}) on ${hit.refdes}.${hit.term}`);
  } catch (err) {
    applyJson(before);
    logLine(`Cannot wire a ${type} to ${hit.refdes}.${hit.term}: ${err.message || err}`, 'error');
  }
  render();
}

/** -: flip the sign of the sum's or multiplier's input under the cursor
 *  (Input polarity in its menu), one undo step. */
function flipSignalInputAtCursor() {
  const hit = pinUnderCursor();
  const part = hit && circuit.components.get(hit.refdes);
  const input = signedInputs(part).find((one) => one.name === hit.term);
  if (!input) {
    hintLine('-: point at an input of a sum or multiply junction to flip its sign');
    return;
  }
  // The sign is drawn beside a wired input only, as its menu offers it.
  if (!input.wired) {
    hintLine(`${hit.refdes}.${hit.term} is not wired: wire it first, then - flips its sign`);
    return;
  }
  flipInputSign(hit.refdes, hit.term);
  render();
}

/** Keys that edit the drawing or its beats, and not the ghost in hand. */
const EDIT_KEYS = new Set([...'8hHs+zTJQ-gvqpt=']);

function onNormalKey(key, shiftKey = false) {
  if (EDIT_KEYS.has(key)) putBackGhost();
  if (key === 'Enter' && drag?.mode === 'copyghost') {
    if (shiftKey) {
      const point = constrainedWorld(drag.startWorld, cursor, true);
      drag.shift = true;
      moveCopyGhost(point);
      cursor = snappedWorld(point);
    }
    commitCopyGhost();
    return;
  }
  if (movePending && key === 'Enter') {
    if (drag) drag.shift = shiftKey;
    commitModalMove();
    return;
  }
  // 9 arms net highlighting and 8 removes each highlight.
  if (key === '9') {
    activateHighlight();
    return;
  }
  if (key === '8') {
    removeAllNetHighlights();
    return;
  }
  if (key === 'h' || key === 'H') {
    toggleSelectionInBeat(key === 'H' ? 'dim' : 'hide');
    return;
  }
  if (key === 's') {
    flipSelectedSwitches();
    return;
  }
  if (key === 'B') {
    toggleBeatStrip();
    return;
  }
  if (key === '+') {
    addBeatHere();
    return;
  }
  if (key === 'Enter' && labelMode === 'line') {
    commitLineAnnotation();
    return;
  }
  if (key === 'Enter' && labelMode === 'arrow') {
    commitArrowAnnotation();
    return;
  }
  if (key === 'Enter' && labelMode === 'box' && wrapSelectionInBox()) return;
  if (key === 'm' || key === 'M') {
    activateMove(shiftKey ? 'detached' : 'connected');
    return;
  }
  if (key === 'a') {
    activateShapeAnnotation('arrow');
    return;
  }
  if (key === 'b') {
    // b again when drawing boxes draws circles, and back.
    activateShapeAnnotation(labelMode === 'box' && !annotationStart && !boxShape ? 'circle' : 'box');
    return;
  }
  if (key === 'l') {
    activateNetLabel();
    return;
  }

  if (key === 'c') {
    activateCopy();
    return;
  }

  // x is a quality check now; Shift+x saves without checking.  Mirroring is
  // intentionally no longer bound to x/X (see r/R below).
  if (key === 'x' || key === 'X') {
    if (key === 'X' || shiftKey) saveCircuit();
    else runCheck();
    return;
  }

  if (key === 'L') {
    activateShapeAnnotation('line');
    return;
  }

  if (key === 'n') {
    activateAnnotation();
    return;
  }

  if (key === 'e') {
    activateEquation();
    return;
  }

  // q: the value of what is selected or pointed at (value-edit.js); z: its type.
  if (key === 'q') {
    void editValues();
    return;
  }
  // j: the Sketch tool, armed or left (leaving hides the sketch).
  if (key === 'j') {
    if (labelMode === 'sketch') activateSelect();
    else activateSketch();
    return;
  }
  if (key === 'z') {
    openSwap();
    return;
  }

  if (key === 'T') {
    tidyNow();
    return;
  }

  // k: hold a vertical symmetry axis, turn it horizontal, release it: edits
  // are mirrored about it.
  if (key === 'k') {
    cycleSymmetryAxis();
    return;
  }

  // Shift+Q: arrange the selection like another drawing of it (z changes a
  // part's type; Shift+Q changes how a group is drawn).
  if (key === 'Q') {
    void openArrangePicker();
    return;
  }

  if (key === 'J') {
    joinSelectedLines();
    return;
  }

  // Shift+W: the plots window (W for waveforms), open or closed.
  if (key === 'W') {
    togglePlots();
    return;
  }

  // Shift+Y: the save history (Y for yesterday's drawing), open or closed.
  if (key === 'Y') {
    toggleHistory();
    return;
  }

  // Shift+E: the calculator (E for evaluate), open or closed.
  if (key === 'E') {
    toggleCalculator();
    return;
  }

  // Shift+N: the design's notes, open or closed.
  if (key === 'N') {
    toggleNotes();
    return;
  }

  // Shift+Z: the sizing window (Z for siZes), open or closed.
  if (key === 'Z') {
    toggleSizing();
    return;
  }

  // Shift+K: the timing diagram editor (K for clocks), open or closed.
  if (key === 'K') {
    toggleTimingDialog();
    return;
  }

  if (key === 'o') {
    toggleLinkBubbles();
    return;
  }

  if (key === 'O') {
    toggleAllLinkBubbles();
    return;
  }

  // / searches, as Ctrl/Cmd+F does, here and in the Atlas. (When wiring it
  // flips the draft corner instead; see onWireKey.)
  if (key === '/') {
    openFind();
    return;
  }

  if (key === '-') {
    flipSignalInputAtCursor();
    return;
  }

  // p: ports by name, as l places net labels (port-tool.js).
  if (key === 'p') {
    beginPorts();
    return;
  }

  // g and v over an unconnected pin wire a ground or supply to it.
  if (key === 'g' || (key === 'v' && pinUnderCursor())) {
    railAtPointedPin(key === 'g' ? 'ground' : 'supply');
    return;
  }

  // Normal-mode t edits only the primary selected label. Insert-mode t keeps
  // its separate label-placement behavior in onInsertKey.
  if (key === 't' || key === '=') {
    editSelectionText();
    return;
  }

  const nudgeKey = {
    ArrowLeft: [-1, 0],
    ArrowDown: [0, 1],
    ArrowUp: [0, -1],
    ArrowRight: [1, 0],
  }[key];
  if (nudgeKey) {
    const comps = selectedComps();
    const labs = selectedLabels();
    const hasWireSelection = selectedWires.size > 0 || !!selectedWire || selectedNets.size > 0;
    if (comps.length || labs.length || hasWireSelection) {
      const dx = nudgeKey[0] * GRID;
      const dy = nudgeKey[1] * GRID;
      const ghost = ghostInHand();
      const from = { ...cursor };
      const changed = transformMixedSelection('translate', { recordHistory: !ghost, translation: { dx, dy } });
      const primary = comps.find((c) => c.refdes === selected) || comps[0];
      const a = labs.length ? labs[0].anchorWorld() : null;
      if (primary) cursor = { x: primary.transform.x, y: primary.transform.y };
      else if (a) cursor = { x: a.x, y: a.y };
      if (changed && ghost?.mode === 'copyghost') refreshCopyGhostBase({ translation: { dx, dy } });
      else if (changed && ghost) {
        cursor = { x: from.x + dx, y: from.y + dy };
        ghost.moved = true;
        recordMoveGhostMutation();
      }
      edgePan.stop();
      followCursor();
    } else {
      moveCursor(nudgeKey[0], nudgeKey[1]);
    }
    render();
    return;
  }
  if (key === 'r' || key === 'R') {
    if (shiftKey || key === 'R') {
      selectedTransform('mirror-x');
      return;
    }
    if (!selectedComps().length && !selectedLabels().length && !selectedWires.size && !selectedWire && !selectedNets.size) {
      logLine('nothing selected to rotate');
    } else {
      rotateSelectionAbout(90);
      const primary = selectedComp() || selectedComps()[0];
      if (drag?.mode !== 'copyghost' && primary) cursor = { x: primary.transform.x, y: primary.transform.y };
      render();
    }
    return;
  }

  if (key === 'Enter') {
    const lab = pickLabel(cursor);
    if (lab) {
      const a = lab.anchorWorld();
      cursor = { x: snap(a.x), y: snap(a.y) };
      setSelection([]);
      setLabelSelection([lab.id]);
      render();
      return;
    }
    const hit = matchAt(cursor.x, cursor.y);
    if (hit) {
      cursor = { x: circuit.components.get(hit.refdes).transform.x, y: circuit.components.get(hit.refdes).transform.y };
      setSelection([hit.refdes]);
      render();
    } else {
      logLine(`There is nothing at ${cursor.x},${cursor.y}.`);
    }
    return;
  }

  if (key === 'd') {
    if (pendingKey && pendingKey.key === 'd' && Date.now() - pendingKey.at < 800) {
      if (deleteSelection()) render();
      else hintLine('nothing selected to delete');
      pendingKey = null;
    } else {
      pendingKey = { key: 'd', at: Date.now() };
    }
    return;
  }

  if (key === 'w') {
    activateWire();
    return;
  }

  if (key === 'i') {
    activatePlace();
    return;
  }

  if (key === 'A') {
    activateAlign();
    return;
  }

  if (key === ':') {
    openCommandLine();
    return;
  }

  if (key === 'u') {
    undo();
    return;
  }

  if (key === 'U') {
    redo();
    return;
  }

  if (key === 'Tab' && acceptArrangeSuggestion()) return;
  if (key === 'Tab') {
    const comps = selectedComps();
    const labels = selectedLabels();
    const hasWireSelection = !!selectedWire || selectedWires.size > 0;
    if (!hasWireSelection && selectedNets.size === 0 && multi.size === 1 && selLabels.size === 0 && comps.length === 1) {
      cycleSelection(shiftKey ? -1 : 1);
    } else if (!hasWireSelection && selectedNets.size === 0 && multi.size === 0 && selLabels.size === 1 && labels.length === 1) {
      cycleLabelSelection(shiftKey ? -1 : 1);
    } else {
      hintLine('select one part or label to step with Tab');
    }
    return;
  }

  // Backspace takes back the last clicked point, as it does for a wire draft.
  if (key === 'Backspace') {
    if ((labelMode === 'line' || labelMode === 'arrow') && annotationPoints.length) {
      annotationPoints.pop();
      if (!annotationPoints.length) annotationStart = null;
      lastLineClick = null;
      render();
    }
    return;
  }

  // Delete right after picking beats in the strip removes those beats.
  if (key === 'Delete' && beatStripActive && selectedBeatIds.size) {
    deleteBeats(selectedBeatIndices());
    return;
  }
  if (key === 'Delete') {
    if (deleteMode) {
      if (deleteSelection()) render();
    } else if (copySelectionExists()) {
      deleteSelection();
      render();
    } else {
      activateDelete();
    }
    return;
  }

  // Escape lets a standing arrange suggestion go before anything else.
  if (key === 'Escape' && dismissArrangeSuggestion()) return;

  // Escape in Align to drops a picked source first, then leaves the tool with
  // the selection intact.
  if (key === 'Escape' && alignTool) {
    if (alignTool.source) {
      alignTool = { source: null, hover: null };
      hintLine(ALIGN_SOURCE_HINT);
    } else {
      alignTool = null;
    }
    render();
    return;
  }

  // Escape first lets go of beats picked in the strip; the beat on screen stays.
  // Escape first lets go of picked vertices, keeping their line selected.
  if (key === 'Escape' && vertexSelection()) {
    selectedVertices = null;
    render();
    return;
  }
  if (key === 'Escape' && selectedBeatIds.size > 1) {
    const active = circuit.beats[activeBeatIndex()];
    selectedBeatIds = new Set(active ? [active.id] : []);
    beatAnchorId = active?.id || null;
    beatStripActive = false;
    render();
    return;
  }
  if (key === 'Escape') {
    // A tool or a pending key, then the selection; then the beat strip, so
    // Alt+arrows step into the beats and Escape comes back to the drawing.
    // The other windows stay open (Escape in a window closes that one).
    const holding = pendingKey || moveMode || copyMode || deleteMode || movePending || copyPending || labelMode || annotationStart
      || selected || multi.size || selLabels.size || selectedNets.size || selectedWire || selectedWires.size;
    if (!holding && beatStripOpen) {
      closeBeatStrip();
      return;
    }
    pendingKey = null;
    disarmTools();
    setLabelSelection([]);
    selectedNets.clear();
    render();
    return;
  }
  // Each bound key has returned by now: say so rather than doing nothing.
  if (key.length === 1 && key !== ' ') hintLine(`${key} does nothing here; ? lists the keys`);
}

installHelp();

// ----- command console ---------------------------------------------------

/** Run one document command line; returns what it printed, or its error message. */
export function runLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;

  logCommand(trimmed);

  // The sketch is no drawing edit: its commands change it alone.
  if (/^sketch\b/i.test(trimmed)) return runSketchLine(trimmed);

  // The history lives in the file, and the drawing here can be ahead of it:
  // the History window changes it in the file.
  if (/^history\s+\S/i.test(trimmed)) {
    const message = 'The history commands work in the CLI. In the editor, use the History window (:history).';
    logLine(message);
    return message;
  }

  putBackGhost();
  const before = snapshot();
  let result;
  try {
    result = runCommand(circuit, trimmed);
  } catch (err) {
    const message = String(err.message || err);
    logLine(message);
    return message;
  }

  let output = result ? result.text : '';
  if (result && result.json !== undefined && result.json !== null) {
    output += output ? '\n' : '';
    // Exact analysis results carry BigInt numerators: write them as digits.
    output += JSON.stringify(result.json, (key, value) => (typeof value === 'bigint' ? String(value) : value));
  }

  // A wire command's line is for scripts: the status bar names the net.
  const net = result?.json;
  const status = net && net.netId && Array.isArray(net.terminals) ? netSummary(net) : null;
  if (output) logLine(output, undefined, { status });

  if (result && result.mutated) {
    if (trimmed.split(/\s+/)[0].toLowerCase() === 'clear') resetCheckState();
    suppressNetNameChoice = true;
    try { recordHistoryEntry(before); } finally { suppressNetNameChoice = false; }
    markModelChanged(); // commands can re-route / splice nets or mutate block geometry
  }
  render();
  return output;
}

// ----- status -------------------------------------------------------------

export function interactionState() {
  return deriveInteractionState({ mode, labelMode, wire, moveMode, copyMode, deleteMode, alignMode: !!alignTool });
}

let contextMenuDismiss = null;

// ----- quick-add menu ---------------------------------------------------------

window.addEventListener('pointerdown', (ev) => {
  if (quickAdd && !quickAdd.el.contains(ev.target)) closeQuickAdd();
}, true);

// ----- Virtuoso-compatible toolbar actions ----------------------------------

export function hasWireDraft() {
  return !!wire;
}

function hasModalPlacement() {
  return !!drag?.modal && (movePending || copyPending);
}

/** Drop whatever the current tool has not committed -- a half-drawn wire, a
 *  placement ghost, a pending move or copy, a box selection -- as Escape can,
 *  so any tool can be picked straight from any other. The mode is normal
 *  afterwards. */
function leaveActiveInteraction() {
  if (quickAdd) closeQuickAdd();
  putBackGhost();
  if (wire) {
    wire = null;
    gestureWire = false;
    selectedWire = null;
    selectedWires.clear();
    selectedNets.clear();
  }
  terminalSnap = false;
  pendingPlace = null;
  clearSymmetry();
  insertQuery = '';
  mode = 'normal';
  alignTool = null;
}

/** A letter that picks a terminal in Wire mode: one the part under the cursor
 *  (or the selected part) actually has. */
function wireTerminalLetter(key) {
  if (!TERM_LETTERS.has(key)) return false;
  const comp = compUnderCursor() || selectedComp();
  return !!comp?.terminalDefs.some((terminal) => terminal.name === key);
}

/** The tool a key picks from inside another tool's interaction, or null.
 *  Idle normal mode handles tool keys in onNormalKey. The insert search keeps
 *  each letter as query text, and in Wire mode a letter naming a terminal of
 *  the part being pointed at still picks that terminal. */
function toolSwitchForKey(key, shiftKey = false) {
  const inside = wire || (mode === 'insert' && pendingPlace);
  if (!inside || (drag && !hasModalPlacement())) return null;
  if (key === 'w' && wire) return null;
  if (wire && wireTerminalLetter(key)) return null;
  if (key === 'n' && !shiftKey) return activateAnnotation;
  const tools = {
    i: activatePlace,
    w: activateWire,
    m: () => activateMove('connected'),
    M: () => activateMove('detached'),
    c: activateCopy,
    A: activateAlign,
    9: activateHighlight,
    a: () => activateShapeAnnotation('arrow'),
    b: () => activateShapeAnnotation(labelMode === 'box' && !annotationStart && !boxShape ? 'circle' : 'box'),
    l: activateNetLabel,
    L: () => activateShapeAnnotation('line'),
    e: activateEquation,
  };
  return tools[key] || null;
}

function activateLabelPlacement(kind) {
  leaveActiveInteraction();
  clearNetLabelPaste();
  disarmTools();
  labelMode = kind;
  hintLine(kind === 'net'
    ? 'NET LABEL: click a physical wire; stays active until Esc'
    : kind === 'highlight'
      ? 'HIGHLIGHT: click a net to cycle its color; 8 removes all; Esc exits'
    : kind === 'sketch'
      ? 'SKETCH: drag to draw · Shift-drag erases · Ctrl+Z undoes · Esc hides the sketch'
    : kind === 'annotation'
      ? 'ANNOTATION: click anywhere to place free text; Esc cancels'
    : kind === 'table'
      ? 'TABLE: click to place a table (its top-left corner); then pick its size; Esc exits'
      : `${kind.toUpperCase()}: click start and end points; stays active until Esc`);
  render();
}

/** The net label tool without asking for a name (a pasted label carries
 *  its own). */
export function enterNetLabelMode() {
  activateLabelPlacement('net');
}

/** Shift+L: the net label tool, asking for the names to place first. */
export function activateNetLabel() {
  enterNetLabelMode();
  askNetLabelNames();
}

export function activateHighlight() {
  activateLabelPlacement('highlight');
}

/** j: the Sketch tool, its layer on show until the tool is left. */
export function activateSketch() {
  activateLabelPlacement('sketch');
  setSketchVisible(true);
  render();
}

export function activateAnnotation() {
  activateLabelPlacement('annotation');
  askAnnotationText();
}

export function activateEquation() {
  activateLabelPlacement('equation');
}

export function activateTable() {
  activateLabelPlacement('table');
}

export function activateShapeAnnotation(kind) {
  // A circle is the box tool drawing circles.
  const shape = kind === 'circle' ? 'circle' : null;
  if (kind === 'circle') kind = 'box';
  if (kind === 'box') boxShape = shape;
  if (kind === 'box' && wrapSelectionInBox()) return;
  activateLabelPlacement(kind);
  if (shape) {
    hintLine('CIRCLE: click start and end points; stays active until Esc');
    render();
  }
}

/** The selection as parts, labels, whole nets, and single wire segments: a
 *  marquee picks the segments of a net that runs on outside it, and only
 *  those are boxed. */
function boxableSelection() {
  const netIds = [...selectedNets].filter((id) => circuit.nets.has(id));
  return {
    refs: [...multi].filter((ref) => circuit.components.has(ref)),
    labelIds: [...selLabels].filter((id) => circuit.labels.has(id)),
    netIds,
    wires: [...selectedWires].map(keyToWire).filter(({ netId }) => circuit.nets.has(netId) && !netIds.includes(netId)),
  };
}

/** Put a box annotation around the selection and edit its caption, as a
 *  drawn box does. Returns false when nothing is selected. */
function wrapSelectionInBox() {
  if (mode !== 'normal' || drag || annotationStart) return false;
  const selection = boxableSelection();
  if (!selection.refs.length && !selection.labelIds.length && !selection.netIds.length && !selection.wires.length) return false;
  let box = null;
  commit(() => { box = addBoxAround(circuit, selection, { text: 'label', shape: boxShape }); });
  if (!box) return false;
  const caption = [...circuit.labels.values()].find((label) => label.parent === box.id);
  labelMode = null;
  setSelection([]);
  setLabelSelection([box.id]);
  logLine(`Added a ${box.shape || 'box'} around the selection.`);
  render();
  if (caption) inlineEditLabel(caption, { removeOnEmpty: true });
  return true;
}

/** Finish on the touch bar: the draft ends at the last point that the finger
 *  tapped. Enter ends it at the cursor, but a finger has no cursor. */
function finishDraft() {
  if (wire?.source) {
    const last = wire.points.at(-1);
    if (last) cursor = { x: snap(last.x), y: snap(last.y) };
    commitWireAtCursor();
  } else if (labelMode === 'line') commitLineAnnotation(false);
  else if (labelMode === 'arrow') commitArrowAnnotation(false);
  else if (labelMode === 'box') wrapSelectionInBox();
}

/** Disarm the one-shot tools: move, copy, delete, label and annotation placement. */
function disarmTools() {
  // Leaving the Sketch tool hides the sketch again.
  if (labelMode === 'sketch') setSketchVisible(false);
  moveMode = null;
  copyMode = false;
  deleteMode = false;
  movePending = false;
  copyPending = false;
  labelMode = null;
  annotationStart = null;
  annotationPoints = [];
}

export function activatePlace() {
  leaveActiveInteraction();
  disarmTools();
  mode = 'insert';
  render();
}

export function activateSelect() {
  leaveActiveInteraction();
  disarmTools();
  render();
}

export function activateDelete() {
  leaveActiveInteraction();
  if (copySelectionExists()) {
    deleteSelection();
    deleteMode = false;
    render();
    return;
  }
  disarmTools();
  deleteMode = true;
  render();
}

export function activateWire() {
  // Re-clicking Wire is intentionally harmless: a toolbar click must not lose
  // a partially drawn path, including its manually entered waypoints.
  if (hasWireDraft()) { logLine('A wire is not complete. Click a pin or a wire to complete it, or press Esc to cancel it.'); render(); return; }
  leaveActiveInteraction();
  disarmTools();
  terminalSnap = !!altHeld;
  // F3 changes the route style of this same managed workflow.  Diagonal wires
  // never become direct/fixed nets.
  wire = newWireDraft();
  gestureWire = false;
  hintLine(`WIRE (${routeMode}): click a terminal or point to start · Alt snaps`);
  render();
}

export function activateMove(kind = 'connected') {
  leaveActiveInteraction();
  noteTip('move-start');
  disarmTools();
  moveMode = kind === 'detached' ? 'detached' : 'connected';
  render();
}

export function activateCopy() {
  leaveActiveInteraction();
  disarmTools();
  copyMode = true; // source click and placement are handled by the canvas
  hintLine('COPY: click an object, move the copy, then click · Esc exits');
  render();
}

export function activateAlign() {
  leaveActiveInteraction();
  disarmTools();
  alignTool = { source: null, hover: null };
  hintLine(ALIGN_SOURCE_HINT);
  render();
}

export function selectedTransform(action) {
  clearDiagnosticFocus();
  if (hasWireDraft()) { logLine('Complete or cancel the wire before you turn or mirror objects.'); return; }
  if (!selectedComps().length && !selectedLabels().length && !selectedWires.size && !selectedWire && !selectedNets.size) {
    logLine('nothing selected to transform');
    return;
  }
  if (action === 'rotate') rotateSelectionAbout(90);
  else if (action === 'rotate-ccw') rotateSelectionAbout(270);
  else mirrorSelectionAbout(action === 'mirror-x' ? 'x' : 'y');
  render();
}

// ----- side panel: collapsible sections, filter, resizable width ------------

clearCheckButtonEl?.addEventListener('click', () => {
  clearCheckReport();
  render();
});

// The toolbar's initial sync renders, so it waits until the render state
// above has been declared.
installToolbarUi();
installNetBeams();
installPowerOn();
installPictureTheme();
installArrangeSuggestions();

// ----- side panel ----------------------------------------------------------------

document.getElementById('empty-state')?.addEventListener('click', (ev) => {
  const recent = ev.target.closest?.('[data-recent-path]')?.dataset.recentPath;
  if (recent) { void openDocumentPath(recent); return; }
  const action = ev.target.closest?.('[data-empty-action]')?.dataset.emptyAction;
  if (action === 'place') activatePlace();
  else if (action === 'wire') activateWire();
  else if (action === 'open') openDocumentDialog();
  else if (action === 'learn') showHelp('tutorial');
  if (action && !['open', 'learn'].includes(action)) canvasEl.focus();
});

document.getElementById('btn-help').addEventListener('click', () => {
  showHelp();
});

// ----- keyboard -------------------------------------------------------------

// Editor keys (the keymap's 'anywhere in the editor'): windows, panels, and
// what the view shows. They answer wherever the keyboard is -- the drawing,
// a window, a panel, a toolbar button -- but in a text field, the insert
// search, a modal dialog, presenting, or the Atlas. Tool and edit keys stay
// with the drawing (onNormalKey).
const EDITOR_KEY_ACTIONS = {
  'Shift+P': () => toggleSidePanel(),
  'Shift+S': () => toggleAnalysisDock({ focus: false }),
  'Shift+V': () => toggleReferenceWindows(),
  'Shift+W': () => togglePlots(),
  'Shift+E': () => toggleCalculator(),
  'Shift+Z': () => toggleSizing(),
  'Shift+Y': () => toggleHistory(),
  'Shift+N': () => toggleNotes(),
  'Shift+K': () => toggleTimingDialog(),
  'Shift+B': () => toggleBeatStrip(),
  '#': () => setGrid(!showGrid),
  'Shift+C': () => setCrosshair(!crosshairVisible),
  'Shift+G': () => setGuides(!guidesVisible),
  'Shift+D': () => toggleTheme(),
  'Shift+Backspace': () => openAtlas(),
  '?': () => showHelp(),
};
for (const key of EDITOR_KEYS) if (!EDITOR_KEY_ACTIONS[key]) throw new Error(`editor key ${key} does nothing`);

/** The keymap's name for an editor key event, or null. */
function editorKeyName(ev) {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return null;
  if (ev.key === '#' || ev.key === '?') return ev.key;
  if (ev.shiftKey && ev.key === 'Backspace') return 'Shift+Backspace';
  if (ev.shiftKey && /^[A-Z]$/.test(ev.key)) return `Shift+${ev.key}`;
  return null;
}

const FIELD_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function typingTarget(target) {
  if (!target?.closest) return false;
  if (target.closest('textarea, select, [contenteditable="true"]')) return true;
  return target.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file'].includes(target.type);
}

window.addEventListener('keydown', (ev) => {
  const name = editorKeyName(ev);
  if (!name || !EDITOR_KEY_ACTIONS[name] || ev.defaultPrevented) return;
  if (presenter || atlasOpen() || inlineInput || typingTarget(ev.target)) return;
  if (document.querySelector(':modal')) return;
  // The insert search takes each printable key as text.
  if (mode === 'insert' && !pendingPlace && name !== 'Shift+Backspace') return;
  ev.preventDefault();
  ev.stopPropagation();
  const from = document.activeElement;
  EDITOR_KEY_ACTIONS[name]();
  // The window that had the keyboard closed: the drawing takes it back.
  const at = document.activeElement;
  if (!at || at === document.body || from?.closest?.('[hidden]')) canvasEl.focus({ preventScroll: true });
}, true);

window.addEventListener('keydown', (ev) => {
  finishViewAnimation();
  // Presenting owns the keyboard until it ends; so does the Atlas view.
  if (presenter) {
    onPresenterKey(ev);
    return;
  }
  if (atlasOpen()) {
    onAtlasKey(ev);
    return;
  }
  // Backspace mid-stroke lets go of the last pin the stroke caught.
  if (ev.key === 'Backspace' && drag?.mode === 'wirestroke') {
    ev.preventDefault();
    drag.stroke.dropLast();
    scheduleInteractionRender();
    return;
  }
  const inField = inlineInput || FIELD_TAGS.has(ev.target?.tagName);
  // The letter of a Ctrl/Cmd shortcut, with no Alt.
  const ctrlLetter = (ev.ctrlKey || ev.metaKey) && !ev.altKey ? ev.key.toLowerCase() : null;
  // Shift+Backspace steps back from the drawing to the whole workspace.
  // (Shift+Esc too, where the browser lets it through: Chromium keeps it
  // for its task manager.)
  if ((ev.key === 'Backspace' || ev.key === 'Escape') && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !inField) {
    ev.preventDefault();
    openAtlas();
    return;
  }
  if (ev.key === 'F5' && ev.shiftKey && !inlineInput) {
    ev.preventDefault();
    openPresenter();
    return;
  }
  // Alt+Left/Right (or PageUp/PageDown, as a presentation clicker sends)
  // steps through the beats. Alt+Left must not become browser Back.
  const beatStep = !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !inField
    ? (ev.altKey ? { ArrowRight: 1, ArrowLeft: -1 } : { PageDown: 1, PageUp: -1 })[ev.key]
    : undefined;
  if (beatStep && !drag && !wire) {
    ev.preventDefault();
    stepBeat(beatStep);
    return;
  }
  // Alt+Down enters a linked part's design, Alt+Up goes back up.
  if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !inField && !drag && !wire && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
    ev.preventDefault();
    if (ev.key === 'ArrowDown') void enterLinkedDesign();
    else void leaveLinkedDesign();
    return;
  }
  if (ev.key === 'F5') {
    ev.preventDefault();
    flushDraft();
    window.location.reload();
    return;
  }
  if (ctrlLetter === 'o' && !ev.shiftKey && !inlineInput) {
    ev.preventDefault();
    openDocumentDialog();
    return;
  }
  // A field or a control with the focus does not hold back a save.
  if (ctrlLetter === 's' && !inlineInput && (ev.shiftKey || inField || isKeyboardSurfaceTarget(ev.target))) {
    ev.preventDefault();
    if (!ev.repeat) saveCircuit({ saveAs: ev.shiftKey });
    return;
  }
  if (ctrlLetter === 'e' && !ev.shiftKey && !inlineInput) {
    ev.preventDefault();
    exportCircuit();
    return;
  }
  if ((ctrlLetter === 'h' || ctrlLetter === 'f') && !ev.shiftKey && !inlineInput) {
    const filter = document.getElementById('panel-filter');
    if (filter && !filter.closest('[hidden]')) {
      ev.preventDefault();
      if (ctrlLetter === 'h') openReplace();
      else openFind();
      return;
    }
  }
  if (helpDialog?.open) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      helpDialog.close();
      return;
    }
    if (ev.target !== helpSearch && !helpSearch?.closest('[hidden]')) {
      if (helpSearch && ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        helpSearch.focus();
        const start = helpSearch.selectionStart ?? helpSearch.value.length;
        const end = helpSearch.selectionEnd ?? start;
        helpSearch.setRangeText(ev.key, start, end, 'end');
        renderHelpSearch();
        ev.preventDefault();
      }
      return;
    }
  }
  if (ev.key === 'Escape') clearHint();
  if (ev.key === 'Escape' && logDrawerState.open) applyLogDrawerEvent({ type: 'dismiss' });
  if (analysisPick && ev.key === 'Escape') {
    ev.preventDefault();
    setAnalysisPick(null);
    return;
  }

  if (FIELD_TAGS.has(ev.target?.tagName)) {
    if (ev.target === cmdInput && ev.key === 'Escape') {
      cmdInput.value = '';
      cmdInput.blur();
    }
    return;
  }
  // Toolbar buttons, listbox options, menus, and inline editors own their
  // keystrokes.  Without this guard a focused control can also trigger a
  // canvas command such as Delete, Wire, or a transform.
  if (isKeyboardSurfaceTarget(ev.target)) return;

  // Holding Space turns a left drag into a pan (insert-menu queries keep their
  // spaces when no ghost is armed).
  if (ev.key === ' ' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !(mode === 'insert' && !pendingPlace)) {
    if (!spaceHeld) {
      spaceHeld = true;
      spaceTap = !ev.repeat;
      canvasEl.classList.add('space-pan');
    }
    ev.preventDefault();
    return;
  }

  // Alt is a hold-only modifier. In managed Wire mode it turns on terminal
  // snapping; with a placement or copy ghost it arms the mirrored preview.
  // Track the physical hold separately so a ghost created by a mouse click
  // when Alt is already down receives the same behavior.
  if (ev.key === 'Alt') {
    altHeld = true;
    // Alt held again puts the stroke's pen down where the pointer is.
    if (drag?.mode === 'wirestroke' && drag.last) {
      drag.stroke.add({ ...drag.last, t: ev.timeStamp });
      scheduleInteractionRender();
    }
    if (wire) setTerminalSnap(true);
    else if ((mode === 'insert' && pendingPlace?.kind === 'component') || drag?.mode === 'copyghost') setSymmetry(true);
    ev.preventDefault();
    return;
  }
  if (ev.altKey) {
    altHeld = true;
    if (wire) setTerminalSnap(true);
    else if ((mode === 'insert' && pendingPlace?.kind === 'component') || drag?.mode === 'copyghost') setSymmetry(true);
  }

  // Symmetric placement is held down, so the keys that drive and commit the
  // ghost have to survive the modifier branch below, which otherwise swallows
  // everything it does not itself bind. Neither is bound with Ctrl.
  // r/Shift+r can otherwise read as Ctrl+r and Ctrl+Shift+r here, so the
  // ghost cannot be rotated or flipped without letting go of the modifier.
  // When symmetry is armed they mean what they mean in insert mode.
  const drivingSymmetry = symmetry
    && (ev.key === 'Enter' || ev.key === 'Escape' || ev.key.startsWith('Arrow') || ev.key.toLowerCase() === 'r');
  // Ctrl+r (vertical mirror) remains available when Alt symmetry is held.
  if (drivingSymmetry && (ev.metaKey || ev.ctrlKey) && !ev.shiftKey && ev.key.toLowerCase() === 'r') {
    ev.preventDefault();
    if (mode === 'insert' && pendingPlace?.kind === 'component') {
      transformPendingComponent('mirrorY');
      render();
    } else {
      selectedTransform('mirror-y');
    }
    return;
  }
  // Ctrl/Cmd+Shift+arrows align the selected set, in the idle normal editor
  // only. Checked before the Ctrl/Cmd shortcuts below, which claim each
  // Ctrl/Cmd key.
  const alignKey = layoutAlignKey({
    key: ev.key, shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, altKey: ev.altKey,
    mode, wire: !!wire, drag: !!drag,
    moveMode, copyMode, deleteMode, labelMode,
  });
  if (alignKey) {
    ev.preventDefault();
    alignSelectionByKey(alignKey);
    return;
  }
  if ((ev.metaKey || ev.ctrlKey) && !drivingSymmetry) {
    const k = ev.key.toLowerCase();
    if (k === 'c' && ev.shiftKey) {
      ev.preventDefault();
      copyAsImage();
    } else if (k === 'i' || k === 'b') {
      ev.preventDefault();
      putBackGhost();
      toggleSelectedLabelFont(k === 'i' ? 'italic' : 'bold');
    } else if (k === 'z' && ev.shiftKey) {
      // Ctrl/Cmd+Shift+Z redoes, as everywhere else.
      ev.preventDefault();
      redo();
    } else if (k === 'z') {
      ev.preventDefault();
      undoStep();
    } else if (k === 'y') {
      ev.preventDefault();
      redo();
    } else if (k === 'r' && !ev.shiftKey) {
      ev.preventDefault();
      if (mode === 'insert' && pendingPlace?.kind === 'component') {
        transformPendingComponent('mirrorY');
        render();
      } else {
        selectedTransform('mirror-y');
      }
    } else if (k === 'a') {
      ev.preventDefault();
      selectAll();
    } else if (k === 'c' && !ev.shiftKey) {
      ev.preventDefault();
      if (copyHoveredReference()) return;
      if (copySelection()) publishObjectClipboard();
    } else if (k === 'v') {
      // Left to the browser, whose paste event carries the system clipboard.
      armObjectPaste(ev.shiftKey ? 'style' : 'objects');
    } else if (k === 's') {
      ev.preventDefault();
      if (!ev.repeat) saveCircuit();
    }
    return;
  }

  const key = ev.key;
  if (key === 'F3') {
    ev.preventDefault();
    toggleRouteMode();
    return;
  }
  if (key === 'F2' && mode === 'normal' && !wire && !labelMode && !drag) {
    ev.preventDefault();
    editSelectionText();
    return;
  }
  if (key.startsWith('F') && /^F\d+$/.test(key)) return;

  // Escape cancels an in-progress mouse drag (for example a stuck wire re-route).
  if (key === 'Escape' && drag) {
    ev.preventDefault();
    const wasCopyGhost = drag.mode === 'copyghost';
    cancelDrag();
    if (wasCopyGhost) {
      copyMode = true;
      moveMode = null;
      movePending = false;
      copyPending = false;
      render();
      return;
    }
    if (movePending || copyPending) {
      moveMode = null;
      copyMode = false;
      movePending = false;
      copyPending = false;
      render();
    }
    return;
  }

  // Layering is available only in idle normal mode. The helper keeps arrow
  // keys available to active interactions and text controls.
  const layerAction = layerActionForKey({
    key, shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, altKey: ev.altKey,
    mode, wire: !!wire, drag: !!drag,
    moveMode, copyMode, deleteMode, labelMode,
  });
  if (layerAction) {
    ev.preventDefault();
    restackSelected(layerAction === 'bring-front' ? 'front' : 'back');
    return;
  }

  // Shift+Left/Right set each selected label's alignment. A set already at
  // that alignment cycles back to each label's default: toward its part for
  // a part's label, center otherwise.
  if (ev.shiftKey && !wire && mode === 'normal' && (key === 'ArrowLeft' || key === 'ArrowRight')) {
    const labels = selectedLabels();
    const primary = selectedLabel() || labels[0];
    if (primary && labels.length) {
      const align = key === 'ArrowRight' ? 'right' : 'left';
      const allAtTarget = labels.every((label) => label.align === align);
      commit(() => labels.forEach((label) => label.setAlign(allAtTarget ? label.defaultAlign() : align)));
      render();
      ev.preventDefault();
      return;
    }
  }

  if (viewKey(key, ev.shiftKey)) {
    ev.preventDefault();
    return;
  }

  const toolSwitch = toolSwitchForKey(key, ev.shiftKey);
  if (toolSwitch) {
    ev.preventDefault();
    toolSwitch();
    return;
  }

  if (wire) {
    onWireKey(key);
  } else if (mode === 'insert') {
    onInsertKey(key, ev.shiftKey);
  } else {
    onNormalKey(key, ev.shiftKey);
  }
  ev.preventDefault();
});

installCommandLine();
installAtlas();
installMarkupShortcuts();
installMarkupBar();
installWebApp();

// ----- boot ------------------------------------------------------------

// What the command printed (its text, then its JSON), as the log shows it.
window.__run = (line) => runLine(line);
// An AI that controls the browser tests its answer (the prompt tells it how).
window.__tryAnswer = tryAnswer;
window.__load = (json) => { applyJson(typeof json === 'string' ? json : JSON.stringify(json), { document: true }); fitView(); };
window.__circuit = () => ({
  kind: 'circuit',
  comps: [...circuit.components.values()].map((c) => ({ refdes: c.refdes, type: c.type, x: c.transform.x, y: c.transform.y, rot: c.transform.rotation, mx: c.transform.mirrorX, my: c.transform.mirrorY })),
  nets: [...circuit.nets.values()].map((net) => ({ id: net.id, name: net.name || null, terminals: net.terminals.map((t) => t.comp + '.' + t.term), route: net.route, branches: net.branches, junctions: net.junctions, pts: net.points() })),
  labels: [...circuit.labels.values()].map((l) => ({ ...l.toJSON(), world: l.anchorWorld() })),
  beats: circuit.toJSON().beats || [],
  activeBeat: activeBeatIndex(),
});

view = viewFromCenter(0, 0);
window.__app ||= { renders: [] };

try {
  restoreDraft();
  draftReady = true;
  // Lay out the editor under the startup cover when storage and drawings load.
  fitView();
  restoreStartup().then(async (showAtlas) => {
    await syncActiveCircuit();
    if (showAtlas) await openAtlas({ startup: true });
  }).catch((err) => logLine(`Cannot restore the last design: ${err.message}`, 'error'))
    .finally(revealStartup);
  startSessionHeartbeat();
  syncActiveCircuit(); // pick up the agent's active circuit immediately
  window.setInterval(syncActiveCircuit, 500);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncActiveCircuit();
  });
  logLine('Ready. Press ? for the keys.');
} catch (err) {
  const b = banner();
  if (b) {
    b.textContent = `The editor cannot start: ${err && err.message ? err.message : err}`;
    b.classList.add('error');
  }
  throw err;
}

if (paneEl && typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(() => {
    resizeView();
    syncModeToolbarOverflow();
    render();
  }).observe(paneEl);
  // A turn from one side to the other keeps the pane's size, but the camera
  // is at the other edge: a fitted drawing fits again.
  onCompactLayoutChange(() => {
    if (refitIfFitted()) render();
  });
  // A sheet covers half of a phone: a fitted drawing fits in the room left.
  onSheetRoomChange(() => {
    if (refitIfFitted()) render();
  });
}

// The zoom chip's menu (toolbar-ui.js toolbarMenus opens and closes it):
// fit, the selection, a preset, or a typed percentage of print size.
const zoomMenuEl = document.getElementById('zoom-menu');
const zoomInputEl = document.getElementById('zoom-input');
statusZoomEl?.addEventListener('click', () => {
  if (zoomInputEl) zoomInputEl.value = statusZoomEl.textContent.replace('%', '');
});
zoomMenuEl?.addEventListener('click', (ev) => {
  const zoom = ev.target.closest?.('[data-zoom]')?.dataset.zoom;
  if (!zoom) return;
  if (zoom === 'fit') fitView({ animate: true });
  else if (zoom === 'selection') fitSelection({ animate: true });
  else zoomToPercent(Number(zoom), { animate: true });
  canvasEl.focus({ preventScroll: true });
});
zoomInputEl?.addEventListener('keydown', (ev) => {
  ev.stopPropagation();
  if (ev.key === 'Escape') {
    closeToolbarMenu(statusZoomEl, zoomMenuEl, true);
    return;
  }
  if (ev.key !== 'Enter') return;
  ev.preventDefault();
  const percent = Number.parseFloat(zoomInputEl.value.replace(',', '.'));
  if (!(percent > 0)) {
    hintLine('zoom takes a percentage, such as 150');
    return;
  }
  closeToolbarMenu(statusZoomEl, zoomMenuEl);
  zoomToPercent(percent, { animate: true });
  canvasEl.focus({ preventScroll: true });
});
