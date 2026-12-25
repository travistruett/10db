// Workbench spec §5, §6, §9: a pass's own work in Your folder, and what the Workbench reads of it.

export {
  keepTurnWork,
  keptRef,
  keptWorkFacts,
  pageMatcher,
  passBranch,
  passKeptRef,
  readKeptRef,
  type KeptWork,
  type PassWorkDeps,
} from './kept-work';
export { answerPassCard } from './cards';
export { folderCardOpen, folderSeenOn, passFolderOn } from './folder';
export { foldHandEdits } from './hand-edits';
export {
  takeOut,
  takeOutSteps,
  TakeOutWithin,
  type TakeOutDeps,
  type TakeOutInput,
} from './take-out';
export { pinKeptRef, putBackKeptWork } from './put-back';
export { abandonPass, pagesAbandoned, startAbandon, type AbandonDeps } from './abandon';
export { resumePassWork } from './resume';
export { discardKeptWork, discardKeptWorkWith } from './discard';
export { goalPassPages } from './goal-pages';
export { joinPass, type PassJoined } from './join';
export { livePassViews } from './live';
export { passStartPreview } from './start-preview';
export { createTurnFiles, openTurn, taskTurns, turnFileDiff, turnLog } from './turns';
export { passTurnChanges } from './turn-changes';
export { passView } from './view';
export { holdRef, sharedRef } from './shared-hold';
export { askShared, withdrawSharedAsks } from './shared-ask';
export { dropShared, sharedUnlanded } from './shared-drop';
export {
  closeHoldsOf,
  grantSharedHold,
  keepCommitToolPaths,
  keepHold,
  landSharedChanges,
  sharedNeeded,
} from './shared-chain';
export {
  askSignOff,
  cancelSignOffWait,
  signOffRefusal,
  startSignOff,
  subscribeSignOffWaits,
  type SignOffDeps,
} from './sign-off';
export { describeQuestion, readDescription, type DescribePage } from './sign-off-description';
export { closeGateOf } from './close-lists';
export { createPassCloses, landsAtClose, type PassCloses } from './close';
export { answerMoveToCopy, askMoveToCopy, type MoveToCopyDeps } from './move-copy';
export { reopenSignedOffPage } from './reopen';
export { subscribeMergedPasses } from './merged-open';
export { openFailure } from './open-failure';
export {
  createEditorLookup,
  createFolderOpener,
  openPassInEditor,
  openTaskFolderInEditor,
  type FolderOpener,
  type OpenInEditorDeps,
} from './open-in-editor';
export { recordingFolderOpener } from './recording-folder-opener';
