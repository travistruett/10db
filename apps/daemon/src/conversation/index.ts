// Sessions spec §6.1: what every conversation shares, whoever owns it: the picture limits and budget,
// the checks a file or a pasted picture must pass and how a picture is kept, the delivery rules and
// library, the builder-message intake, and the engine that runs every explore conversation's session.

export { heldInlineBytes } from './block-pictures';
export { createDelivery } from './delivery';
export {
  outgoingMessage,
  readBackAsk,
  type DeliverableMessage,
  type OutgoingMessage,
} from './delivery-rules';
export { BUSY } from './explore-runtime';
export { openTerminalRefusal } from './explore-state';
export { HANDOFF_NOTICE, isHandoffRequest } from './explore-handoff';
export { createExploreEngine, type ExploreEngine } from './explore-engine';
export { itemsWithFull, readFullOutput } from './full-output';
export { itemDtoOf } from './item-dto';
export { createItemRecorder, type ItemRecorder } from './item-recorder';
export { createLiveRegistry, type LiveRegistry } from './live-registry';
export { releaseOnce, runOwnerHooks } from './run-owner';
export { CopiedAs } from './explore-hooks';
export type {
  ExploreOwnerHooks,
  ExploreStart,
  ExploreUsage,
  Outgoing,
  TurnEnd,
} from './explore-hooks';
export { safeFileName } from './file-check';
export { classifyBytes, DroppedKind, unsupportedOffice } from './file-kind';
export { ExtractionError } from './extraction-error';
export { extractText } from './extraction';
export { keepPdfText, pdfTextPath } from './pdf-text';
export { keepBuilderMessage, type PastedFile } from './intake';
export { fitPictures } from './fit-picture';
export { buildThreadDigest, builderMessageText, FRESH_SESSION_NOTICE } from './lane-text';
export { keepPicture, keptPicturePath, readConversationPicture } from './pictures';
export { settleKept } from './kept-file';
export { receiveToPart } from './kept-stream';
export { taskFilesDir } from './task-files';
export { createTaskThread, refusedByPass, type TaskThread } from './task-thread';
export { windDown, type WindDown } from './wind-down';
export { readImageHeader, readImageSize } from './image-check';
export {
  FRESH_START_LINE,
  READ_CHARGE_MAX_BYTES,
  carriedTooMuch,
  inlineBytesSpent,
  inlinePictureBytes,
  liveMessages,
  picturesCarried,
  readAllowance,
  readBytesSpent,
  readCountedLine,
  readMeasuredLine,
  readPictureCap,
  unmeasuredRead,
  type CarriedTooMuch,
  type ReadKind,
} from './inline-budget';
export {
  imagesWithinBudget,
  inlineImageIds,
  pathImageReasons,
  pathReasonText,
  type PathReason,
} from './picture-budget';
export {
  PICTURES_MOST,
  STRICTEST_LIMITS,
  pictureLimitsFor,
  rememberOpenRouterInputs,
  poolBytes,
  type PictureLimits,
} from './picture-limits';
