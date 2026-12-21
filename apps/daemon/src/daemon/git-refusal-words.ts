import type { CardBrief } from '@10db/contracts';
import { GitTrustFailure, type GitTrustError } from '../git';

/** What a refusal of the daemon's git says in its card's title and brief; its whole message is the body's first line. */
export interface GitRefusalWords {
  readonly title: string;
  readonly brief: CardBrief;
}

interface Words {
  readonly title: string;
  readonly happened: string;
}

/** Each kind of refusal in one title and one sentence. Neither holds a path, a branch or git's own text. */
function wordsOf(error: GitTrustError): Words {
  const { detail } = error;
  switch (detail.kind) {
    case GitTrustFailure.Config:
      return {
        title: "Git config blocks 10db's fetch and push",
        happened: "Config a task could have written sets a key 10db's fetch and push won't accept.",
      };
    case GitTrustFailure.Moved:
      return {
        title: "The project's git folder changed. Trust it as it is?",
        happened: "The git folder is not the one 10db recorded, so 10db's git won't touch it.",
      };
    case GitTrustFailure.Writable:
      return {
        title: 'A git folder sits where a task can write',
        happened:
          'A task could plant hooks, config or refs in that git folder, so 10db does not trust it.',
      };
    case GitTrustFailure.Branch:
      return detail.committed
        ? {
            title: 'Your folder moved to another branch during a commit',
            happened: 'The commit is where it belongs, but the folder is on another branch now.',
          }
        : {
            title: "Your folder is on another branch than the task's",
            happened: "10db commits only to the task's own branch, so it did not commit.",
          };
    case GitTrustFailure.Ref:
      return detail.reason === 'symbolic'
        ? {
            title: "A task's branch points at another branch",
            happened: 'A commit to it would land on the other branch, so 10db did not commit.',
          }
        : {
            title: 'A commit was not recorded because its branch moved',
            happened: 'A branch moved while 10db committed, so 10db left it where it was.',
          };
    case GitTrustFailure.Alternates:
      return {
        title: 'The project borrows objects from another repository',
        happened: "10db's git reads only the objects this repository holds, so it won't run here.",
      };
    case GitTrustFailure.Attributes:
      return {
        title: "The project's git folder sets file attributes",
        happened: "10db's git reads no attributes, and this file is one it can't switch off.",
      };
    case GitTrustFailure.Origin:
      return {
        title: "Origin's address changed. Trust the new one?",
        happened: "Origin's address is not the one 10db recorded, so 10db won't fetch or push.",
      };
    case GitTrustFailure.Remote:
      return {
        title: "Origin's address holds a credential or can't be read",
        happened:
          "10db won't fetch or push to an address it can't read one way or that holds a secret.",
      };
    case GitTrustFailure.Filter:
      return {
        title: 'Some files need a git filter 10db never runs',
        happened: "10db commits and pushes files as they are, so it won't commit or push these.",
      };
    case GitTrustFailure.Embedded:
      return {
        title: "A submodule or inner repository can't be committed",
        happened:
          "A path holds a repository of its own, whose git 10db never runs, so it won't commit it.",
      };
    case GitTrustFailure.Unpinned:
      return {
        title: "A folder 10db didn't make sits among its task copies",
        happened: 'Nothing in that folder is trusted, and nothing there ships.',
      };
  }
}

/** The title and brief of a refusal's card; `offersTrust` is whether the card can trust the folder as it is. */
export function gitRefusalWords(error: GitTrustError, offersTrust: boolean): GitRefusalWords {
  const { title, happened } = wordsOf(error);
  return {
    title,
    brief: {
      happened,
      yours: offersTrust
        ? 'Trusting a folder as it is now is a call about your own machine, so only you can make it.'
        : 'What these files and folders may do is yours to decide: 10db leaves them alone until you do.',
      did: ["Stopped 10db's git before it changed anything."],
      ifLeft: offersTrust
        ? '10db keeps refusing in this project, so tasks cannot commit and nothing ships.'
        : 'Tasks that need git here keep stopping until it is fixed.',
    },
  };
}
